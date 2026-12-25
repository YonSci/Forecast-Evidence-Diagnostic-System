"""Outlook track record: for every past Belg, Kiremt and Bega, what the
ENSO rainfall outlook (outlook.py, regions.py) would have said before the
season, next to what fell, for Ethiopia, each region and each cell.

The outlook is P(category) = sum over phases of P(phase) x P(category |
phase). Two versions are scored, both leave-one-out (the season itself is
left out of P(category | phase) and of the ENSO fit):

  * "beforehand": P(phase) from the ENSO odds as they could have been
    known a month before the season (ISSUE: at the start of the month
    before it begins), from the latest ONI then out and its 3-month change,
    by linear regression on every other year since 1950 of the season's
    Niño-3.4 (the value its ENSO phase is classified on), with normal
    errors: P(El Niño) = P(value >= +0.5), P(La Niña) = P(value <= -0.5).
    There is no archive of past NMME forecasts here, so this simple ENSO
    forecast stands in for them; NMME usually does at least as well.
  * "knowing the phase": P(phase) = 1 for the phase the season had. The
    best the method can do; the skill the ENSO & Rainfall tab reports.

iod_record() scores the same outlook driven by the Indian Ocean Dipole,
with NMME's archived IOD odds from the latest run out on the issue date
(chances from the IOD calibration refitted without that year), on the
seasons since 2018 -- about eight per season, so indicative -- next to
knowing the IOD phase and to ENSO on the same seasons.

Scores: the ranked probability skill score (RPSS) against always 1/3 each,
and, where one category reached LIKELY_MIN (40 %), how often it came. The
categories are 1991-2020 terciles of each area's seasonal total.
"""
from __future__ import annotations

import logging
import math
import threading

import numpy as np

from app.services.rainfall import enso_rain, outlook, regions

log = logging.getLogger(__name__)

ISSUE_MONTHS_BEFORE = 1
ENSO_THRESHOLD = 0.5
LIKELY_MIN = 0.40
FIRST_ENSO_YEAR = 1951
REL_BINS = (0.0, 0.2, 0.3, 0.4, 0.5, 0.6, 1.01)  # forecast-probability bins for the reliability table
VERSIONS = ("beforehand", "knowing")
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_CODES = ("DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ")


class TrackUnavailable(Exception):
    """No track record for this request."""


def _norm_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def _add(y: int, m: int, n: int) -> tuple[int, int]:
    k = y * 12 + (m - 1) + n
    return k // 12, k % 12 + 1


def issue_info(season: str, year: int) -> dict:
    """When the 'beforehand' outlook is issued, and the ONI season it uses:
    the latest out at the start of the issue month (the one ending the
    month before), centred on the month before that."""
    m0 = enso_rain.SEASON_MONTHS[season][0]
    iy, im = _add(year, m0, -ISSUE_MONTHS_BEFORE)
    cy, cm = _add(iy, im, -2)
    return {"issued": f"{iy}-{im:02d}-01", "issued_label": f"1 {_MONTHS[im - 1]} {iy}",
            "oni_centre": f"{cy}-{cm:02d}", "oni_season": f"{_CODES[cm - 1]} {cy}"}


def _oni() -> dict[str, float]:
    from app.services.ocean import enso_events

    s = (enso_events.load_events() or {}).get("oni_series") or {}
    start, vals = s.get("start"), s.get("values") or []
    if not start:
        return {}
    y0, m0 = (int(x) for x in start.split("-"))
    out = {}
    for n, v in enumerate(vals):
        if v is not None:
            y, m = _add(y0, m0, n)
            out[f"{y}-{m:02d}"] = float(v)
    return out


