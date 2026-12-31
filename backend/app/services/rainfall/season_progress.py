"""Season so far: how the current rainy season is going, dekad by dekad.

A dekad is 10 days (days 1-10, 11-20 and 21-end of a month). For a season
(Belg Feb-May, Kiremt Jun-Sep, Bega Oct-Dec) and year, the rainfall from
the season's first dekad to the latest one out is compared, at each
0.25-degree cell, for Ethiopia and for each region, with the same stretch
of the season in 1991-2020: % of the normal to date, the tercile it falls
in, and its rank among all years since 1981.

Past seasons that stood in the same tercile at the same point show how
seasons that started this way ended, and the closest of them by % of normal
are listed as analogs. Areas use the cells where the season is a rainy one
(1991-2020 mean season total of at least enso_rain.MIN_CLIM_MM), as on the
ENSO & Rainfall and Regions tabs.

Data: backend/app/static_data/rainfall/chirps_dekad_eth.nc (scripts/36_build_chirps_dekads.py),
then newer final dekads from the IRI Data Library and preliminary dekads
from the Climate Hazards Center (CHIRPS prelim, out about two days after a
dekad ends), fetched by update_dekads() into the runtime data folder. CHC's
0.05-degree prelim grid is averaged in 5 x 5 blocks onto the 0.25-degree
grid, the same averaging IRIDL does for the final data.
"""
from __future__ import annotations

import json
import logging
import threading
import time
import urllib.error
import urllib.request
import warnings
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import STATIC_DATA
from app.services.rainfall import drought, enso_rain, ncread, regions, stats

log = logging.getLogger(__name__)

DATA_PATH = STATIC_DATA / "rainfall" / "chirps_dekad_eth.nc"
FINAL_PATH = drought.RAIN_DATA_DIR / "chirps_dekad_recent.nc"
PRELIM_PATH = drought.RAIN_DATA_DIR / "chirps_dekad_prelim.nc"
STATUS_PATH = drought.RAIN_DATA_DIR / "chirps_dekad_status.json"

BASE_YEARS = enso_rain.BASE_YEARS
SEASONS = enso_rain.SEASON_MONTHS
SEASON_LABELS = enso_rain.SEASON_LABELS
# Where under this much rain normally falls by this point of the season, a
# cell's % of normal is left blank: a few mm more or less is not a signal.
MIN_TO_DATE_MM = 10.0
N_ANALOGS = 5
CHECK_EVERY = timedelta(hours=12)
MAX_PRELIM_FETCH = 9
PRELIM_RETRY_WAITS = (10, 30)  # seconds before the 2nd and 3rd try of one CHC file
PRELIM_DOWNLOAD_DIR = drought.RAIN_DATA_DIR / "chc_download"

SOURCE = "CHIRPS v2.0 dekadal (UCSB Climate Hazards Center), 0.25°; normal and terciles from 1991–2020"
IRIDL_BASE = (
    "https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v2p0/.dekad/.prcp/"
    "X/33.0/48.5/RANGEEDGES/Y/3.0/15.5/RANGEEDGES/"
)
CHC_PRELIM = "https://data.chc.ucsb.edu/products/CHIRPS/v2.0/prelim/global_dekad/netcdf/chirps-v2.0.{y}.{m:02d}.{d}.nc"
# CHC ends CHIRPS v2.0 after December 2026. A dekad v2.0 does not have is
# taken from the v3.0 preliminary global files, kept marked as v3.0 and
# compared with the v2.0 normal until the whole record moves to v3.0. The
# global file, not the Africa one: CHC's first Africa file for 11-20 Dec 2026
# held another region's rain under Africa's grid.
CHC_PRELIM_V3 = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/prelim/dekads/global/tifs/chirps-v3.0.{y}.{m:02d}.{d}.tif"
# The v3.0 global grid: 7200 x 2400 cells of 0.05 degrees from 180 W, 60 N.
V3_GRID = {"width": 7200, "height": 2400, "step": 0.05, "west": -180.0, "north": 60.0}
# A dekad must have rain figures for at least this share of the grid's cells
# (Ethiopia's box is about four-fifths land); a file that has none over
# Ethiopia is refused and tried again later, not stored as a blank dekad.
MIN_COVERAGE = 0.5
# v3.0 against v2.0 over Ethiopia's rainy-season cells (area-weighted), in the
# ten 2026 dekads both had final when v3.0 was added (Jul-Aug and late Oct-Nov
# 2026): v3.0 the wetter by 12% in all, from 13% drier to 41% wetter in single
# dekads; cell patterns correlate 0.88-0.96.
V3_VS_V2 = {"pct": 12, "lo": -13, "hi": 41, "n": 10}
V3_CAUTION = (f"in {V3_VS_V2['n']} dekads of 2026 held in both, v3.0 was about {V3_VS_V2['pct']}% wetter than v2.0 "
              f"over Ethiopia (from {-V3_VS_V2['lo']}% drier to {V3_VS_V2['hi']}% wetter in single dekads), "
              "so set against the v2.0 normal it can read wetter than it is")
USER_AGENT = "forecast-evidence-dashboard/1.0 (CHIRPS dekads)"
_MONTH_ABBR = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


