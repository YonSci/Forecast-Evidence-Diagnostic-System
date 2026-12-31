"""Observed Ethiopian seasonal rainfall by ENSO / IOD phase (CHIRPS).

Serves the ENSO & Rainfall tab:

* composite()  -- rainfall in a chosen set of years (by ENSO phase, strength
  and IOD phase, or an explicit list such as analog years) as a % change
  from the 1991-2020 normal, and as the share of those years that were
  below / near / above normal (terciles of 1991-2020) at every grid cell.
* history()    -- one location's (or the Ethiopia average's) rainfall in
  every year, tagged with that season's ENSO and IOD phase.
* analogs()    -- past years whose recent ONI path best matches this
  year's, and what their next seasons looked like.
* joint()      -- the Ethiopia-average rainfall of past seasons for every
  ENSO x IOD combination (both oceans together), with the totals of each.

Data: backend/app/static_data/rainfall/chirps_seasonal_eth.nc, built by
scripts/39_build_chirps_v3.py from CHIRPS v3.0 at 0.25 degree (each season
the sum of its months, each month the sum of its three dekads).
ENSO phases come from app.services.ocean.enso_events (NOAA ONI); IOD
phases from the season-mean DMI in the ocean-index cache (ERSSTv5, 1982 on):
positive >= +0.4, negative <= -0.4 °C, the same threshold as the monitor.
"""
from __future__ import annotations

import threading
import warnings
from functools import lru_cache

import numpy as np

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import STATIC_DATA

DATA_PATH = STATIC_DATA / "rainfall" / "chirps_seasonal_eth.nc"
BASE_YEARS = (1991, 2020)
# Below this 1991-2020 mean seasonal total (mm) a cell is in its dry season:
# % changes and terciles there are noise, so they are left blank.
MIN_CLIM_MM = 50.0
IOD_THRESHOLD = 0.4
SEASON_MONTHS = {"belg": [2, 3, 4, 5], "kiremt": [6, 7, 8, 9], "ond": [10, 11, 12]}
SEASON_LABELS = {"belg": "Belg (FMAM)", "kiremt": "Kiremt (JJAS)", "ond": "Bega (OND)"}
PHASES = ("El Niño", "Neutral", "La Niña")
IOD_PHASES = ("Positive", "Neutral", "Negative")
STRENGTH_ORDER = ["weak", "moderate", "strong", "very strong"]
SOURCE = "CHIRPS v3.0 (UCSB Climate Hazards Center), 0.25°; normal and terciles from 1991–2020"

_lock = threading.Lock()


class RainfallUnavailable(Exception):
    """No rainfall data for this request (missing file, no years, outside the grid)."""


_load_lock = threading.Lock()


@lru_cache(maxsize=1)
def _data() -> dict:
    # One load at a time: FastAPI runs sync endpoints in a thread pool, and
    # the netCDF4/HDF5 library is not thread-safe -- two requests opening the
    # file at once on a cold start crash the whole process.
    with _load_lock:
        if _data.cache_info().currsize:  # pragma: no cover - another thread just loaded it
            return _data()
        with warnings.catch_warnings():
            # Sea and out-of-season cells are all-NaN: their means are NaN on purpose.
            warnings.simplefilter("ignore", RuntimeWarning)
            return _load()


