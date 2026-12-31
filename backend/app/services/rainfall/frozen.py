"""Frozen outlooks: the live rainfall outlook saved as it was issued, and
scored once the season's rain is in.

The track record (track_record.py) re-runs the method on past seasons, so
it can always be refitted. These are the opposite: snapshot() is what the
live page showed for the next Belg, Kiremt or Bega during its issue month
(from the 1st of the month before the season, as in the track record, to
the day before it starts). A GitHub Action (.github/workflows/
freeze-outlooks.yml, via scripts/freeze_outlook.py) saves it once, as
FROZEN_DIR/<season>-<year>.json, and commits it: the commit history shows
when each file was written and that it was never changed.

record() reads every frozen file and, once the season is complete in the
data, scores it: for Ethiopia (against its seasonal total's 1991-2020
tercile, as in the track record) and each region (its area-mean total), the
ranked probability score against always 1/3 each and whether the favoured
category (LIKELY_MIN or more) came; and the chance map's skill over every
rainy-season cell, area-weighted.
"""
from __future__ import annotations

import json
import math
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from app.config import STATIC_DATA
from app.services.rainfall import enso_rain, outlook, regions
from app.services.rainfall.track_record import ISSUE_MONTHS_BEFORE, LIKELY_MIN, issue_info, live_favoured

SCHEMA = 1
FROZEN_DIR = Path(os.environ.get("FROZEN_OUTLOOKS_DIR", str(STATIC_DATA / "frozen_outlooks")))
REPO_DIR_URL = "https://github.com/YonSci/Forecast-Evidence-Diagnostic-System/tree/main/backend/app/static_data/frozen_outlooks"
CATS = ("below", "near", "above")
_ORDER = {"belg": 0, "kiremt": 1, "ond": 2}


class FrozenUnavailable(Exception):
    """No outlook can be frozen or read."""


# --------------------------------------------------------------------------
# When an outlook is issued


def _start(season: str, year: int) -> date:
    return date(year, enso_rain.SEASON_MONTHS[season][0], 1)


def _issue(season: str, year: int) -> dict:
    i = issue_info(season, year)
    return {"season": season, "year": year, "season_label": enso_rain.SEASON_LABELS[season],
            "issued": i["issued"], "issued_label": i["issued_label"], "starts": _start(season, year).isoformat()}


def due(today: date) -> dict | None:
    """The season whose outlook is being issued today (issue date <= today <
    season start), if any."""
    for season in enso_rain.SEASON_MONTHS:
        for year in (today.year, today.year + 1):
            i = _issue(season, year)
            if date.fromisoformat(i["issued"]) <= today < _start(season, year):
                return i
    return None


def next_issue(today: date, saved: set[tuple[str, int]] = frozenset()) -> dict:
    """The outlook being issued now, or the next one to be, skipping any
    already saved."""
    d = due(today)
    if d and (d["season"], d["year"]) not in saved:
        return d
    cands = [_issue(s, y) for s in enso_rain.SEASON_MONTHS for y in (today.year, today.year + 1, today.year + 2)]
    return min((c for c in cands if date.fromisoformat(c["issued"]) > today and (c["season"], c["year"]) not in saved),
               key=lambda c: c["issued"])


def _min_run(issued: str) -> str:
    """The oldest NMME run a fresh outlook may use: the month before issue
    (runs come out around the 10th, so on the 1st the latest is last month's)."""
    y, m = int(issued[:4]), int(issued[5:7]) - 1
    if m == 0:
        y, m = y - 1, 12
    return f"{y}-{m:02d}"


# --------------------------------------------------------------------------
# The snapshot


def _pct(x: float) -> float:
    return round(float(x), 1)