def enso_forecasts(season: str) -> dict[int, dict]:
    """{year: odds of each phase a month before the season, the inputs and
    the actual phase}, leave-one-out over 1951 on."""
    classes = enso_rain.season_classes(season)
    oni = _oni()
    rows = {}
    for y, c in classes.items():
        if y < FIRST_ENSO_YEAR or c.get("enso_value") is None:
            continue
        info = issue_info(season, y)
        cy, cm = (int(x) for x in info["oni_centre"].split("-"))
        py, pm = _add(cy, cm, -3)
        now, before = oni.get(info["oni_centre"]), oni.get(f"{py}-{pm:02d}")
        if now is None or before is None:
            continue
        rows[y] = {"oni": now, "trend": now - before, "value": float(c["enso_value"]), "phase": c.get("enso"), **info}
    years = sorted(rows)
    if len(years) < 20:
        raise TrackUnavailable("Too few years of ONI to fit the ENSO forecast.")
    X = np.array([[1.0, rows[y]["oni"], rows[y]["trend"]] for y in years])
    v = np.array([rows[y]["value"] for y in years])
    out = {}
    for k, y in enumerate(years):
        keep = np.arange(len(years)) != k
        beta, *_ = np.linalg.lstsq(X[keep], v[keep], rcond=None)
        resid = v[keep] - X[keep] @ beta
        sd = float(np.sqrt(resid @ resid / (keep.sum() - X.shape[1])))
        mean = float(X[k] @ beta)
        p_en = 1 - _norm_cdf((ENSO_THRESHOLD - mean) / sd)
        p_ln = _norm_cdf((-ENSO_THRESHOLD - mean) / sd)
        out[y] = {
            **rows[y],
            "mean": round(mean, 2), "sd": round(sd, 2),
            "el_nino": p_en, "la_nina": p_ln, "neutral": 1 - p_en - p_ln,  # rounded only for display
        }
    return out


# --------------------------------------------------------------------------
# Scoring one series of (phase, category) by year


def _cond_loo(phases: list[str | None], cats: list[int | None], t: int) -> dict[str, np.ndarray]:
    """Shrunk P(category | phase) from every season but t."""
    out = {}
    for ph in enso_rain.PHASES:
        cs = [c for j, (p, c) in enumerate(zip(phases, cats)) if j != t and p == ph and c is not None]
        cnt = np.array([cs.count(c) for c in outlook.CATS], dtype=float)
        out[ph] = outlook._cond(cnt, np.array(float(len(cs))))
    return out


def _rps1(p: np.ndarray, obs: int) -> float:
    return float(outlook._rps(p[:, None], np.array([float(obs)]))[0])


def _favoured(p: np.ndarray) -> int | None:
    k = int(np.argmax(p))
    return k - 1 if p[k] >= LIKELY_MIN - 1e-9 else None


def score_series(years: list[int], phases: list[str | None], cats: list[int | None], fc: dict[int, dict]) -> list[dict]:
    """Per year with a category, phase and ENSO forecast: both versions' probabilities."""
    out = []
    for t, (y, ph, c) in enumerate(zip(years, phases, cats)):
        if c is None or ph not in enso_rain.PHASES or y not in fc:
            continue
        cond = _cond_loo(phases, cats, t)
        f = fc[y]
        w = {"El Niño": f["el_nino"], "Neutral": f["neutral"], "La Niña": f["la_nina"]}
        before = sum(w[p] * cond[p] for p in enso_rain.PHASES)
        knowing = cond[ph]
        out.append({"year": y, "phase": ph, "obs": c, "beforehand": before, "knowing": knowing, "enso": f})
    return out


def summarize(rows: list[dict], version: str) -> dict | None:
    if len(rows) < 10:
        return None
    clim = np.array([1 / 3, 1 / 3, 1 / 3])
    r_f = sum(_rps1(r[version], r["obs"]) for r in rows)
    r_c = sum(_rps1(clim, r["obs"]) for r in rows)
    calls = [(r, _favoured(r[version])) for r in rows]
    calls = [(r, f) for r, f in calls if f is not None]
    hits = sum(f == r["obs"] for r, f in calls)
    below = [r for r, f in calls if f == -1]
    active = [(r, f) for r, f in calls if r["phase"] in outlook.ACTIVE_PHASES]
    return {
        "n": len(rows),
        "rpss": round(1 - r_f / r_c, 2) if r_c > 0 else None,
        "calls": len(calls),
        "hits": int(hits),
        "hit_pct": round(hits / len(calls) * 100) if calls else None,
        "below_calls": len(below),
        "below_hits": int(sum(r["obs"] == -1 for r in below)),
        "active_calls": len(active),
        "active_hits": int(sum(f == r["obs"] for r, f in active)),
    }


