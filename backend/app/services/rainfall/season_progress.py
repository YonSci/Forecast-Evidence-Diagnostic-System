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

Data: CHIRPS v3.0. backend/app/static_data/rainfall/chirps_dekad_eth.nc
(scripts/39_build_chirps_v3.py), then newer final dekads (CHC's Africa
GeoTIFFs, about 4 MB each) and preliminary ones (CHC's global GeoTIFFs,
about 18 MB, out a few days after a dekad ends), fetched by update_dekads()
into the runtime data folder. CHC's 0.05-degree cells are averaged in 5 x 5
blocks onto the 0.25-degree grid, as the build script does for the record.
CHIRPS v2.0 ended after December 2026; the record, normals and terciles
moved to v3.0 then, and dekads stored from v2.0 are no longer used.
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

SOURCE = "CHIRPS v3.0 dekadal (UCSB Climate Hazards Center), 0.25°; normal and terciles from 1991–2020"
CHIRPS_VERSION = 3
# Final dekads: CHC's Africa files (out a few weeks after the month). The
# preliminary ones from the global files: CHC's first Africa preliminary
# file for 11-20 Dec 2026 held another region's rain under Africa's grid.
CHC_FINAL_V3 = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/dekads/africa/tifs/chirps-v3.0.{y}.{m:02d}.{d}.tif"
CHC_PRELIM_V3 = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/prelim/dekads/global/tifs/chirps-v3.0.{y}.{m:02d}.{d}.tif"
# The grids those files declare (checked on every read).
V3_GRID = {"width": 7200, "height": 2400, "step": 0.05, "west": -180.0, "north": 60.0}
V3_AFRICA_GRID = {"width": 1500, "height": 1600, "step": 0.05, "west": -20.0, "north": 40.0}
MAX_FINAL_FETCH = 9
# A dekad must have rain figures for at least this share of the grid's cells
# (Ethiopia's box is about four-fifths land); a file that has none over
# Ethiopia is refused and tried again later, not stored as a blank dekad.
MIN_COVERAGE = 0.5
# v3.0 against v2.0 (the record until Dec 2026), Ethiopia area-weighted,
# 1991-2020: Belg +12%, Kiremt +18%, OND +15%, the years correlating
# 0.97-0.99. Figures published from v2.0 differ by about this much.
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
    """A dekad file as {"dek", "lat", "lon", "p", "version"} (+ "mask" for the
    committed one); with coords_only, without "p" (the update only checks the grid)."""
    import netCDF4
    from xarray.backends.locks import HDF5_LOCK

    with HDF5_LOCK, netCDF4.Dataset(path) as ds:
        def arr(name: str, dtype: str = "float64") -> np.ndarray:
            v = ds[name][:]
            return np.ma.filled(v.astype(dtype), np.nan) if np.ma.isMaskedArray(v) else np.asarray(v, dtype=dtype)

        if "precip" not in ds.variables:
            raise ValueError(f"{path.name} is not one of our dekad files")
        out = {"dek": arr("time").astype(int), "lat": arr("lat"), "lon": arr("lon")}
        if not coords_only:
            out["p"] = ncread.unpack(ds["precip"], "float32")
        if "ethiopia" in ds.variables:
            out["mask"] = arr("ethiopia") > 0
        # CHIRPS version of each dekad (files without one hold v2.0).
        out["version"] = arr("version").astype(int) if "version" in ds.variables else np.full(out["dek"].size, 2)
        return out


def _same_grid(a: dict, b: dict) -> bool:
    return (
        a["lat"].shape == b["lat"].shape and a["lon"].shape == b["lon"].shape
        and np.allclose(a["lat"], b["lat"], atol=1e-3) and np.allclose(a["lon"], b["lon"], atol=1e-3)
    )


def _read_store(path: Path, static: dict) -> dict[int, np.ndarray]:
    """A runtime dekad file as {dekad: field}: only v3.0 dekads with rain
    figures for at least MIN_COVERAGE of the cells, and nothing if the file is
    missing, unreadable or on another grid (a v2.0 file from before the move
    to v3.0 is just left out)."""
    if not path.exists():
        return {}
    try:
        r = _read_nc(path)
    except Exception as exc:  # noqa: BLE001 - a bad file is fetched again
        log.warning("Ignoring %s: %s", path.name, exc)
        return {}
    if not _same_grid(r, static):
        log.warning("Ignoring %s: grid differs from the committed file", path.name)
        return {}
    return {
        int(t): r["p"][n] for n, t in enumerate(r["dek"])
        if r["version"][n] == CHIRPS_VERSION and np.isfinite(r["p"][n]).mean() >= MIN_COVERAGE
    }


def _contiguous(store: dict[int, np.ndarray], after: int) -> list[int]:
    """The dekads of store that follow on directly from `after`."""
    out, i = [], after + 1
    while i in store:
        out.append(i)
        i += 1
    return out