class ProgressUnavailable(Exception):
    """No season-so-far data for this request."""


# --------------------------------------------------------------------------
# Dekads


def dekad_index(year: int, month: int, k: int) -> int:
    """Dekad count since 1960-01 dekad 1; k is 1, 2 or 3."""
    return (year - 1960) * 36 + (month - 1) * 3 + (k - 1)


def dekad_of_date(d: date) -> int:
    return dekad_index(d.year, d.month, 1 if d.day <= 10 else 2 if d.day <= 20 else 3)


def dekad_parts(i: int) -> tuple[int, int, int]:
    return 1960 + i // 36, i % 36 // 3 + 1, i % 3 + 1


def dekad_str(i: int) -> str:
    y, m, k = dekad_parts(i)
    return f"{y}-{m:02d}-{k}"


def dekad_label(i: int, year: bool = True) -> str:
    """'11–20 Nov 2026'."""
    y, m, k = dekad_parts(i)
    end = 10 if k == 1 else 20 if k == 2 else (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    s = f"{(k - 1) * 10 + 1}–{end} {_MONTH_ABBR[m - 1]}"
    return f"{s} {y}" if year else s


def dekad_start(i: int) -> date:
    y, m, k = dekad_parts(i)
    return date(y, m, (k - 1) * 10 + 1)


def season_start(season: str, year: int) -> int:
    return dekad_index(year, SEASONS[season][0], 1)


def season_len(season: str) -> int:
    return 3 * len(SEASONS[season])


# --------------------------------------------------------------------------
# Data


def _read_nc(path: Path, coords_only: bool = False) -> dict:
    """A dekad file as {"dek", "lat", "lon", "p"} (+ "mask" for the committed
    one); with coords_only, without "p" (the update only checks the grid)."""
    import netCDF4
    from xarray.backends.locks import HDF5_LOCK

    with HDF5_LOCK, netCDF4.Dataset(path) as ds:
        def arr(name: str, dtype: str = "float64") -> np.ndarray:
            v = ds[name][:]
            return np.ma.filled(v.astype(dtype), np.nan) if np.ma.isMaskedArray(v) else np.asarray(v, dtype=dtype)

        if "precip" in ds.variables:  # our compact files
            out = {"dek": arr("time").astype(int), "lat": arr("lat"), "lon": arr("lon")}
            if not coords_only:
                out["p"] = ncread.unpack(ds["precip"], "float32")
            if "ethiopia" in ds.variables:
                out["mask"] = arr("ethiopia") > 0
            # CHIRPS version of each dekad (files from before v3.0 hold v2.0 only).
            out["version"] = arr("version").astype(int) if "version" in ds.variables else np.full(out["dek"].size, 2)
            return out
        # IRIDL's own netCDF (the recent final dekads)
        t = arr("T")
        lat = arr("Y")
        order = np.argsort(lat)
        dek = np.array([dekad_of_date(date(1960, 1, 1) + timedelta(days=float(v))) for v in t], dtype=int)
        out = {"dek": dek, "lat": lat[order], "lon": arr("X")}
        if not coords_only:
            out["p"] = arr("prcp", "float32")[:, order, :]
        return out


def _same_grid(a: dict, b: dict) -> bool:
    return (
        a["lat"].shape == b["lat"].shape and a["lon"].shape == b["lon"].shape
        and np.allclose(a["lat"], b["lat"], atol=1e-3) and np.allclose(a["lon"], b["lon"], atol=1e-3)
    )


def _append(dek: np.ndarray, p: np.ndarray, r: dict) -> tuple[np.ndarray, np.ndarray, int]:
    """Add the dekads of r that follow on directly from dek[-1]."""
    nxt = int(dek[-1]) + 1
    add = []
    for i, d in enumerate(r["dek"]):
        if d == nxt + len(add):
            add.append(i)
    if not add:
        return dek, p, 0
    return np.concatenate([dek, r["dek"][add]]), np.concatenate([p, r["p"][add]], axis=0), len(add)


def _load() -> dict:
    if not DATA_PATH.exists():
        raise ProgressUnavailable("The CHIRPS dekadal rainfall file is missing; run scripts/36_build_chirps_dekads.py.")
    d = _read_nc(DATA_PATH)
    dek, p = d["dek"], d["p"]
    static_last = int(dek[-1])
    prelim_from = None
    v3: list[int] = []
    for path, prelim in ((FINAL_PATH, False), (PRELIM_PATH, True)):
        if not path.exists():
            continue
        try:
            r = _read_nc(path)
            if not _same_grid(r, d):
                raise ValueError("grid differs from the committed file")
            before = int(dek[-1])
            dek, p, n = _append(dek, p, r)
            if prelim and n:
                prelim_from = before + 1
            if n and "version" in r:
                v3 += [int(t) for t, ver in zip(r["dek"], r["version"]) if ver == 3 and before < t <= int(dek[-1])]
        except Exception as exc:  # a bad download must never break the page
            log.warning("Ignoring %s: %s", path.name, exc)
    lat = d["lat"]
    w = np.cos(np.deg2rad(lat))[:, None] * d["mask"]
    return {
        "dek": dek, "lat": lat, "lon": d["lon"], "p": p, "mask": d["mask"], "w": w,
        "static_last": static_last, "prelim_from": prelim_from,
        "v3_dekads": sorted(v3), "v3_from": min(v3) if v3 else None,
    }


def source_text(base: str, d: dict | None = None) -> str:
    """A dekad product's source line, naming the CHIRPS v3.0 dekads in use."""
    try:
        d = d or _data()
    except Exception:  # noqa: BLE001 - the line is only a label
        return base
    if not d.get("v3_from"):
        return base
    return f"{base}; from {dekad_label(d['v3_from'])} CHIRPS v3.0 preliminary, as v2.0 has stopped; {V3_CAUTION}"


_state_lock = threading.Lock()
_state: dict = {}


def _key() -> tuple:
    def mt(path: Path) -> float:
        try:
            return path.stat().st_mtime
        except OSError:
            return 0.0

    return (mt(DATA_PATH), mt(FINAL_PATH), mt(PRELIM_PATH))


def _data() -> dict:
    key = _key()
    with _state_lock:
        if _state.get("key") != key:
            _state.clear()
            _state.update(key=key, data=_load(), cubes={})
        return _state["data"]


def _cube(season: str) -> dict:
    """Running season totals for every year: cum[year, k, lat, lon] is the
    rain from the season's first dekad to its (k+1)-th, NaN where a dekad is
    not out yet. Also the 1991-2020 normal and terciles at each point of the
    season, the rainy-season mask, and the same for every area mean."""
    d = _data()
    with _state_lock:
        cubes = _state.setdefault("cubes", {})
        if season in cubes:
            return cubes[season]
    dek, p = d["dek"], d["p"]
    L = season_len(season)
    y0, _, _ = dekad_parts(int(dek[0]))
    y1, _, _ = dekad_parts(int(dek[-1]))
    years = np.array([y for y in range(y0, y1 + 1) if season_start(season, y) >= dek[0] and season_start(season, y) <= dek[-1]])
    cum = np.full((years.size, L) + p.shape[1:], np.nan, dtype="float32")
    reached = np.zeros(years.size, dtype=int)
    for n, y in enumerate(years):
        i0 = season_start(season, y) - int(dek[0])
        k = min(L, p.shape[0] - i0)
        cum[n, :k] = np.cumsum(p[i0 : i0 + k], axis=0)
        reached[n] = k
    base = (years >= BASE_YEARS[0]) & (years <= BASE_YEARS[1]) & (reached == L)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(cum[base], axis=0)  # (L, lat, lon)
        t1, t2 = stats.nanpercentile(cum[base], [100 / 3, 200 / 3], axis=0)
    wet = np.nan_to_num(normal[-1], nan=0.0) >= enso_rain.MIN_CLIM_MM

    # Area means over the rainy-season cells: Ethiopia, then each region.
    reg = regions._regions()
    AW = np.concatenate([d["w"][None], reg["W"]], axis=0)
    area, _ = regions._means(np.where(wet, cum, np.nan), AW)  # (year, L, area)
    _, wet_share = regions._means(np.where(wet, 1.0, np.nan), AW)
    out = {
        "years": years, "reached": reached, "cum": cum, "base": base,
        "normal": normal, "t1": t1, "t2": t2, "wet": wet,
        "area": area, "wet_share": wet_share, "areas": [{"pcode": "ET", "name": "Ethiopia"}] + reg["regions"],
    }
    with _state_lock:
        if _state.get("data") is d:
            _state.setdefault("cubes", {})[season] = out
    return out


def prewarm() -> None:
    """Build the current season's cube so the first visitor does not wait. Never raises."""
    try:
        season, _ = current()
        _cube(season)
    except Exception as exc:  # pragma: no cover - logged, the page computes on demand
        log.warning("Season-progress prewarm failed: %s", exc)


def current() -> tuple[str, int]:
    """The season holding the latest dekad out (in January, the Bega just ended)."""
    d = _data()
    y, m, _ = dekad_parts(int(d["dek"][-1]))
    for s, months in SEASONS.items():
        if m in months:
            return s, y
    return ("ond", y - 1) if m < SEASONS["belg"][0] else ("ond", y)


# --------------------------------------------------------------------------
# Statistics for one series (an area mean or one cell)


def _r(v, nd: int = 1):
    return None if v is None or not np.isfinite(v) else round(float(v), nd)


def _pct(v: float, n: float) -> float:
    return (v / n - 1) * 100 if np.isfinite(v) and np.isfinite(n) and n > 0 else np.nan


def _stats(x: np.ndarray, base: np.ndarray, yi: int, K: int) -> dict | None:
    """x: (year, L) running totals. The to-date picture for year index yi
    after K dekads, the season-end normal, and the outlook for the rest."""
    L = x.shape[1]
    v = x[yi, K - 1]
    if not np.isfinite(v):
        return None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        nK, nL = np.nanmean(x[base, K - 1]), np.nanmean(x[base, L - 1])
        t1, t2 = np.nanpercentile(x[base, K - 1], [100 / 3, 200 / 3])
        e1, e2 = np.nanpercentile(x[base, L - 1], [100 / 3, 200 / 3])
    if not (np.isfinite(nK) and nK > 0):
        return None
    col = x[:, K - 1]
    ok = np.isfinite(col)
    out = {
        "mm": _r(v, 0),
        "normal_mm": _r(nK, 0),
        "pct_of_normal": _r(v / nK * 100, 0),
        "anom_pct": _r(_pct(v, nK), 0),
        "category": enso_rain._tercile(v, t1, t2),
        "rank_driest": int((col[ok] < v).sum()) + 1,
        "of": int(ok.sum()),
        "season_normal_mm": _r(nL, 0),
        "complete": K == L,
    }
    if K < L:
        rest = nL - nK
        out.update(
            remaining_normal_mm=_r(rest, 0),
            # If the rest of the season brings its normal rain:
            projected_pct_of_normal=_r((v + rest) / nL * 100, 0),
            projected_category=enso_rain._tercile(v + rest, e1, e2),
            # Rain still needed to end the season at its normal total, and
            # to get out of the driest third:
            needed_for_normal_mm=_r(max(nL - v, 0.0), 0),
            # As a share of the rest's normal rain; not where little is left to fall.
            needed_for_normal_pct=_r(max(nL - v, 0.0) / rest * 100, 0) if rest >= MIN_TO_DATE_MM else None,
            needed_for_near_mm=_r(max(e1 - v, 0.0), 0),
        )
    return out


def _outcomes(x: np.ndarray, years: np.ndarray, base: np.ndarray, yi: int, K: int, classes: dict) -> dict | None:
    """How past seasons that stood where this one stands after K dekads ended."""
    L = x.shape[1]
    v = x[yi, K - 1]
    if K >= L or not np.isfinite(v):
        return None
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        nK, nL = np.nanmean(x[base, K - 1]), np.nanmean(x[base, L - 1])
        t1, t2 = np.nanpercentile(x[base, K - 1], [100 / 3, 200 / 3])
        e1, e2 = np.nanpercentile(x[base, L - 1], [100 / 3, 200 / 3])
    if not (np.isfinite(nK) and nK > 0 and np.isfinite(nL) and nL > 0):
        return None
    past = [i for i in range(len(years)) if i != yi and np.isfinite(x[i, L - 1]) and np.isfinite(x[i, K - 1])]
    now = enso_rain._tercile(v, t1, t2)
    same = [i for i in past if enso_rain._tercile(x[i, K - 1], t1, t2) == now]
    ends = [enso_rain._tercile(x[i, L - 1], e1, e2) for i in same]
    order = sorted(past, key=lambda i: abs(x[i, K - 1] - v))[:N_ANALOGS]
    return {
        "category_now": now,
        "n": len(same),
        "ended": {"below": ends.count(-1), "near": ends.count(0), "above": ends.count(1)},
        "n_past": len(past),
        "analogs": [
            {
                "year": int(years[i]),
                "to_date_pct": _r(x[i, K - 1] / nK * 100, 0),
                "final_pct": _r(x[i, L - 1] / nL * 100, 0),
                "final_category": enso_rain._tercile(x[i, L - 1], e1, e2),
                "enso": (classes.get(int(years[i])) or {}).get("enso"),
            }
            for i in order
        ],
    }


# --------------------------------------------------------------------------
# Public


def _enso(season: str, year: int, classes: dict) -> str | None:
    """The season's ENSO phase; for one under way (not yet classified), the
    phase of its latest month in the NOAA episode list."""
    if year in classes:
        return classes[year].get("enso")
    phases = drought.enso_by_month()
    months = [f"{year}-{m:02d}" for m in SEASONS[season]]
    known = [drought._phase(phases, m) for m in months]
    known = [k for k in known if k]
    return known[-1] if known else None


def _resolve(season: str | None, year: int | None) -> tuple[str, int, dict, int, int]:
    if season is None:
        season, cy = current()
        year = cy if year is None else year
    if season not in SEASONS:
        raise ProgressUnavailable(f"Unknown season '{season}'.")
    c = _cube(season)
    years = c["years"]
    if year is None:
        year = int(years[-1])
    hit = np.flatnonzero(years == year)
    if not hit.size:
        raise ProgressUnavailable(f"No {SEASON_LABELS[season]} data for {year}: dekads run {int(years[0])} to {int(years[-1])}.")
    yi = int(hit[0])
    return season, int(year), c, yi, int(c["reached"][yi])


def _dekad_info(season: str, year: int, K: int) -> dict:
    d = _data()
    s0 = season_start(season, year)
    L = season_len(season)
    pf = d["prelim_from"]
    last_final = (pf - 1) if pf is not None else int(d["dek"][-1])
    return {
        "dekads": [dekad_label(s0 + k, year=False) for k in range(L)],
        "reached": K,
        "n_dekads": L,
        "through": dekad_label(s0 + K - 1),
        "through_dekad": dekad_str(s0 + K - 1),
        # Position (0-based) in the season of the first preliminary dekad, if any is used.
        "prelim_from": (max(pf - s0, 0) if pf is not None and pf <= s0 + K - 1 else None),
        "last_dekad": dekad_str(int(d["dek"][-1])),
        "last_final_dekad": dekad_str(last_final),
        # First final dekad added from IRIDL after the committed file, if any.
        "live_from": dekad_str(d["static_last"] + 1) if last_final > d["static_last"] else None,
        # Position (0-based) in the season of the first CHIRPS v3.0 dekad, if any is used.
        "v3_from": (max(d["v3_from"] - s0, 0) if d.get("v3_from") is not None and d["v3_from"] <= s0 + K - 1 else None),
        "v3_from_dekad": dekad_str(d["v3_from"]) if d.get("v3_from") is not None and d["v3_from"] <= s0 + K - 1 else None,
        "v3_vs_v2": V3_VS_V2,
    }


def overview(season: str | None = None, year: int | None = None) -> dict:
    """The season to date: a map of % of normal and tercile at every cell,
    Ethiopia's and every region's numbers, and how past seasons that stood
    where Ethiopia stands now ended."""
    season, year, c, yi, K = _resolve(season, year)
    d = _data()
    classes = enso_rain.season_classes(season)
    v = c["cum"][yi, K - 1]
    nK, t1, t2 = c["normal"][K - 1], c["t1"][K - 1], c["t2"][K - 1]
    show = c["wet"] & (np.nan_to_num(nK, nan=0.0) >= MIN_TO_DATE_MM) & np.isfinite(v)
    with np.errstate(invalid="ignore", divide="ignore"):
        anom = np.where(show, (v / nK - 1) * 100, np.nan)
    cat = np.where(show, np.where(v < t1, -1.0, np.where(v > t2, 1.0, 0.0)), np.nan)

    areas = []
    for a, meta in enumerate(c["areas"]):
        st = _stats(c["area"][:, :, a], c["base"], yi, K)
        share = c["wet_share"][a]
        areas.append({
            **meta,
            **({"small": meta["cell_equivalents"] < regions.SMALL_CELLS} if a else {}),
            "rainy_share_pct": _r(share * 100, 0),
            "minor": bool(not np.isfinite(share) or share < regions.MINOR_SEASON_SHARE),
            "stats": st,
        })
    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "year": year,
        "years": [int(y) for y in c["years"]],
        **_dekad_info(season, year, K),
        "enso": _enso(season, year, classes),
        "lats": [round(float(x), 3) for x in d["lat"]],
        "lons": [round(float(x), 3) for x in d["lon"]],
        "bounds": drought._bounds(d["lat"], d["lon"]),
        "anom_pct": drought._grid(anom, 0),
        "category": drought._grid(cat, 0),
        "ethiopia": areas[0],
        "regions": areas[1:],
        "outcomes": _outcomes(c["area"][:, :, 0], c["years"], c["base"], yi, K, classes),
        "end": _end_overview(season, year, c["wet"]),
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
        "min_to_date_mm": MIN_TO_DATE_MM,
        "min_clim_mm": enso_rain.MIN_CLIM_MM,
        "source": source_text(SOURCE, d),
    }


