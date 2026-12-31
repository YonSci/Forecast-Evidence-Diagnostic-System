"""Superseded: CHIRPS v2.0 ended after December 2026 and the record moved to
v3.0; scripts/39_build_chirps_v3.py builds all three rainfall files now.
Kept to show how the v2.0 record was built.

Build the dekadal (10-day) rainfall file behind the Season so far tab.

Downloads CHIRPS v2.0 dekadal rainfall (UCSB, via the IRI Data Library)
over Ethiopia and its borders (33-48.5 E, 3-15.5 N), averaged on the server
from 0.05 to 0.25 degree -- the same grid as chirps_monthly_eth.nc -- and
writes every dekad's total (0.1 mm, int16) to
backend/app/static_data/rainfall/chirps_dekad_eth.nc (committed).

Dekads: days 1-10, 11-20 and 21-end of each month. The time coordinate is
a dekad count, (year - 1960) * 36 + (month - 1) * 3 + (dekad - 1).

    python scripts/36_build_chirps_dekads.py            # reuse past years' downloads
    python scripts/36_build_chirps_dekads.py --refresh  # download every year again

The raw files (one per year, ~0.5 MB each, ~10 minutes in all from IRIDL)
go to data/chirps/dekads/ (gitignored); the current year is always fetched
again. The API adds newer dekads itself: final ones from IRIDL and
preliminary ones from the Climate Hazards Center (app/services/rainfall/season_progress.py).
"""
from __future__ import annotations

import argparse
import sys
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import xarray as xr

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PARTS_DIR = PROJECT_ROOT / "data" / "chirps" / "dekads"  # one file per year
FIRST_YEAR = 1981
STATIC = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall"
OUT_PATH = STATIC / "chirps_dekad_eth.nc"
SEASONAL_PATH = STATIC / "chirps_seasonal_eth.nc"  # the grid layout to match
BORDERS = PROJECT_ROOT / "frontend" / "public" / "country_borders.geojson"

BOX = {"lon": (33.0, 48.5), "lat": (3.0, 15.5)}
IRIDL_URL = (
    "https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v2p0/.dekad/.prcp/"
    f"X/{BOX['lon'][0]}/{BOX['lon'][1]}/RANGEEDGES/Y/{BOX['lat'][0]}/{BOX['lat'][1]}/RANGEEDGES/"
    "X/0.25/boxAverage/Y/0.25/boxAverage/data.nc"
)


def year_url(year: int) -> str:
    """One year of dekads (T in days since 1960-01-01)."""
    a = (date(year, 1, 1) - date(1960, 1, 1)).days
    b = (date(year + 1, 1, 1) - date(1960, 1, 1)).days - 1
    return IRIDL_URL.replace("X/0.25/boxAverage", f"T/{a}/{b}/RANGEEDGES/X/0.25/boxAverage", 1)


def download_year(year: int, refresh: bool) -> Path:
    """IRIDL builds a whole request before sending a byte, so one request for
    46 years can outlast its timeout: fetch a year at a time (~30 s each)."""
    path = PARTS_DIR / f"{year}.nc"
    if path.exists() and not refresh:
        return path
    req = urllib.request.Request(year_url(year), headers={"User-Agent": "forecast-evidence-dashboard/1.0 (CHIRPS build)"})
    tmp = path.with_suffix(".part")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=900) as resp, open(tmp, "wb") as f:
                while chunk := resp.read(1 << 20):
                    f.write(chunk)
            break
        except OSError as exc:
            if attempt == 2:
                raise
            print(f"  {year}: {exc}; retrying")
    tmp.replace(path)
    print(f"  {year}: {path.stat().st_size / 1e3:.0f} kB")
    return path


def download(first_year: int, last_year: int, refresh: bool) -> list[Path]:
    from concurrent.futures import ThreadPoolExecutor

    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    years = list(range(first_year, last_year + 1))
    print(f"Downloading CHIRPS dekads {first_year}-{last_year} from IRIDL, a year per request...")
    # Always re-fetch the latest year: it grows as dekads come out.
    with ThreadPoolExecutor(max_workers=4) as ex:
        return list(ex.map(lambda y: download_year(y, refresh or y == last_year), years))


