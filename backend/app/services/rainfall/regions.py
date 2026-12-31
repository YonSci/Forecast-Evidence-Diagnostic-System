"""Regional summaries: drought now, rainfall in past El Niño / La Niña
seasons, and the ENSO rainfall outlook, for each of Ethiopia's regions.

Regions: OCHA COD-AB admin-1 (scripts/35_build_regions.py), as area weights
on the CHIRPS 0.25-degree grid (the share of each cell inside the region,
times cos(latitude)). The area OCHA marks as contested is left out.

For a season, a region's rainfall is the area-weighted mean seasonal total
over the cells where it is that region's rainy season (1991-2020 mean of at
least enso_rain.MIN_CLIM_MM). Its categories are terciles of that series
over 1991-2020. The outlook and its skill use the same method as the
Ethiopia average in app.services.rainfall.outlook, on the region series:
P(category | phase) from past seasons of each phase, shrunk towards 1/3,
weighted by the NMME phase odds; skill from a leave-one-out hindcast (RPSS
over all seasons, hit rate over El Niño and La Niña seasons).
"""
from __future__ import annotations

import json
import warnings
from functools import lru_cache

import numpy as np

from app.config import STATIC_DATA
from app.services.rainfall import drought, enso_rain, outlook, stats

WEIGHTS_PATH = STATIC_DATA / "rainfall" / "eth_regions.json"
# Under this many cell-equivalents a region is flagged as "small": its
# numbers come from one or two 0.25-degree cells, mostly outside it.
SMALL_CELLS = 2.0
# Under this share of a region in its rainy season, the season is flagged
# as a minor one there.
MINOR_SEASON_SHARE = 0.25


class RegionsUnavailable(Exception):
    """No regional data for this request."""


@lru_cache(maxsize=1)
def _regions() -> dict:
    if not WEIGHTS_PATH.exists():
        raise RegionsUnavailable("The region weights file is missing; run scripts/35_build_regions.py.")
    j = json.loads(WEIGHTS_PATH.read_text(encoding="utf-8"))
    g = j["grid"]
    lat = g["lat0"] + g["dlat"] * np.arange(g["nlat"])
    coslat = np.cos(np.deg2rad(lat))
    regs = [r for r in j["regions"] if not r["contested"]]
    W = np.zeros((len(regs), g["nlat"], g["nlon"]))
    for k, r in enumerate(regs):
        for i, jj, f in r["cells"]:
            W[k, i, jj] = f * coslat[i]
    return {
        "regions": [{key: r[key] for key in ("pcode", "name", "area_km2", "cell_equivalents")} for r in regs],
        "excluded": [{"name": r["name"], "area_km2": r["area_km2"]} for r in j["regions"] if r["contested"]],
        "W": W,
        "source": j["source"],
        "source_url": j.get("source_url"),
    }


MEANS_BLOCK_BYTES = 4 * 2**20  # per block of leading slices, as float64