def reliability(rows: list[dict], version: str) -> list[dict]:
    """Pooled over categories: forecasts in each probability bin, and how
    often that category came."""
    out = []
    for lo, hi in zip(REL_BINS[:-1], REL_BINS[1:]):
        n = hit = 0
        psum = 0.0
        for r in rows:
            for k, c in enumerate(outlook.CATS):
                p = float(r[version][k])
                if lo <= p < hi:
                    n += 1
                    psum += p
                    hit += r["obs"] == c
        out.append({
            "lo": round(lo * 100), "hi": round(min(hi, 1.0) * 100), "n": n,
            "mean_pct": round(psum / n * 100) if n else None, "observed_pct": round(hit / n * 100) if n else None,
        })
    return out


# --------------------------------------------------------------------------
# Areas and cells


_lock = threading.Lock()
_cache: dict = {}


def _key() -> tuple:
    from app.services.ocean import enso_events

    return ((enso_events.load_events() or {}).get("latest_month"), enso_rain._data()["last_month"])


def _areas(season: str) -> list[dict]:
    """Ethiopia and every region: name, years, phases and categories."""
    data = enso_rain._data()
    s = data["seasons"][season]
    classes = enso_rain.season_classes(season)
    years = [int(y) for y in data["years"]]
    phases = [(classes.get(y) or {}).get("enso") for y in years]
    done = s["done"]
    eth = [enso_rain._tercile(float(v), s["eth_t1"], s["eth_t2"]) if d and np.isfinite(v) else None
           for v, d in zip(s["eth_tot"], done)]
    out = [{"pcode": "ET", "name": "Ethiopia", "cats": eth, "minor": False}]
    rs = regions._season_series(season)
    reg = regions._regions()["regions"]
    for a, meta in enumerate(reg):
        col = rs["series"][:, a]
        cats = [regions._tercile(float(v), float(rs["t1"][a]), float(rs["t2"][a])) if d and np.isfinite(v) else None
                for v, d in zip(col, rs["done"])]
        share = rs["wet_share"][a]
        out.append({
            "pcode": meta["pcode"], "name": meta["name"], "cats": cats,
            "small": meta["cell_equivalents"] < regions.SMALL_CELLS,
            "minor": bool(not np.isfinite(share) or share < regions.MINOR_SEASON_SHARE),
        })
    for a in out:
        a["years"], a["phases"] = years, phases
    return out


def _cells(season: str, fc: dict[int, dict]) -> dict:
    """RPSS at every cell for both versions (vectorised leave-one-out)."""
    data = enso_rain._data()
    s = data["seasons"][season]
    idx, phases = outlook._phase_years(season)
    years = [int(data["years"][i]) for i in idx]
    cat = s["cat"][idx]
    valid = np.isfinite(cat)
    ph = np.array([p or "" for p in phases])
    counts = {}
    for phase in enso_rain.PHASES:
        sel = ph == phase
        counts[phase] = (
            np.stack([((cat[sel] == c) & valid[sel]).sum(axis=0) for c in outlook.CATS]).astype(float),
            valid[sel].sum(axis=0).astype(float),
        )
    clim = np.full((3,) + cat.shape[1:], 1 / 3)
    rf = {v: np.zeros(cat.shape[1:]) for v in VERSIONS}
    rc = np.zeros(cat.shape[1:])
    n = np.zeros(cat.shape[1:])
    for t, (y, phase) in enumerate(zip(years, phases)):
        if phase not in counts or y not in fc:
            continue
        obs = cat[t]
        ok = np.isfinite(obs)
        own = np.stack([(obs == c) & ok for c in outlook.CATS]).astype(float)
        own_ph = {p: (own if p == phase else 0.0) for p in enso_rain.PHASES}
        cond = {p: outlook._cond(counts[p][0] - own_ph[p], counts[p][1] - (ok if p == phase else 0)) for p in enso_rain.PHASES}
        f = fc[y]
        w = {"El Niño": f["el_nino"], "Neutral": f["neutral"], "La Niña": f["la_nina"]}
        probs = {"beforehand": sum(w[p] * cond[p] for p in enso_rain.PHASES), "knowing": cond[phase]}
        for v in VERSIONS:
            rf[v] += np.where(ok, outlook._rps(probs[v], obs), 0.0)
        rc += np.where(ok, outlook._rps(clim, obs), 0.0)
        n += ok
    with np.errstate(invalid="ignore", divide="ignore"):
        return {v: np.where(s["wet"] & (n >= 10), 1 - rf[v] / rc, np.nan) for v in VERSIONS}


