"""Build all three rainfall files from CHIRPS v3.0: dekads, months and seasons.

CHIRPS v2.0 ends after December 2026, so the whole record -- and with it every
normal and tercile -- moves to v3.0 (UCSB Climate Hazards Center). This
replaces scripts/34_build_chirps_seasonal.py and 36_build_chirps_dekads.py,
which built the same files from v2.0 via the IRI Data Library (IRIDL's v3.0
copy needs a login).

Source: CHC's yearly global dekad netCDFs,
https://data.chc.ucsb.edu/products/CHIRPS/v3.0/dekads/global/netcdf/chirps-v3.0.{year}.dekads.nc
(about 470 MB a year, chunked 5 dekads x 400 x 1200 cells). Only the chunks
over Ethiopia are read, with HTTP range requests: about 46 MB a year, about
2 GB for 1981 to date. CHC answers too many requests with 429, so requests
are spaced 10 s apart and a refusal is waited out. Each year's 0.05-degree box (3-15.5 N, 33-48.5 E) is
kept in data/chirps/v3/ (gitignored); the latest year is always read again.
CHC's Africa BIL archives are much smaller but hold whole millimetres,
truncated (about 0.34 mm a dekad drier per cell), so they are not used.

Each dekad is averaged in 5 x 5 blocks onto the 0.25-degree cells of
chirps_dekad_eth.nc (centres 3.125-15.125 N, 33.125-48.375 E), sea cells left
out -- the averaging the live updater does for new dekads
(app/services/rainfall/season_progress.py, block_mean). Months are the sum of
their three dekads and seasons the sum of their months, so all three files
share one grid and one Ethiopia mask. Written (committed):

    backend/app/static_data/rainfall/chirps_dekad_eth.nc     every dekad, 0.1 mm int16
    backend/app/static_data/rainfall/chirps_monthly_eth.nc   every complete month
    backend/app/static_data/rainfall/chirps_seasonal_eth.nc  Belg / Kiremt / OND totals

    python scripts/39_build_chirps_v3.py            # reuse past years' downloads
    python scripts/39_build_chirps_v3.py --refresh  # read every year again
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import warnings
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import xarray as xr

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PARTS_DIR = PROJECT_ROOT / "data" / "chirps" / "v3"
STATIC = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall"
DEKAD_PATH = STATIC / "chirps_dekad_eth.nc"
MONTHLY_PATH = STATIC / "chirps_monthly_eth.nc"
SEASONAL_PATH = STATIC / "chirps_seasonal_eth.nc"
BORDERS = PROJECT_ROOT / "frontend" / "public" / "country_borders.geojson"

FIRST_YEAR = 1981
YEAR_URL = "https://data.chc.ucsb.edu/products/CHIRPS/v3.0/dekads/global/netcdf/chirps-v3.0.{year}.dekads.nc"
USER_AGENT = "forecast-evidence-dashboard/1.0 (CHIRPS build)"
SOURCE = "CHIRPS v3.0 dekadal (UCSB Climate Hazards Center), global netCDF; 0.05 deg averaged in 5 x 5 blocks to 0.25 deg"
# The 0.25-degree grid every rainfall product uses (cell centres).
LAT = 3.125 + 0.25 * np.arange(49)
LON = 33.125 + 0.25 * np.arange(62)
SEASONS = {"belg": [2, 3, 4, 5], "kiremt": [6, 7, 8, 9], "ond": [10, 11, 12]}
# Seconds between requests to CHC (CHIRPS_PAUSE overrides, e.g. on a CI runner).
PAUSE = float(os.environ.get("CHIRPS_PAUSE", "10"))
# CHC's server answers bursts of requests with 429 and then refuses this
# address for a while: wait that out (up to 3 hours) rather than give up.
WAIT_429 = 600
TRIES = 19


class HttpFile(io.RawIOBase):
    """A read-only file over HTTP range requests, for h5py: each run of
    missing 1 MB blocks is one request, spaced PAUSE apart, and a 429 or a
    dropped connection is waited out and tried again."""

    BLOCK = 1 << 20

    def __init__(self, url: str):
        self.url, self.pos, self.cache, self.nbytes = url, 0, {}, 0
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        with self._retry(lambda: urllib.request.urlopen(req, timeout=300)) as r:
            self.size = int(r.headers["Content-Length"])

    @staticmethod
    def _retry(call):
        for attempt in range(TRIES):
            try:
                time.sleep(PAUSE)
                return call()
            except (urllib.error.URLError, OSError) as exc:
                code = getattr(exc, "code", None)
                if code == 404 or attempt == TRIES - 1:
                    raise
                wait = WAIT_429 if code == 429 else 30 * (attempt + 1)
                print(f"    {exc}; waiting {wait} s")
                time.sleep(wait)
        raise AssertionError("unreachable")

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, off: int, whence: int = 0) -> int:
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def _get(self, a: int, b: int) -> bytes:
        def call() -> bytes:
            req = urllib.request.Request(self.url, headers={"User-Agent": USER_AGENT, "Range": f"bytes={a}-{b - 1}"})
            with urllib.request.urlopen(req, timeout=600) as r:
                if r.status != 206:
                    raise OSError(f"HTTP {r.status} to a range request")
                data = r.read()
            if len(data) != b - a:
                raise OSError(f"short read: {len(data)} of {b - a} bytes")
            return data

        data = self._retry(call)
        self.nbytes += len(data)
        return data

    def readinto(self, buf) -> int:
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        k0, k1 = self.pos // self.BLOCK, (self.pos + n - 1) // self.BLOCK
        missing = [k for k in range(k0, k1 + 1) if k not in self.cache]
        i = 0
        while i < len(missing):
            j = i
            while j + 1 < len(missing) and missing[j + 1] == missing[j] + 1:
                j += 1
            a, b = missing[i] * self.BLOCK, min((missing[j] + 1) * self.BLOCK, self.size)
            data = self._get(a, b)
            for k in range(missing[i], missing[j] + 1):
                off = (k - missing[i]) * self.BLOCK
                self.cache[k] = data[off : off + self.BLOCK]
            i = j + 1
        joined = b"".join(self.cache[k] for k in range(k0, k1 + 1))
        s = self.pos - k0 * self.BLOCK
        buf[:n] = joined[s : s + n]
        self.pos += n
        return n


def dekad_count(days_since_1980: float) -> int:
    """CHC's dekad time (days since 1980-01-01, the dekad's first day) -> our
    dekad count, (year - 1960) * 36 + (month - 1) * 3 + (dekad - 1)."""
    d = date(1980, 1, 1).toordinal() + int(round(days_since_1980))
    d = date.fromordinal(d)
    k = 0 if d.day <= 10 else 1 if d.day <= 20 else 2
    return (d.year - 1960) * 36 + (d.month - 1) * 3 + k


def dekad_str(i: int) -> str:
    return f"{1960 + i // 36}-{i % 36 // 3 + 1:02d}-{i % 3 + 1}"


def read_year(year: int, refresh: bool) -> Path | None:
    """Ethiopia's 0.05-degree box for one year of dekads, cached as .npz;
    None if CHC has no file for the year yet."""
    import h5py

    path = PARTS_DIR / f"{year}.npz"
    if path.exists() and not refresh:
        return path
    url = YEAR_URL.format(year=year)
    t0 = time.time()
    try:
        f = HttpFile(url)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    with h5py.File(f, "r") as h:
        slat = h["latitude"][:].astype("float64")
        slon = h["longitude"][:].astype("float64")
        t = h["time"][:]
        units = h["time"].attrs.get("units", b"").decode() if isinstance(h["time"].attrs.get("units"), bytes) else str(h["time"].attrs.get("units"))
        if not units.startswith("days since 1980-1-1"):
            raise ValueError(f"{year}: unexpected time units {units!r}")
        if not (np.diff(slat) > 0).all() or not (np.diff(slon) > 0).all():
            raise ValueError(f"{year}: unexpected coordinate order")
        # 0.05-degree cells whose centres fall in our 0.25-degree cells.
        r = np.where((slat > LAT[0] - 0.125) & (slat < LAT[-1] + 0.125))[0]
        c = np.where((slon > LON[0] - 0.125) & (slon < LON[-1] + 0.125))[0]
        if r.size != 5 * LAT.size or c.size != 5 * LON.size:
            raise ValueError(f"{year}: the box is {r.size} x {c.size} cells, not {5 * LAT.size} x {5 * LON.size}")
        p = h["precip"]
        units_p = p.attrs.get("units", b"")
        if (units_p.decode() if isinstance(units_p, bytes) else str(units_p)) != "mm/dekad":
            raise ValueError(f"{year}: unexpected units {units_p!r}")
        a = p[:, r[0] : r[-1] + 1, c[0] : c[-1] + 1].astype("float32")
    dek = np.array([dekad_count(v) for v in t], dtype="int32")
    if not (np.diff(dek) == 1).all() or dekad_str(int(dek[0])) != f"{year}-01-1":
        raise ValueError(f"{year}: dekads are not contiguous from 1 January")
    a[a < 0] = np.nan  # -9999 over the sea and lakes
    PARTS_DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part.npz")
    np.savez_compressed(tmp, p=a, dek=dek, lat=slat[r], lon=slon[c])
    tmp.replace(path)
    print(f"  {year}: {dek.size} dekads, {f.nbytes / 1e6:.0f} MB read in {time.time() - t0:.0f} s")
    return path


def block_mean(a: np.ndarray, slat: np.ndarray, slon: np.ndarray) -> np.ndarray:
    """(n, 250, 310) at 0.05 degree -> (n, 49, 62) at 0.25 degree, missing
    values left out (as season_progress.block_mean)."""
    if abs(slat[0] - (LAT[0] - 0.1)) > 1e-3 or abs(slon[0] - (LON[0] - 0.1)) > 1e-3:
        raise ValueError("The v3.0 box does not line up with the 0.25-degree grid.")
    sub = a.reshape(a.shape[0], LAT.size, 5, LON.size, 5)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmean(sub, axis=(2, 4)).astype("float32")


def ethiopia_mask() -> np.ndarray:
    """1 where the cell centre is inside Ethiopia."""
    from shapely.geometry import Point, shape
    from shapely.prepared import prep

    gj = json.loads(BORDERS.read_text(encoding="utf-8"))
    feat = next(f for f in gj["features"] if f["properties"].get("name") == "Ethiopia")
    poly = prep(shape(feat["geometry"]))
    return np.array([[poly.contains(Point(x, y)) for x in LON] for y in LAT], dtype="int8")


def common_attrs(**extra) -> dict:
    return {
        "source": SOURCE,
        "source_url": YEAR_URL.format(year="{year}"),
        "chirps_version": "3.0",
        "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "scripts/39_build_chirps_v3.py",
        **extra,
    }


def write_dekads(dek: np.ndarray, p: np.ndarray, mask: np.ndarray) -> None:
    ds = xr.Dataset(
        {
            "precip": (("time", "lat", "lon"), p, {"units": "mm/dekad"}),
            "version": (("time",), np.full(dek.size, 3, dtype="int8"), {"long_name": "CHIRPS version of each dekad (3 = v3.0)"}),
            "ethiopia": (("lat", "lon"), mask),
        },
        coords={
            "time": ("time", dek, {"units": "1", "long_name": "dekad count since 1960-01 dekad 1: (year-1960)*36 + (month-1)*3 + (dekad-1)"}),
            "lat": LAT,
            "lon": LON,
        },
        attrs=common_attrs(first_dekad=dekad_str(int(dek[0])), last_dekad=dekad_str(int(dek[-1]))),
    )
    enc = {"precip": {"dtype": "int16", "scale_factor": 0.1, "_FillValue": -32768, "zlib": True, "complevel": 9, "shuffle": True}}
    ds.to_netcdf(DEKAD_PATH, encoding=enc)
    print(f"Wrote {DEKAD_PATH} ({DEKAD_PATH.stat().st_size / 1e6:.2f} MB, {dek.size} dekads {dekad_str(int(dek[0]))} to {dekad_str(int(dek[-1]))})")


def monthly(dek: np.ndarray, p: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Months (count since 1960-01) whose three dekads are all in, and their totals."""
    if dek[0] % 3:
        raise ValueError("The dekads do not start on a month's first dekad.")
    n = dek.size // 3
    months = (dek[: 3 * n : 3] // 3).astype("int32")
    tot = p[: 3 * n].reshape(n, 3, *p.shape[1:]).sum(axis=1)  # NaN where any dekad is NaN (sea)
    return months, tot.astype("float32")


def write_monthly(months: np.ndarray, m: np.ndarray, mask: np.ndarray) -> None:
    def ym(i: int) -> str:
        return f"{1960 + i // 12}-{i % 12 + 1:02d}"

    ds = xr.Dataset(
        {"precip": (("time", "lat", "lon"), m, {"units": "mm/month"}), "ethiopia": (("lat", "lon"), mask)},
        coords={
            "time": ("time", months, {"units": "months since 1960-01-01", "long_name": "month (first of the month)"}),
            "lat": LAT,
            "lon": LON,
        },
        attrs=common_attrs(first_month=ym(int(months[0])), last_month=ym(int(months[-1])),
                           months_from="the sum of each month's three CHIRPS v3.0 dekads"),
    )
    enc = {"precip": {"dtype": "int16", "scale_factor": 0.1, "_FillValue": -32768, "zlib": True, "complevel": 6}}
    ds.to_netcdf(MONTHLY_PATH, encoding=enc)
    print(f"Wrote {MONTHLY_PATH} ({MONTHLY_PATH.stat().st_size / 1e6:.2f} MB, {months.size} months {ym(int(months[0]))} to {ym(int(months[-1]))})")


def write_seasonal(months: np.ndarray, m: np.ndarray, mask: np.ndarray) -> None:
    first, last = 1960 + int(months[0]) // 12, 1960 + int(months[-1]) // 12
    years = np.arange(first, last + 1)
    pos = {int(t): n for n, t in enumerate(months)}
    out = {}
    for key, mons in SEASONS.items():
        arr = np.full((years.size, LAT.size, LON.size), np.nan, dtype="float32")
        for i, y in enumerate(years):
            idx = [pos.get((y - 1960) * 12 + mo - 1) for mo in mons]
            if all(k is not None for k in idx):
                arr[i] = m[idx].sum(axis=0)
        out[key] = xr.DataArray(arr, dims=("year", "lat", "lon"), attrs={"units": "mm", "months": ",".join(map(str, mons))})
    ds = xr.Dataset(out, coords={"year": years, "lat": LAT, "lon": LON})
    ds["ethiopia"] = xr.DataArray(mask, dims=("lat", "lon"))
    lm = int(months[-1])
    ds.attrs.update(common_attrs(last_month=f"{1960 + lm // 12}-{lm % 12 + 1:02d}"))
    ds.to_netcdf(SEASONAL_PATH, encoding={k: {"zlib": True, "complevel": 5} for k in SEASONS})
    for k in SEASONS:
        done = [int(y) for y, a in zip(years, ds[k].values) if np.isfinite(a).any()]
        print(f"  {k}: {len(done)} complete seasons, {done[0]}-{done[-1]}")
    print(f"Wrote {SEASONAL_PATH} ({SEASONAL_PATH.stat().st_size / 1e6:.2f} MB)")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="read every year from CHC again")
    ap.add_argument("--download-only", action="store_true", help="fetch the yearly boxes, write nothing")
    args = ap.parse_args()
    this_year = datetime.now(timezone.utc).year
    print(f"Reading CHIRPS v3.0 dekads {FIRST_YEAR}-{this_year} over Ethiopia from CHC (range requests)...")
    parts = []
    for y in range(FIRST_YEAR, this_year + 1):
        path = read_year(y, args.refresh or y == this_year)
        if path is None:
            print(f"  {y}: no file at CHC yet")
            break
        parts.append(path)
    if args.download_only:
        return 0

    deks, ps = [], []
    for path in parts:
        z = np.load(path)
        deks.append(z["dek"])
        ps.append(block_mean(z["p"], z["lat"], z["lon"]))
    dek, p = np.concatenate(deks), np.concatenate(ps)
    if not (np.diff(dek) == 1).all():
        raise ValueError("The dekads are not contiguous across years.")
    mask = ethiopia_mask()
    eth = mask > 0
    cover = np.isfinite(p[:, eth]).mean(axis=1)
    if cover.min() < 0.99:
        raise ValueError(f"dekad {dekad_str(int(dek[cover.argmin()]))} has rain for only {cover.min():.0%} of Ethiopia's cells")
    print(f"Ethiopia cells: {int(mask.sum())}")
    write_dekads(dek, p, mask)
    months, m = monthly(dek, p)
    write_monthly(months, m, mask)
    write_seasonal(months, m, mask)
    return 0


if __name__ == "__main__":
    sys.exit(main())
