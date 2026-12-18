"""People and cropland in Ethiopia and its regions, and how much of each
lies where a rainfall condition holds now: rain so far in the driest or
wettest third, short-term drought (SPI-3), a long-term deficit (SPI-12), a
late onset of the season's rains or a dry spell since they started.

Built by scripts/37_build_exposure.py: WorldPop's 2026 population
projection (1 km, UN-adjusted) and ESA WorldCover 2021 cropland, summed by
region and 0.25-degree CHIRPS cell (the region grid of
app.services.rainfall.regions, index for index). A cell counts as under a
condition when its own value meets it, and all its people and cropland in
the region are counted: these are people living where the condition holds,
not people affected.
"""
from __future__ import annotations

import json
import logging
from functools import lru_cache

import numpy as np

from app.config import STATIC_DATA

log = logging.getLogger(__name__)

PATH = STATIC_DATA / "exposure" / "eth_exposure.json"
SPI_DRY = -1.0

# key, label, kind
CONDITIONS = (
    ("dry_now", "Rain so far in the driest third, or short-term drought (SPI-3)", "dry"),
    ("season_dry", "Rain so far in the driest third", "dry"),
    ("spi3", "Short-term drought (SPI-3 at or below −1)", "dry"),
    ("spi12", "Long-term deficit (SPI-12 at or below −1)", "dry"),
    ("onset_late", "Rains started late, or not started when due", "dry"),
    ("dry_spell", "A dry spell since the rains started", "dry"),
    ("season_wet", "Rain so far in the wettest third", "wet"),
)


class ExposureUnavailable(Exception):
    """No exposure layers are loaded."""


@lru_cache(maxsize=1)
def _load() -> dict:
    if not PATH.exists():
        raise ExposureUnavailable("The exposure file is missing; run scripts/37_build_exposure.py.")
    j = json.loads(PATH.read_text(encoding="utf-8"))
    g = j["grid"]
    pop, crop = {}, {}
    for r in j["regions"]:
        P, C = np.zeros((g["nlat"], g["nlon"])), np.zeros((g["nlat"], g["nlon"]))
        for i, jj, p, c in r["cells"]:
            P[i, jj], C[i, jj] = p, c
        pop[r["pcode"]], crop[r["pcode"]] = P, C
    pop["ET"] = sum(pop.values())
    crop["ET"] = sum(crop.values())
    return {"pop": pop, "crop": crop, "shape": (g["nlat"], g["nlon"]), "grid": g, "year": j["population_year"],
            "sources": j["sources"], "excluded": j["excluded"]}


def available() -> bool:
    try:
        _load()
        return True
    except Exception as exc:  # the record says so instead
        log.warning("Exposure layers not loaded: %s", exc)
        return False


def _grid(rows: list[list]) -> np.ndarray:
    return np.array([[np.nan if v is None else v for v in r] for r in rows], dtype=float)


# Onset status codes counted as late (app.services.rainfall.onset.STATUS):
# late, not started and already late, no onset.
ONSET_LATE_CODES = (2, 3, 4)


def condition_masks(category: list[list] | None, spi3: np.ndarray | None, spi12: np.ndarray | None,
                    onset_status: list[list] | None = None, spell_longest: list[list] | None = None) -> dict[str, np.ndarray]:
    """Cell masks for each condition, from the season-so-far tercile grid
    (-1 driest third, 1 wettest; None outside the rainy season), the
    latest SPI-3 and SPI-12 grids, the season's onset status grid and its
    longest run of dry dekads (2 or more: a dry spell). A condition with no
    data is left out."""
    shape = _load()["shape"]
    out: dict[str, np.ndarray] = {}
    with np.errstate(invalid="ignore"):
        if category is not None:
            cat = _grid(category)
            if cat.shape == shape:
                out["season_dry"] = cat == -1
                out["season_wet"] = cat == 1
        for key, z in (("spi3", spi3), ("spi12", spi12)):
            if z is not None and z.shape == shape:
                out[key] = np.nan_to_num(z, nan=0.0) <= SPI_DRY
        if onset_status is not None:
            st = _grid(onset_status)
            if st.shape == shape:
                out["onset_late"] = np.isin(st, ONSET_LATE_CODES)
        if spell_longest is not None:
            lg = _grid(spell_longest)
            if lg.shape == shape:
                out["dry_spell"] = np.nan_to_num(lg, nan=0.0) >= 2
    if "season_dry" in out or "spi3" in out:
        out["dry_now"] = out.get("season_dry", np.zeros(shape, bool)) | out.get("spi3", np.zeros(shape, bool))
    return out


