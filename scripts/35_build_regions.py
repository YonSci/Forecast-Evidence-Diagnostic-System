"""Build Ethiopia's region (admin-1) outlines and grid weights for the
Regions tab and the region outlines on the rainfall maps.

Source: OCHA Ethiopia Subnational Administrative Boundaries (COD-AB, on HDX,
CC BY-IGO), which has the current regions (Sidama, South West, Central and
South Ethiopia). OCHA marks one area as "Contested": it is drawn as such and
left out of every region summary.

Writes
  frontend/public/eth_regions.geojson          simplified outlines (~150 kB)
  backend/app/static_data/rainfall/eth_regions.json
      for each region, the CHIRPS 0.25-degree cells it covers and the share
      of each cell inside it (6 x 6 sample points per cell), so even Harari
      (~370 km2, under one cell) gets a value.

    python scripts/35_build_regions.py            # reuse the download if present
    python scripts/35_build_regions.py --refresh  # download again

The ~21 MB download goes to data/boundaries/ (gitignored).
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from shapely.geometry import Point, mapping, shape
from shapely.prepared import prep

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RAW_PATH = PROJECT_ROOT / "data" / "boundaries" / "eth_admin_boundaries.geojson.zip"
GRID_PATH = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall" / "chirps_monthly_eth.nc"
OUT_GEOJSON = PROJECT_ROOT / "frontend" / "public" / "eth_regions.geojson"
OUT_WEIGHTS = PROJECT_ROOT / "backend" / "app" / "static_data" / "rainfall" / "eth_regions.json"

HDX_PAGE = "https://data.humdata.org/dataset/cod-ab-eth"
URL = (
    "https://data.humdata.org/dataset/cb58fa1f-687d-4cac-81a7-655ab1efb2d0/resource/"
    "dc0ffbee-4066-4b12-adee-3412f282edb3/download/eth_admin_boundaries.geojson.zip"
)
SOURCE = "OCHA Ethiopia Subnational Administrative Boundaries (COD-AB), via HDX; CC BY-IGO"
CONTESTED = "Contested"
SIMPLIFY_DEG = 0.004  # ~400 m: invisible at the dashboard's zoom levels
SAMPLES = 6  # per cell side


def download(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading OCHA boundaries...\n  {URL}")
    req = urllib.request.Request(URL, headers={"User-Agent": "forecast-evidence-dashboard/1.0 (boundaries)"})
    with urllib.request.urlopen(req, timeout=600) as resp:
        path.write_bytes(resp.read())
    print(f"  saved {path} ({path.stat().st_size / 1e6:.1f} MB)")


def load_admin1(path: Path) -> list[dict]:
    with zipfile.ZipFile(path) as z:
        gj = json.loads(z.read("eth_admin1.geojson"))
    out = []
    for f in gj["features"]:
        p = f["properties"]
        out.append({
            "pcode": p["adm1_pcode"],
            "name": p["adm1_name"],
            "area_km2": round(float(p["area_sqkm"])),
            "contested": p["adm1_name"] == CONTESTED,
            "valid_from": p.get("valid_from"),
            "geom": shape(f["geometry"]),
        })
    return sorted(out, key=lambda r: r["pcode"])


def _round(coords, nd=4):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], nd), round(coords[1], nd)]
    return [_round(c, nd) for c in coords]


def write_geojson(regions: list[dict]) -> None:
    feats = []
    for r in regions:
        g = mapping(r["geom"].simplify(SIMPLIFY_DEG, preserve_topology=True))
        feats.append({
            "type": "Feature",
            "properties": {"pcode": r["pcode"], "name": r["name"], "area_km2": r["area_km2"], "contested": r["contested"]},
            "geometry": {"type": g["type"], "coordinates": _round(g["coordinates"])},
        })
    gj = {"type": "FeatureCollection", "source": SOURCE, "source_url": HDX_PAGE, "features": feats}
    OUT_GEOJSON.write_text(json.dumps(gj, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_GEOJSON} ({OUT_GEOJSON.stat().st_size / 1e3:.0f} kB, {len(feats)} areas)")


def grid() -> tuple[np.ndarray, np.ndarray]:
    import netCDF4

    with netCDF4.Dataset(GRID_PATH) as ds:
        return np.asarray(ds["lat"][:], dtype=float), np.asarray(ds["lon"][:], dtype=float)


def write_weights(regions: list[dict]) -> None:
    lat, lon = grid()
    dlat, dlon = float(lat[1] - lat[0]), float(lon[1] - lon[0])
    offs = (np.arange(SAMPLES) + 0.5) / SAMPLES - 0.5
    out = []
    for r in regions:
        poly = prep(r["geom"])
        minx, miny, maxx, maxy = r["geom"].bounds
        ii = np.flatnonzero((lat + dlat / 2 >= miny) & (lat - dlat / 2 <= maxy))
        jj = np.flatnonzero((lon + dlon / 2 >= minx) & (lon - dlon / 2 <= maxx))
        cells = []
        for i in ii:
            for j in jj:
                n = sum(poly.contains(Point(lon[j] + dx * dlon, lat[i] + dy * dlat)) for dy in offs for dx in offs)
                if n:
                    cells.append([int(i), int(j), round(n / SAMPLES**2, 3)])
        if not cells:  # smaller than a sample spacing: use the cell with its centroid
            c = r["geom"].centroid
            cells = [[int(np.abs(lat - c.y).argmin()), int(np.abs(lon - c.x).argmin()), 1.0]]
        cover = sum(c[2] for c in cells)
        out.append({
            "pcode": r["pcode"], "name": r["name"], "area_km2": r["area_km2"], "contested": r["contested"],
            "cells": cells, "cell_equivalents": round(cover, 2),
        })
        print(f"  {r['pcode']} {r['name']:<22} {r['area_km2']:>7} km2  {len(cells):>4} cells ({cover:.1f} cell-equivalents)")
    payload = {
        "source": SOURCE,
        "source_url": HDX_PAGE,
        "valid_from": regions[0].get("valid_from"),
        "grid": {"lat0": float(lat[0]), "lon0": float(lon[0]), "dlat": dlat, "dlon": dlon, "nlat": int(lat.size), "nlon": int(lon.size)},
        "samples_per_cell": SAMPLES**2,
        "created": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "built_by": "scripts/35_build_regions.py",
        "regions": out,
    }
    OUT_WEIGHTS.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_WEIGHTS} ({OUT_WEIGHTS.stat().st_size / 1e3:.0f} kB)")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--refresh", action="store_true", help="download the boundaries again")
    args = ap.parse_args()
    if args.refresh or not RAW_PATH.exists():
        download(RAW_PATH)
    regions = load_admin1(RAW_PATH)
    write_geojson(regions)
    write_weights(regions)
    return 0


if __name__ == "__main__":
    sys.exit(main())