def ethiopia_mask(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """1 where the cell centre is inside Ethiopia (as in 34_build_chirps_seasonal.py)."""
    import json

    from shapely.geometry import Point, shape
    from shapely.prepared import prep

    gj = json.loads(BORDERS.read_text(encoding="utf-8"))
    feat = next(f for f in gj["features"] if f["properties"].get("name") == "Ethiopia")
    poly = prep(shape(feat["geometry"]))
    return np.array([[poly.contains(Point(x, y)) for x in lon] for y in lat], dtype="int8")


def dekad_of_day(days_since_1960: float) -> int:
    """IRIDL dekad time (days since 1960-01-01 at the dekad's centre) -> dekad count."""
    d = date(1960, 1, 1) + timedelta(days=float(days_since_1960))
    k = 0 if d.day <= 10 else 1 if d.day <= 20 else 2
    return (d.year - 1960) * 36 + (d.month - 1) * 3 + k


def dekad_str(i: int) -> str:
    return f"{1960 + i // 36}-{i % 36 // 3 + 1:02d}-{i % 3 + 1}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="download CHIRPS again even if data/chirps/ has it")
    args = ap.parse_args()
    parts = download(FIRST_YEAR, datetime.now(timezone.utc).year, args.refresh)

    ds = xr.concat([xr.load_dataset(f, decode_times=False) for f in parts], dim="T", data_vars="minimal", coords="minimal", compat="override")
    if not ds["T"].attrs.get("units", "").startswith("days since 1960-01-01"):
        raise ValueError(f"Unexpected time units: {ds['T'].attrs.get('units')!r}")
    if ds["prcp"].attrs.get("units") != "mm":
        raise ValueError(f"Unexpected units: {ds['prcp'].attrs.get('units')!r}")
    p = ds["prcp"].sortby("Y")
    dek = np.array([dekad_of_day(v) for v in p["T"].values], dtype="int32")
    # IRIDL's RANGEEDGES also returns the dekad overlapping a year's start
    # (the previous 21-31 Dec): keep each dekad once.
    _, first = np.unique(dek, return_index=True)
    p, dek = p.isel(T=first), dek[first]
    if not (np.diff(dek) == 1).all():
        raise ValueError("Dekads are not contiguous")
    lat = np.round(p["Y"].values.astype("float64"), 3)
    lon = np.round(p["X"].values.astype("float64"), 3)

    # Same 49 x 62 layout as the monthly files, so the region weights
    # (scripts/35_build_regions.py, stored by cell index) apply. IRIDL's
    # monthly grid sits 0.025 deg west of its dekad grid (a tenth of a cell);
    # the Ethiopia mask is recomputed for the dekad grid's own centres.
    seasonal = xr.open_dataset(SEASONAL_PATH)
    if seasonal.sizes["lat"] != lat.size or seasonal.sizes["lon"] != lon.size or not (
        np.abs(seasonal["lat"].values - lat).max() < 0.05 and np.abs(seasonal["lon"].values - lon).max() < 0.05
    ):
        raise ValueError("The dekad grid differs from chirps_seasonal_eth.nc")
    mask = ethiopia_mask(lat, lon)

    out = xr.Dataset(
        {
            "precip": (("time", "lat", "lon"), p.values.astype("float32"), {"units": "mm/dekad"}),
            "ethiopia": (("lat", "lon"), mask),
        },
        coords={
            "time": ("time", dek, {"units": "1", "long_name": "dekad count since 1960-01 dekad 1: (year-1960)*36 + (month-1)*3 + (dekad-1)"}),
            "lat": lat,
            "lon": lon,
        },
    )
    out.attrs.update(
        source="CHIRPS v2.0 dekadal (UCSB Climate Hazards Center), via the IRI Data Library; 0.05 deg averaged to 0.25 deg",
        source_url=IRIDL_URL,
        first_dekad=dekad_str(int(dek[0])),
        last_dekad=dekad_str(int(dek[-1])),
        created=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        built_by="scripts/36_build_chirps_dekads.py",
    )
    enc = {"precip": {"dtype": "int16", "scale_factor": 0.1, "_FillValue": -32768, "zlib": True, "complevel": 9, "shuffle": True}}
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    out.to_netcdf(OUT_PATH, encoding=enc)
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1e6:.2f} MB, {len(dek)} dekads {dekad_str(int(dek[0]))} to {dekad_str(int(dek[-1]))})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
