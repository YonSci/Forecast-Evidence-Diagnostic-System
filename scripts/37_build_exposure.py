"""Build Ethiopia's exposure layers: people and cropland in each region and
in each CHIRPS 0.25-degree cell of it, for the Decisions tab and the policy
brief ("how many people and how much cropland lie where the signals are").

Sources
  Population: WorldPop Global2 R2025A, 2026 projection, constrained,
      UN-adjusted, 1 km (CC BY 4.0). One raster, ~2 MB.
  Cropland: ESA WorldCover 2021 v200, class 40 "Cropland" (CC BY 4.0),
      read from the cloud-optimised 10 m tiles on AWS at their 1/8
      overview (~80 m): enough for region and 0.25-degree totals, and it
      needs ~20 small HTTP range reads rather than ~20 GB of tiles.
  Regions: OCHA COD-AB admin-1, as for scripts/35_build_regions.py (run
      that first: it downloads the boundaries to data/boundaries/).

Every pixel is given to the region its centre falls in (polygons
rasterised onto the pixel grid) and to the 0.25-degree cell its centre
falls in, so the cells of a region add up to the region's total.
The area OCHA marks as contested is counted separately and left out.

Writes backend/app/static_data/exposure/eth_exposure.json (~150 kB).

    python scripts/37_build_exposure.py            # reuse downloads if present
    python scripts/37_build_exposure.py --refresh  # download the population raster again
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import shape

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BOUNDARIES = PROJECT_ROOT / "data" / "boundaries" / "eth_admin_boundaries.geojson.zip"
WEIGHTS = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall" / "eth_regions.json"
POP_PATH = PROJECT_ROOT / "data" / "exposure" / "eth_pop_2026_CN_1km_R2025A_UA_v1.tif"
OUT = PROJECT_ROOT / "backend" / "app" / "static_data" / "exposure" / "eth_exposure.json"

POP_URL = ("https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/2026/ETH/v1/1km_ua/constrained/"
           "eth_pop_2026_CN_1km_R2025A_UA_v1.tif")
POP_SOURCE = ("WorldPop Global2 R2025A, 2026 population projection, constrained, UN-adjusted, 1 km "
              "(WorldPop, University of Southampton; CC BY 4.0)")
WC_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"
WC_SOURCE = "ESA WorldCover 2021 v200, class 40 'Cropland', 10 m read at ~80 m (ESA; CC BY 4.0)"
WC_CROPLAND = 40
WC_OVERVIEW = 8
UA = "forecast-evidence-dashboard/1.0 (exposure build)"
KM_PER_DEG_LAT = 110.574
KM_PER_DEG_LON = 111.320


def download(url: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading\n  {url}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=600) as resp:
        path.write_bytes(resp.read())
    print(f"  saved {path} ({path.stat().st_size / 1e6:.1f} MB)")


def load_regions() -> tuple[list[dict], dict]:
    if not BOUNDARIES.exists():
        sys.exit(f"Missing {BOUNDARIES}: run scripts/35_build_regions.py first.")
    with zipfile.ZipFile(BOUNDARIES) as z:
        gj = json.loads(z.read("eth_admin1.geojson"))
    regs = sorted(({"pcode": f["properties"]["adm1_pcode"], "name": f["properties"]["adm1_name"],
                    "geom": shape(f["geometry"])} for f in gj["features"]), key=lambda r: r["pcode"])
    grid = json.loads(WEIGHTS.read_text(encoding="utf-8"))["grid"]
    return regs, grid


class Accumulator:
    """Sums a pixel quantity by (region, 0.25-degree cell)."""

    def __init__(self, n_regions: int, grid: dict):
        self.g = grid
        self.n = n_regions
        self.sum = np.zeros((n_regions + 1, grid["nlat"], grid["nlon"]))  # row 0: outside every region

    def add(self, values: np.ndarray, region_idx: np.ndarray, lat: np.ndarray, lon: np.ndarray) -> None:
        g = self.g
        i = np.floor((lat - (g["lat0"] - g["dlat"] / 2)) / g["dlat"]).astype(int)
        j = np.floor((lon - (g["lon0"] - g["dlon"] / 2)) / g["dlon"]).astype(int)
        ok = (i >= 0) & (i < g["nlat"]) & (j >= 0) & (j < g["nlon"]) & np.isfinite(values) & (values > 0)
        flat = (region_idx[ok] * g["nlat"] + i[ok]) * g["nlon"] + j[ok]
        self.sum += np.bincount(flat, weights=values[ok], minlength=self.sum.size).reshape(self.sum.shape)


def pixel_centres(transform: Affine, height: int, width: int) -> tuple[np.ndarray, np.ndarray]:
    rows, cols = np.arange(height) + 0.5, np.arange(width) + 0.5
    lon = transform.c + transform.a * cols
    lat = transform.f + transform.e * rows
    return np.broadcast_to(lat[:, None], (height, width)), np.broadcast_to(lon[None, :], (height, width))


def region_raster(regs: list[dict], transform: Affine, shape_: tuple[int, int]) -> np.ndarray:
    return rasterize(((r["geom"], k + 1) for k, r in enumerate(regs)), out_shape=shape_, transform=transform,
                     fill=0, dtype="int16")


def population(regs: list[dict], grid: dict) -> Accumulator:
    acc = Accumulator(len(regs), grid)
    with rasterio.open(POP_PATH) as src:
        a = src.read(1, masked=True).filled(0).astype(float)
        ridx = region_raster(regs, src.transform, a.shape)
        lat, lon = pixel_centres(src.transform, *a.shape)
        acc.add(a.ravel(), ridx.ravel(), lat.ravel(), lon.ravel())
    return acc


def cropland(regs: list[dict], grid: dict) -> Accumulator:
    os.environ.setdefault("GDAL_HTTP_USERAGENT", UA)
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    acc = Accumulator(len(regs), grid)
    for lat0 in range(3, 15, 3):
        for lon0 in range(33, 48, 3):
            tile = f"N{lat0:02d}E{lon0:03d}"
            try:
                with rasterio.open("/vsicurl/" + WC_URL.format(tile=tile)) as src:
                    h, w = src.height // WC_OVERVIEW, src.width // WC_OVERVIEW
                    a = src.read(1, out_shape=(h, w), resampling=Resampling.nearest)
                    tr = src.transform * Affine.scale(src.width / w, src.height / h)
            except rasterio.errors.RasterioIOError as exc:
                print(f"  {tile}: not read ({exc})")
                continue
            lat, lon = pixel_centres(tr, h, w)
            km2 = (abs(tr.e) * KM_PER_DEG_LAT) * (tr.a * KM_PER_DEG_LON) * np.cos(np.deg2rad(lat))
            ridx = region_raster(regs, tr, (h, w))
            acc.add(np.where(a == WC_CROPLAND, km2, 0.0).ravel(), ridx.ravel(), lat.ravel(), lon.ravel())
            print(f"  {tile}: {float((a == WC_CROPLAND).mean()) * 100:.0f}% cropland")
    return acc


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="download the population raster again")
    args = ap.parse_args()
    if args.refresh or not POP_PATH.exists():
        download(POP_URL, POP_PATH)
    regs, grid = load_regions()
    print("Population...")
    pop = population(regs, grid)
    print("Cropland (WorldCover tiles)...")
    crop = cropland(regs, grid)

    out_regions, excluded = [], []
    for k, r in enumerate(regs, start=1):
        cells = [[int(i), int(j), int(round(pop.sum[k, i, j])), round(float(crop.sum[k, i, j]), 2)]
                 for i, j in zip(*np.nonzero((pop.sum[k] >= 0.5) | (crop.sum[k] >= 0.005)))]
        row = {"pcode": r["pcode"], "name": r["name"], "population": int(round(pop.sum[k].sum())),
               "cropland_km2": round(float(crop.sum[k].sum()), 1)}
        if r["name"] == "Contested":
            excluded.append(row)
        else:
            out_regions.append({**row, "cells": cells})
        print(f"  {r['name']:<22} {row['population']:>12,} people  {row['cropland_km2']:>10,.0f} km2 cropland")
    total = sum(r["population"] for r in out_regions)
    print(f"  Ethiopia (regions)     {total:>12,} people  {sum(r['cropland_km2'] for r in out_regions):>10,.0f} km2 cropland")
    if not 90e6 < total < 160e6 or not math.isfinite(total):
        sys.exit("Population total out of the plausible range: not written.")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "built": datetime.now(timezone.utc).date().isoformat(),
        "grid": grid,
        "population_year": 2026,
        "sources": {"population": POP_SOURCE, "population_url": POP_URL, "cropland": WC_SOURCE,
                    "cropland_url": "https://esa-worldcover.org/", "regions": "OCHA COD-AB admin-1, via HDX"},
        "regions": out_regions,
        "excluded": excluded,
    }, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1e3:.0f} kB)")


if __name__ == "__main__":
    main()