def area(pcode: str, masks: dict[str, np.ndarray]) -> dict:
    """Totals for Ethiopia ('ET') or a region, and the people and cropland
    under each condition."""
    d = _load()
    if pcode not in d["pop"]:
        raise ExposureUnavailable(f"No exposure data for '{pcode}'.")
    P, C = d["pop"][pcode], d["crop"][pcode]
    tp, tc = float(P.sum()), float(C.sum())
    rows = []
    for key, label, kind in CONDITIONS:
        m = masks.get(key)
        if m is None:
            continue
        p, c = float(P[m].sum()), float(C[m].sum())
        rows.append({
            "key": key, "label": label, "kind": kind,
            "people": int(round(p)), "people_pct": round(100 * p / tp) if tp else None,
            "cropland_km2": round(c), "cropland_pct": round(100 * c / tc) if tc else None,
        })
    return {"population": int(round(tp)), "cropland_km2": round(tc), "rows": rows}


def cells(pcode: str, masks: dict[str, np.ndarray]) -> dict:
    """Every 0.25-degree cell with people or cropland in Ethiopia ('ET') or a
    region, for a map: [lat index, lon index, people, cropland km², condition
    flags, region index]. Bit n of the flags is set when the cell is under
    the n-th condition in `keys`. The region is the one holding most of the
    cell's people (cropland where it has none); a region's map has only its
    own share of cells on its border."""
    d = _load()
    if pcode not in d["pop"]:
        raise ExposureUnavailable(f"No exposure data for '{pcode}'.")
    P, C = d["pop"][pcode], d["crop"][pcode]
    keys = [k for k, _, _ in CONDITIONS if k in masks]
    codes = [k for k in d["pop"] if k != "ET"]
    weight = np.stack([d["pop"][k] + 1e-6 * d["crop"][k] for k in codes])
    dom = weight.argmax(axis=0)
    flags = np.zeros(P.shape, dtype=int)
    for n, k in enumerate(keys):
        flags |= masks[k].astype(int) << n
    out = [
        [int(i), int(j), int(round(P[i, j])), round(float(C[i, j]), 1), int(flags[i, j]), int(dom[i, j])]
        for i, j in np.argwhere((P >= 0.5) | (C >= 0.05))
    ]
    g = d["grid"]
    return {
        "grid": {"lat0": g["lat0"], "lon0": g["lon0"], "dlat": g["dlat"], "dlon": g["dlon"]},
        "keys": keys, "region_codes": codes, "cells": out,
    }


def people_text(n: int | float) -> str:
    """1.2 million, 430,000, 9,800: three significant figures at most."""
    n = float(n)
    if n >= 1e6:
        return f"{n / 1e6:.1f} million" if n < 1e8 else f"{n / 1e6:.0f} million"
    if n >= 1000:
        return f"{int(round(n, -3 if n >= 1e5 else -2)):,}"
    return f"{int(round(n, -1)) if n >= 100 else int(round(n)):,}"


def area_text(km2: int | float) -> str:
    """Square kilometres to three significant figures: 191,000 km², 4,040 km², 87 km²."""
    km2 = float(km2)
    if km2 >= 1000:
        nd = -(len(str(int(km2))) - 3)
        return f"{int(round(km2, nd)):,} km²"
    return f"{int(round(km2)):,} km²"


def meta() -> dict:
    d = _load()
    return {"population_year": d["year"], "sources": d["sources"], "excluded": d["excluded"]}