def _build(season: str) -> dict:
    if season not in enso_rain.SEASON_LABELS:
        raise TrackUnavailable(f"Unknown season '{season}'.")
    key = (_key(), season)
    with _lock:
        if key in _cache:
            return _cache[key]
    fc = enso_forecasts(season)
    areas = _areas(season)
    for a in areas:
        a["rows"] = score_series(a["years"], a["phases"], a["cats"], fc)
    out = {"fc": fc, "areas": areas, "cells": _cells(season, fc)}
    with _lock:
        if any(k[0] != key[0] for k in _cache):
            _cache.clear()
        _cache[key] = out
    return out


def _pct3(p: np.ndarray) -> dict:
    return {k: round(float(p[j]) * 100) for j, k in enumerate(outlook.CAT_KEYS)}


def _issue_text(season: str) -> dict:
    """'1 May', 'FMA' and its months-before, independent of the year."""
    i = issue_info(season, 2000)
    return {"issued": i["issued_label"].rsplit(" ", 1)[0], "oni_season": i["oni_season"].split(" ")[0],
            "months_before": ISSUE_MONTHS_BEFORE}


def _enso_record(fc: dict[int, dict], years: set[int]) -> dict:
    """How often the ENSO forecast's most likely phase was the season's phase."""
    names = {"el_nino": "El Niño", "neutral": "Neutral", "la_nina": "La Niña"}
    ys = [y for y in sorted(fc) if y in years and fc[y]["phase"]]
    right = sum(names[max(names, key=lambda k: fc[y][k])] == fc[y]["phase"] for y in ys)
    act = [y for y in ys if fc[y]["phase"] in outlook.ACTIVE_PHASES]
    act_right = sum(names[max(names, key=lambda k: fc[y][k])] == fc[y]["phase"] for y in act)
    return {"n": len(ys), "right": int(right), "active_n": len(act), "active_right": int(act_right)}


def overview(season: str = "kiremt") -> dict:
    """Ethiopia's and every region's record for the season, RPSS maps for
    both versions, the ENSO forecast's own record and a reliability table."""
    b = _build(season)
    data = enso_rain._data()
    rows_all = [r for a in b["areas"] for r in a["rows"]]
    seasons = {r["year"] for r in b["areas"][0]["rows"]}
    first = b["areas"][0]["rows"][0]["year"] if b["areas"][0]["rows"] else None
    return {
        "season": season,
        "season_label": enso_rain.SEASON_LABELS[season],
        "first_year": first,
        "last_year": max(seasons) if seasons else None,
        "issue": _issue_text(season),
        "areas": [
            {
                "pcode": a["pcode"], "name": a["name"], "small": a.get("small", False), "minor": a["minor"],
                **{v: summarize(a["rows"], v) for v in VERSIONS},
            }
            for a in b["areas"]
        ],
        "enso_record": _enso_record(b["fc"], seasons),
        "reliability": {v: reliability(rows_all, v) for v in VERSIONS},
        "lats": [round(float(x), 3) for x in data["lat"]],
        "lons": [round(float(x), 3) for x in data["lon"]],
        "bounds": enso_rain._bounds(data["lat"], data["lon"]),
        "rpss": {v: enso_rain._grid(b["cells"][v] * 100, 0) for v in VERSIONS},
        "likely_min_pct": round(LIKELY_MIN * 100),
        "prior_years": outlook.PRIOR_YEARS,
        "base": "1991–2020",
        "source": enso_rain.SOURCE,
    }