def final_record() -> dict:
    """The committed dekads plus the final ones fetched since (no
    preliminary ones): what monthly totals are built from."""
    d = _read_nc(DATA_PATH)
    final = _read_store(FINAL_PATH, d)
    add = _contiguous(final, int(d["dek"][-1]))
    if add:
        d["dek"] = np.concatenate([d["dek"], np.asarray(add)])
        d["p"] = np.concatenate([d["p"], np.stack([final[t] for t in add]).astype(d["p"].dtype)])
    return d


def _load() -> dict:
    if not DATA_PATH.exists():
        raise ProgressUnavailable("The CHIRPS dekadal rainfall file is missing; run scripts/39_build_chirps_v3.py.")
    d = _read_nc(DATA_PATH)
    dek, p = d["dek"], d["p"]
    static_last = int(dek[-1])
    if (d["version"] != CHIRPS_VERSION).any():
        raise ProgressUnavailable("The committed dekad file is not CHIRPS v3.0; run scripts/39_build_chirps_v3.py.")
    final = _read_store(FINAL_PATH, d)
    add = _contiguous(final, static_last)
    prelim = _read_store(PRELIM_PATH, d)
    padd = _contiguous(prelim, add[-1] if add else static_last)
    if add or padd:
        dek = np.concatenate([dek, np.asarray(add + padd, dtype=dek.dtype)])
        p = np.concatenate([p, np.stack([final[t] for t in add] + [prelim[t] for t in padd]).astype(p.dtype)])
    lat = d["lat"]
    w = np.cos(np.deg2rad(lat))[:, None] * d["mask"]
    return {
        "dek": dek, "lat": lat, "lon": d["lon"], "p": p, "mask": d["mask"], "w": w,
        "static_last": static_last, "prelim_from": padd[0] if padd else None,
    }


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
        # First final dekad added from CHC after the committed file, if any.
        "live_from": dekad_str(d["static_last"] + 1) if last_final > d["static_last"] else None,
        "chirps_version": "3.0",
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
        "source": SOURCE,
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
# Live update: final and preliminary CHIRPS v3.0 dekads from CHC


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


def _write_compact(path: Path, dek: list[int], p: np.ndarray, lat: np.ndarray, lon: np.ndarray,
                   versions: list[int] | None = None, source: str | None = None) -> None:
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
        ver.long_name = "CHIRPS version of each dekad (3 = v3.0)"
        ver[:] = np.asarray(versions if versions is not None else [CHIRPS_VERSION] * len(dek), dtype="int8")
        ds.source = source or "CHIRPS v3.0 dekadal (UCSB Climate Hazards Center), 0.05 deg averaged in 5 x 5 blocks to 0.25 deg"
    tmp.replace(path)


def _save_store(path: Path, store: dict[int, np.ndarray], keep: list[int], lat: np.ndarray, lon: np.ndarray,
                source: str) -> None:
    """Write the dekads `keep` of store to path, only if that changes what
    the file holds (a rewrite would make every product recompute)."""
    if not keep:
        path.unlink(missing_ok=True)
        return
    if path.exists():
        try:
            r = _read_nc(path)
            if (list(r["dek"]) == keep and (r["version"] == CHIRPS_VERSION).all()
                    and np.allclose(r["p"], np.stack([store[t] for t in keep]), equal_nan=True)):
                return
        except Exception:  # noqa: BLE001 - unreadable: rewrite it
            pass
    _write_compact(path, keep, np.stack([store[t] for t in keep]), lat, lon, source=source)