def snapshot(season: str, year: int) -> dict:
    """The live outlook for this season as the page shows it now: the ocean
    the season follows, NMME's odds of each phase, Ethiopia's and each
    region's chances, and the chance at every cell."""
    driver = outlook.season_driver(season)
    nm = outlook.nmme_phase_probs(season, driver)
    if not nm or nm.get("year") != year:
        raise FrozenUnavailable(f"NMME does not cover {enso_rain.SEASON_LABELS[season]} {year} yet.")
    keys = list(outlook.DRIVERS[driver]["keys"].values())
    w = {k: float(nm[k]) / 100 for k in keys}
    ob = outlook.build(season, driver)
    cond = ob["conditional"]
    # Ethiopia: the chance for the national (area-mean) rainfall, which is
    # what gets scored; and, kept beside it, the expected share of the rainy
    # area in each local category (outlook.build explains the difference).
    eth = {c: _pct(sum(w[k] * cond[k]["ethiopia"][c] for k in keys)) for c in CATS}
    eth_share = {c: _pct(sum(w[k] * cond[k]["area_share"][c] for k in keys)) for c in CATS}
    grid = {}
    for c in CATS:
        layers = [np.array(cond[k][f"p_{c}"], dtype=float) for k in keys]  # None -> nan
        mix = sum(w[k] * a for k, a in zip(keys, layers))
        grid[c] = enso_rain._grid(mix, 0)
    reg = regions.summary(season)
    areas = [{"pcode": "ET", "name": "Ethiopia", "chances": eth, "area_share": eth_share}]
    for r in reg["regions"]:
        dv = r["season"]["driven"]
        if dv["driver"] != driver or not dv["outlook"]:
            continue
        areas.append({"pcode": r["pcode"], "name": r["name"], "small": r["small"], "minor": r["season"]["minor"],
                      "chances": {c: _pct(dv["outlook"][c]) for c in CATS}})
    for a in areas:  # the call as the page made it, saved with it so a later rule can't rewrite it
        a["favoured"], a["favoured_tie"] = live_favoured(a["chances"])
    i = _issue(season, year)
    return {
        "schema": SCHEMA,
        **i,
        "driver": driver,
        "nmme": {k: v for k, v in nm.items()},
        "fresh": str(nm.get("run") or "") >= _min_run(i["issued"]),
        "min_run": _min_run(i["issued"]),
        "areas": areas,
        "grid": {"lats": [round(float(x), 3) for x in enso_rain._data()["lat"]],
                 "lons": [round(float(x), 3) for x in enso_rain._data()["lon"]], **grid},
        "method": {"prior_years": outlook.PRIOR_YEARS, "likely_min_pct": round(LIKELY_MIN * 100),
                   "issue_months_before": ISSUE_MONTHS_BEFORE, "base": ob["base"], "text": ob["method"]},
        "data": {"rain_last_month": ob["last_month"], "nmme_run": nm.get("run")},
        "provenance": _provenance(season, year, driver, nm, ob, reg),
        "code_commit": os.environ.get("RENDER_GIT_COMMIT"),
        "made_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


_MONTH_ABBR = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _provenance(season: str, year: int, driver: str, nm: dict, ob: dict, reg: dict) -> dict:
    """What the outlook was made from and for, saved with it so a reader of
    the file needs nothing else: the target, the area it covers, the months
    the ocean forecast reached and the version of every input."""
    from app.services.ocean import enso_events, nmme_outlook

    s = enso_rain._data()["seasons"][season]
    months = enso_rain.SEASON_MONTHS[season]
    nmme = nmme_outlook.load_outlook() or {}
    ev = enso_events.load_events() or {}
    return {
        "target": {
            "season": season, "year": year,
            "months": f"{_MONTH_ABBR[months[0] - 1]}–{_MONTH_ABBR[months[-1] - 1]} {year}",
            "categories": f"below / near / above normal: terciles of {ob['base']} seasonal totals",
            "ethiopia": "Ethiopia's area-mean seasonal rainfall over the mask, classed by its own terciles",
            "regions": "each region's area-mean seasonal rainfall over the mask, classed by its own terciles",
            "cells": "each 0.25° cell's seasonal total, classed by that cell's terciles",
        },
        "mask": {
            "grid": "CHIRPS v3.0, 0.25°",
            "rule": f"cells in Ethiopia with a {ob['base']} seasonal normal of at least {enso_rain.MIN_CLIM_MM:g} mm, weighted by cell area",
            "cells": int(np.count_nonzero(s["eth_w"] > 0)),
            "regions": reg.get("boundaries"),
            "regions_url": reg.get("boundaries_url"),
        },
        "coverage": {
            "nmme_months": nm.get("covered"),
            "partial": bool(nm.get("partial")),
            "note": (f"NMME reaches only {nm.get('covered')} of the season; the phase odds are for those months."
                     if nm.get("partial") else "NMME covers the whole season."),
        },
        "inputs": {
            "rainfall": {"source": enso_rain.SOURCE, "last_month": ob["last_month"]},
            "ocean_driver": {"driver": driver, "classified_by": ob["method"].rsplit(". ", 1)[-1]},
            "enso_list": {"source": ev.get("source"), "last_month": ev.get("latest_month")},
            "nmme": {"source": nmme.get("source"), "run": nm.get("run")},
        },
    }


def issue_now(today: date | None = None) -> dict:
    """What the freezing job asks: the outlook due today, with its snapshot
    (None if NMME doesn't cover it yet), or the next one to come."""
    today = today or datetime.now(timezone.utc).date()
    d = due(today)
    out = {"today": today.isoformat(), "due": d, "next": next_issue(today), "snapshot": None, "reason": None}
    if d:
        try:
            out["snapshot"] = snapshot(d["season"], d["year"])
        except FrozenUnavailable as exc:
            out["reason"] = str(exc)
    return out


# --------------------------------------------------------------------------
# Reading and scoring the frozen files


def _rps(p: np.ndarray, obs: int) -> float:
    return float(outlook._rps(p[:, None], np.array([float(obs)]))[0])


_CLIM = np.array([1 / 3, 1 / 3, 1 / 3])


def load() -> list[dict]:
    """Every frozen outlook, newest first. Files that don't parse are skipped
    (and listed), never repaired."""
    out = []
    if not FROZEN_DIR.is_dir():
        return out
    for p in sorted(FROZEN_DIR.glob("*.json")):
        try:
            f = json.loads(p.read_text(encoding="utf-8"))
            if f.get("schema") != SCHEMA or f.get("season") not in enso_rain.SEASON_MONTHS:
                raise ValueError("unknown schema or season")
            f["_file"] = p.name
            out.append(f)
        except (OSError, ValueError) as exc:
            out.append({"_file": p.name, "_error": str(exc)})
    return sorted(out, key=lambda f: (f.get("year", 0), _ORDER.get(f.get("season"), 0)), reverse=True)


def _observed(season: str, year: int) -> dict | None:
    """Each area's category and the cell categories, if the season is complete."""
    data = enso_rain._data()
    years = [int(y) for y in data["years"]]
    if year not in years:
        return None
    t = years.index(year)
    s = data["seasons"][season]
    if not s["done"][t]:
        return None
    cats = {"ET": enso_rain._tercile(float(s["eth_tot"][t]), s["eth_t1"], s["eth_t2"])}
    rs = regions._season_series(season)
    ry = [int(y) for y in rs["years"]]
    if year in ry and rs["done"][ry.index(year)]:
        k = ry.index(year)
        for a, meta in enumerate(regions._regions()["regions"]):
            v = float(rs["series"][k, a])
            cats[meta["pcode"]] = regions._tercile(v, float(rs["t1"][a]), float(rs["t2"][a])) if math.isfinite(v) else None
    return {"cats": cats, "cell": s["cat"][t], "wet": s["wet"], "w": s["eth_w"], "lat": data["lat"], "lon": data["lon"]}


def _fav(ch: dict) -> int | None:
    """The favoured category as the page calls it: the single most likely,
    its chance rounding to LIKELY_MIN or more (so 39.6 % is favoured, as the
    page shows it as 40 %); none on a tie for the top."""
    return live_favoured(ch)[0]


def _map_skill(f: dict, obs: dict) -> float | None:
    g = f.get("grid") or {}
    if len(g.get("lats", [])) != len(obs["lat"]) or len(g.get("lons", [])) != len(obs["lon"]):
        return None  # a different grid: can't be laid on the observations
    p = np.stack([np.array(g[c], dtype=float) for c in CATS]) / 100
    o = obs["cell"]
    ok = np.isfinite(o) & np.isfinite(p).all(axis=0) & obs["wet"]
    if not ok.any():
        return None
    rf = np.where(ok, outlook._rps(np.where(np.isfinite(p), p, 1 / 3), o), 0.0)
    rc = np.where(ok, outlook._rps(np.broadcast_to(_CLIM[:, None, None], p.shape), o), 0.0)
    w = obs["w"]
    den = float((rc * w).sum())
    return round(1 - float((rf * w).sum()) / den, 2) if den > 0 else None


def _score(f: dict) -> dict:
    obs = _observed(f["season"], f["year"])
    areas = []
    for a in f["areas"]:
        ch = a["chances"]
        row = {**a, "favoured": a["favoured"] if "favoured" in a else _fav(ch), "obs": None, "rps": None, "rps_clim": None, "hit": None}
        if obs is not None and obs["cats"].get(a["pcode"]) is not None:
            o = obs["cats"][a["pcode"]]
            p = np.array([ch[c] for c in CATS], dtype=float)
            p = p / p.sum()
            row.update(obs=o, rps=_rps(p, o), rps_clim=_rps(_CLIM, o),
                       hit=None if row["favoured"] is None else row["favoured"] == o)
        areas.append(row)
    scored = obs is not None
    return {"scored": scored, "areas": areas, "map_rpss": _map_skill(f, obs) if scored else None}


def _summ(rows: list[dict]) -> dict:
    rows = [r for r in rows if r["rps"] is not None]
    rc = sum(r["rps_clim"] for r in rows)
    calls = [r for r in rows if r["favoured"] is not None]
    return {"n": len(rows), "rpss": round(1 - sum(r["rps"] for r in rows) / rc, 2) if rc > 0 else None,
            "calls": len(calls), "hits": sum(1 for r in calls if r["hit"])}


def record(today: date | None = None) -> dict:
    """Every frozen outlook with its score (or pending), and the totals."""
    today = today or datetime.now(timezone.utc).date()
    items, bad = [], []
    files = load()
    # Corrections are linked revisions (scripts/freeze_outlook.py --revise):
    # shown with the original, which stays the outlook of record and scored.
    revs: dict[str, list[dict]] = {}
    for f in files:
        if "_error" not in f and f.get("revision_of"):
            sc = _score(f)
            revs.setdefault(f["revision_of"], []).append({
                "file": f["_file"], "revision": f.get("revision"), "reason": f.get("reason"), "frozen_at": f.get("frozen_at"),
                "nmme": f.get("nmme"), "areas": [{k: a[k] for k in ("pcode", "name", "chances", "favoured", "obs", "hit")}
                                                 for a in sc["areas"]],
            })
    for f in files:
        if "_error" in f:
            bad.append({"file": f["_file"], "error": f["_error"]})
            continue
        if f.get("revision_of"):
            continue
        sc = _score(f)
        items.append({
            "file": f["_file"], "season": f["season"], "year": f["year"], "season_label": f["season_label"],
            "issued": f["issued"], "frozen_at": f.get("frozen_at"), "driver": f["driver"], "nmme": f["nmme"],
            "code_commit": f.get("code_commit"), "method": f.get("method"), "provenance": f.get("provenance"),
            "revisions": sorted(revs.get(f["_file"], []), key=lambda r: r["revision"] or 0),
            "scored": sc["scored"], "map_rpss": sc["map_rpss"],
            "areas": [{k: v for k, v in a.items() if k not in ("rps", "rps_clim")} |
                      {"rpss": None if a["rps"] is None or not a["rps_clim"] else round(1 - a["rps"] / a["rps_clim"], 2)}
                      for a in sc["areas"]],
            "_rows": sc["areas"],
        })
    scored = [i for i in items if i["scored"]]
    eth = [r for i in scored for r in i["_rows"] if r["pcode"] == "ET"]
    reg = [r for i in scored for r in i["_rows"] if r["pcode"] != "ET"]
    for i in items:
        i.pop("_rows")
    return {
        "outlooks": items,
        "unreadable": bad,
        "summary": {"frozen": len(items), "scored": len(scored), "ethiopia": _summ(eth), "regions": _summ(reg)},
        "next": next_issue(today, {(i["season"], i["year"]) for i in items}),
        "today": today.isoformat(),
        "likely_min_pct": round(LIKELY_MIN * 100),
        "repo_url": REPO_DIR_URL,
    }


# --------------------------------------------------------------------------
# Is the freezing job keeping up? (for the data status)

FIRST_ISSUE = ("belg", 2027)  # the first outlook the job was there to save
GRACE_DAYS = 3  # the job runs daily; the API redeploys minutes after its commit


def _issues_between(first: tuple[str, int], today: date) -> list[dict]:
    """Every issue from `first` on whose issue date has come, oldest first."""
    start = _issue(*first)["issued"]
    every = [_issue(s, y) for y in range(first[1], today.year + 2) for s in enso_rain.SEASON_MONTHS]
    return sorted((i for i in every if start <= i["issued"] <= today.isoformat()), key=lambda i: i["issued"])


def job_status(today: date | None = None) -> dict:
    """The freezing job's state: the last outlook saved, the next to be, and
    "late" when the outlook due has gone unsaved past GRACE_DAYS, or the
    last issue month ended with nothing saved (the scheduled Action may have
    been turned off). Missed outlooks can't be saved afterwards; they stay
    listed in `missed`."""
    today = today or datetime.now(timezone.utc).date()
    files = [f for f in load() if "_error" not in f and not f.get("revision_of")]
    saved = {(f["season"], f["year"]) for f in files}
    last = max(files, key=lambda f: f.get("frozen_at") or f["issued"], default=None)
    issues = _issues_between(FIRST_ISSUE, today)
    ended = [i for i in issues if date.fromisoformat(i["starts"]) <= today]
    missed = [i for i in ended if (i["season"], i["year"]) not in saved]
    d = due(today)
    nxt = next_issue(today, saved)
    late_due = bool(d and (d["season"], d["year"]) not in saved
                    and (today - date.fromisoformat(d["issued"])).days > GRACE_DAYS)
    last_missed = bool(ended and missed and missed[-1] == ended[-1])
    deadline = date.fromisoformat(nxt["issued"]) + timedelta(days=GRACE_DAYS)
    label = lambda i: f"{i['season_label'].split(' ')[0]} {i['year']}"  # noqa: E731
    if late_due:
        text = (f"The {label(d)} outlook was due to be saved from {d['issued_label']} and is not saved yet. The "
                "scheduled GitHub Action (Freeze rainfall outlooks) may be turned off, or the API's NMME run may be "
                "stale; it keeps trying each day until the season starts.")
    elif last_missed:
        text = (f"The {label(missed[-1])} outlook was never saved: its issue month ended without it. Check that the "
                "scheduled GitHub Action (Freeze rainfall outlooks) is turned on before "
                f"{nxt['issued_label']}.")
    elif last:
        text = f"Up to date: {label(last)} saved {_day_text(last.get('frozen_at') or last['issued'])}."
    else:
        text = f"None saved yet: the first, {label(nxt)}, is saved from {nxt['issued_label']}."
    return {
        "status": "late" if late_due or last_missed else "ok",
        "text": text,
        "saved": len(files),
        "last": None if not last else {"season": last["season"], "year": last["year"], "label": label(last),
                                         "frozen_at": last.get("frozen_at")},
        "next": nxt,
        "deadline": deadline.isoformat(),
        "deadline_label": _day_text(deadline.isoformat()),
        "missed": [label(i) for i in missed],
        "due_now": d is not None and (d["season"], d["year"]) not in saved,
    }


def _day_text(iso: str) -> str:
    t = date.fromisoformat(iso[:10])
    return f"{t.day} {t.strftime('%b %Y')}"
