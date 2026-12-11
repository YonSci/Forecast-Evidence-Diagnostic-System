"""Weekly / monthly SST and SST-anomaly maps from NOAA OISST v2.1, for any
period since September 1981 -- the map layer on the Oceanic Drivers page.

* Monthly: OISST's own monthly mean file (one time step), anomaly against its
  1991-2020 monthly climatology. The current month, before NOAA publishes
  its monthly mean, is built month-to-date from the daily files and flagged
  partial.
* Weekly: NOAA CPC's convention -- a Sunday-Saturday week named after its
  centre Wednesday ("week of Dec 2"). Mean of its daily fields (fewer if the
  week isn't over yet -> partial), anomaly against the mean of OISST's
  1991-2020 daily climatology over the SAME calendar days. Checked against
  NOAA's published week-of-early-December Niño values for 2026, 1997 and
  2015: agreement within ~0.1 °C.

Fields are read over OPeNDAP for the 30S-30N band at every other 0.25-degree
grid point (0.5-degree sampling): a full-resolution week is ~10 MB and ~20 s
to fetch, the strided one ~2.5 MB and ~6 s, and the maps display at 0.5
degree anyway. Niño / IOD box means are computed on that same sampled field,
so they can differ by a few hundredths from full-resolution values and, being
OISST, by a few tenths from the CPC/ERSSTv5 monthly numbers in the index table.

Completed periods never change, so they are cached on disk for good
(OCEAN_DATA_DIR/sst_maps, oldest evicted beyond CACHE_MAX_ENTRIES); a partial
period is re-fetched once its cache entry is PARTIAL_TTL_S old.
"""
from __future__ import annotations

import calendar
import json
import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd
import xarray as xr

from app.config import OCEAN_DATA_DIR
from app.services.ocean.indices import INDEX_KEYS, OCEAN_BOXES, box_mean, round_or_none
from app.services.ocean.sources import _retry

logger = logging.getLogger(__name__)

DAP_BASE = "https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/"
DAILY_URL = DAP_BASE + "sst.day.mean.{year}.nc"
DAILY_LTM_URL = DAP_BASE + "sst.day.mean.ltm.1991-2020.nc"
MONTHLY_URL = DAP_BASE + "sst.mon.mean.nc"
MONTHLY_LTM_URL = DAP_BASE + "sst.mon.ltm.1991-2020.nc"
SOURCE = "NOAA OISST v2.1 (0.25°, sampled every 0.5°); anomaly vs OISST 1991–2020 climatology"

FIRST_DAY = date(1981, 9, 1)
BAND_LAT = 30.0
STRIDE = 2
WEEK_DAYS = 7
CACHE_DIR = OCEAN_DATA_DIR / "sst_maps"
CACHE_MAX_ENTRIES = 150
PARTIAL_TTL_S = 3 * 3600
META_TTL_S = 3600
# Strong-El Niño analogues offered for comparison by default.
COMPARE_YEARS = (1997, 2015)

DOMAINS: dict[str, dict] = {
    "pacific": {"label": "Tropical Pacific", "lat": (-30.0, 30.0), "lon": (120.0, 290.0), "thin": 1,
                "boxes": ["nino12", "nino3", "nino34", "nino4"]},
    "indian": {"label": "Indian Ocean", "lat": (-30.0, 30.0), "lon": (30.0, 120.0), "thin": 1,
               "boxes": ["iod_west", "iod_east"]},
    "tropics": {"label": "Tropical belt, all longitudes", "lat": (-30.0, 30.0), "lon": (0.0, 360.0), "thin": 2,
                "boxes": ["nino12", "nino3", "nino34", "nino4", "iod_west", "iod_east"]},
}


class SstMapUnavailable(Exception):
    """The requested period has no OISST data (too early, or not yet observed)."""


# --------------------------------------------------------------------------
# Pure helpers (unit-tested)
# --------------------------------------------------------------------------

def ltm_day_index(d: date) -> int:
    """Index into OISST's 365-day daily climatology (a no-leap year); Feb 29
    uses Feb 28's climatology."""
    day = 28 if (d.month == 2 and d.day == 29) else d.day
    return date(2001, d.month, day).timetuple().tm_yday - 1


def contiguous_runs(idx: list[int]) -> list[tuple[int, int]]:
    """[(start, stop_exclusive)] runs of consecutive integers, so a window that
    wraps Dec 31 -> Jan 1 becomes two OPeNDAP slices instead of a fancy index."""
    runs: list[tuple[int, int]] = []
    for i in idx:
        if runs and runs[-1][1] == i:
            runs[-1] = (runs[-1][0], i + 1)
        else:
            runs.append((i, i + 1))
    return runs