def series(season: str | None = None, year: int | None = None, region: str | None = None,
           lat: float | None = None, lon: float | None = None) -> dict:
    """Running season totals, dekad by dekad, for Ethiopia, one region (by
    pcode) or the cell nearest (lat, lon): this year, the normal and the
    near-normal band, the driest and wettest on record, and the analog years."""
    season, year, c, yi, K = _resolve(season, year)
    d = _data()
    if lat is not None and lon is not None:
        la, lo = d["lat"], d["lon"]
        step = float(la[1] - la[0])
        if not (la[0] - step / 2 <= lat <= la[-1] + step / 2 and lo[0] - step / 2 <= lon <= lo[-1] + step / 2):
            raise ProgressUnavailable("That point is outside the map.")
        i, j = int(np.abs(la - lat).argmin()), int(np.abs(lo - lon).argmin())
        x = c["cum"][:, :, i, j].astype("float64")
        where = {"cell": (i, j), "area": None}
        if not np.isfinite(x[c["base"]]).any():
            raise ProgressUnavailable("No rainfall data there (sea).")
        place = {
            "kind": "point", "lat": round(float(la[i]), 3), "lon": round(float(lo[j]), 3),
            "in_ethiopia": bool(d["mask"][i, j]), "rainy_season": bool(c["wet"][i, j]),
            "name": f"{la[i]:.2f}°N, {lo[j]:.2f}°E",
        }
    else:
        code = region or "ET"
        a = next((n for n, m in enumerate(c["areas"]) if m["pcode"] == code), None)
        if a is None:
            raise ProgressUnavailable(f"Unknown region '{region}'.")
        x = c["area"][:, :, a]
        where = {"cell": None, "area": a}
        place = {"kind": "ethiopia" if a == 0 else "region", "pcode": code, "name": c["areas"][a]["name"]}
    base = c["base"]
    classes = enso_rain.season_classes(season)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(x[base], axis=0)
        t1, t2 = np.nanpercentile(x[base], [100 / 3, 200 / 3], axis=0)
        complete = np.isfinite(x[:, -1])
        lo_, hi_ = np.nanmin(x[complete], axis=0), np.nanmax(x[complete], axis=0)
    outcomes = _outcomes(x, c["years"], base, yi, K, classes)
    analog_years = [a["year"] for a in outcomes["analogs"][:3]] if outcomes else []
    yrs = list(c["years"])

    def line(v: np.ndarray) -> list[float | None]:
        return [_r(t, 0) for t in v]

    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "year": year,
        **_dekad_info(season, year, K),
        "place": place,
        "this_year": line(x[yi, :K]),
        "normal": line(normal),
        "t1": line(t1),
        "t2": line(t2),
        "min": line(lo_),
        "max": line(hi_),
        "analogs": [{"year": y, "values": line(x[yrs.index(y)])} for y in analog_years],
        "stats": _stats(x, base, yi, K),
        "outcomes": outcomes,
        "end": _end_series(season, year, **where),
        "enso": _enso(season, year, classes),
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
    }


