"""End-of-season outlook: where a season under way is likely to end.

After K of a season's L dekads, the rain so far X is known. Each past
complete season j adds what fell in its own remaining dekads, R_j, giving
one scenario for the final total, X + R_j (about 45 of them since 1981).
The share of scenarios in each season-end tercile (1991-2020) is the chance
of ending below, near or above normal.

Scenarios are weighted towards past seasons of this season's ENSO phase:
the same-phase seasons are blended with all seasons as if all seasons were
ENSO_PRIOR more seasons of evidence, so a phase with few past seasons leans
on the full record. The likely range is the weighted 10th-90th percentile.

How far to trust it at this point of the season comes from a leave-one-out
hindcast: every past season is forecast in the same way from the others at
the same dekad, and scored with the ranked probability skill score against
always saying 1/3 each (RPSS > 0: better than climatology). Whether its
chances are honest (does a 70% chance come about 70% of the time?) comes
from the same hindcast, pooled over Ethiopia, the regions and the dekads in
each third of the season (reliability_record).
"""
from __future__ import annotations

import threading
import warnings

import numpy as np

from app.services.rainfall import drought, enso_rain, stats
from app.services.rainfall import season_progress as sp
from app.services.rainfall.outlook import PRIOR_YEARS, _rps

# Tested on leave-one-out hindcasts (Ethiopia and the grid, all seasons and
# points): weighting by ENSO raises early-Kiremt skill a lot (RPSS +0.04 with
# all seasons equal, +0.24 to +0.30 with the weighting), costs Belg 0.01-0.02
# and leaves Bega unchanged; 5 sits between the 3 and 10 tried.
ENSO_PRIOR = 5.0
LIKELY_MIN = 0.40  # a category needs this chance to be "favoured" (as in the ENSO outlook)
QUANTILES = (0.1, 0.5, 0.9)
CAT_KEYS = ("below", "near", "above")
# Chances run from about 2% to 96% (the pull towards a third keeps them off 0
# and 100), so the reliability table uses tenths rather than the seasonal
# outlook's bins.
REL_BINS = (0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.01)
STAGES = ("early", "middle", "late")


# --------------------------------------------------------------------------
# Core (works on any trailing shape: one series, or a grid)


def year_weights(phases: list[str | None], current: str | None, prior: float = ENSO_PRIOR) -> np.ndarray:
    """Weights (summing to 1) of past seasons: the same-phase ones blended
    with all of them, the record counting as `prior` seasons."""
    n = len(phases)
    if n == 0:
        return np.zeros(0)
    same = np.array([p == current for p in phases], dtype=float) if current else np.zeros(n)
    ns = same.sum()
    if ns == 0:
        return np.full(n, 1.0 / n)
    return same / (ns + prior) + (prior / (ns + prior)) / n


def weighted_quantiles(x: np.ndarray, w: np.ndarray, qs=QUANTILES) -> np.ndarray:
    """Weighted quantiles along axis 0 of x (n, ...), NaNs left out; (len(qs), ...)."""
    order = np.argsort(np.where(np.isfinite(x), x, np.inf), axis=0)
    xs = np.take_along_axis(x, order, axis=0)
    wb = np.broadcast_to(w.reshape((-1,) + (1,) * (x.ndim - 1)), x.shape)
    ws = np.where(np.isfinite(xs), np.take_along_axis(wb, order, axis=0), 0.0)
    cw = np.cumsum(ws, axis=0)
    tot = cw[-1]
    out = []
    with np.errstate(invalid="ignore", divide="ignore"):
        for q in qs:
            idx = np.argmax(cw >= q * tot, axis=0)
            v = np.take_along_axis(xs, idx[None], axis=0)[0]
            out.append(np.where(tot > 0, v, np.nan))
    return np.stack(out)


def category_probs(total: np.ndarray, w: np.ndarray, e1: np.ndarray, e2: np.ndarray) -> np.ndarray:
    """total (n, ...): scenario final totals -> P(below), P(near), P(above),
    (3, ...), shrunk towards 1/3 each as if PRIOR_YEARS more seasons had
    split evenly (as the ENSO outlook does), so a few dozen scenarios never
    give 0 or 100%."""
    ok = np.isfinite(total)
    wb = w.reshape((-1,) + (1,) * (total.ndim - 1))
    wsum = np.sum(np.where(ok, wb, 0.0), axis=0)
    with np.errstate(invalid="ignore", divide="ignore"):
        below = np.sum(np.where(ok & (total < e1), wb, 0.0), axis=0) / wsum
        above = np.sum(np.where(ok & (total > e2), wb, 0.0), axis=0) / wsum
    p = np.stack([below, 1 - below - above, above])
    n = ok.sum(axis=0)
    return (p * n + PRIOR_YEARS / 3) / (n + PRIOR_YEARS)