def _load() -> dict:
    # netCDF4 directly: xarray's open_dataset costs seconds here, this ~20 ms.
    import netCDF4

    if not DATA_PATH.exists():
        raise RainfallUnavailable("The CHIRPS seasonal rainfall file is missing; run scripts/39_build_chirps_v3.py.")
    # xarray's HDF5 lock too, so this never overlaps an xarray netCDF read in
    # another thread (SST maps, NMME).
    from xarray.backends.locks import HDF5_LOCK

    with HDF5_LOCK, netCDF4.Dataset(DATA_PATH) as ds:
        def arr(name: str) -> np.ndarray:
            v = ds[name][:]
            return np.ma.filled(v.astype("float64"), np.nan) if np.ma.isMaskedArray(v) else np.asarray(v, dtype="float64")

        lat = arr("lat")
        lon = arr("lon")
        years = arr("year").astype(int)
        mask = arr("ethiopia") > 0
        last_month = ds.getncattr("last_month") if "last_month" in ds.ncattrs() else None
        out = {"lat": lat, "lon": lon, "years": years, "mask": mask, "last_month": last_month, "seasons": {}}
        w = np.cos(np.deg2rad(lat))[:, None] * mask
        base = (years >= BASE_YEARS[0]) & (years <= BASE_YEARS[1])
        for key in SEASON_MONTHS:
            tot = arr(key)  # year x lat x lon
            done = np.isfinite(tot).any(axis=(1, 2))
            clim = np.nanmean(tot[base], axis=0)
            # Plain percentile (nanpercentile is ~100x slower): land cells have
            # every base year, sea cells come out NaN as they should.
            t1, t2 = np.percentile(tot[base], [100 / 3, 200 / 3], axis=0)
            wet = clim >= MIN_CLIM_MM
            cat = np.where(tot < t1, -1.0, np.where(tot > t2, 1.0, 0.0))
            cat[~np.isfinite(tot)] = np.nan
            cat[:, ~wet] = np.nan
            # Ethiopia average (area-weighted over wet-season cells in the country).
            ww = np.where(wet & np.isfinite(clim), w, 0.0)
            eth_tot = np.array([np.nansum(t * ww) / ww.sum() if d else np.nan for t, d in zip(tot, done)])
            eth_clim = float(np.nanmean(eth_tot[base]))
            e1, e2 = np.nanpercentile(eth_tot[base], [100 / 3, 200 / 3])
            out["seasons"][key] = {
                "tot": tot, "done": done, "clim": clim, "t1": t1, "t2": t2, "wet": wet, "cat": cat,
                "eth_tot": eth_tot, "eth_clim": eth_clim, "eth_t1": float(e1), "eth_t2": float(e2), "eth_w": ww,
            }
    return out


def _grid(a: np.ndarray, digits: int = 0) -> list[list[float | None]]:
    return [[None if not np.isfinite(v) else round(float(v), digits) for v in row] for row in a]


def _tercile(v: float, t1: float, t2: float) -> int | None:
    if not np.isfinite(v):
        return None
    return -1 if v < t1 else 1 if v > t2 else 0


def season_classes(season: str) -> dict[int, dict]:
    """{year: {enso, strength, enso_value, iod, dmi}} for one season. The IOD
    phase is None before 1982 (no DMI) or when a month is missing."""
    from app.services.ocean import enso_events, updater

    ev = enso_events.load_events() or {}
    out: dict[int, dict] = {}
    for r in ev.get("years", []):
        c = r.get(season)
        if c:
            out[r["year"]] = {"enso": c["phase"], "strength": c["strength"], "enso_value": c["value"], "iod": None, "dmi": None}
    idx = updater.load_indices() or {}
    months = idx.get("monthly", {}).get("months", [])
    dmi = idx.get("monthly", {}).get("anom", {}).get("dmi", [])
    by_month = {m: v for m, v in zip(months, dmi) if v is not None}
    for y in list(out):
        vals = [by_month.get(f"{y}-{m:02d}") for m in SEASON_MONTHS[season]]
        if all(v is not None for v in vals):
            d = round(float(np.mean(vals)), 2)
            out[y]["dmi"] = d
            out[y]["iod"] = "Positive" if d >= IOD_THRESHOLD else "Negative" if d <= -IOD_THRESHOLD else "Neutral"
    return out


def select_years(season: str, enso: str = "any", min_strength: str = "weak", iod: str = "any") -> list[int]:
    data = _data()
    s = data["seasons"][season]
    have = {int(y) for y, d in zip(data["years"], s["done"]) if d}
    classes = season_classes(season)
    rank = STRENGTH_ORDER.index(min_strength) if min_strength in STRENGTH_ORDER else 0
    out = []
    for y, c in classes.items():
        if y not in have:
            continue
        if enso != "any" and c["enso"] != enso:
            continue
        if enso in ("El Niño", "La Niña") and (c["strength"] is None or STRENGTH_ORDER.index(c["strength"]) < rank):
            continue
        if iod != "any" and c["iod"] != iod:
            continue
        out.append(y)
    return sorted(out)


def _bounds(lat: np.ndarray, lon: np.ndarray) -> list[list[float]]:
    h = 0.125
    return [[float(lat[0]) - h, float(lon[0]) - h], [float(lat[-1]) + h, float(lon[-1]) + h]]