def _end_overview(season: str, year: int, wet: np.ndarray) -> dict | None:
    """End-of-season outlook (season_end.py) for the overview; None for a
    complete season or if it fails (the rest of the page still stands)."""
    from app.services.rainfall import season_end

    try:
        return season_end.overview_part(season, year, wet)
    except Exception as exc:
        log.warning("End-of-season outlook failed: %s", exc)
        return None


def _end_series(season: str, year: int, cell: tuple[int, int] | None, area: int | None) -> dict | None:
    from app.services.rainfall import season_end

    try:
        return season_end.series_part(season, year, cell, area)
    except Exception as exc:
        log.warning("End-of-season outlook failed: %s", exc)
        return None


# --------------------------------------------------------------------------
# Live update: final dekads from IRIDL, then preliminary ones from CHC


def _read_status() -> dict:
    try:
        return json.loads(STATUS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write_status(**fields) -> None:
    STATUS_PATH.parent.mkdir(parents=True, exist_ok=True)
    st = _read_status()
    st.update(fields)
    STATUS_PATH.write_text(json.dumps(st), encoding="utf-8")


def final_url(first: int, last: int) -> str:
    """IRIDL final dekads overlapping dekads first..last (T in days since 1960)."""
    a = (dekad_start(first) - date(1960, 1, 1)).days
    b = (dekad_start(last + 1) - date(1960, 1, 1)).days - 1
    return IRIDL_BASE + f"T/{a}/{b}/RANGEEDGES/X/0.25/boxAverage/Y/0.25/boxAverage/data.nc"


def _write_compact(path: Path, dek: list[int], p: np.ndarray, lat: np.ndarray, lon: np.ndarray,
                   versions: list[int] | None = None) -> None:
    import netCDF4
    from xarray.backends.locks import HDF5_LOCK

    tmp = path.with_suffix(".part")
    with HDF5_LOCK, netCDF4.Dataset(tmp, "w") as ds:
        ds.createDimension("time", len(dek))
        ds.createDimension("lat", lat.size)
        ds.createDimension("lon", lon.size)
        ds.createVariable("time", "i4", ("time",))[:] = np.asarray(dek, dtype="int32")
        ds.createVariable("lat", "f8", ("lat",))[:] = lat
        ds.createVariable("lon", "f8", ("lon",))[:] = lon
        v = ds.createVariable("precip", "f4", ("time", "lat", "lon"), zlib=True, fill_value=np.float32(np.nan))
        v.units = "mm/dekad"
        v[:] = p.astype("float32")
        ver = ds.createVariable("version", "i1", ("time",))
        ver.long_name = "CHIRPS version of each dekad (2 = v2.0, 3 = v3.0)"
        ver[:] = np.asarray(versions if versions is not None else [2] * len(dek), dtype="int8")
        ds.source = ("CHIRPS preliminary dekadal (UCSB Climate Hazards Center; v2.0, or v3.0 where v2.0 has none), "
                     "0.05 deg averaged in 5 x 5 blocks to 0.25 deg")
    tmp.replace(path)


def block_mean(a: np.ndarray, src_lat: np.ndarray, src_lon: np.ndarray, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Average a 0.05-degree field (ascending src_lat) onto the 0.25-degree
    cells centred on lat x lon: 5 x 5 blocks, missing values left out."""
    step = 0.05
    i0 = int(round((lat[0] - 0.1 - src_lat[0]) / step))
    j0 = int(round((lon[0] - 0.1 - src_lon[0]) / step))
    if abs(src_lat[i0] - (lat[0] - 0.1)) > 1e-3 or abs(src_lon[j0] - (lon[0] - 0.1)) > 1e-3:
        raise ValueError("The prelim grid does not line up with the 0.25-degree grid.")
    sub = a[i0 : i0 + 5 * lat.size, j0 : j0 + 5 * lon.size].reshape(lat.size, 5, lon.size, 5)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmean(sub, axis=(1, 3))


def _download(url: str, target: Path) -> None:
    """Stream `url` to `target` (via a .part file), checking the length the
    server announced, so a cut-off transfer is an error, not a bad file."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    n = 0
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, tmp.open("wb") as fh:
            expected = resp.headers.get("Content-Length")
            while chunk := resp.read(1 << 20):
                fh.write(chunk)
                n += len(chunk)
        if expected is not None and n != int(expected):
            raise OSError(f"incomplete download: {n} of {expected} bytes")
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)


def fetch_prelim(i: int, lat: np.ndarray, lon: np.ndarray) -> np.ndarray | None:
    """One preliminary dekad from CHC on our grid; None if CHC does not have
    it yet. The whole 57 MB file is downloaded to disk first and read there:
    reading it over HTTP inside netCDF-C held the process-wide netCDF lock
    for the whole transfer and turned a cut-off connection into "Unknown file
    format"."""
    import netCDF4
    from xarray.backends.locks import HDF5_LOCK

    y, m, k = dekad_parts(i)
    url = CHC_PRELIM.format(y=y, m=m, d=k)
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        urllib.request.urlopen(req, timeout=60).close()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    path = PRELIM_DOWNLOAD_DIR / f"chirps-v2.0.{y}.{m:02d}.{k}.nc"
    try:
        _download(url, path)
        with HDF5_LOCK, netCDF4.Dataset(path) as ds:
            slat = np.asarray(ds["latitude"][:], dtype="float64")
            slon = np.asarray(ds["longitude"][:], dtype="float64")
            if not (np.diff(slat) > 0).all():
                raise ValueError("Unexpected latitude order in the prelim file.")
            i0 = int(np.searchsorted(slat, lat[0] - 0.125))
            i1 = int(np.searchsorted(slat, lat[-1] + 0.125))
            j0 = int(np.searchsorted(slon, lon[0] - 0.125))
            j1 = int(np.searchsorted(slon, lon[-1] + 0.125))
            v = ds["precip"][0, i0:i1, j0:j1] if ds["precip"].ndim == 3 else ds["precip"][i0:i1, j0:j1]
            a = np.ma.filled(v.astype("float64"), np.nan)
    finally:
        path.unlink(missing_ok=True)
    a[a < 0] = np.nan
    return block_mean(a, slat[i0:i1], slon[j0:j1], lat, lon)


def read_v3_tif(path: Path, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """A CHIRPS v3.0 dekad GeoTIFF on our grid. Checks the grid the file
    declares, so a change in CHC's layout is an error, not a shifted map, and
    crops to Ethiopia before converting, so the 7200 x 2400 global field is
    never held twice."""
    from PIL import Image

    g = V3_GRID
    step = g["step"]
    r0 = int(round((g["north"] - (lat[-1] + 0.125)) / step))
    r1 = int(round((g["north"] - (lat[0] - 0.125)) / step))
    c0 = int(round((lon[0] - 0.125 - g["west"]) / step))
    c1 = int(round((lon[-1] + 0.125 - g["west"]) / step))
    if r0 < 0 or c0 < 0 or r1 > g["height"] or c1 > g["width"]:
        raise ValueError("our grid is outside the v3.0 file")
    with Image.open(path) as im:
        scale, tie = im.tag_v2.get(33550), im.tag_v2.get(33922)  # ModelPixelScale, ModelTiepoint
        if im.mode != "F" or im.size != (g["width"], g["height"]):
            raise ValueError(f"unexpected v3.0 file: mode {im.mode}, size {im.size}")
        if (not scale or not tie or abs(scale[0] - step) > 1e-6 or abs(scale[1] - step) > 1e-6
                or tie[0] != 0 or tie[1] != 0 or abs(tie[3] - g["west"]) > 1e-6 or abs(tie[4] - g["north"]) > 1e-6):
            raise ValueError(f"unexpected v3.0 grid: scale {scale}, tiepoint {tie}")
        a = np.asarray(im.crop((c0, r0, c1, r1)), dtype="float64")[::-1].copy()  # north-up -> ascending latitude
    slat = g["north"] - step / 2 - step * np.arange(r0, r1)[::-1]
    slon = g["west"] + step / 2 + step * np.arange(c0, c1)
    a[a < 0] = np.nan  # -9999 over the sea
    out = block_mean(a, slat, slon, lat, lon)
    if np.isfinite(out).mean() < MIN_COVERAGE:
        raise ValueError(f"the v3.0 file has rain figures for only {np.isfinite(out).mean():.0%} of the cells over Ethiopia")
    return out


def fetch_prelim_v3(i: int, lat: np.ndarray, lon: np.ndarray, url: str | None = None) -> np.ndarray | None:
    """One CHIRPS v3.0 preliminary dekad (global GeoTIFF, about 18 MB, on
    disk until read) on our grid; None if CHC does not have it yet."""
    y, m, k = dekad_parts(i)
    url = url or CHC_PRELIM_V3.format(y=y, m=m, d=k)
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        urllib.request.urlopen(req, timeout=60).close()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    path = PRELIM_DOWNLOAD_DIR / f"chirps-v3.0.{y}.{m:02d}.{k}.tif"
    try:
        _download(url, path)
        return read_v3_tif(path, lat, lon)
    finally:
        path.unlink(missing_ok=True)


def _fetch_prelim_retrying(i: int, lat: np.ndarray, lon: np.ndarray, fetch=None) -> np.ndarray | None:
    """fetch_prelim (or `fetch`), tried again after a short wait when it fails
    (CHC's server is at times slow or cuts a transfer off)."""
    for attempt, wait in enumerate((*PRELIM_RETRY_WAITS, None)):
        try:
            return (fetch or fetch_prelim)(i, lat, lon)
        except Exception as exc:
            if wait is None:
                raise
            log.info("CHC dekad %s, attempt %d failed (%s); retrying in %d s", dekad_str(i), attempt + 1, exc, wait)
            _sleep(wait)
    return None  # pragma: no cover - the loop returns or raises


def _sleep(seconds: float) -> None:
    time.sleep(seconds)


def update_status() -> dict:
    """The dekad updater's last result, with when it will next fetch."""
    st = _read_status()
    due = drought.next_check(st, CHECK_EVERY)
    return {**st, "next_check": due.isoformat(timespec="seconds") if due else None}


def update_dekads(force: bool = False, now: datetime | None = None) -> dict:
    """Fetch the final dekads after the committed file from IRIDL and the
    preliminary dekads after those from CHC, at most once every
    CHECK_EVERY (an hour after a failed attempt). Never raises."""
    now = now or datetime.now(timezone.utc)
    st = _read_status()
    due = drought.next_check(st, CHECK_EVERY)
    if not force and due is not None and now < due:
        return {**st, "skipped": True}
    stamp = now.isoformat(timespec="seconds")
    errors = []
    try:
        static = _read_nc(DATA_PATH, coords_only=True)
    except Exception as exc:
        _write_status(last_check=stamp, status="error", error=str(exc)[:300])
        return _read_status()
    lat, lon = static["lat"], static["lon"]
    done = dekad_of_date(now.date()) - 1  # the last dekad that has ended
    final_last = int(static["dek"][-1])

    # 1. Final dekads (IRIDL), starting two dekads inside the committed file
    # so the range is never empty.
    if final_last < done:
        try:
            req = urllib.request.Request(final_url(final_last - 2, done), headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=180) as resp:
                body = resp.read()
            FINAL_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = FINAL_PATH.with_suffix(".part")
            tmp.write_bytes(body)
            got = _read_nc(tmp)
            if not _same_grid(got, static):
                raise ValueError(f"unexpected grid {got['p'].shape}")
            prev = int(_read_nc(FINAL_PATH, coords_only=True)["dek"].max()) if FINAL_PATH.exists() else final_last
            if int(got["dek"].max()) > prev or force:
                tmp.replace(FINAL_PATH)
            else:
                tmp.unlink(missing_ok=True)
        except Exception as exc:
            log.warning("CHIRPS final-dekad update failed: %s", exc)
            errors.append(f"final: {exc}")
    try:
        if FINAL_PATH.exists():
            final_last = max(final_last, int(_read_nc(FINAL_PATH, coords_only=True)["dek"].max()))
    except Exception as exc:
        errors.append(f"final file: {exc}")

    # 2. Preliminary dekads (CHC) after the last final one.
    prelim_last = None
    v3_kept: list[int] = []
    try:
        have: dict[int, np.ndarray] = {}
        vers: dict[int, int] = {}
        if PRELIM_PATH.exists():
            r = _read_nc(PRELIM_PATH)
            if _same_grid(r, static):
                # A stored dekad with too few figures (a bad file) is dropped and fetched again.
                ok = [n for n, t in enumerate(r["dek"]) if t > final_last and np.isfinite(r["p"][n]).mean() >= MIN_COVERAGE]
                have = {int(r["dek"][n]): r["p"][n] for n in ok}
                vers = {int(r["dek"][n]): int(r["version"][n]) for n in ok}
        fetched = 0
        i = final_last + 1
        while i <= done and fetched < MAX_PRELIM_FETCH:
            if i not in have:
                try:
                    got, ver = _fetch_prelim_retrying(i, lat, lon), 2
                    if got is None:  # v2.0 does not have it (it ends after Dec 2026): try v3.0
                        got, ver = _fetch_prelim_retrying(i, lat, lon, fetch_prelim_v3), 3
                except Exception as exc:
                    # Keep the dekads fetched so far; the rest are tried again
                    # at the next check (an hour after an error).
                    log.warning("CHIRPS prelim dekad %s failed: %s", dekad_str(i), exc)
                    errors.append(f"prelim {dekad_str(i)}: {exc}")
                    break
                fetched += 1
                if got is None:
                    break
                have[i], vers[i] = got, ver
            i += 1
        keep = []
        i = final_last + 1
        while i in have:
            keep.append(i)
            i += 1
        if keep:
            _write_compact(PRELIM_PATH, keep, np.stack([have[t] for t in keep]), lat, lon,
                           [vers.get(t, 2) for t in keep])
            prelim_last = keep[-1]
            v3_kept = [t for t in keep if vers.get(t) == 3]
        elif PRELIM_PATH.exists():
            PRELIM_PATH.unlink()
    except Exception as exc:
        log.warning("CHIRPS prelim-dekad update failed: %s", exc)
        errors.append(f"prelim: {exc}")

    _write_status(
        last_check=stamp,
        status="error" if errors else "ok",
        error="; ".join(errors)[:300] if errors else None,
        last_final_dekad=dekad_str(final_last),
        last_prelim_dekad=dekad_str(prelim_last) if prelim_last else None,
        v3_from_dekad=dekad_str(v3_kept[0]) if v3_kept else None,
    )
    return _read_status()
