"""Observed ocean-driver index definitions and pure computation.

Everything here is offline / network-free so it can be unit-tested: box
definitions, area-weighted box means on a regular lat/lon grid, monthly
anomalies against a fixed calendar-month baseline, CPC text-file parsing, and
ENSO / IOD state classification. Fetching lives in sources.py; orchestration
+ caching + the background scheduler in updater.py.

These are OBSERVED indices (NOAA CPC / ERSSTv5 / OISST), unlike the NMME
tmpsfc-based forecast proxies served by app/routers/oceanic.py. The boxes are
the same ones scripts/25 uses for those proxies.

Longitude convention: these boxes are defined in 0..360 because every SST
source used here (CPC, ERSSTv5, OISST v2.1) is served on a 0..360 grid and the
Nino-4 box straddles the dateline (160E-150W = 160..210). This module never
touches the project's -180..180 atmospheric grids.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd
import xarray as xr

BASELINE_START_YEAR = 1991
BASELINE_END_YEAR = 2020

# ENSO: ONI-style thresholds on the 3-month running mean of Nino-3.4 anomalies
# (NOAA CPC). IOD: +/-0.4 degC on the monthly DMI (Australian Bureau of
# Meteorology operational threshold).
ENSO_THRESHOLD = 0.5
IOD_THRESHOLD = 0.4


@dataclass(frozen=True)
class OceanBox:
    key: str
    name: str
    lat_s: float
    lat_n: float
    lon_w: float  # 0..360
    lon_e: float  # 0..360
    label: str
    basin: str  # "pacific" | "indian"


OCEAN_BOXES: dict[str, OceanBox] = {
    b.key: b
    for b in (
        OceanBox("nino12", "Niño 1+2", -10.0, 0.0, 270.0, 280.0, "0°–10°S, 90°W–80°W", "pacific"),
        OceanBox("nino3", "Niño 3", -5.0, 5.0, 210.0, 270.0, "5°N–5°S, 150°W–90°W", "pacific"),
        OceanBox("nino34", "Niño 3.4", -5.0, 5.0, 190.0, 240.0, "5°N–5°S, 170°W–120°W", "pacific"),
        OceanBox("nino4", "Niño 4", -5.0, 5.0, 160.0, 210.0, "5°N–5°S, 160°E–150°W", "pacific"),
        OceanBox("iod_west", "IOD West", -10.0, 10.0, 50.0, 70.0, "10°S–10°N, 50°E–70°E", "indian"),
        OceanBox("iod_east", "IOD East", -10.0, 0.0, 90.0, 110.0, "10°S–0°, 90°E–110°E", "indian"),
    )
}

NINO_KEYS: tuple[str, ...] = ("nino12", "nino3", "nino34", "nino4")
IOD_BOX_KEYS: tuple[str, ...] = ("iod_west", "iod_east")
# Display order for every index the system reports (DMI is derived, no box).
INDEX_KEYS: tuple[str, ...] = (*NINO_KEYS, *IOD_BOX_KEYS, "dmi")

INDEX_META: dict[str, dict] = {
    **{k: {"key": k, "name": b.name, "region": b.label, "basin": b.basin} for k, b in OCEAN_BOXES.items()},
    "dmi": {
        "key": "dmi",
        "name": "DMI",
        "region": "IOD West − IOD East (Dipole Mode Index)",
        "basin": "indian",
    },
}


def box_as_dict(key: str) -> dict:
    return asdict(OCEAN_BOXES[key])


# --------------------------------------------------------------------------
# Box averaging
# --------------------------------------------------------------------------

def _grid_spacing(coord: np.ndarray) -> float:
    if coord.size < 2:
        raise ValueError("Need at least two grid points to infer grid spacing.")
    return float(np.median(np.abs(np.diff(coord))))


def _overlap_fraction(centres: np.ndarray, lo: float, hi: float, spacing: float) -> np.ndarray:
    """Fraction of each grid cell (centred on `centres`, width `spacing`)
    that falls inside [lo, hi]. Boundary cells count partially rather than
    all-or-nothing, so a box edge that lands on a cell centre (ERSSTv5's 2 deg
    grid vs the 5N/5S Nino edges) isn't double-counted or dropped."""
    half = spacing / 2.0
    return np.clip(np.minimum(centres + half, hi) - np.maximum(centres - half, lo), 0.0, None) / spacing


