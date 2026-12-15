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

Fetch cost is set by NOAA PSL's OPeNDAP server: ~0.8 s per request plus
only ~100-200 kB/s of uncompressed float32 (it ignores Accept-Encoding, and
parallel requests just share the same throughput). So each field is read for
its own domain only, at the resolution it is displayed at: every other
0.25-degree point (0.5 degree) for the Pacific and Indian Ocean, every fourth
(1 degree) for the whole tropical belt. That is 47% / 25% / 25% of the bytes
of reading the full 30S-30N belt at 0.5 degree for every map. Niño / IOD box
means are computed on the same sampled field, so they can differ by a few
hundredths from full-resolution values and, being OISST, by a few tenths
from the CPC/ERSSTv5 monthly numbers in the index table.

Completed periods never change, so they are cached on disk for good
(OCEAN_DATA_DIR/sst_maps, oldest evicted beyond CACHE_MAX_ENTRIES); a partial
period is re-fetched once its cache entry is PARTIAL_TTL_S old.
"""
from __future__ import annotations

import calendar
import gzip
import json
import logging
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd
import xarray as xr

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import OCEAN_DATA_DIR
from app.services.ocean.indices import INDEX_KEYS, OCEAN_BOXES, box_mean, round_or_none
from app.services.ocean.sources import _retry

logger = logging.getLogger(__name__)

DAP_BASE = "https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/"
DAILY_URL = DAP_BASE + "sst.day.mean.{year}.nc"
DAILY_LTM_URL = DAP_BASE + "sst.day.mean.ltm.1991-2020.nc"
MONTHLY_URL = DAP_BASE + "sst.mon.mean.nc"
MONTHLY_LTM_URL = DAP_BASE + "sst.mon.ltm.1991-2020.nc"
SOURCE = "NOAA OISST v2.1 (0.25°, sampled every 0.5°, or 1° for the tropical belt); anomaly vs OISST 1991–2020 climatology"

FIRST_DAY = date(1981, 9, 1)
WEEK_DAYS = 7
CACHE_DIR = OCEAN_DATA_DIR / "sst_maps"
CACHE_MAX_ENTRIES = 150
PARTIAL_TTL_S = 3 * 3600
META_TTL_S = 3600
# Strong-El Niño analogues offered for comparison by default.
COMPARE_YEARS = (1997, 2015)

DOMAINS: dict[str, dict] = {
    # stride: every n-th 0.25-degree grid point is read (2 -> 0.5 deg, 4 -> 1 deg).
    "pacific": {"label": "Tropical Pacific", "lat": (-30.0, 30.0), "lon": (120.0, 290.0), "stride": 2,
                "boxes": ["nino12", "nino3", "nino34", "nino4"]},
    "indian": {"label": "Indian Ocean", "lat": (-30.0, 30.0), "lon": (30.0, 120.0), "stride": 2,
               "boxes": ["iod_west", "iod_east"]},
    "tropics": {"label": "Tropical belt, all longitudes", "lat": (-30.0, 30.0), "lon": (0.0, 360.0), "stride": 4,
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


def _domain_isel(da: xr.DataArray, domain: str) -> xr.DataArray:
    """`da` (ascending lat, 0..360 lon) cut to `domain` at its stride -- a
    single contiguous, strided OPeNDAP slice."""
    d = DOMAINS[domain]
    lat, lon = da["lat"].values, da["lon"].values
    i0, i1 = (int(np.searchsorted(lat, v, side=sd)) for v, sd in ((d["lat"][0], "left"), (d["lat"][1], "right")))
    j0, j1 = (int(np.searchsorted(lon, v, side=sd)) for v, sd in ((d["lon"][0], "left"), (d["lon"][1], "right")))
    return da.isel(lat=slice(i0, i1, d["stride"]), lon=slice(j0, j1, d["stride"]))


# --------------------------------------------------------------------------
# NOAA reads
# --------------------------------------------------------------------------

def _open(url: str, **kw) -> xr.Dataset:
    return _retry(lambda: xr.open_dataset(url, **kw), f"open {url.rsplit('/', 1)[-1]}", attempts=3, base_delay=2.0)


def _load(da: xr.DataArray, what: str) -> xr.DataArray:
    return _retry(lambda: da.load(), what, attempts=3, base_delay=2.0)


# Opening an OPeNDAP dataset costs 2-6 s (it pulls the full lat/lon/time
# coordinates), often more than reading the strided subset itself. Handles
# are kept and reused: a DAP handle holds only metadata, every read is its
# own HTTP request, and xarray serialises netCDF4 reads with its own lock.
# Files that grow (this year's daily file, the monthly file) are re-opened
# after DS_GROWING_TTL_S so new days/months become visible.
DS_MAX = 8
DS_GROWING_TTL_S = 3600
DS_STATIC_TTL_S = 24 * 3600
_ds_lock = threading.Lock()
_ds_cache: OrderedDict[str, tuple[xr.Dataset, float]] = OrderedDict()


def _ds_ttl(url: str) -> float:
    growing = url == MONTHLY_URL or url == DAILY_URL.format(year=datetime.now(timezone.utc).year)
    return DS_GROWING_TTL_S if growing else DS_STATIC_TTL_S


@contextmanager
def _dataset(url: str, **kw):
    """A cached open handle for `url` (never closed by the caller; dropped
    from the cache on expiry, eviction, or a read error)."""
    now = time.time()
    with _ds_lock:
        hit = _ds_cache.get(url)
        ds = hit[0] if hit and now - hit[1] < _ds_ttl(url) else None
        if ds is not None:
            _ds_cache.move_to_end(url)
    if ds is None:
        ds = _open(url, **kw)
        with _ds_lock:
            _ds_cache[url] = (ds, now)
            _ds_cache.move_to_end(url)
            while len(_ds_cache) > DS_MAX:
                # Not closed here: another thread may still be reading it.
                # xarray closes the underlying file when it is garbage collected.
                _ds_cache.popitem(last=False)
    try:
        yield ds
    except (OSError, RuntimeError):
        with _ds_lock:
            if url in _ds_cache and _ds_cache[url][0] is ds:
                del _ds_cache[url]
        raise


_CFTIME = {"decode_times": xr.coders.CFDatetimeCoder(use_cftime=True)}

_meta_lock = threading.Lock()
_meta_cache: dict = {}
_meta_refreshing = threading.Event()


def _fetch_latest() -> dict:
    today = datetime.now(timezone.utc).date()
    latest_day = None
    for year in (today.year, today.year - 1):
        try:
            with _dataset(DAILY_URL.format(year=year)) as ds:
                latest_day = pd.Timestamp(ds["time"].values[-1]).date()
                break
        except RuntimeError:
            continue
    if latest_day is None:
        raise RuntimeError("Could not reach NOAA OISST to find the latest available day.")
    with _dataset(MONTHLY_URL) as ds:
        latest_month = pd.Timestamp(ds["time"].values[-1]).date()
    value = {"latest_day": latest_day, "latest_month": latest_month}
    with _meta_lock:
        _meta_cache.update(at=time.time(), value=value)
    return value


def _refresh_latest_in_background() -> None:
    if _meta_refreshing.is_set():
        return
    _meta_refreshing.set()

    def run():
        try:
            _fetch_latest()
        except Exception as exc:  # noqa: BLE001 - keep serving the last known value
            logger.warning("Refreshing latest OISST dates failed: %s", exc)
        finally:
            _meta_refreshing.clear()

    threading.Thread(target=run, name="oisst-latest-refresh", daemon=True).start()


def _latest_from_index_cache() -> dict | None:
    """Latest OISST day from the ocean-index cache (live or committed seed):
    its provisional month-to-date value runs through the latest daily file.
    The monthly mean is assumed published for the month before that day."""
    from app.services.ocean import updater

    through = ((updater.load_indices() or {}).get("provisional") or {}).get("through")
    if not through:
        return None
    try:
        latest_day = date.fromisoformat(through)
    except ValueError:
        return None
    latest_month = (latest_day.replace(day=1) - timedelta(days=1)).replace(day=1)
    return {"latest_day": latest_day, "latest_month": latest_month}


def latest_available() -> dict:
    """{"latest_day": date, "latest_month": date (first of month)} from the
    current daily file and the monthly file. Only the very first call waits
    on NOAA: after that a value older than META_TTL_S is still returned at
    once while a background thread fetches the new one."""
    with _meta_lock:
        cached = dict(_meta_cache["value"]) if _meta_cache else None
        stale = not _meta_cache or time.time() - _meta_cache["at"] >= META_TTL_S
    if cached is None:
        guess = _latest_from_index_cache()
        if guess is None:
            return dict(_fetch_latest())
        # Cold start (every Render wake-up): answer now from the dates the
        # ocean-index cache already holds, confirm with NOAA in the background.
        with _meta_lock:
            if not _meta_cache:
                _meta_cache.update(at=0.0, value=guess)  # at=0 -> stale, so it refreshes
        _refresh_latest_in_background()
        return dict(guess)
    if stale:
        _refresh_latest_in_background()
    return cached


def _daily_mean(start: date, end: date, domain: str) -> tuple[xr.DataArray, list[date]]:
    parts: list[xr.DataArray] = []
    days: list[date] = []
    for year in range(start.year, end.year + 1):
        lo, hi = max(start, date(year, 1, 1)), min(end, date(year, 12, 31))
        with _dataset(DAILY_URL.format(year=year)) as ds:
            times = pd.DatetimeIndex(ds["time"].values)
            mask = (times >= pd.Timestamp(lo)) & (times <= pd.Timestamp(hi))
            if not mask.any():
                continue
            idx = np.nonzero(mask)[0]
            sub = _domain_isel(ds["sst"], domain).isel(time=slice(int(idx[0]), int(idx[-1]) + 1))
            parts.append(_load(sub, f"OISST daily {lo}..{hi}"))
            days.extend(t.date() for t in times[mask])
    if not parts:
        raise SstMapUnavailable(f"No OISST daily data between {start.isoformat()} and {end.isoformat()}.")
    return xr.concat(parts, "time").mean("time"), days


# Daily climatology cached per calendar day: the "same" week in different
# years covers slightly different calendar days (weeks run Sunday-Saturday),
# so a whole-window cache missed on every comparison year. Keyed by
# (domain, day); <= ~160 kB per entry.
LTM_DAYS_MAX = 96
_ltm_lock = threading.Lock()
_ltm_days: OrderedDict[tuple[str, int], np.ndarray] = OrderedDict()


def _daily_ltm_mean(days: list[date], domain: str) -> np.ndarray:
    keys = [(domain, ltm_day_index(d)) for d in days]
    with _ltm_lock:
        missing = sorted({k[1] for k in keys if k not in _ltm_days})
    if missing:
        fetched: dict[tuple[str, int], np.ndarray] = {}
        with _dataset(DAILY_LTM_URL, **_CFTIME) as ltm:
            band = _domain_isel(ltm["sst"], domain)
            for a, b in contiguous_runs(missing):
                chunk = _load(band.isel(time=slice(a, b)), "OISST daily climatology").values.astype("float32")
                for k in range(a, b):
                    fetched[(domain, k)] = chunk[k - a]
        with _ltm_lock:
            _ltm_days.update(fetched)
            while len(_ltm_days) > max(LTM_DAYS_MAX, len(set(keys))):
                _ltm_days.popitem(last=False)
    with _ltm_lock:
        for k in keys:
            _ltm_days.move_to_end(k)
        # A leap week has Feb 28 twice (Feb 29 uses its climatology): weight
        # it like any other day, matching the daily data it is subtracted from.
        return np.mean([_ltm_days[k] for k in keys], axis=0).astype("float32")


# Monthly climatology per (domain, calendar month): every comparison year of
# a month shares it, so only the first one reads it from NOAA.
_mon_clim_lock = threading.Lock()
_mon_clim: dict[tuple[str, int], np.ndarray] = {}


def _monthly(start: date, domain: str) -> tuple[xr.DataArray, np.ndarray]:
    with _dataset(MONTHLY_URL) as ds:
        times = pd.DatetimeIndex(ds["time"].values)
        hit = np.nonzero(times == pd.Timestamp(start))[0]
        if not hit.size:
            raise SstMapUnavailable(f"OISST has no monthly mean for {start:%B %Y} yet.")
        sst = _load(_domain_isel(ds["sst"], domain).isel(time=int(hit[0])), f"OISST monthly {start:%Y-%m}")
    key = (domain, start.month)
    with _mon_clim_lock:
        clim = _mon_clim.get(key)
    if clim is None:
        with _dataset(MONTHLY_LTM_URL, **_CFTIME) as ltm:
            clim = _load(_domain_isel(ltm["sst"], domain).isel(time=start.month - 1), "OISST monthly climatology").values
        with _mon_clim_lock:
            _mon_clim[key] = clim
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


def _box_means(sst: xr.DataArray, anom: xr.DataArray, domain: str) -> dict:
    """Means over the boxes that lie inside `domain` (+ DMI when both IOD
    boxes do)."""
    out: dict[str, dict] = {}
    for k in DOMAINS[domain]["boxes"]:
        box = OCEAN_BOXES[k]
        out[k] = {"sst": round_or_none(float(box_mean(sst, box))), "anom": round_or_none(float(box_mean(anom, box)))}
    if "iod_west" in out and "iod_east" in out:
        w, e = out["iod_west"]["anom"], out["iod_east"]["anom"]
        out["dmi"] = {"sst": None, "anom": round_or_none(w - e) if w is not None and e is not None else None}
    return {k: out[k] for k in INDEX_KEYS if k in out}


def _build(res: str, start: date, end: date, expected: int, domain: str) -> dict:
    if res == "month" and end.day == expected:
        try:
            sst, clim = _monthly(start, domain)
            days = [start + timedelta(days=i) for i in range(expected)]
        except SstMapUnavailable:
            # Month is over but NOAA hasn't published its monthly mean yet.
            sst, days = _daily_mean(start, end, domain)
            clim = _daily_ltm_mean(days, domain)
    else:
        sst, days = _daily_mean(start, end, domain)
        clim = _daily_ltm_mean(days, domain)
    anom = sst - clim
    return {
        "res": res,
        "start": start.isoformat(),
        "end": days[-1].isoformat(),
        "label_date": (start + timedelta(days=3)).isoformat() if res == "week" else start.isoformat(),
        "days": len(days),
        "expected_days": expected,
        "partial": len(days) < expected,
        "domain": domain,
        "box_means": _box_means(sst, anom, domain),
        "source": SOURCE,
        "created": time.time(),
        "lat": sst["lat"].values.astype("float32"),
        "lon": sst["lon"].values.astype("float32"),
        "sst": sst.values.astype("float32"),
        "anom": anom.values.astype("float32"),
    }


def get_field(res: str, start: date, latest_day: date | None = None, domain: str = "pacific") -> dict:
    """One period's field over `domain` (cached). Raises SstMapUnavailable
    for a period with no data, RuntimeError if NOAA can't be reached."""
    if res not in ("week", "month"):
        raise ValueError("res must be 'week' or 'month'")
    latest_day = latest_day or latest_available()["latest_day"]
    start, end, expected = period_window(res, start, latest_day)
    key = f"{res}_{start.isoformat()}_{domain}"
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
            field = _build(res, start, end, expected, domain)
            logger.info("Built OISST %s %s map for %s in %.1f s", domain, res, start, time.time() - t0)
        _write_cache(key, field)
        return field


