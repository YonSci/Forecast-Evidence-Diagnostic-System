"""ENSO- or IOD-based rainfall outlook for Ethiopia: the chance of a below-,
near- or above-normal season at every CHIRPS cell, given the chances of
El Niño, neutral and La Niña (driver "enso") or of a positive, neutral or
negative Indian Ocean Dipole (driver "iod").

    P(category) = sum over phases of P(phase) x P(category | phase)

P(category | phase) is how often that category (1991-2020 terciles) came in
past seasons of that phase (NOAA ONI classification, 1981 on; for the IOD
the season-mean DMI, +/-0.4 degC, 1982 on), shrunk
towards climatology (1/3 each) with a weight of PRIOR_YEARS seasons, since
there are only about 9-30 past seasons per phase:

    P(c | phase) = (count_c + PRIOR_YEARS / 3) / (n + PRIOR_YEARS)

The phase chances come from the NMME outlook (app.services.ocean.
nmme_outlook) or are set by the user. The endpoint sends P(category | phase)
for each phase, so the page recombines them instantly.

Skill: a leave-one-out hindcast. Each past season is "forecast" from all
other seasons, knowing its actual ENSO phase, and scored with the ranked
probability skill score (RPSS) against always forecasting 1/3 each. RPSS > 0
means the ENSO relation helped there; it is an upper bound for a real
forecast, which never knows the phase for certain.

The hit rate (how often the favoured category came) counts El Niño and
La Niña seasons only. Neutral seasons' odds are close to a third each, and
leave-one-out penalises them: when past neutral seasons split evenly, the
held-out season's own category is always the rarest of the rest, so it would
never be "hit" -- a hit rate under the 33 % chance level for a method that
works well in El Niño and La Niña years.
"""
from __future__ import annotations

import warnings

import numpy as np

from app.services.rainfall.enso_rain import (
    IOD_PHASES,
    PHASES,
    SEASON_LABELS,
    SOURCE,
    RainfallUnavailable,
    _bounds,
    _data,
    _grid,
    _tercile,
    season_classes,
)

PRIOR_YEARS = 3.0
CATS = (-1, 0, 1)
CAT_KEYS = ("below", "near", "above")
PHASE_KEYS = {"El Niño": "el_nino", "Neutral": "neutral", "La Niña": "la_nina"}
ACTIVE_PHASES = ("El Niño", "La Niña")  # seasons counted in the hit rate
# Per driver: the phases, their payload keys, the phases counted in the hit
# rate, and the season_classes field holding each season's phase.
DRIVERS = {
    "enso": {"phases": PHASES, "keys": PHASE_KEYS, "active": ACTIVE_PHASES, "field": "enso"},
    "iod": {
        "phases": IOD_PHASES,
        "keys": {"Positive": "positive", "Neutral": "neutral", "Negative": "negative"},
        "active": ("Positive", "Negative"),
        "field": "iod",
    },
}
MIN_HIT_SEASONS = 8


def _phase_years(season: str, field: str = "enso") -> tuple[np.ndarray, list[str | None]]:
    """Indices into the data's years with a finished season, and each one's
    phase (ENSO, or IOD with field="iod"; None where unknown)."""
    data = _data()
    s = data["seasons"][season]
    classes = season_classes(season)
    idx, phases = [], []
    for i, (y, d) in enumerate(zip(data["years"], s["done"])):
        if d:
            idx.append(i)
            phases.append((classes.get(int(y)) or {}).get(field))
    return np.array(idx, dtype=int), phases


def _cond(counts: np.ndarray, n: np.ndarray) -> np.ndarray:
    """Shrunk conditional probabilities from category counts (3, ...) and totals (...)."""
    return (counts + PRIOR_YEARS / 3.0) / (n + PRIOR_YEARS)


def _rps(p: np.ndarray, obs: np.ndarray) -> np.ndarray:
    """Ranked probability score for 3 ordered categories; p is (3, ...),
    obs holds -1/0/1 (NaN where missing)."""
    f1, f2 = p[0], p[0] + p[1]
    o1 = (obs == -1).astype(float)
    o2 = (obs <= 0).astype(float)
    return (f1 - o1) ** 2 + (f2 - o2) ** 2