def block_mean(a: np.ndarray, src_lat: np.ndarray, src_lon: np.ndarray, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Average a 0.05-degree field (ascending src_lat) onto the 0.25-degree
    cells centred on lat x lon: 5 x 5 blocks, missing values left out."""
    step = 0.05
    i0 = int(round((lat[0] - 0.1 - src_lat[0]) / step))
    j0 = int(round((lon[0] - 0.1 - src_lon[0]) / step))
    if abs(src_lat[i0] - (lat[0] - 0.1)) > 1e-3 or abs(src_lon[j0] - (lon[0] - 0.1)) > 1e-3:
        raise ValueError("The CHC grid does not line up with the 0.25-degree grid.")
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


def read_v3_tif(path: Path, lat: np.ndarray, lon: np.ndarray, grid: dict | None = None) -> np.ndarray:
    """A CHIRPS v3.0 dekad GeoTIFF on our grid. Checks the grid the file
    declares (`grid`, the global one by default), so a change in CHC's layout
    is an error, not a shifted map, and crops to Ethiopia before converting,
    so a 7200 x 2400 global field is never held twice."""
    from PIL import Image

    g = grid or V3_GRID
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


def _fetch_tif(url: str, name: str, lat: np.ndarray, lon: np.ndarray, grid: dict) -> np.ndarray | None:
    """One CHC GeoTIFF on our grid (on disk until read); None if CHC does not have it yet."""
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        urllib.request.urlopen(req, timeout=60).close()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    path = PRELIM_DOWNLOAD_DIR / name
    try:
        _download(url, path)
        return read_v3_tif(path, lat, lon, grid)
    finally:
        path.unlink(missing_ok=True)


def fetch_final(i: int, lat: np.ndarray, lon: np.ndarray) -> np.ndarray | None:
    """One final CHIRPS v3.0 dekad (CHC's Africa GeoTIFF, about 4 MB) on our grid."""
    y, m, k = dekad_parts(i)
    return _fetch_tif(CHC_FINAL_V3.format(y=y, m=m, d=k), f"final-v3.0.{y}.{m:02d}.{k}.tif", lat, lon, V3_AFRICA_GRID)


def fetch_prelim(i: int, lat: np.ndarray, lon: np.ndarray) -> np.ndarray | None:
    """One preliminary CHIRPS v3.0 dekad (CHC's global GeoTIFF, about 18 MB) on our grid."""
    y, m, k = dekad_parts(i)
    return _fetch_tif(CHC_PRELIM_V3.format(y=y, m=m, d=k), f"prelim-v3.0.{y}.{m:02d}.{k}.tif", lat, lon, V3_GRID)


def _fetch_retrying(fetch, i: int, lat: np.ndarray, lon: np.ndarray) -> np.ndarray | None:
    """fetch(i, lat, lon), tried again after a short wait when it fails
    (CHC's server is at times slow or cuts a transfer off)."""
    for attempt, wait in enumerate((*PRELIM_RETRY_WAITS, None)):
        try:
            return fetch(i, lat, lon)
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


def _fill(store: dict[int, np.ndarray], after: int, done: int, limit: int, fetch, label: str,
          lat: np.ndarray, lon: np.ndarray, errors: list[str]) -> list[int]:
    """Fetch the dekads after `after` (to `done`, at most `limit`) that store
    lacks, stopping at the first one CHC does not have yet or that fails
    (the rest are tried at the next check); the contiguous run kept."""
    fetched = 0
    i = after + 1
    while i <= done and fetched < limit:
        if i not in store:
            try:
                got = _fetch_retrying(fetch, i, lat, lon)
            except Exception as exc:
                log.warning("CHIRPS %s dekad %s failed: %s", label, dekad_str(i), exc)
                errors.append(f"{label} {dekad_str(i)}: {exc}")
                break
            fetched += 1
            if got is None:
                break
            store[i] = got
        i += 1
    return [t for t in _contiguous(store, after) if t <= done]


def update_dekads(force: bool = False, now: datetime | None = None) -> dict:
    """Fetch the final CHIRPS v3.0 dekads after the committed file, then the
    preliminary ones after those, from CHC, at most once every CHECK_EVERY
    (an hour after a failed attempt). Never raises."""
    now = now or datetime.now(timezone.utc)
    st = _read_status()
    due = drought.next_check(st, CHECK_EVERY)
    # A status from before the move to v3.0 does not count: its dekads are
    # ignored now, so the check is due at once.
    if not force and st.get("chirps_version") == "3.0" and due is not None and now < due:
        return {**st, "skipped": True}
    stamp = now.isoformat(timespec="seconds")
    errors: list[str] = []
    try:
        static = _read_nc(DATA_PATH, coords_only=True)
    except Exception as exc:
        _write_status(last_check=stamp, status="error", error=str(exc)[:300])
        return _read_status()
    lat, lon = static["lat"], static["lon"]
    done = dekad_of_date(now.date()) - 1  # the last dekad that has ended
    static_last = int(static["dek"][-1])

    # 1. Final dekads (CHC's Africa files) after the committed file.
    final_last = static_last
    try:
        final = _read_store(FINAL_PATH, static)
        keep = _fill(final, static_last, done, MAX_FINAL_FETCH, fetch_final, "final", lat, lon, errors)
        _save_store(FINAL_PATH, final, keep, lat, lon,
                    "CHIRPS v3.0 final dekadal (UCSB Climate Hazards Center, Africa GeoTIFFs), 0.05 deg averaged in 5 x 5 blocks to 0.25 deg")
        final_last = keep[-1] if keep else static_last
    except Exception as exc:
        log.warning("CHIRPS final-dekad update failed: %s", exc)
        errors.append(f"final: {exc}")

    # 2. Preliminary dekads (CHC's global files) after the last final one.
    prelim_last = None
    try:
        prelim = {t: v for t, v in _read_store(PRELIM_PATH, static).items() if t > final_last}
        keep = _fill(prelim, final_last, done, MAX_PRELIM_FETCH, fetch_prelim, "prelim", lat, lon, errors)
        _save_store(PRELIM_PATH, prelim, keep, lat, lon,
                    "CHIRPS v3.0 preliminary dekadal (UCSB Climate Hazards Center, global GeoTIFFs), 0.05 deg averaged in 5 x 5 blocks to 0.25 deg")
        prelim_last = keep[-1] if keep else None
    except Exception as exc:
        log.warning("CHIRPS prelim-dekad update failed: %s", exc)
        errors.append(f"prelim: {exc}")

    _write_status(
        last_check=stamp,
        status="error" if errors else "ok",
        error="; ".join(errors)[:300] if errors else None,
        last_final_dekad=dekad_str(final_last),
        last_prelim_dekad=dekad_str(prelim_last) if prelim_last else None,
        chirps_version="3.0",
        v3_from_dekad=None,
    )
    return _read_status()
