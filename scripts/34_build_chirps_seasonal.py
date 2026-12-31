"""Superseded: CHIRPS v2.0 ended after December 2026 and the record moved to
v3.0; scripts/39_build_chirps_v3.py builds all three rainfall files now.
Kept to show how the v2.0 record was built.

Build the observed seasonal rainfall file behind the ENSO & Rainfall tab.

Downloads CHIRPS v2.0 monthly rainfall (UCSB, via the IRI Data Library)
over Ethiopia and its borders (33-48.5 E, 3-15.5 N), averaged on the server
from 0.05 to 0.25 degree, and writes per-year season totals:

    belg    February-May      (FMAM)
    kiremt  June-September    (JJAS)
    ond     October-December  (OND, Bega / southern short rains)

plus a 0/1 Ethiopia mask (grid-cell centre inside the country outline from
frontend/public/country_borders.geojson) to
backend/app/static_data/rainfall/chirps_seasonal_eth.nc (~2 MB, committed).
A season is written only once all its months are out.

It also writes every month's rainfall (0.1 mm, int16) to
backend/app/static_data/rainfall/chirps_monthly_eth.nc (~2 MB, committed)
for the Drought monitor (SPI, app/services/rainfall/drought.py). The API
adds newer months itself from IRIDL as CHIRPS releases them.

    python scripts/34_build_chirps_seasonal.py            # reuse the download if present
    python scripts/34_build_chirps_seasonal.py --refresh  # download again (new months)

The raw monthly file (~7 MB, ~5 minutes from IRIDL) goes to data/chirps/
(gitignored). Re-run once a season ends to add it.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from shapely.geometry import Point, shape
from shapely.prepared import prep

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RAW_PATH = PROJECT_ROOT / "data" / "chirps" / "chirps_monthly_eth_p25.nc"
OUT_PATH = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall" / "chirps_seasonal_eth.nc"
MONTHLY_OUT_PATH = OUT_PATH.with_name("chirps_monthly_eth.nc")
BORDERS = PROJECT_ROOT / "frontend" / "public" / "country_borders.geojson"

BOX = {"lon": (33.0, 48.5), "lat": (3.0, 15.5)}
IRIDL_URL = (
    "https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v2p0/.monthly/.global/.precipitation/"
    f"X/{BOX['lon'][0]}/{BOX['lon'][1]}/RANGEEDGES/Y/{BOX['lat'][0]}/{BOX['lat'][1]}/RANGEEDGES/"
    "X/0.25/boxAverage/Y/0.25/boxAverage/data.nc"
)
SEASONS = {"belg": [2, 3, 4, 5], "kiremt": [6, 7, 8, 9], "ond": [10, 11, 12]}


def download(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading CHIRPS monthly from IRIDL (this takes a few minutes)...\n  {IRIDL_URL}")
    req = urllib.request.Request(IRIDL_URL, headers={"User-Agent": "forecast-evidence-dashboard/1.0 (CHIRPS build)"})
    tmp = path.with_suffix(".part")
    with urllib.request.urlopen(req, timeout=1200) as resp, open(tmp, "wb") as f:
        while chunk := resp.read(1 << 20):
            f.write(chunk)
    tmp.replace(path)
    print(f"  saved {path} ({path.stat().st_size / 1e6:.1f} MB)")


def load_monthly(path: Path) -> xr.DataArray:
    ds = xr.open_dataset(path, decode_times=False)
    p = ds["precipitation"]
    units = ds["T"].attrs.get("units", "")
    if not units.startswith("months since 1960-01-01"):
        raise ValueError(f"Unexpected CHIRPS time units: {units!r}")
    months = pd.date_range("1960-01-01", periods=1, freq="MS")[0]
    t = [months + pd.DateOffset(months=int(np.floor(v))) for v in ds["T"].values]
    p = p.assign_coords(T=pd.DatetimeIndex(t)).rename({"T": "time", "Y": "lat", "X": "lon"})
    p = p.assign_coords(lat=np.round(p["lat"].values.astype("float64"), 3), lon=np.round(p["lon"].values.astype("float64"), 3))
    if p.attrs.get("units") != "mm/month":
        raise ValueError(f"Unexpected CHIRPS units: {p.attrs.get('units')!r}")
    return p.sortby("lat")


def seasonal_totals(p: xr.DataArray) -> xr.Dataset:
    years = np.arange(p["time"].dt.year.values.min(), p["time"].dt.year.values.max() + 1)
    out = {}
    for key, months in SEASONS.items():
        arr = np.full((years.size, p.sizes["lat"], p.sizes["lon"]), np.nan, dtype="float32")
        for i, y in enumerate(years):
            want = pd.DatetimeIndex([pd.Timestamp(y, m, 1) for m in months])
            have = p.sel(time=p["time"].isin(want))
            if have.sizes["time"] == len(months):
                arr[i] = have.sum("time", skipna=False).values
        out[key] = xr.DataArray(arr, dims=("year", "lat", "lon"), attrs={"units": "mm", "months": ",".join(map(str, months))})
    ds = xr.Dataset(out, coords={"year": years, "lat": p["lat"].values, "lon": p["lon"].values})
    return ds


def write_monthly(p: xr.DataArray, mask: np.ndarray, last: pd.Timestamp) -> None:
    """Every month's rainfall, compact: int16 tenths of a mm, zlib."""
    t = pd.DatetimeIndex(p["time"].values)
    months = np.array([(d.year - 1960) * 12 + d.month - 1 for d in t], dtype="int32")
    ds = xr.Dataset(
        {
            "precip": (("time", "lat", "lon"), p.values.astype("float32"), {"units": "mm/month"}),
            "ethiopia": (("lat", "lon"), mask),
        },
        coords={
            "time": ("time", months, {"units": "months since 1960-01-01", "long_name": "month (first of the month)"}),
            "lat": p["lat"].values,
            "lon": p["lon"].values,
        },
    )
    ds.attrs.update(
        source="CHIRPS v2.0 monthly (UCSB Climate Hazards Center), via the IRI Data Library; 0.05 deg averaged to 0.25 deg",
        source_url=IRIDL_URL,
        first_month=f"{t[0]:%Y-%m}",
        last_month=f"{last:%Y-%m}",
        created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        built_by="scripts/34_build_chirps_seasonal.py",
    )
    enc = {"precip": {"dtype": "int16", "scale_factor": 0.1, "_FillValue": -32768, "zlib": True, "complevel": 6}}
    ds.to_netcdf(MONTHLY_OUT_PATH, encoding=enc)
    print(f"Wrote {MONTHLY_OUT_PATH} ({MONTHLY_OUT_PATH.stat().st_size / 1e6:.2f} MB, {len(months)} months)")