def build(season: str, driver: str = "enso") -> dict:
    if season not in SEASON_LABELS:
        raise RainfallUnavailable(f"Unknown season '{season}'.")
    if driver not in DRIVERS:
        raise RainfallUnavailable(f"Unknown driver '{driver}'.")
    drv = DRIVERS[driver]
    data = _data()
    s = data["seasons"][season]
    idx, phases = _phase_years(season, drv["field"])
    cat = s["cat"][idx]  # (years, lat, lon), -1/0/1/NaN
    valid = np.isfinite(cat)
    ph = np.array([p or "" for p in phases])
    ww = s["eth_w"]
    wsum = ww.sum()

    cond: dict[str, dict] = {}
    counts_by_phase: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for phase in drv["phases"]:
        sel = ph == phase
        counts = np.stack([((cat[sel] == c) & valid[sel]).sum(axis=0) for c in CATS]).astype(float)
        n = valid[sel].sum(axis=0).astype(float)
        counts_by_phase[phase] = (counts, n)
        p = np.where(s["wet"] & (n > 0), _cond(counts, n), np.nan)
        # Ethiopia: area-weighted mean of the cell probabilities (linear, so
        # the page can combine phases with the same weights).
        eth = [float(np.nansum(np.where(np.isfinite(p[k]), p[k] * ww, 0.0)) / wsum) for k in range(3)]
        years = [int(data["years"][i]) for i, q in zip(idx, phases) if q == phase]
        cond[drv["keys"][phase]] = {
            "n": len(years),
            "years": years,
            **{f"p_{k}": _grid(p[j] * 100, 0) for j, k in enumerate(CAT_KEYS)},
            "ethiopia": {k: round(eth[j] * 100, 1) for j, k in enumerate(CAT_KEYS)},
        }

    # Leave-one-out hindcast with the season's actual phase.
    rps_sum = np.zeros(cat.shape[1:])
    rps_clim = np.zeros(cat.shape[1:])
    hits = np.zeros(cat.shape[1:])
    n_hit = np.zeros(cat.shape[1:])
    n_scored = np.zeros(cat.shape[1:])
    clim_p = np.array([1 / 3, 1 / 3, 1 / 3])[:, None, None]
    eth_rows = []
    for t, phase in enumerate(phases):
        if phase not in counts_by_phase:
            continue
        counts, n = counts_by_phase[phase]
        obs = cat[t]
        ok = np.isfinite(obs)
        own = np.stack([(obs == c) & ok for c in CATS]).astype(float)
        p = _cond(counts - own, n - ok)
        rps_sum += np.where(ok, _rps(p, obs), 0.0)
        rps_clim += np.where(ok, _rps(np.broadcast_to(clim_p, p.shape), obs), 0.0)
        n_scored += ok
        if phase in drv["active"]:
            best = np.argmax(p, axis=0) - 1
            hits += np.where(ok, best == obs, False)
            n_hit += ok
        # Ethiopia average, same method on the area-mean series.
        e_obs = _tercile(float(s["eth_tot"][idx[t]]), s["eth_t1"], s["eth_t2"])
        if e_obs is not None:
            eth_rows.append((phase, e_obs, int(data["years"][idx[t]])))
    with np.errstate(invalid="ignore", divide="ignore"):
        rpss = np.where(s["wet"] & (n_scored >= 10), 1.0 - rps_sum / rps_clim, np.nan)
        hit = np.where(s["wet"] & (n_hit >= MIN_HIT_SEASONS), hits / n_hit * 100, np.nan)

    eth_skill = None
    if eth_rows:
        r_f = r_c = h = n_h = 0.0
        for k, (phase, e_obs, year) in enumerate(eth_rows):
            others = [o for j, (q, o, _) in enumerate(eth_rows) if j != k and q == phase]
            cnt = np.array([others.count(c) for c in CATS], dtype=float)
            p = (cnt + PRIOR_YEARS / 3) / (len(others) + PRIOR_YEARS)
            obs = np.array(float(e_obs))
            r_f += float(_rps(p[:, None], obs[None])[0])
            r_c += float(_rps(np.array([1 / 3, 1 / 3, 1 / 3])[:, None], obs[None])[0])
            if phase in drv["active"]:
                h += float(int(np.argmax(p)) - 1 == e_obs)
                n_h += 1
        eth_skill = {
            "rpss": round(1 - r_f / r_c, 2),
            "hit_pct": round(h / n_h * 100) if n_h else None,
            "hit_n": int(n_h),
            "n": len(eth_rows),
        }

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        good = np.isfinite(rpss)
        area_skill = round(float(np.sum(np.where(good & (rpss > 0), ww, 0.0)) / max(np.sum(np.where(good, ww, 0.0)), 1e-9) * 100), 0)

    lat, lon = data["lat"], data["lon"]
    classed_by = (
        "Seasons are classed by NOAA's Oceanic Niño Index (ONI)."
        if driver == "enso"
        else "Seasons are classed by their mean Dipole Mode Index (DMI, ERSSTv5): positive ≥ +0.4 °C, negative ≤ −0.4 °C."
    )
    return {
        "season": season,
        "driver": driver,
        "season_label": SEASON_LABELS[season],
        "lats": [round(float(v), 3) for v in lat],
        "lons": [round(float(v), 3) for v in lon],
        "bounds": _bounds(lat, lon),
        "conditional": cond,
        "skill": {
            "rpss": _grid(rpss, 2),
            "hit_pct": _grid(hit, 0),
            "ethiopia": eth_skill,
            "area_positive_pct": area_skill,
            "years": int(sum(p in drv["phases"] for p in phases)),
        },
        "prior_years": PRIOR_YEARS,
        "base": "1991–2020",
        "last_month": data["last_month"],
        "method": (
            "Chance of each category = Σ P(phase) × how often it happened in past seasons of that phase "
            f"({'1981' if driver == 'enso' else '1982'} on, shrunk towards 1/3 each with the weight of {PRIOR_YEARS:g} seasons). "
            f"Categories: 1991–2020 terciles. {classed_by}"
        ),
        "source": SOURCE,
    }


def nmme_phase_probs(season: str, driver: str = "enso") -> dict | None:
    """The next NMME forecast for this Ethiopian season, if the outlook covers it."""
    from app.services.ocean import nmme_outlook

    out = nmme_outlook.load_outlook() or {}
    for e in out.get("ethiopia_seasons", []):
        if e["season"] == season:
            if driver == "iod":
                p = e.get("iod_probs")
                if not p:
                    return None
                return {
                    "year": e["year"],
                    "run": out.get("run"),
                    "covered": e["covered"],
                    "partial": e["partial"],
                    "dmi": e["dmi"],
                    "positive": p["positive"],
                    "neutral": p["neutral"],
                    "negative": p["negative"],
                }
            p = e["probs"]
            return {
                "year": e["year"],
                "run": out.get("run"),
                "covered": e["covered"],
                "partial": e["partial"],
                "nino34": e["nino34"],
                "el_nino": p["el_nino"],
                "neutral": p["neutral"],
                "la_nina": p["la_nina"],
            }
    return None