def same_day_in_year(d: date, year: int) -> date:
    """`d`'s month/day in `year` (Feb 29 -> Feb 28 in a non-leap year)."""
    if d.month == 2 and d.day == 29 and not calendar.isleap(year):
        return date(year, 2, 28)
    return date(year, d.month, d.day)


def week_start(d: date) -> date:
    """The Sunday that starts the Sunday-Saturday week containing `d`."""
    return d - timedelta(days=(d.weekday() + 1) % 7)


def period_window(res: str, start: date, latest_day: date) -> tuple[date, date, int]:
    """(start, last day actually requested, expected day count) for the week
    or month containing `start`, clipped to the latest observed day."""
    if res == "week":
        start = week_start(start)
        end = start + timedelta(days=WEEK_DAYS - 1)
        expected = WEEK_DAYS
    else:
        start = start.replace(day=1)
        expected = calendar.monthrange(start.year, start.month)[1]
        end = start.replace(day=expected)
    if start < FIRST_DAY:
        raise SstMapUnavailable(f"OISST v2.1 starts on {FIRST_DAY.isoformat()}.")
    if start > latest_day:
        raise SstMapUnavailable(f"No OISST data yet for {start.isoformat()} (latest day is {latest_day.isoformat()}).")
    return start, min(end, latest_day), expected


def _band_isel(da: xr.DataArray) -> xr.DataArray:
    lat = da["lat"].values
    lo = int(np.searchsorted(lat, -BAND_LAT, side="left"))
    hi = int(np.searchsorted(lat, BAND_LAT, side="right"))
    return da.isel(lat=slice(lo, hi, STRIDE), lon=slice(0, None, STRIDE))


# --------------------------------------------------------------------------
# NOAA reads
# --------------------------------------------------------------------------

def _open(url: str, **kw) -> xr.Dataset:
    return _retry(lambda: xr.open_dataset(url, **kw), f"open {url.rsplit('/', 1)[-1]}", attempts=3, base_delay=2.0)


def _load(da: xr.DataArray, what: str) -> xr.DataArray:
    return _retry(lambda: da.load(), what, attempts=3, base_delay=2.0)


_meta_lock = threading.Lock()
_meta_cache: dict = {}


def latest_available() -> dict:
    """{"latest_day": date, "latest_month": date (first of month)} from the
    current daily file and the monthly file; cached for META_TTL_S."""
    with _meta_lock:
        if _meta_cache and time.time() - _meta_cache["at"] < META_TTL_S:
            return dict(_meta_cache["value"])
    today = datetime.now(timezone.utc).date()
    latest_day = None
    for year in (today.year, today.year - 1):
        try:
            with _open(DAILY_URL.format(year=year)) as ds:
                latest_day = pd.Timestamp(ds["time"].values[-1]).date()
                break
        except RuntimeError:
            continue
    if latest_day is None:
        raise RuntimeError("Could not reach NOAA OISST to find the latest available day.")
    with _open(MONTHLY_URL) as ds:
        latest_month = pd.Timestamp(ds["time"].values[-1]).date()
    value = {"latest_day": latest_day, "latest_month": latest_month}
    with _meta_lock:
        _meta_cache.update(at=time.time(), value=value)
    return dict(value)


def _daily_mean(start: date, end: date) -> tuple[xr.DataArray, list[date]]:
    parts: list[xr.DataArray] = []
    days: list[date] = []
    for year in range(start.year, end.year + 1):
        lo, hi = max(start, date(year, 1, 1)), min(end, date(year, 12, 31))
        with _open(DAILY_URL.format(year=year)) as ds:
            times = pd.DatetimeIndex(ds["time"].values)
            mask = (times >= pd.Timestamp(lo)) & (times <= pd.Timestamp(hi))
            if not mask.any():
                continue
            idx = np.nonzero(mask)[0]
            sub = _band_isel(ds["sst"]).isel(time=slice(int(idx[0]), int(idx[-1]) + 1))
            parts.append(_load(sub, f"OISST daily {lo}..{hi}"))
            days.extend(t.date() for t in times[mask])
    if not parts:
        raise SstMapUnavailable(f"No OISST daily data between {start.isoformat()} and {end.isoformat()}.")
    return xr.concat(parts, "time").mean("time"), days


_ltm_lock = threading.Lock()
_ltm_cache: dict[tuple[int, ...], np.ndarray] = {}