def ethiopia_mask(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    gj = json.loads(BORDERS.read_text(encoding="utf-8"))
    feat = next(f for f in gj["features"] if f["properties"].get("name") == "Ethiopia")
    poly = prep(shape(feat["geometry"]))
    return np.array([[poly.contains(Point(x, y)) for x in lon] for y in lat], dtype="int8")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="download CHIRPS again even if data/chirps/ has it")
    args = ap.parse_args()
    if args.refresh or not RAW_PATH.exists():
        download(RAW_PATH)
    p = load_monthly(RAW_PATH)
    last = pd.Timestamp(p["time"].values[-1])
    print(f"CHIRPS monthly: {p.sizes['time']} months {pd.Timestamp(p['time'].values[0]):%Y-%m} to {last:%Y-%m}, grid {p.sizes['lat']} x {p.sizes['lon']}")

    ds = seasonal_totals(p)
    ds["ethiopia"] = xr.DataArray(ethiopia_mask(ds["lat"].values, ds["lon"].values), dims=("lat", "lon"))
    ds.attrs.update(
        source="CHIRPS v2.0 monthly (UCSB Climate Hazards Center), via the IRI Data Library; 0.05 deg averaged to 0.25 deg",
        source_url=IRIDL_URL,
        last_month=f"{last:%Y-%m}",
        created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        built_by="scripts/34_build_chirps_seasonal.py",
    )
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    enc = {k: {"zlib": True, "complevel": 5} for k in SEASONS}
    ds.to_netcdf(OUT_PATH, encoding=enc)
    for k in SEASONS:
        done = [int(y) for y in ds["year"].values if np.isfinite(ds[k].sel(year=y).values).any()]
        print(f"  {k}: {len(done)} complete seasons, {done[0]}-{done[-1]}")
    print(f"  Ethiopia cells: {int(ds['ethiopia'].sum())}")
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1e6:.2f} MB)")
    write_monthly(p, ds["ethiopia"].values, last)
    return 0


if __name__ == "__main__":
    sys.exit(main())