def area(season: str = "kiremt", pcode: str = "ET") -> dict:
    """One area's season-by-season record: the ENSO odds a month before,
    both versions' chances of each category, the favoured one and what came."""
    b = _build(season)
    a = next((x for x in b["areas"] if x["pcode"] == pcode), None)
    if a is None:
        raise TrackUnavailable(f"Unknown region '{pcode}'.")
    out_rows = []
    for r in a["rows"]:
        f = r["enso"]
        fav = {v: _favoured(r[v]) for v in VERSIONS}
        out_rows.append({
            "year": r["year"],
            "phase": r["phase"],
            "obs": r["obs"],
            "enso_odds": {"el_nino": round(f["el_nino"] * 100), "neutral": round(f["neutral"] * 100), "la_nina": round(f["la_nina"] * 100)},
            "oni": f["oni"], "oni_season": f["oni_season"], "issued": f["issued"],
            **{v: _pct3(r[v]) for v in VERSIONS},
            "favoured": fav,
        })
    return {
        "season": season,
        "season_label": enso_rain.SEASON_LABELS[season],
        "pcode": pcode,
        "name": a["name"],
        "small": a.get("small", False),
        "minor": a["minor"],
        "summary": {v: summarize(a["rows"], v) for v in VERSIONS},
        "rows": out_rows,
        "likely_min_pct": round(LIKELY_MIN * 100),
    }


def prewarm() -> None:
    """Build every season's record (a few seconds). Never raises."""
    for season in enso_rain.SEASON_LABELS:
        try:
            _build(season)
            _iod_build(season)
        except Exception as exc:  # pragma: no cover - logged, computed on demand
            log.warning("Track-record prewarm failed for %s: %s", season, exc)


# --------------------------------------------------------------------------
# IOD odds from NMME's archived forecasts (2018 on)

IOD_MIN_SEASONS = 5
IOD_RUN_MONTHS_BEFORE = ISSUE_MONTHS_BEFORE + 1  # the latest run out on the issue date (runs come out mid-month)
_IOD_KEYS = {"Positive": "positive", "Neutral": "neutral", "Negative": "negative"}
_iod_cache: dict = {}


def _cond_loo_iod(phases: list[str | None], cats: list[int | None], t: int) -> dict[str, np.ndarray]:
    """Shrunk P(category | IOD phase) from every season but t."""
    out = {}
    for ph in enso_rain.IOD_PHASES:
        cs = [c for j, (p, c) in enumerate(zip(phases, cats)) if j != t and p == ph and c is not None]
        cnt = np.array([cs.count(c) for c in outlook.CATS], dtype=float)
        out[ph] = outlook._cond(cnt, np.array(float(len(cs))))
    return out


def _iod_calls(season: str) -> dict[int, dict]:
    """{year: NMME's IOD forecast for the season from the latest run out on
    the issue date, with chances from the IOD calibration refitted without
    the run's year}."""
    from app.services.ocean import nmme_record as nr

    runs = nr.archive()
    if not runs:
        raise TrackUnavailable("No archived NMME runs.")
    try:
        obs, _ = nr._observed("dmi")
    except nr.RecordUnavailable as exc:
        raise TrackUnavailable(str(exc)) from exc
    cals = nr._year_calibrations(nr._raw_forecasts("dmi", runs, obs))
    out = {}
    for r in nr._season_rows("dmi", season, runs, obs, cals):
        c = next((x for x in r["calls"] if x["months_before"] == IOD_RUN_MONTHS_BEFORE), None)
        if c:
            out[r["year"]] = {"run": c["run"], "value": c["value"], "partial": c["partial"],
                              "probs": {k: float(v) / 100 for k, v in c["probs"].items()}}
    return out


def _summ(rows: list[dict], version: str) -> dict | None:
    """RPSS and hits on a handful of seasons (no 10-season minimum)."""
    if len(rows) < IOD_MIN_SEASONS:
        return None
    clim = np.array([1 / 3, 1 / 3, 1 / 3])
    r_f = sum(_rps1(r[version], r["obs"]) for r in rows)
    r_c = sum(_rps1(clim, r["obs"]) for r in rows)
    calls = [(r, f) for r in rows if (f := _favoured(r[version])) is not None]
    hits = sum(f == r["obs"] for r, f in calls)
    return {"n": len(rows), "rpss": round(1 - r_f / r_c, 2) if r_c > 0 else None, "calls": len(calls), "hits": int(hits)}


IOD_VERSIONS = ("iod_before", "iod_knowing", "enso_before", "enso_knowing")


