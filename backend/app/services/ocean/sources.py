"""NOAA source fetchers for the observed ocean-driver monitor.

Three public, no-authentication NOAA sources:

* CPC monthly Nino indices (ERSSTv5, 1991-2020 base) -- the official
  numbers forecasters quote. Plain text, ~40 kB.
  https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices
* NOAA ERSSTv5 monthly SST grid (NOAA PSL THREDDS) -- used to compute IOD
  West / IOD East / DMI (PSL's own HadISST-based DMI series lags by ~6
  months, too stale for monitoring), and as a fallback for the Nino boxes if
  CPC is unreachable. Subset over OPeNDAP (~5 MB); if OPeNDAP keeps failing
  (PSL's DAP endpoint is intermittently flaky) the full ~165 MB file is
  downloaded once and re-used until its Last-Modified changes.
* NOAA OISST v2.1 daily SST (NOAA PSL THREDDS) -- a provisional
  month-to-date value for the current, not-yet-released month, clearly
  flagged as such. Anomalies use OISST's own 1991-2020 daily climatology.

Network failures raise clear errors and nothing is ever substituted with
synthetic data; updater.py keeps the last good cache when a fetch fails.
"""
from __future__ import annotations

import logging
import time
import urllib.error
import urllib.request
from email.utils import parsedate_to_datetime
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import OCEAN_DATA_DIR
from app.services.ocean.indices import OCEAN_BOXES, OceanBox, box_mean

logger = logging.getLogger(__name__)

CPC_SSTOI_URL = "https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices"
ERSST_DAP_URL = "https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.ersst.v5/sst.mnmean.nc"
ERSST_FILE_URL = "https://psl.noaa.gov/thredds/fileServer/Datasets/noaa.ersst.v5/sst.mnmean.nc"
OISST_DAILY_DAP_URL = "https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/sst.day.mean.{year}.nc"
OISST_LTM_DAP_URL = "https://psl.noaa.gov/thredds/dodsC/Datasets/noaa.oisst.v2.highres/sst.day.mean.ltm.1991-2020.nc"

OCEAN_RAW_DIR = OCEAN_DATA_DIR / "raw"
USER_AGENT = "forecast-evidence-dashboard/1.0 (ocean index monitor)"

# Latitude band that contains every box (+1 grid cell of padding).
_TROPICS_LAT = (-12.0, 12.0)


def _retry(fn, what: str, attempts: int = 4, base_delay: float = 3.0):
    last: Exception | None = None
    for i in range(attempts):
        try:
            return fn()
        except (OSError, urllib.error.URLError, RuntimeError) as exc:  # pragma: no cover - network dependent
            last = exc
            logger.warning("%s failed (attempt %d/%d): %s", what, i + 1, attempts, exc)
            if i < attempts - 1:
                time.sleep(base_delay * (2**i))
    raise RuntimeError(f"{what} failed after {attempts} attempts: {last}") from last


def _request(url: str, method: str = "GET") -> urllib.request.Request:
    return urllib.request.Request(url, method=method, headers={"User-Agent": USER_AGENT})


def head_last_modified(url: str, timeout: float = 30.0) -> str | None:
    """ISO-8601 Last-Modified of `url` via a HEAD request -- a cheap way to
    learn whether a source has published new data without downloading it."""

    def _do():
        with urllib.request.urlopen(_request(url, "HEAD"), timeout=timeout) as resp:
            lm = resp.headers.get("Last-Modified")
            return parsedate_to_datetime(lm).isoformat() if lm else None

    return _retry(_do, f"HEAD {url}", attempts=3, base_delay=2.0)


def fetch_cpc_sstoi(timeout: float = 60.0) -> tuple[str, str | None]:
    """(file text, Last-Modified ISO string) for CPC's monthly Nino file."""

    def _do():
        with urllib.request.urlopen(_request(CPC_SSTOI_URL), timeout=timeout) as resp:
            lm = resp.headers.get("Last-Modified")
            text = resp.read().decode("utf-8", errors="replace")
            return text, (parsedate_to_datetime(lm).isoformat() if lm else None)

    return _retry(_do, "CPC sstoi.indices download")


def _sel_band(da: xr.DataArray, lat_range: tuple[float, float]) -> xr.DataArray:
    lo, hi = lat_range
    if da["lat"].values[0] > da["lat"].values[-1]:
        return da.sel(lat=slice(hi, lo))
    return da.sel(lat=slice(lo, hi))


def _sel_box(da: xr.DataArray, box: OceanBox, pad: float) -> xr.DataArray:
    da = _sel_band(da, (box.lat_s - pad, box.lat_n + pad))
    return da.sel(lon=slice(box.lon_w - pad, box.lon_e + pad))


def _download_ersst_file(last_modified: str | None) -> Path:  # pragma: no cover - network dependent
    """Full-file fallback, cached under OCEAN_DATA_DIR/raw keyed on Last-Modified."""
    OCEAN_RAW_DIR.mkdir(parents=True, exist_ok=True)
    target = OCEAN_RAW_DIR / "ersst_v5_sst.mnmean.nc"
    stamp = OCEAN_RAW_DIR / "ersst_v5_sst.mnmean.last_modified"
    if target.exists() and stamp.exists() and last_modified and stamp.read_text().strip() == last_modified:
        return target

    def _do():
        tmp = target.with_suffix(".part")
        # 60 s without a byte is a stalled server, not a slow one (~165 MB in all).
        with urllib.request.urlopen(_request(ERSST_FILE_URL), timeout=60) as resp, tmp.open("wb") as fh:
            while chunk := resp.read(1 << 20):
                fh.write(chunk)
        tmp.replace(target)

    logger.info("Downloading full ERSSTv5 file (~165 MB) as OPeNDAP fallback ...")
    _retry(_do, "ERSSTv5 full-file download", attempts=3, base_delay=10.0)
    if last_modified:
        stamp.write_text(last_modified)
    return target