def box_weights(lat: np.ndarray, lon: np.ndarray, box: OceanBox) -> xr.DataArray:
    """Area weights (cos-latitude x fractional cell overlap) for `box` on a
    regular lat/lon grid with 0..360 longitudes."""
    lat = np.asarray(lat, dtype=float)
    lon = np.asarray(lon, dtype=float) % 360.0
    wy = _overlap_fraction(lat, box.lat_s, box.lat_n, _grid_spacing(lat)) * np.cos(np.deg2rad(lat))
    wx = _overlap_fraction(lon, box.lon_w, box.lon_e, _grid_spacing(lon))
    return xr.DataArray(np.outer(wy, wx), coords={"lat": lat, "lon": np.asarray(lon)}, dims=("lat", "lon"))


def box_mean(sst: xr.DataArray, box: OceanBox) -> xr.DataArray:
    """Area-weighted mean of `sst` (dims time/lat/lon, 0..360 lon) over `box`.
    Land / missing cells are excluded per time step."""
    weights = box_weights(sst["lat"].values, sst["lon"].values, box)
    weights = weights.assign_coords(lat=sst["lat"], lon=sst["lon"])
    valid = sst.notnull()
    w = weights.where(valid, 0.0)
    total = w.sum(("lat", "lon"))
    return (sst.fillna(0.0) * w).sum(("lat", "lon")) / total.where(total > 0)


def box_means_frame(sst: xr.DataArray, keys: tuple[str, ...]) -> pd.DataFrame:
    """One column of box-mean SST per key, indexed by the time coordinate."""
    return pd.DataFrame({k: box_mean(sst, OCEAN_BOXES[k]).to_series() for k in keys})


# --------------------------------------------------------------------------
# Anomalies
# --------------------------------------------------------------------------

def monthly_climatology(df: pd.DataFrame, start_year: int = BASELINE_START_YEAR, end_year: int = BASELINE_END_YEAR) -> pd.DataFrame:
    """Calendar-month mean over [start_year, end_year] (index 1..12)."""
    base = df.loc[(df.index.year >= start_year) & (df.index.year <= end_year)]
    if base.empty:
        raise ValueError(f"No data in the {start_year}-{end_year} baseline period.")
    clim = base.groupby(base.index.month).mean()
    missing = set(range(1, 13)) - set(clim.index)
    if missing:
        raise ValueError(f"Baseline period is missing calendar months {sorted(missing)}.")
    return clim


def monthly_anomalies(df: pd.DataFrame, clim: pd.DataFrame) -> pd.DataFrame:
    return df - clim.loc[df.index.month].to_numpy()


def add_dmi(anom: pd.DataFrame) -> pd.DataFrame:
    out = anom.copy()
    out["dmi"] = out["iod_west"] - out["iod_east"]
    return out


# --------------------------------------------------------------------------
# CPC sstoi.indices parsing
# --------------------------------------------------------------------------

_CPC_COLUMNS = ["year", "month", "nino12_sst", "nino12", "nino3_sst", "nino3", "nino4_sst", "nino4", "nino34_sst", "nino34"]


def parse_cpc_sstoi(text: str) -> pd.DataFrame:
    """Parse CPC's ERSSTv5 monthly Nino file
    (https://www.cpc.ncep.noaa.gov/data/indices/sstoi.indices).

    Returns a month-start DatetimeIndex frame with total SST (`<key>_sst`)
    and anomaly (`<key>`) columns for nino12/nino3/nino4/nino34. Header and
    malformed lines are skipped; a file with no usable rows raises.
    """
    rows = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) != 10:
            continue
        try:
            values = [float(p) for p in parts]
        except ValueError:
            continue  # header line
        rows.append(values)
    if not rows:
        raise ValueError("CPC sstoi.indices contained no data rows (format changed?).")
    df = pd.DataFrame(rows, columns=_CPC_COLUMNS)
    df.index = pd.to_datetime({"year": df["year"].astype(int), "month": df["month"].astype(int), "day": 1})
    df = df.drop(columns=["year", "month"])
    # CPC uses -99.99 style fill values for not-yet-available entries.
    df = df.mask(df.abs() > 90)
    return df.dropna(how="all")