def _iod_build(season: str) -> dict:
    from app.services.ocean import nmme_record as nr

    b = _build(season)
    key = (_key(), nr.data_key(), season)
    with _lock:
        if key in _iod_cache:
            return _iod_cache[key]
    calls = _iod_calls(season)
    classes = enso_rain.season_classes(season)
    areas = []
    for a in b["areas"]:
        iph = [(classes.get(y) or {}).get("iod") for y in a["years"]]
        enso_rows = {r["year"]: r for r in a["rows"]}
        rows = []
        for t, (y, c) in enumerate(zip(a["years"], a["cats"])):
            if c is None or y not in calls or iph[t] not in enso_rain.IOD_PHASES or y not in enso_rows:
                continue
            cond = _cond_loo_iod(iph, a["cats"], t)
            p = calls[y]["probs"]
            e = enso_rows[y]
            rows.append({
                "year": y, "obs": c, "iod": iph[t], "dmi": (classes.get(y) or {}).get("dmi"), "enso": e["phase"],
                "nmme": calls[y],
                "iod_before": sum(p[_IOD_KEYS[ph]] * cond[ph] for ph in enso_rain.IOD_PHASES),
                "iod_knowing": cond[iph[t]],
                "enso_before": e["beforehand"],
                "enso_knowing": e["knowing"],
            })
        # The whole record, knowing the phase, for scale.
        full = [{"obs": c, "iod_knowing": _cond_loo_iod(iph, a["cats"], t)[iph[t]]}
                for t, c in enumerate(a["cats"]) if c is not None and iph[t] in enso_rain.IOD_PHASES]
        areas.append({**{k: a[k] for k in ("pcode", "name", "minor")}, "small": a.get("small", False), "rows": rows,
                      "full": {"iod_knowing": _summ(full, "iod_knowing"), "enso_knowing": summarize(a["rows"], "knowing"),
                               "first_year": min((y for y, c in zip(a["years"], a["cats"]) if c is not None), default=None)}})
    out = {"calls": calls, "areas": areas}
    with _lock:
        if any(k[:2] != key[:2] for k in _iod_cache):
            _iod_cache.clear()
        _iod_cache[key] = out
    return out


def iod_record(season: str = "ond", pcode: str = "ET") -> dict:
    """The rainfall outlook with NMME's IOD odds as they stood a month before
    the season (the run out on the issue date, chances from the calibration
    refitted without its year), scored on the few seasons NMME's archive
    covers, next to knowing the IOD phase and to ENSO on the same seasons.
    Ethiopia and every region, and one area's seasons."""
    b = _iod_build(season)
    a = next((x for x in b["areas"] if x["pcode"] == pcode), None)
    if a is None:
        raise TrackUnavailable(f"Unknown region '{pcode}'.")
    years = [r["year"] for r in b["areas"][0]["rows"]]
    run_month = int(enso_rain.SEASON_MONTHS[season][0]) - IOD_RUN_MONTHS_BEFORE
    return {
        "season": season,
        "season_label": enso_rain.SEASON_LABELS[season],
        "driver": outlook.season_driver(season),
        "issue": _issue_text(season),
        "run_month": _MONTHS[(run_month - 1) % 12],
        "first_year": min(years) if years else None,
        "last_year": max(years) if years else None,
        "min_seasons": IOD_MIN_SEASONS,
        "areas": [
            {"pcode": x["pcode"], "name": x["name"], "small": x["small"], "minor": x["minor"],
             **{v: _summ(x["rows"], v) for v in IOD_VERSIONS}}
            for x in b["areas"]
        ],
        "pcode": pcode,
        "name": a["name"],
        "summary": {v: _summ(a["rows"], v) for v in IOD_VERSIONS},
        "full": a["full"],
        "rows": [
            {
                "year": r["year"], "obs": r["obs"], "iod": r["iod"], "dmi": None if r["dmi"] is None else round(float(r["dmi"]), 2),
                "enso": r["enso"], "run": r["nmme"]["run"], "dmi_forecast": r["nmme"]["value"],
                "iod_odds": {k: round(v * 100) for k, v in r["nmme"]["probs"].items()},
                **{v: _pct3(r[v]) for v in IOD_VERSIONS},
                "favoured": {v: _favoured(r[v]) for v in IOD_VERSIONS},
            }
            for r in a["rows"]
        ],
        "likely_min_pct": round(LIKELY_MIN * 100),
    }