def _means(field: np.ndarray, W: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Area-weighted mean of field (..., lat, lon) over each region's finite
    cells, and the share of the region's weight those cells carry.

    Done a block of leading slices at a time: the finite mask and the
    zero-filled copy of a (year, dekad, lat, lon) cube are otherwise several
    full-size temporaries at once (the start-up memory peak). Each output
    element is the same einsum over its own lat x lon, so the result is the
    same as in one go."""
    lead = field.shape[:-2]
    flat = field.reshape((-1,) + field.shape[-2:])
    n = flat.shape[0]
    step = max(1, MEANS_BLOCK_BYTES // (8 * flat.shape[1] * flat.shape[2]))
    num = den = None
    for s in range(0, n, step):
        part = flat[s : s + step]
        ok = np.isfinite(part)
        f = np.where(ok, part, 0.0)
        a = np.einsum("...ij,rij->...r", f, W)
        b = np.einsum("...ij,rij->...r", ok.astype(float), W)
        if num is None:
            num = np.empty((n, W.shape[0]), dtype=a.dtype)
            den = np.empty((n, W.shape[0]), dtype=b.dtype)
        num[s : s + step], den[s : s + step] = a, b
    if num is None:  # no leading slices
        num = np.empty((0, W.shape[0]))
        den = np.empty((0, W.shape[0]))
    num = num.reshape(lead + (W.shape[0],))
    den = den.reshape(lead + (W.shape[0],))
    with np.errstate(invalid="ignore", divide="ignore"):
        return num / den, den / W.sum(axis=(1, 2))


def _r(v, nd: int = 1):
    return None if v is None or not np.isfinite(v) else round(float(v), nd)


def _season_series(season: str) -> dict:
    """Per region and year: the mean seasonal total over rainy-season cells."""
    data = enso_rain._data()
    s = data["seasons"][season]
    W = _regions()["W"]
    tot = np.where(s["wet"][None], s["tot"], np.nan)  # dry-season cells out
    series, _ = _means(tot, W)  # (year, region)
    _, wet_share = _means(np.where(s["wet"], 1.0, np.nan), W)
    years = data["years"]
    done = s["done"]
    series[~done] = np.nan
    base = (years >= enso_rain.BASE_YEARS[0]) & (years <= enso_rain.BASE_YEARS[1]) & done
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(series[base], axis=0)
        t1, t2 = stats.nanpercentile(series[base], [100 / 3, 200 / 3], axis=0)
    return {"years": years, "done": done, "series": series, "normal": normal, "t1": t1, "t2": t2, "wet_share": wet_share}


def _phase_stats(cats: list[int | None], phases: list[str | None], driver: str = "enso") -> tuple[dict, dict | None]:
    """Shrunk P(category | phase) for each phase of the driver (ENSO or the
    IOD), and the leave-one-out skill."""
    drv = outlook.DRIVERS[driver]
    rows = [(p, c) for p, c in zip(phases, cats) if p in drv["phases"] and c is not None]
    by_phase = {}
    for ph in drv["phases"]:
        cs = [c for p, c in rows if p == ph]
        cnt = np.array([cs.count(c) for c in outlook.CATS], dtype=float)
        p = outlook._cond(cnt, np.array(float(len(cs))))
        by_phase[drv["keys"][ph]] = {
            "n": len(cs),
            "below": int(cnt[0]), "near": int(cnt[1]), "above": int(cnt[2]),
            "p_below": round(float(p[0]) * 100, 1), "p_near": round(float(p[1]) * 100, 1), "p_above": round(float(p[2]) * 100, 1),
        }
    if len(rows) < 10:
        return by_phase, None
    r_f = r_c = hits = n_hit = 0.0
    clim = np.array([1 / 3, 1 / 3, 1 / 3])[:, None]
    for k, (ph, obs) in enumerate(rows):
        others = [c for j, (q, c) in enumerate(rows) if j != k and q == ph]
        cnt = np.array([others.count(c) for c in outlook.CATS], dtype=float)
        p = outlook._cond(cnt, np.array(float(len(others))))
        o = np.array([float(obs)])
        r_f += float(outlook._rps(p[:, None], o)[0])
        r_c += float(outlook._rps(clim, o)[0])
        if ph in drv["active"]:  # see outlook.py on why neutral seasons are left out
            hits += float(outlook._hit(p, np.array(float(obs))))
            n_hit += 1
    return by_phase, {
        "rpss": round(1 - r_f / r_c, 2),
        "hit_pct": round(hits / n_hit * 100) if n_hit else None,
        "hit_n": int(n_hit),
        "n": len(rows),
    }


# "Which ocean here": each region's own leave-one-out RPSS for ENSO and for
# the IOD, on the seasons with both phases known. Shown, not used to pick the
# region's outlook (that follows outlook.season_driver): split in two halves
# of the record, the preferred ocean of most regions does not hold up.
OCEAN_CLOSE = 0.02  # RPSS gap under which the two are called about equal
OCEAN_MIN_SKILL = 0.05  # below this, "no demonstrated skill", as elsewhere (bulletin.WEAK_SKILL)
OCEAN_MIN_SEASONS = 20


def _rpss_pair(rows: list[tuple[str, str, int]], score: range | list[int], train: range | list[int] | None = None) -> dict[str, float]:
    """Leave-one-out RPSS of ENSO alone and the IOD alone over `score`
    seasons, each forecast from the `train` seasons (all others by default)."""
    train = list(range(len(rows))) if train is None else list(train)
    r = {"enso": 0.0, "iod": 0.0}
    clim = 0.0
    c3 = np.array([1 / 3, 1 / 3, 1 / 3])[:, None]
    for t in score:
        o = np.array([float(rows[t][2])])
        for k, col in (("enso", 0), ("iod", 1)):
            cs = [rows[j][2] for j in train if j != t and rows[j][col] == rows[t][col]]
            cnt = np.array([cs.count(c) for c in outlook.CATS], dtype=float)
            r[k] += float(outlook._rps(outlook._cond(cnt, np.array(float(len(cs))))[:, None], o)[0])
        clim += float(outlook._rps(c3, o)[0])
    return {k: 1 - v / clim for k, v in r.items()}


def _leader(sc: dict[str, float]) -> str:
    best = max(sc, key=sc.get)
    if sc[best] < OCEAN_MIN_SKILL:
        return "neither"
    return "close" if abs(sc["enso"] - sc["iod"]) < OCEAN_CLOSE else best


def _ocean_record(cats: list[int | None], ens: list[str | None], iod: list[str | None]) -> dict | None:
    """One region's ENSO and IOD skill, its leader, and the split-half check:
    the ocean preferred in the first half of the record, and the one that did
    better in the second half when forecast from the first."""
    rows = [(e, i, c) for e, i, c in zip(ens, iod, cats)
            if e in enso_rain.PHASES and i in enso_rain.IOD_PHASES and c is not None]
    if len(rows) < OCEAN_MIN_SEASONS:
        return None
    # Rounded as shown, so the leader always matches the figures beside it.
    sc = {k: round(v, 2) for k, v in _rpss_pair(rows, range(len(rows))).items()}
    h = len(rows) // 2
    first = _rpss_pair(rows, range(h), range(h))
    second = _rpss_pair(rows, range(h, len(rows)), range(h))
    return {
        "enso": sc["enso"], "iod": sc["iod"], "n": len(rows), "leader": _leader(sc),
        "first_half": max(first, key=first.get), "second_half": max(second, key=second.get),
    }


def _tercile(v: float, t1: float, t2: float) -> int | None:
    return enso_rain._tercile(v, t1, t2)


def summary(season: str) -> dict:
    """Every region: drought now (SPI-3 / SPI-12, latest month), the season's
    normal and its record in past El Niño / neutral / La Niña seasons, the
    NMME-weighted outlook for the next such season, and that method's skill."""
    if season not in enso_rain.SEASON_LABELS:
        raise RegionsUnavailable(f"Unknown season '{season}'.")
    reg = _regions()
    W = reg["W"]

    dd, z3 = drought.spi(3)
    _, z12 = drought.spi(12)
    spi3, cover3 = _means(z3[-1], W)
    spi12, _ = _means(z12[-1], W)
    in_drought, _ = _means(np.where(np.isfinite(z3[-1]), (z3[-1] <= -1).astype(float), np.nan), W)
    month = drought.month_str(int(dd["months"][-1]))

    ss = _season_series(season)
    classes = enso_rain.season_classes(season)
    years = [int(y) for y in ss["years"]]
    phases = [(classes.get(y) or {}).get("enso") for y in years]
    iods = [(classes.get(y) or {}).get("iod") for y in years]
    nmme = outlook.nmme_phase_probs(season)
    # The ocean the outlooks follow for this season (outlook.season_driver):
    # each region's odds from it, alongside the ENSO ones.
    driver = outlook.season_driver(season)
    d_phases = phases if driver == "enso" else iods
    d_nmme = nmme if driver == "enso" else outlook.nmme_phase_probs(season, driver)
    d_keys = list(outlook.DRIVERS[driver]["keys"].values())
    last_done = max((i for i, d in enumerate(ss["done"]) if d), default=None)

    rows = []
    for k, r in enumerate(reg["regions"]):
        ser = ss["series"][:, k]
        t1, t2, normal = ss["t1"][k], ss["t2"][k], ss["normal"][k]
        cats = [_tercile(float(v), t1, t2) if np.isfinite(v) else None for v in ser]
        by_phase, skill = _phase_stats(cats, phases)
        anom = {}
        for ph in enso_rain.PHASES:
            vals = [ser[i] for i, p in enumerate(phases) if p == ph and np.isfinite(ser[i])]
            anom[outlook.PHASE_KEYS[ph]] = _r((np.mean(vals) / normal - 1) * 100, 0) if vals and normal > 0 else None
        out_probs = None
        if nmme:
            w = {"el_nino": nmme["el_nino"], "neutral": nmme["neutral"], "la_nina": nmme["la_nina"]}
            out_probs = {
                c: round(sum(w[p] / 100 * by_phase[p][f"p_{c}"] for p in w), 1) for c in ("below", "near", "above")
            }
        # The record by IOD phase (1982 on), alongside the ENSO one.
        iod_by, iod_skill = _phase_stats(cats, iods, "iod")
        iod_anom = {}
        for ph, key in outlook.DRIVERS["iod"]["keys"].items():
            vals = [ser[i] for i, p in enumerate(iods) if p == ph and np.isfinite(ser[i])]
            iod_anom[key] = _r((np.mean(vals) / normal - 1) * 100, 0) if vals and normal > 0 else None
        d_by, d_skill = (by_phase, skill) if driver == "enso" else (iod_by, iod_skill)
        d_probs = None
        if d_nmme:
            d_probs = {c: round(sum(d_nmme[p] / 100 * d_by[p][f"p_{c}"] for p in d_keys), 1) for c in ("below", "near", "above")}
        latest = None
        if last_done is not None and np.isfinite(ser[last_done]):
            latest = {
                "year": years[last_done],
                "anom_pct": _r((ser[last_done] / normal - 1) * 100, 0),
                "category": cats[last_done],
                "enso": phases[last_done],
            }
        rows.append({
            **r,
            "small": r["cell_equivalents"] < SMALL_CELLS,
            "drought": {
                "month": month,
                "spi3": _r(spi3[k], 2),
                "spi12": _r(spi12[k], 2),
                "pct_in_drought": _r(in_drought[k] * 100 if np.isfinite(in_drought[k]) else np.nan, 0),
                "assessed_pct": _r(cover3[k] * 100, 0),
            },
            "season": {
                "normal_mm": _r(normal, 0),
                "rainy_share_pct": _r(ss["wet_share"][k] * 100, 0),
                "minor": bool(not np.isfinite(ss["wet_share"][k]) or ss["wet_share"][k] < MINOR_SEASON_SHARE),
                "anom_pct": anom,
                "by_phase": by_phase,
                "skill": skill,
                "outlook": out_probs,
                "latest": latest,
                "driven": {"driver": driver, "outlook": d_probs, "skill": d_skill, "by_phase": d_by},
                "oceans": _ocean_record(cats, phases, iods),
                "iod": {"anom_pct": iod_anom, "by_phase": iod_by},
            },
        })
    return {
        "season": season,
        "season_label": enso_rain.SEASON_LABELS[season],
        "drought_month": month,
        "nmme": nmme,
        "driver": driver,
        "driver_nmme": d_nmme,
        "ocean_stability": {
            "agree": sum(1 for r in rows if (o := r["season"]["oceans"]) and o["first_half"] == o["second_half"]),
            "n": sum(1 for r in rows if r["season"]["oceans"]),
        },
        "regions": rows,
        "excluded": reg["excluded"],
        "base": f"{enso_rain.BASE_YEARS[0]}–{enso_rain.BASE_YEARS[1]}",
        "boundaries": reg["source"],
        "boundaries_url": reg["source_url"],
        "source": enso_rain.SOURCE,
    }


def detail(pcode: str, season: str) -> dict:
    """One region: its seasonal rainfall in every year with the ENSO and IOD
    phases, and its area-mean SPI-3 for every month."""
    reg = _regions()
    idx = next((k for k, r in enumerate(reg["regions"]) if r["pcode"] == pcode), None)
    if idx is None:
        raise RegionsUnavailable(f"Unknown region '{pcode}'.")
    if season not in enso_rain.SEASON_LABELS:
        raise RegionsUnavailable(f"Unknown season '{season}'.")
    ss = _season_series(season)
    classes = enso_rain.season_classes(season)
    ser = ss["series"][:, idx]
    t1, t2, normal = ss["t1"][idx], ss["t2"][idx], ss["normal"][idx]
    years = []
    for y, v in zip(ss["years"], ser):
        if not np.isfinite(v):
            continue
        c = classes.get(int(y)) or {}
        years.append({
            "year": int(y),
            "mm": _r(v, 0),
            "anom_pct": _r((v / normal - 1) * 100, 0),
            "category": _tercile(float(v), t1, t2),
            "enso": c.get("enso"),
            "strength": c.get("strength"),
            "iod": c.get("iod"),
            "dmi": c.get("dmi"),
        })
    dd, z3 = drought.spi(3)
    spi_series, cover = _means(z3, reg["W"][idx : idx + 1])
    months = [drought.month_str(int(m)) for m in dd["months"]]
    return {
        **reg["regions"][idx],
        "season": season,
        "season_label": enso_rain.SEASON_LABELS[season],
        "normal_mm": _r(normal, 0),
        "years": years,
        "spi3": {
            "months": months[2:],
            "values": [_r(v, 2) if c >= 0.1 else None for v, c in zip(spi_series[2:, 0], cover[2:, 0])],
        },
    }