def _daily_ltm_mean(days: list[date]) -> np.ndarray:
    key = tuple(ltm_day_index(d) for d in days)
    with _ltm_lock:
        if key in _ltm_cache:
            return _ltm_cache[key]
    total, n = None, 0
    with _open(DAILY_LTM_URL, decode_times=xr.coders.CFDatetimeCoder(use_cftime=True)) as ltm:
        band = _band_isel(ltm["sst"])
        for a, b in contiguous_runs(sorted(key)):
            chunk = _load(band.isel(time=slice(a, b)), "OISST daily climatology").values
            total = chunk.sum(axis=0) if total is None else total + chunk.sum(axis=0)
            n += b - a
    # The days are a set of calendar days, so duplicates can't occur except
    # Feb 28/29 in a leap week -- weight those like any other day.
    mean = (total / n).astype("float32")
    with _ltm_lock:
        if len(_ltm_cache) > 48:
            _ltm_cache.pop(next(iter(_ltm_cache)))
        _ltm_cache[key] = mean
    return mean


def _monthly(start: date) -> tuple[xr.DataArray, np.ndarray]:
    with _open(MONTHLY_URL) as ds:
        times = pd.DatetimeIndex(ds["time"].values)
        hit = np.nonzero(times == pd.Timestamp(start))[0]
        if not hit.size:
            raise SstMapUnavailable(f"OISST has no monthly mean for {start:%B %Y} yet.")
        sst = _load(_band_isel(ds["sst"]).isel(time=int(hit[0])), f"OISST monthly {start:%Y-%m}")
    with _open(MONTHLY_LTM_URL, decode_times=xr.coders.CFDatetimeCoder(use_cftime=True)) as ltm:
        clim = _load(_band_isel(ltm["sst"]).isel(time=start.month - 1), "OISST monthly climatology").values
    return sst, clim


# --------------------------------------------------------------------------
# Field building + disk cache
# --------------------------------------------------------------------------

_fetch_sem = threading.BoundedSemaphore(2)  # at most two concurrent NOAA pulls
_key_locks: dict[str, threading.Lock] = {}
_key_guard = threading.Lock()


def _cache_paths(key: str):
    return CACHE_DIR / f"{key}.npz", CACHE_DIR / f"{key}.json"


def _read_cache(key: str) -> dict | None:
    npz, meta_path = _cache_paths(key)
    if not (npz.exists() and meta_path.exists()):
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if meta.get("partial") and time.time() - meta.get("created", 0) > PARTIAL_TTL_S:
            return None
        with np.load(npz) as z:
            arrays = {k: z[k] for k in ("lat", "lon", "sst", "anom")}
    except (OSError, ValueError, KeyError, json.JSONDecodeError):
        return None
    return {**meta, **arrays}


def _write_cache(key: str, field: dict) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    npz, meta_path = _cache_paths(key)
    tmp = npz.with_name(npz.stem + ".tmp.npz")
    np.savez_compressed(tmp, **{k: field[k] for k in ("lat", "lon", "sst", "anom")})
    tmp.replace(npz)
    meta = {k: v for k, v in field.items() if k not in ("lat", "lon", "sst", "anom")}
    meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    entries = sorted(CACHE_DIR.glob("*.npz"), key=lambda p: p.stat().st_mtime)
    for old in entries[: max(0, len(entries) - CACHE_MAX_ENTRIES)]:
        old.unlink(missing_ok=True)
        old.with_suffix(".json").unlink(missing_ok=True)


def _box_means(sst: xr.DataArray, anom: xr.DataArray) -> dict:
    out: dict[str, dict] = {}
    for k, box in OCEAN_BOXES.items():
        out[k] = {"sst": round_or_none(float(box_mean(sst, box))), "anom": round_or_none(float(box_mean(anom, box)))}
    w, e = out["iod_west"]["anom"], out["iod_east"]["anom"]
    out["dmi"] = {"sst": None, "anom": round_or_none(w - e) if w is not None and e is not None else None}
    return {k: out[k] for k in INDEX_KEYS}


def _build(res: str, start: date, end: date, expected: int) -> dict:
    if res == "month" and end.day == expected:
        try:
            sst, clim = _monthly(start)
            days = [start + timedelta(days=i) for i in range(expected)]
        except SstMapUnavailable:
            # Month is over but NOAA hasn't published its monthly mean yet.
            sst, days = _daily_mean(start, end)
            clim = _daily_ltm_mean(days)
    else:
        sst, days = _daily_mean(start, end)
        clim = _daily_ltm_mean(days)
    anom = sst - clim
    return {
        "res": res,
        "start": start.isoformat(),
        "end": days[-1].isoformat(),
        "label_date": (start + timedelta(days=3)).isoformat() if res == "week" else start.isoformat(),
        "days": len(days),
        "expected_days": expected,
        "partial": len(days) < expected,
        "box_means": _box_means(sst, anom),
        "source": SOURCE,
        "created": time.time(),
        "lat": sst["lat"].values.astype("float32"),
        "lon": sst["lon"].values.astype("float32"),
        "sst": sst.values.astype("float32"),
        "anom": anom.values.astype("float32"),
    }