def composite(season: str, years: list[int]) -> dict:
    data = _data()
    s = data["seasons"][season]
    yidx = {int(y): i for i, y in enumerate(data["years"])}
    years = sorted({y for y in years if y in yidx and s["done"][yidx[y]]})
    if not years:
        raise RainfallUnavailable("No seasons with CHIRPS data match this choice.")
    ii = [yidx[y] for y in years]
    tot = s["tot"][ii]
    cats = s["cat"][ii]
    wet = s["wet"]
    with np.errstate(invalid="ignore", divide="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        anom_pct = np.where(wet, (np.nanmean(tot, axis=0) / s["clim"] - 1) * 100, np.nan)
        valid = np.isfinite(cats).sum(axis=0)
        p = {k: np.where(valid > 0, (cats == v).sum(axis=0) / np.maximum(valid, 1) * 100, np.nan) for k, v in (("below", -1), ("near", 0), ("above", 1))}
    eth = s["eth_tot"][ii]
    eth_cats = [_tercile(v, s["eth_t1"], s["eth_t2"]) for v in eth]
    ww = s["eth_w"]
    lat, lon = data["lat"], data["lon"]
    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "years": years,
        "n": len(years),
        "lats": [round(float(v), 3) for v in lat],
        "lons": [round(float(v), 3) for v in lon],
        "bounds": _bounds(lat, lon),
        "anom_pct": _grid(anom_pct, 0),
        "p_below": _grid(p["below"], 0),
        "p_near": _grid(p["near"], 0),
        "p_above": _grid(p["above"], 0),
        "ethiopia": {
            "anom_pct": round(float((np.nanmean(eth) / s["eth_clim"] - 1) * 100), 1),
            "below": eth_cats.count(-1),
            "near": eth_cats.count(0),
            "above": eth_cats.count(1),
            # share of Ethiopia's wet-season area where most of these years were below / above normal
            "area_mostly_below_pct": round(float(np.nansum(np.where(p["below"] > 50, ww, 0)) / ww.sum() * 100), 0),
            "area_mostly_above_pct": round(float(np.nansum(np.where(p["above"] > 50, ww, 0)) / ww.sum() * 100), 0),
        },
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
        "min_clim_mm": MIN_CLIM_MM,
        "last_month": data["last_month"],
        "source": SOURCE,
    }


def joint(season: str) -> dict:
    """Ethiopia-average rainfall in past seasons of every ENSO phase x IOD
    phase, "any" included for the totals of each. Only seasons with a known
    IOD phase (1982 on) are counted, so the totals match across the table."""
    known = {y for y, c in season_classes(season).items() if c.get("iod")}
    rows = []
    for enso in ("any", *PHASES):
        for iod in ("any", *IOD_PHASES):
            years = [y for y in select_years(season, enso, "weak", iod) if y in known]
            row: dict = {"enso": enso, "iod": iod, "n": len(years), "years": years}
            if years:
                e = composite(season, years)["ethiopia"]
                row.update({k: e[k] for k in ("anom_pct", "below", "near", "above")})
            rows.append(row)
    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "rows": rows,
        "iod_threshold": IOD_THRESHOLD,
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
        "source": SOURCE,
        "method": (
            "Each past season is classed by NOAA's ONI (ENSO) and by its mean DMI (IOD: positive ≥ +0.4 °C, negative ≤ −0.4 °C, "
            "ERSSTv5, 1982 on). Rainfall: the Ethiopia average of the season, as a % change from the 1991–2020 normal and its "
            "tercile (below / near / above normal)."
        ),
    }


def _nearest(arr: np.ndarray, v: float) -> int:
    return int(np.argmin(np.abs(arr - v)))


def history(season: str, lat: float | None = None, lon: float | None = None) -> dict:
    """Every year's seasonal rainfall at a location (mean of the 3x3 cells,
    ~0.75 degree, around it) or, without lat/lon, the Ethiopia average."""
    data = _data()
    s = data["seasons"][season]
    if lat is None or lon is None:
        series, clim, t1, t2 = s["eth_tot"], s["eth_clim"], s["eth_t1"], s["eth_t2"]
        where = {"kind": "ethiopia", "label": "Ethiopia average"}
    else:
        la, lo = data["lat"], data["lon"]
        if not (la[0] - 0.125 <= lat <= la[-1] + 0.125 and lo[0] - 0.125 <= lon <= lo[-1] + 0.125):
            raise RainfallUnavailable("That point is outside the rainfall grid (33–48.5° E, 3–15.5° N).")
        i, j = _nearest(la, lat), _nearest(lo, lon)
        sl = (slice(max(i - 1, 0), i + 2), slice(max(j - 1, 0), j + 2))
        box_clim = s["clim"][sl]
        if not np.isfinite(box_clim).any() or np.nanmean(box_clim) < MIN_CLIM_MM:
            raise RainfallUnavailable("This is the dry season there (normal rainfall under 50 mm), so it is left out.")
        with np.errstate(invalid="ignore"), warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            series = np.array([np.nanmean(t[sl]) if d else np.nan for t, d in zip(s["tot"], s["done"])])
        base = (data["years"] >= BASE_YEARS[0]) & (data["years"] <= BASE_YEARS[1])
        clim = float(np.nanmean(series[base]))
        t1, t2 = (float(x) for x in np.nanpercentile(series[base], [100 / 3, 200 / 3]))
        where = {"kind": "point", "label": f"{abs(la[i]):.2f}° {'N' if la[i] >= 0 else 'S'}, {lo[j]:.2f}° E", "lat": float(la[i]), "lon": float(lo[j])}
    classes = season_classes(season)
    rows = []
    for y, v, d in zip(data["years"], series, s["done"]):
        if not d or not np.isfinite(v):
            continue
        c = classes.get(int(y), {})
        rows.append({
            "year": int(y),
            "total": round(float(v), 0),
            "anom_pct": round(float((v / clim - 1) * 100), 1),
            "tercile": _tercile(v, t1, t2),
            "enso": c.get("enso"),
            "strength": c.get("strength"),
            "enso_value": c.get("enso_value"),
            "iod": c.get("iod"),
            "dmi": c.get("dmi"),
        })
    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "where": where,
        "normal_mm": round(clim, 0),
        "below_pct": round((t1 / clim - 1) * 100, 1),
        "above_pct": round((t2 / clim - 1) * 100, 1),
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
        "rows": rows,
        "source": SOURCE,
    }