# --------------------------------------------------------------------------
# State classification
# --------------------------------------------------------------------------

_MONTH_INITIALS = "JFMAMJJASOND"


def three_month_label(end: pd.Timestamp) -> str:
    """e.g. end=2026-11 -> 'SON 2026' (the 3-month window ending at `end`)."""
    months = [(end.month - i - 1) % 12 for i in (2, 1, 0)]
    return "".join(_MONTH_INITIALS[m] for m in months) + f" {end.year}"


def _strength(value: float) -> str:
    a = abs(value)
    if a >= 2.0:
        return "very strong"
    if a >= 1.5:
        return "strong"
    if a >= 1.0:
        return "moderate"
    return "weak"


def _consecutive(series: pd.Series, sign: int, threshold: float) -> int:
    count = 0
    for v in reversed(series.dropna().to_numpy()):
        if (sign > 0 and v >= threshold) or (sign < 0 and v <= -threshold):
            count += 1
        else:
            break
    return count


def classify_enso(nino34_anom: pd.Series, threshold: float = ENSO_THRESHOLD) -> dict:
    """ONI-style ENSO state from the 3-month running mean of monthly
    Nino-3.4 anomalies. 'Conditions' (not 'event'): NOAA declares an El
    Nino/La Nina *episode* only after 5 consecutive overlapping 3-month
    seasons beyond threshold -- `consecutive_seasons` reports that count so
    the reader can judge persistence. Note: the official ONI uses
    re-centred 30-yr base periods; this uses the fixed 1991-2020 baseline."""
    s = nino34_anom.dropna()
    run = s.rolling(3).mean().dropna()
    if run.empty:
        return {"phase": "unknown", "detail": "Not enough Niño 3.4 data for a 3-month mean."}
    value = float(run.iloc[-1])
    if value >= threshold:
        phase, sign = "El Niño", 1
    elif value <= -threshold:
        phase, sign = "La Niña", -1
    else:
        phase, sign = "Neutral", 0
    consecutive = _consecutive(run, sign, threshold) if sign else 0
    return {
        "phase": phase,
        "strength": _strength(value) if sign else None,
        "value": round(value, 2),
        "metric": "Niño 3.4 3-month running mean anomaly",
        "period": three_month_label(run.index[-1]),
        "latest_monthly": round(float(s.iloc[-1]), 2),
        "consecutive_seasons": consecutive,
        "episode_criterion_met": consecutive >= 5,
        "threshold": threshold,
    }


def classify_iod(dmi: pd.Series, threshold: float = IOD_THRESHOLD) -> dict:
    """IOD state from the latest monthly DMI against +/-threshold. IOD
    events normally develop May-June and decay by December when the
    monsoon reverses, so a December-April DMI excursion is flagged as
    outside the usual IOD season rather than reported as an event."""
    s = dmi.dropna()
    if s.empty:
        return {"phase": "unknown", "detail": "No DMI data."}
    value = float(s.iloc[-1])
    if value >= threshold:
        phase, sign = "Positive IOD", 1
    elif value <= -threshold:
        phase, sign = "Negative IOD", -1
    else:
        phase, sign = "Neutral", 0
    month = s.index[-1].month
    return {
        "phase": phase,
        "value": round(value, 2),
        "metric": "Dipole Mode Index (monthly)",
        "period": s.index[-1].strftime("%b %Y"),
        "consecutive_months": _consecutive(s, sign, threshold) if sign else 0,
        "in_iod_season": 5 <= month <= 11,
        "threshold": threshold,
    }


def round_or_none(v: float | None, digits: int = 2) -> float | None:
    if v is None or (isinstance(v, float) and not np.isfinite(v)):
        return None
    return round(float(v), digits)