def get_field(res: str, start: date, latest_day: date | None = None) -> dict:
    """The full 30S-30N field for one period (cached). Raises
    SstMapUnavailable for a period with no data, RuntimeError if NOAA can't
    be reached."""
    if res not in ("week", "month"):
        raise ValueError("res must be 'week' or 'month'")
    latest_day = latest_day or latest_available()["latest_day"]
    start, end, expected = period_window(res, start, latest_day)
    key = f"{res}_{start.isoformat()}"
    cached = _read_cache(key)
    if cached is not None and (cached["partial"] is False or cached["end"] >= end.isoformat()):
        return cached
    with _key_guard:
        lock = _key_locks.setdefault(key, threading.Lock())
    with lock:  # a second request for the same period waits for the first
        cached = _read_cache(key)
        if cached is not None and (cached["partial"] is False or cached["end"] >= end.isoformat()):
            return cached
        with _fetch_sem:
            t0 = time.time()
            field = _build(res, start, end, expected)
            logger.info("Built OISST %s map for %s in %.1f s", res, start, time.time() - t0)
        _write_cache(key, field)
        return field


def _grid_list(a: np.ndarray) -> list[list[float | None]]:
    r = np.round(a.astype("float64"), 1)
    return [[None if not np.isfinite(v) else float(v) for v in row] for row in r]


def map_payload(field: dict, domain: str) -> dict:
    d = DOMAINS[domain]
    lat, lon = field["lat"], field["lon"]
    li = np.nonzero((lat >= d["lat"][0]) & (lat <= d["lat"][1]))[0][:: d["thin"]]
    lj = np.nonzero((lon >= d["lon"][0]) & (lon <= d["lon"][1]))[0][:: d["thin"]]
    lats, lons = lat[li], lon[lj]
    half = float(np.median(np.diff(lats))) / 2 if lats.size > 1 else 0.25
    ix = np.ix_(li, lj)
    return {
        "res": field["res"],
        "start": field["start"],
        "end": field["end"],
        "label_date": field.get("label_date", field["start"]),
        "days": field["days"],
        "expected_days": field["expected_days"],
        "partial": field["partial"],
        "domain": domain,
        "bounds": [[float(lats[0]) - half, float(lons[0]) - half], [float(lats[-1]) + half, float(lons[-1]) + half]],
        "lats": [round(float(v), 3) for v in lats],
        "lons": [round(float(v), 3) for v in lons],
        "sst": _grid_list(field["sst"][ix]),
        "anom": _grid_list(field["anom"][ix]),
        "box_means": {k: v for k, v in field["box_means"].items() if k in d["boxes"] or (k == "dmi" and "iod_west" in d["boxes"])},
        "unit": "°C",
        "source": field["source"],
    }


def periods_payload() -> dict:
    meta = latest_available()
    latest_day, latest_month = meta["latest_day"], meta["latest_month"]
    return {
        "first_day": FIRST_DAY.isoformat(),
        "latest_day": latest_day.isoformat(),
        "latest_month": latest_month.strftime("%Y-%m"),
        # Default week: the latest complete Sunday-Saturday week, named (and
        # requested) by its centre Wednesday.
        "default_week": (_latest_complete_week(latest_day) + timedelta(days=3)).isoformat(),
        "compare_years": list(COMPARE_YEARS),
        "domains": [{"key": k, "label": v["label"]} for k, v in DOMAINS.items()],
    }


def _latest_complete_week(latest_day: date) -> date:
    start = week_start(latest_day)
    return start if start + timedelta(days=WEEK_DAYS - 1) <= latest_day else start - timedelta(days=WEEK_DAYS)


def prewarm() -> None:
    """Fill the cache for the page's default view (latest week and latest
    month, this year plus COMPARE_YEARS), so the first visitor after a
    restart doesn't wait on NOAA. Called from the background scheduler."""
    try:
        meta = latest_available()
    except RuntimeError as exc:
        logger.warning("SST map prewarm skipped: %s", exc)
        return
    latest_day = meta["latest_day"]
    week = _latest_complete_week(latest_day) + timedelta(days=3)
    month = meta["latest_month"]
    for res, d in (("week", week), ("month", month)):
        for year in (d.year, *COMPARE_YEARS):
            try:
                get_field(res, same_day_in_year(d, year), latest_day)
            except Exception as exc:  # noqa: BLE001 - best effort
                logger.warning("SST map prewarm %s %s failed: %s", res, year, exc)