def _season_after(month: int) -> list[tuple[str, int]]:
    """The next two seasons that start after calendar `month`, as
    (season, year offset): Oct -> Belg and Kiremt of the next year."""
    starts = sorted((m[0], k) for k, m in SEASON_MONTHS.items())
    seq = [(k, 0) for st, k in starts if st > month] + [(k, 1) for st, k in starts]
    return seq[:2]


def analogs(window: int = 6, k: int = 5) -> dict:
    """Past years whose ONI over the same `window` calendar months best
    matches the latest `window` months (root-mean-square difference), and the
    ENSO phase and Ethiopia-average rainfall of their next two seasons."""
    from app.services.ocean import enso_events

    ev = enso_events.load_events() or {}
    ser = ev.get("oni_series")
    if not ser:
        raise RainfallUnavailable("The ONI series isn't available yet.")
    vals = np.array([np.nan if v is None else v for v in ser["values"]], dtype="float64")
    y0, m0 = (int(x) for x in ser["start"].split("-"))
    last = int(np.max(np.nonzero(np.isfinite(vals))))
    cur = vals[last - window + 1:last + 1]
    end_year = y0 + (m0 - 1 + last) // 12
    end_month = (m0 - 1 + last) % 12 + 1
    data = _data()
    upcoming = _season_after(end_month)
    eth = {s: dict(zip((int(y) for y in data["years"]), data["seasons"][s]["eth_tot"])) for s in SEASON_MONTHS}
    classes = {s: season_classes(s) for s, _ in upcoming}
    cands = []
    for back in range(1, (last - window + 1) // 12 + 1):
        j = last - 12 * back
        seg = vals[j - window + 1:j + 1]
        if seg.size != window or not np.isfinite(seg).all():
            continue
        rmse = float(np.sqrt(np.mean((seg - cur) ** 2)))
        y = end_year - back
        nxt = []
        for s, off in upcoming:
            yy = y + off
            sd = data["seasons"][s]
            v = eth[s].get(yy, np.nan)
            c = classes[s].get(yy, {})
            nxt.append({
                "season": s, "year": yy,
                "enso": c.get("enso"), "strength": c.get("strength"), "iod": c.get("iod"),
                "eth_anom_pct": None if not np.isfinite(v) else round(float((v / sd["eth_clim"] - 1) * 100), 1),
                "eth_tercile": _tercile(v, sd["eth_t1"], sd["eth_t2"]),
            })
        cands.append({"year": y, "rmse": round(rmse, 2), "oni": [round(float(x), 1) for x in seg], "next": nxt})
    cands.sort(key=lambda c: c["rmse"])
    months = [((end_month - window + i) % 12) + 1 for i in range(window)]
    return {
        "window": window,
        "end": f"{end_year}-{end_month:02d}",
        "months": months,
        "current": {"year": end_year, "oni": [round(float(x), 1) for x in cur]},
        "upcoming": [{"season": s, "season_label": SEASON_LABELS[s], "year": end_year + off} for s, off in upcoming],
        "analogs": cands[:k],
        "method": "Root-mean-square difference between this year's ONI over the last months and the same calendar months of every past year (NOAA ONI, 1950 on).",
        "source": SOURCE,
    }