def _grid_list(a: np.ndarray) -> list[list[float | None]]:
    r = np.round(a.astype("float64"), 1)
    return [[None if not np.isfinite(v) else float(v) for v in row] for row in r]


def map_payload(field: dict, domain: str) -> dict:
    lats, lons = field["lat"], field["lon"]
    half = float(np.median(np.diff(lats))) / 2 if lats.size > 1 else 0.25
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
        "sst": _grid_list(field["sst"]),
        "anom": _grid_list(field["anom"]),
        "box_means": field["box_means"],
        "unit": "°C",
        "source": field["source"],
    }


# Ready-to-send responses: gzip-compressed JSON, built once per period and
# domain. Building one costs ~0.25 s of CPU (grid -> JSON -> gzip), which on
# Render's fractional free-tier CPU became ~1-2 s per request, paid again on
# every view and queued behind the page's other two maps. ~50 kB each.
PAYLOAD_MEM_MAX = 300
_payload_lock = threading.Lock()
_payload_cache: OrderedDict[str, dict] = OrderedDict()


def _payload_fresh(entry: dict, end: date) -> bool:
    if not entry["partial"]:
        return True
    return time.time() - entry["created"] < PARTIAL_TTL_S and entry["end"] >= end.isoformat()


def map_response(res: str, start: date, domain: str) -> dict:
    """{"body": gzipped JSON of map_payload(), "etag", "partial"} for the week
    or month containing `start`. Raises like get_field()."""
    latest_day = latest_available()["latest_day"]
    period_start, end, _ = period_window(res, start, latest_day)
    key = f"{res}_{period_start.isoformat()}_{domain}"
    with _payload_lock:
        hit = _payload_cache.get(key)
        if hit is not None and _payload_fresh(hit, end):
            _payload_cache.move_to_end(key)
            return hit
    field = get_field(res, start, latest_day, domain)
    raw = json.dumps(map_payload(field, domain), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    entry = {
        "body": gzip.compress(raw, compresslevel=9),
        "etag": f'"{key}-{int(field["created"])}"',
        "partial": field["partial"],
        "end": field["end"],
        "created": field["created"],
    }
    with _payload_lock:
        _payload_cache[key] = entry
        _payload_cache.move_to_end(key)
        while len(_payload_cache) > PAYLOAD_MEM_MAX:
            _payload_cache.popitem(last=False)
    return entry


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
                # Also builds the ready-to-send default-region response.
                map_response(res, same_day_in_year(d, year), "pacific")
            except Exception as exc:  # noqa: BLE001 - best effort
                logger.warning("SST map prewarm %s %s failed: %s", res, year, exc)
