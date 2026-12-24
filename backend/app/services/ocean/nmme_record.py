"""NMME's track record for the ocean drivers: how its multi-model-mean
forecasts of the Indian Ocean Dipole (DMI) and of Niño 3.4 compared with
what came, run by run since April 2018.

The forecasts: CPC keeps the real-time NMME ensemble-mean anomaly files from
the April 2018 run on. Their Niño 3.4 and DMI box means (the same boxes and
land/fill masking as the live outlook, nmme_outlook.file_indices) are kept in
static_data/oceanic/nmme_archive.json. Runs fetched after that file was
written are added from the live archive (nmme_outlook.ARCHIVE_PATH) and the
current outlook, so the record grows by itself.

Each forecast is scored as the outlook uses it: the 3-month mean centred
`lead` months after the run month (lead 1 = the season centred on the month
after the run), against the same 3 months of the observed CPC index
(ERSSTv5, 1991-2020 base, the base the NMME anomalies use too). Chances use
the live outlook's Gaussian. For Niño 3.4 its error table comes from
published NMME verification. The IOD's width is calibrated on these same
runs (nmme_outlook._iod_error_sd), so here each run year's IOD chances come
from the same calibration refitted without that year (calibrate_iod): the
record never scores the fit on its own data. The chances the dashboard gave
before that calibration (V1_IOD_SD) are scored too, for comparison.

Skill (RPSS) is against climatology: how often each category came in the
same calendar season, 1991-2020.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone

import numpy as np

from app.config import OCEAN_SEED_DIR
from app.services.ocean import nmme_outlook as no
from app.services.ocean import updater
from app.services.ocean.enso_events import SEASONS
from app.services.ocean.indices import ENSO_THRESHOLD, IOD_THRESHOLD

SEED_PATH = OCEAN_SEED_DIR / "nmme_archive.json"
LEADS = range(1, 8)
SPRING = no.IOD_SPRING_RUNS  # runs started February-May cross the spring barrier
CALL_MIN = 60  # a chance this high for El Niño / La Niña or a positive / negative IOD is a "call"
SEASON_RUNS = (1, 2, 3)  # runs started this many months before an Ethiopian season begins
CLIM_YEARS = (1991, 2020)
REL_BINS = ((0, 10), (10, 30), (30, 50), (50, 70), (70, 90), (90, 101))

# The IOD error width this dashboard used until 24 Dec 2026: one width per
# lead (runs started February-May wider), however large the forecast DMI.
V1_IOD_SD = {1: 0.25, 2: 0.3, 3: 0.3, 4: 0.3, 5: 0.3, 6: 0.3, 7: 0.3}
V1_IOD_SD_SPRING = {1: 0.3, 2: 0.4, 3: 0.4, 4: 0.4, 5: 0.45, 6: 0.5, 7: 0.5}
K_GRID = tuple(round(0.3 + 0.05 * i, 2) for i in range(15))  # 0.30 ... 1.00
FLOOR_MIN_N = 5  # forecasts inside the threshold needed to measure a floor

INDEX = {
    "dmi": {
        "label": "Indian Ocean Dipole (DMI)",
        "short": "IOD",
        "threshold": IOD_THRESHOLD,
        "cats": ("negative", "neutral", "positive"),
        "names": {"negative": "Negative IOD", "neutral": "Neutral", "positive": "Positive IOD"},
        "error_note": ("calibrated on these same runs; each year's chances here come from that calibration refitted "
                       "without the year, so the record never scores the fit on its own data"),
        "calibration_note": None,
    },
    "nino34": {
        "label": "Niño 3.4",
        "short": "ENSO",
        "threshold": ENSO_THRESHOLD,
        "cats": ("la_nina", "neutral", "el_nino"),
        "names": {"la_nina": "La Niña", "neutral": "Neutral", "el_nino": "El Niño"},
        "error_note": "from published NMME verification (Barnston et al. 2019), independent of these runs",
        "calibration_note": (
            "Checked against these runs, Niño 3.4 chances of 10–50% came less often than they said, and the one bad "
            "miss was the La Niña expected for mid-2024 (90% and more), which never came. Recalibrating as for the IOD "
            "gained almost nothing on years left out (skill +54% either way) and could not avoid that miss, so the ENSO "
            "odds keep the published error table."
        ),
    },
}


class RecordUnavailable(RuntimeError):
    """No archived runs or no observed index."""


def _ym(s: str) -> int:
    y, m = map(int, s.split("-"))
    return y * 12 + m - 1


def _ym_str(i: int) -> str:
    return f"{i // 12}-{i % 12 + 1:02d}"


def _r(v: float | None, nd: int = 2) -> float | None:
    return None if v is None or not math.isfinite(v) else round(float(v), nd)


def _read(path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def archive() -> dict[str, dict]:
    """{run 'YYYY-MM': {"dmi": [...], "nino34": [...]}}, values from the run
    month on: the committed seed, runs fetched since (live archive) and the
    current outlook."""
    runs: dict[str, dict] = {}
    for src in (_read(SEED_PATH), _read(no.ARCHIVE_PATH)):
        runs.update((src or {}).get("runs") or {})
    cur = no.load_outlook()
    if cur and cur.get("run") and cur.get("targets") and cur["targets"][0] == cur["run"]:
        runs.setdefault(cur["run"], {"dmi": cur["mean"]["dmi"], "nino34": cur["mean"]["nino34"]})
    return dict(sorted(runs.items()))


def data_key() -> tuple:
    """Changes when a run is added or a month of the observed indices is."""
    runs = archive()
    ix = updater.load_indices() or {}
    return (len(runs), max(runs, default=None), ix.get("latest_month"))


def _probs(index: str, mean: float, lead: float, run: str, cal: dict | None = None) -> dict:
    """Chances as the outlook gives them; for the IOD with calibration `cal`
    ({"floor": {spring: {lead: sd}}, "k"}; None: the live one)."""
    if index == "dmi":
        if cal is None:
            return no.iod_category_probs(mean, no._iod_error_sd(lead, run, mean))
        floor = cal["floor"][no._is_spring_run(run)]
        return no.iod_category_probs(mean, no._iod_error_sd(lead, run, mean, floor=floor, k=cal["k"]))
    p = no.category_probs(mean, no._error_sd(lead))
    return {k: p[k] for k in INDEX["nino34"]["cats"]}


def _v1_probs(mean: float, lead: int, run: str) -> dict:
    table = V1_IOD_SD_SPRING if no._is_spring_run(run) else V1_IOD_SD
    return no.iod_category_probs(mean, table[min(max(int(round(lead)), 1), max(table))])


def calibrate_iod(rows: list[dict]) -> dict:
    """Fit the IOD error width on scored DMI forecasts the way
    nmme_outlook's constants were fitted: the floor for each lead (and for
    runs started February-May) is the RMSE of forecasts inside the threshold,
    rounded to 0.05 (a lead with too few borrows the nearest lead's); then the
    factor k of the part proportional to |DMI| that gives the lowest RPS."""
    rows = [r for r in rows if r["observed"] is not None]
    t = INDEX["dmi"]["threshold"]
    cats = INDEX["dmi"]["cats"]
    if not rows:  # nothing to fit on: the live calibration
        return {"floor": {True: dict(no.IOD_ERROR_FLOOR_BY_LEAD_SPRING), False: dict(no.IOD_ERROR_FLOOR_BY_LEAD)}, "k": no.IOD_AMP_K}
    floor: dict[bool, dict[int, float]] = {}
    for spring in (True, False):
        raw = {}
        for lead in LEADS:
            e = [r["observed"] - r["forecast"] for r in rows
                 if r["spring"] == spring and r["lead"] == lead and abs(r["forecast"]) < t]
            raw[lead] = float(np.sqrt(np.mean(np.square(e)))) if len(e) >= FLOOR_MIN_N else None
        known = [L for L in LEADS if raw[L] is not None]
        floor[spring] = {}
        if not known:  # too few such runs: keep the live floor
            live = no.IOD_ERROR_FLOOR_BY_LEAD_SPRING if spring else no.IOD_ERROR_FLOOR_BY_LEAD
            floor[spring] = {lead: live[lead] for lead in LEADS}
            continue
        for lead in LEADS:
            v = raw[lead] if raw[lead] is not None else raw[min(known, key=lambda m: abs(m - lead))]
            floor[spring][lead] = max(0.05, round(round(v / 0.05) * 0.05, 2))

    def total(k: float) -> float:
        cal = {"floor": floor, "k": k}
        return sum(_rps(_probs("dmi", r["forecast"], r["lead"], r["run"], cal), cats, r["obs_cat"]) for r in rows)

    k = min(K_GRID, key=total)
    return {"floor": floor, "k": k}


def _cat(index: str, v: float) -> str:
    t = INDEX[index]["threshold"]
    lo, mid, hi = INDEX[index]["cats"]
    return hi if v >= t else lo if v <= -t else mid


def _rps(p: dict, cats: tuple, obs: str) -> float:
    """Ranked probability score of chances (percent) against the category that came."""
    cum_p = cum_o = s = 0.0
    for c in cats[:-1]:
        cum_p += p[c] / 100
        cum_o += 1.0 if c == obs else 0.0
        s += (cum_p - cum_o) ** 2
    return s / (len(cats) - 1)


def _window(series: dict[int, float], centre: int) -> float | None:
    vals = [series.get(centre + k) for k in (-1, 0, 1)]
    return None if any(v is None for v in vals) else float(np.mean(vals))


def _climatology(index: str, obs: dict[int, float]) -> dict[int, dict]:
    """Percent of each category in each calendar season (by centre month), 1991-2020."""
    cats = INDEX[index]["cats"]
    out = {}
    for m in range(12):
        got = [v for y in range(CLIM_YEARS[0], CLIM_YEARS[1] + 1) if (v := _window(obs, y * 12 + m)) is not None]
        n = len(got) or 1
        out[m] = {c: 100 * sum(_cat(index, v) == c for v in got) / n for c in cats}
    return out


def _raw_forecasts(index: str, runs: dict, obs: dict[int, float]) -> list[dict]:
    """Every 3-month forecast at leads 1-7 with what came, before any chances."""
    clim = _climatology(index, obs)
    out = []
    for run, v in runs.items():
        r0 = _ym(run)
        f = {r0 + k: x for k, x in enumerate(v[index]) if x is not None}
        for lead in LEADS:
            c = r0 + lead
            fm = _window(f, c)
            if fm is None:
                continue
            om = _window(obs, c)
            row = {"run": run, "lead": lead, "centre": _ym_str(c), "forecast": fm, "observed": om,
                   "spring": int(run[5:]) in SPRING, "fc_cat": _cat(index, fm), "clim": clim[c % 12]}
            if om is not None:
                row["obs_cat"] = _cat(index, om)
            out.append(row)
    return out


def _year_calibrations(rows: list[dict]) -> dict[str, dict]:
    """For each run year, the IOD calibration fitted on every other year."""
    years = sorted({r["run"][:4] for r in rows})
    return {y: calibrate_iod([r for r in rows if r["run"][:4] != y]) for y in years}


def _with_probs(index: str, rows: list[dict], cals: dict[str, dict] | None, v1: bool = False) -> list[dict]:
    """Copies of `rows` with chances (and RPS where observed): Niño 3.4 from the
    published table; the IOD from its run year's calibration, or (v1) as the
    dashboard gave them before the calibration."""
    cats = INDEX[index]["cats"]
    out = []
    for r in rows:
        if v1:
            p = _v1_probs(r["forecast"], r["lead"], r["run"])
        else:
            p = _probs(index, r["forecast"], r["lead"], r["run"], (cals or {}).get(r["run"][:4]))
        row = {**r, "probs": p}
        if r["observed"] is not None:
            row.update(rps=_rps(p, cats, r["obs_cat"]), rps_clim=_rps(r["clim"], cats, r["obs_cat"]))
        out.append(row)
    return out


def _forecasts(index: str, runs: dict, obs: dict[int, float]) -> list[dict]:
    """Every 3-month forecast at leads 1-7 with its chances, scored where the 3 months are observed."""
    raw = _raw_forecasts(index, runs, obs)
    cals = _year_calibrations(raw) if index == "dmi" else None
    return _with_probs(index, raw, cals)


def _score(rows: list[dict], index: str) -> dict | None:
    rows = [r for r in rows if r["observed"] is not None]
    if not rows:
        return None
    e = np.array([r["forecast"] - r["observed"] for r in rows])
    f = np.array([r["forecast"] for r in rows])
    o = np.array([r["observed"] for r in rows])
    lo, _, hi = INDEX[index]["cats"]
    calls = [r for r in rows for c in (lo, hi) if r["probs"][c] >= CALL_MIN]
    hits = sum(1 for r in rows for c in (lo, hi) if r["probs"][c] >= CALL_MIN and r["obs_cat"] == c)
    events = [r for r in rows if r["obs_cat"] in (lo, hi)]
    rps, rps_c = sum(r["rps"] for r in rows), sum(r["rps_clim"] for r in rows)
    return {
        "n": len(rows),
        "rmse": _r(float(np.sqrt(np.mean(e ** 2)))),
        "bias": _r(float(np.mean(e))),
        "corr": _r(float(np.corrcoef(f, o)[0, 1]) if len(rows) > 2 and f.std() > 0 and o.std() > 0 else None),
        "phase_right": sum(r["fc_cat"] == r["obs_cat"] for r in rows),
        "phase_right_pct": round(100 * sum(r["fc_cat"] == r["obs_cat"] for r in rows) / len(rows)),
        "calls": len(calls),
        "call_hits": hits,
        "events": len(events),
        "events_called": sum(1 for r in events if r["probs"][r["obs_cat"]] >= CALL_MIN),
        "rpss": _r(1 - rps / rps_c if rps_c > 0 else None),
    }


def _reliability(rows: list[dict], index: str) -> list[dict]:
    """The chances given for the two event categories, binned: given vs how often it came."""
    lo, _, hi = INDEX[index]["cats"]
    pairs = [(r["probs"][c], r["obs_cat"] == c) for r in rows if r["observed"] is not None for c in (lo, hi)]
    out = []
    for a, b in REL_BINS:
        got = [(p, y) for p, y in pairs if a <= p < b]
        out.append({
            "lo": a, "hi": min(b, 100), "n": len(got),
            "mean_pct": round(sum(p for p, _ in got) / len(got)) if got else None,
            "observed_pct": round(100 * sum(y for _, y in got) / len(got)) if got else None,
        })
    return out


def _season_rows(index: str, season: str, runs: dict, obs: dict[int, float], cals: dict[str, dict] | None = None) -> list[dict]:
    """Each year's Ethiopian season: NMME's chances from the runs started 1-3
    months before it began, and the season-mean index that came."""
    s = SEASONS[season]
    cats = INDEX[index]["cats"]
    years = sorted({int(r[:4]) for r in runs} | {int(r[:4]) + 1 for r in runs})
    out = []
    for year in years:
        months = [year * 12 + m - 1 for m in s["months"]]
        calls = []
        for k in SEASON_RUNS:
            run = _ym_str(months[0] - k)
            v = runs.get(run)
            if not v:
                continue
            r0 = _ym(run)
            f = {r0 + i: x for i, x in enumerate(v[index]) if x is not None}
            have = [m for m in months if m in f]
            # As in the live outlook: at least 3 of the season's months in range.
            if len(have) < min(3, len(months)):
                continue
            mean = float(np.mean([f[m] for m in have]))
            lead = float(np.mean([m - r0 for m in have]))
            p = _probs(index, mean, lead, run, (cals or {}).get(run[:4]))
            calls.append({"run": run, "months_before": k, "value": _r(mean), "lead": round(lead, 1), "probs": p,
                          "likely": max(cats, key=lambda c: p[c]), "partial": len(have) < len(months)})
        if not calls:
            continue
        ov = [obs.get(m) for m in months]
        done = all(x is not None for x in ov)
        om = float(np.mean(ov)) if done else None
        out.append({
            "year": year,
            "observed": _r(om),
            "observed_cat": _cat(index, om) if om is not None else None,
            "calls": sorted(calls, key=lambda c: -c["months_before"]),
        })
    return out


def _observed(index: str) -> tuple[dict[int, float], str | None]:
    ix = updater.load_indices() or {}
    mo = ix.get("monthly")
    if not mo:
        raise RecordUnavailable("The observed ocean indices have not been downloaded yet.")
    vals = {_ym(m): v for m, v in zip(mo["months"], mo["anom"][index]) if v is not None}
    return vals, ix.get("latest_month")


def forecasts(index: str = "dmi") -> list[dict]:
    """Every archived 3-month forecast at leads 1-7 with its chances and, where
    the months have been observed, what came (for the CSV download)."""
    if index not in INDEX:
        raise ValueError(f"unknown index {index!r}")
    runs = archive()
    if not runs:
        raise RecordUnavailable("No archived NMME runs.")
    return _forecasts(index, runs, _observed(index)[0])


def record(index: str = "dmi", season: str = "ond") -> dict:
    if index not in INDEX:
        raise ValueError(f"unknown index {index!r}")
    if season not in SEASONS:
        raise ValueError(f"unknown season {season!r}")
    runs = archive()
    if not runs:
        raise RecordUnavailable("No archived NMME runs.")
    obs, latest = _observed(index)
    meta = INDEX[index]
    raw = _raw_forecasts(index, runs, obs)
    cals = _year_calibrations(raw) if index == "dmi" else None
    rows = _with_probs(index, raw, cals)
    scored = [r for r in rows if r["observed"] is not None]
    calibration = None
    if index == "dmi":
        before = [r for r in _with_probs(index, raw, None, v1=True) if r["observed"] is not None]
        fit = calibrate_iod(raw)
        calibration = {
            "k": no.IOD_AMP_K,
            "cap": no.IOD_AMP_CAP,
            "k_by_year": {y: c["k"] for y, c in cals.items()},
            "k_all_runs": fit["k"],
            "before": {"overall": _score(before, index), "reliability": _reliability(before, index)},
        }

    by_lead = []
    for lead in LEADS:
        at = [r for r in rows if r["lead"] == lead]
        by_lead.append({
            "lead": lead,
            "all": _score(at, index),
            "spring": _score([r for r in at if r["spring"]], index),
            "rest": _score([r for r in at if not r["spring"]], index),
        })

    series = {
        str(lead): [[r["centre"], _r(r["forecast"]), _r(r["observed"]), r["run"]] for r in rows if r["lead"] == lead]
        for lead in LEADS
    }
    s = SEASONS[season]
    return {
        "index": index,
        "label": meta["label"],
        "short": meta["short"],
        "threshold": meta["threshold"],
        "cats": list(meta["cats"]),
        "names": meta["names"],
        "first_run": min(runs),
        "last_run": max(runs),
        "runs": len(runs),
        "observed_to": latest,
        "forecasts_scored": len(scored),
        "call_min": CALL_MIN,
        "spring_runs": list(SPRING),
        "overall": _score(scored, index),
        "short_range": _score([r for r in scored if r["lead"] <= 3], index),
        "long_range": _score([r for r in scored if r["lead"] >= 4], index),
        "by_lead": by_lead,
        "reliability": _reliability(scored, index),
        "series": series,
        "season": season,
        "season_label": s["label"],
        "season_months": s["months_label"],
        "season_rows": _season_rows(index, season, runs, obs, cals),
        "season_runs": list(SEASON_RUNS),
        "error_note": meta["error_note"],
        "calibration": calibration,
        "calibration_note": meta["calibration_note"],
        "method": (
            "Each forecast is the NMME multi-model-mean 3-month value centred the given number of months after the run "
            "month, against the same 3 months of the observed CPC index (ERSSTv5, 1991–2020 base). Chances use the live "
            f"outlook's normal distribution with its typical error at that lead, {meta['error_note']}. "
            f"Skill (RPSS) is against how often each category came in the same calendar season, {CLIM_YEARS[0]}–{CLIM_YEARS[1]}. "
            "Forecasts from neighbouring runs and leads overlap, so they are far from independent."
        ),
        "source": "NOAA CPC NMME real-time ensemble-mean anomalies (forecasts); NOAA CPC monthly indices (observed)",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