def has_interannual_signal(sst: xr.DataArray, min_std: float = 0.02) -> bool:
    """False for a degenerate SST field in which every year repeats the same
    seasonal cycle (no anomalies at all). PSL's OPeNDAP server has been seen
    to return such data for a long time range; real tropical-mean anomalies
    vary by about 0.2 degC."""
    mean = sst.mean(("lat", "lon"))
    if mean.sizes.get("time", 0) < 24:
        return True  # too short to tell
    anom = mean.groupby("time.month") - mean.groupby("time.month").mean()
    return bool(float(anom.std()) > min_std)


def fetch_ersst_tropics(start: str = "1981-01-01", last_modified: str | None = None) -> xr.DataArray:
    """ERSSTv5 monthly SST over 12S-12N, all longitudes, from `start` to the
    latest available month (time, lat, lon; lon 0..360)."""

    def _dap():
        with xr.open_dataset(ERSST_DAP_URL) as ds:
            sst = _sel_band(ds["sst"], _TROPICS_LAT).sel(time=slice(start, None)).load()
        if not has_interannual_signal(sst):
            raise RuntimeError("ERSSTv5 OPeNDAP returned a field with no year-to-year variation")
        return sst

    try:
        sst = _retry(_dap, "ERSSTv5 OPeNDAP subset", attempts=4)
    except RuntimeError:
        path = _download_ersst_file(last_modified)
        with xr.open_dataset(path) as ds:
            sst = _sel_band(ds["sst"], _TROPICS_LAT).sel(time=slice(start, None)).load()
        if not has_interannual_signal(sst):
            raise ValueError("ERSSTv5 file has no year-to-year variation; not using it.")
    if sst.sizes.get("time", 0) == 0:
        raise ValueError(f"ERSSTv5 returned no months from {start}.")
    return sst


def fetch_oisst_month_to_date(after_month: pd.Timestamp, today: pd.Timestamp | None = None) -> dict | None:
    """Provisional box-mean anomalies from OISST v2.1 daily data for the
    first calendar month *after* `after_month` (the latest released monthly
    value) that has any daily data yet.

    Returns {"month": Timestamp, "first_day", "last_day", "days", "anom":
    {box_key: value}} or None if OISST has no data past `after_month` yet.
    Anomaly = mean over available days of (daily box mean - OISST 1991-2020
    daily climatology box mean for that calendar day).
    """
    today = today or pd.Timestamp.utcnow().tz_localize(None)
    target = (after_month + pd.offsets.MonthBegin(1)).normalize()
    if target > today:
        return None

    def _open_year(year: int):
        return xr.open_dataset(OISST_DAILY_DAP_URL.format(year=year))

    try:
        ds = _retry(lambda: _open_year(target.year), f"OISST {target.year} open", attempts=3)
    except RuntimeError:
        logger.warning("OISST daily file for %s unavailable; skipping provisional value.", target.year)
        return None

    month_end = target + pd.offsets.MonthEnd(0)
    with ds:
        times = pd.DatetimeIndex(ds["time"].values)
        mask = (times >= target) & (times <= month_end)
        if not mask.any():
            return None
        sel_times = times[mask]
        daily = {}
        for key, box in OCEAN_BOXES.items():
            sub = _sel_box(ds["sst"], box, pad=0.5).sel(time=sel_times)
            daily[key] = _retry(lambda sub=sub, box=box: box_mean(sub.load(), box).to_series(), f"OISST {key} subset")

    # Daily climatology: a 365-day no-leap year (cftime year 1). Feb 29 maps to Feb 28.
    doy_keys = [(t.month, min(t.day, 28) if t.month == 2 else t.day) for t in sel_times]
    with _retry(lambda: xr.open_dataset(OISST_LTM_DAP_URL, decode_times=xr.coders.CFDatetimeCoder(use_cftime=True)), "OISST climatology open") as ltm:
        ltm_md = [(t.month, t.day) for t in ltm["time"].values]
        idx = [ltm_md.index(k) for k in doy_keys]
        clim = {}
        for key, box in OCEAN_BOXES.items():
            sub = _sel_box(ltm["sst"], box, pad=0.5).isel(time=idx)
            clim[key] = _retry(lambda sub=sub, box=box: box_mean(sub.load(), box).to_numpy(), f"OISST climatology {key} subset")

    anom = {k: float(np.nanmean(daily[k].to_numpy() - clim[k])) for k in OCEAN_BOXES}
    anom["dmi"] = anom["iod_west"] - anom["iod_east"]
    return {
        "month": target,
        "first_day": sel_times[0],
        "last_day": sel_times[-1],
        "days": int(len(sel_times)),
        "days_in_month": int(month_end.day),
        "anom": anom,
    }