def outlook_at(cum: np.ndarray, past: np.ndarray, phases: list[str | None], x: np.ndarray, K: int,
               current: str | None, e1: np.ndarray, e2: np.ndarray, full: bool = True) -> dict:
    """cum (year, L, ...) running totals; past: indices of the complete
    seasons to draw the rest of the season from; x: this season's total after
    K dekads. Returns the probabilities, the weighted quantiles of the final
    total, and of the running total at each later dekad (the fan)."""
    L = cum.shape[1]
    w = year_weights([phases[i] for i in past], current)
    rest = cum[past, L - 1] - cum[past, K - 1]
    total = x[None] + rest
    if not full:
        return {"probs": category_probs(total, w, e1, e2)}
    paths = x[None, None] + (cum[past, K - 1 :] - cum[past, K - 1 : K])  # (n, L-K+1, ...)
    return {
        "probs": category_probs(total, w, e1, e2),
        "q": weighted_quantiles(total, w),
        "fan": weighted_quantiles(paths, w),  # (3, L-K+1, ...)
    }


def hindcast_rpss(cum: np.ndarray, complete: np.ndarray, phases: list[str | None], K: int,
                  e1: np.ndarray, e2: np.ndarray) -> np.ndarray:
    """Leave-one-out RPSS of the method after K dekads, over the complete seasons."""
    L = cum.shape[1]
    idx = np.flatnonzero(complete)
    rps = np.zeros(cum.shape[2:])
    rps0 = np.zeros(cum.shape[2:])
    clim = np.full((3,) + cum.shape[2:], 1 / 3)
    for i in idx:
        others = idx[idx != i]
        o = outlook_at(cum, others, phases, cum[i, K - 1], K, phases[i], e1, e2, full=False)["probs"]
        fin = cum[i, L - 1]
        obs = np.where(np.isfinite(fin), np.where(fin < e1, -1.0, np.where(fin > e2, 1.0, 0.0)), np.nan)
        ok = np.isfinite(obs) & np.isfinite(o[0])
        rps += np.where(ok, _rps(o, obs), 0.0)
        rps0 += np.where(ok, _rps(clim, obs), 0.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(rps0 > 0, 1 - rps / rps0, np.nan)


# --------------------------------------------------------------------------
# Per season and year


_lock = threading.Lock()
_cache: dict = {}


def _compute(season: str, year: int) -> dict | None:
    """The outlook for every cell and area, or None for a complete season."""
    _, _, c, yi, K = sp._resolve(season, year)
    L = sp.season_len(season)
    if K >= L:
        return None
    classes = enso_rain.season_classes(season)
    years = c["years"]
    phases = [(classes.get(int(y)) or {}).get("enso") for y in years]
    current = sp._enso(season, int(years[yi]), classes)
    complete = (c["reached"] == L) & (np.arange(years.size) != yi)
    past = np.flatnonzero(complete)
    base = c["base"]

    def run(cum: np.ndarray) -> dict:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            e1, e2 = stats.nanpercentile(cum[base, L - 1], [100 / 3, 200 / 3], axis=0)
            normal = np.nanmean(cum[base, L - 1], axis=0)
        o = outlook_at(cum, past, phases, cum[yi, K - 1], K, current, e1, e2)
        o.update(normal=normal, rpss=hindcast_rpss(cum, complete, phases, K, e1, e2))
        return o

    grid = run(c["cum"].astype("float64"))
    area = run(c["area"])  # (year, L, area)
    return {"K": K, "L": L, "current": current, "n_past": int(past.size), "n_same": sum(phases[i] == current for i in past),
            "grid": grid, "area": area}


def get(season: str, year: int) -> dict | None:
    from app.services.ocean import enso_events

    key = (sp._key(), (enso_events.load_events() or {}).get("latest_month"), season, year)
    with _lock:
        if key in _cache:
            return _cache[key]
    out = _compute(season, year)
    with _lock:
        if any(k[:2] != key[:2] for k in _cache) or len(_cache) > 8:
            _cache.clear()
        _cache[key] = out
    return out


def _favoured(p: np.ndarray) -> np.ndarray:
    """Map value: −P(below) where below is favoured, +P(above) where above
    is, 0 where near is; NaN where no category reaches LIKELY_MIN or two tie
    at the top. Judged on whole percents, the precision the API gives."""
    q = np.round(np.nan_to_num(p, nan=-1) * 100)
    k = np.argmax(q, axis=0)
    top = np.max(q, axis=0)
    tie = (q == top).sum(axis=0) > 1
    v = np.where(k == 0, -top, np.where(k == 2, top, 0.0))
    return np.where(np.isfinite(p).all(axis=0) & (top >= LIKELY_MIN * 100) & ~tie, v, np.nan)


def _fav_key(p: np.ndarray) -> str | None:
    """An area's favoured category, on the whole percents the API gives: the
    single most likely, at LIKELY_MIN or more; none on a tie for the top."""
    v = [round(float(x) * 100) for x in p]
    top = max(v)
    if top < LIKELY_MIN * 100 or v.count(top) > 1:
        return None
    return CAT_KEYS[v.index(top)]


def area_summary(e: dict, a: int) -> dict | None:
    """One area's end-of-season numbers (index a: 0 Ethiopia, then regions)."""
    ar = e["area"]
    p = ar["probs"][:, a]
    n = ar["normal"][a]
    if not np.isfinite(p).all() or not (np.isfinite(n) and n > 0):
        return None
    q = ar["q"][:, a]
    return {
        "probs": {key: round(float(v) * 100, 0) for key, v in zip(CAT_KEYS, p)},
        "favoured": _fav_key(p),
        "median_mm": sp._r(q[1], 0),
        "median_pct": sp._r(q[1] / n * 100, 0),
        "p10_pct": sp._r(q[0] / n * 100, 0),
        "p90_pct": sp._r(q[2] / n * 100, 0),
        "rpss": sp._r(ar["rpss"][a], 2),
    }


def overview_part(season: str, year: int, wet: np.ndarray) -> dict | None:
    """Fields added to the season-so-far overview: the end-of-season maps
    and Ethiopia's and each region's odds."""
    e = get(season, year)
    if e is None:
        return None
    g = e["grid"]
    with np.errstate(invalid="ignore", divide="ignore"):
        med_anom = np.where(wet, (g["q"][1] / g["normal"] - 1) * 100, np.nan)
    likely = np.where(wet, _favoured(g["probs"]), np.nan)
    rp = g["rpss"]
    w = sp._data()["w"]
    good = wet & np.isfinite(rp) & (w > 0)
    skill_share = float(np.sum(np.where(good & (rp > 0), w, 0)) / max(np.sum(np.where(good, w, 0)), 1e-9) * 100)
    n_areas = e["area"]["probs"].shape[-1]
    return {
        "enso": e["current"],
        "n_past": e["n_past"],
        "n_same_phase": int(e["n_same"]),
        "enso_prior": ENSO_PRIOR,
        "likely": drought._grid(likely, 0),
        "median_anom_pct": drought._grid(med_anom, 0),
        "skill_area_pct": round(skill_share),
        "areas": [area_summary(e, a) for a in range(n_areas)],
    }


def series_part(season: str, year: int, cell: tuple[int, int] | None, area: int | None) -> dict | None:
    """The fan (10th / 50th / 90th percentile of the running total from the
    latest dekad to the season's end) and the odds for one place."""
    e = get(season, year)
    if e is None:
        return None
    src = e["grid"] if cell is not None else e["area"]
    sel = (slice(None), slice(None)) + (cell if cell is not None else (area,))
    fan = src["fan"][sel]  # (3, L-K+1)
    p = src["probs"][(slice(None),) + (cell if cell is not None else (area,))]
    n = float(src["normal"][cell if cell is not None else area])
    q = src["q"][(slice(None),) + (cell if cell is not None else (area,))]
    if not np.isfinite(p).all() or not (np.isfinite(n) and n > 0):
        return None
    rp = src["rpss"][cell if cell is not None else area]
    return {
        "from": e["K"] - 1,
        "p10": [sp._r(v, 0) for v in fan[0]],
        "p50": [sp._r(v, 0) for v in fan[1]],
        "p90": [sp._r(v, 0) for v in fan[2]],
        "probs": {key: round(float(v) * 100, 0) for key, v in zip(CAT_KEYS, p)},
        "favoured": _fav_key(p),
        "median_pct": sp._r(q[1] / n * 100, 0),
        "p10_pct": sp._r(q[0] / n * 100, 0),
        "p90_pct": sp._r(q[2] / n * 100, 0),
        "rpss": sp._r(rp, 2),
        "enso": e["current"],
        "n_past": e["n_past"],
        "n_same_phase": int(e["n_same"]),
    }


# --------------------------------------------------------------------------
# Are the chances honest? (reliability of the hindcast)


def stage_dekads(L: int) -> dict[str, tuple[int, int]]:
    """Thirds of a season of L dekads, by dekads in (1 to L-1; after all L
    the season is over): first and last K of each."""
    a, b = L // 3, 2 * L // 3
    return {"early": (1, a), "middle": (a + 1, b), "late": (b + 1, L - 1)}


def stage_of(K: int, L: int) -> str | None:
    for name, (k0, k1) in stage_dekads(L).items():
        if k0 <= K <= k1:
            return name
    return None


def _hindcast_rows(season: str) -> tuple[dict[int, list[dict]], dict]:
    """Leave-one-out end-of-season chances for Ethiopia and every region,
    after each K dekads of every complete season: {K: [{year, end, obs}]}."""
    c = sp._cube(season)
    L = sp.season_len(season)
    years = c["years"]
    classes = enso_rain.season_classes(season)
    phases = [(classes.get(int(y)) or {}).get("enso") for y in years]
    idx = np.flatnonzero(c["reached"] == L)
    cum = c["area"]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        e1, e2 = stats.nanpercentile(cum[c["base"], L - 1], [100 / 3, 200 / 3], axis=0)
    rows: dict[int, list[dict]] = {}
    for K in range(1, L):
        out = rows.setdefault(K, [])
        for i in idx:
            p = outlook_at(cum, idx[idx != i], phases, cum[i, K - 1], K, phases[i], e1, e2, full=False)["probs"]
            fin = cum[i, L - 1]
            for a in range(cum.shape[2]):
                if not (np.isfinite(fin[a]) and np.isfinite(p[:, a]).all()):
                    continue
                obs = -1 if fin[a] < e1[a] else (1 if fin[a] > e2[a] else 0)
                out.append({"year": int(years[i]), "end": [float(v) for v in p[:, a]], "obs": obs})
    used = [int(years[i]) for i in idx]
    # Areas with a rainy season this time of year (one region has none in Bega).
    n_areas = int(np.isfinite(cum[idx, L - 1]).any(axis=0).sum()) if idx.size else 0
    return rows, {"L": L, "n_areas": n_areas, "first_year": min(used) if used else None,
                  "last_year": max(used) if used else None, "n_seasons": len(used)}


_rel_cache: dict = {}


def reliability_record(season: str) -> dict:
    """Every end-of-season chance the method gave in past seasons, left out
    of its own odds, grouped by size for each third of the season: when it
    said about X%, did that category come about X% of the time?"""
    from app.services.ocean import enso_events
    from app.services.rainfall import track_record

    key = (sp._key(), (enso_events.load_events() or {}).get("latest_month"), season)
    with _lock:
        if key in _rel_cache:
            return _rel_cache[key]
    rows, info = _hindcast_rows(season)
    L = info["L"]
    stages = []
    for name, (k0, k1) in stage_dekads(L).items():
        rr = [r for K in range(k0, k1 + 1) for r in rows.get(K, [])]
        stages.append({
            "key": name, "from_dekad": k0, "to_dekad": k1,
            "bins": track_record.reliability(rr, "end", REL_BINS),
            "favoured": track_record.reliability(rr, "end", (LIKELY_MIN - 1e-9, 1.01))[0],
        })
    out = {
        "season": season, "season_label": sp.SEASON_LABELS[season], "n_dekads": L,
        "first_year": info["first_year"], "last_year": info["last_year"], "n_seasons": info["n_seasons"],
        "areas": info["n_areas"], "likely_min_pct": round(LIKELY_MIN * 100), "stages": stages,
        "note": {"draws": track_record.REL_DRAWS, "min_seasons": track_record.REL_MIN_SEASONS,
                 "few_seasons": track_record.REL_FEW_SEASONS},
    }
    with _lock:
        if any(k[:2] != key[:2] for k in _rel_cache):
            _rel_cache.clear()
        _rel_cache[key] = out
    return out


def prewarm() -> None:
    """Build the current season's outlook and its reliability. Never raises."""
    try:
        season, year = sp.current()
        get(season, year)
        reliability_record(season)
    except Exception as exc:  # pragma: no cover - logged, computed on demand
        sp.log.warning("End-of-season prewarm failed: %s", exc)
