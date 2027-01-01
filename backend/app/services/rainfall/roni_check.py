"""Would NOAA's Relative Oceanic Niño Index (RONI) make the ENSO rainfall
outlook better? The check behind the Track Record tab's RONI card.

The outlook classes each past season as El Niño, neutral or La Niña by the
ONI (app.services.ocean.enso_events). The ONI is Niño 3.4 against a base
period that moves every 5 years; RONI subtracts the whole tropics' SST
anomaly as well (and rescales), so a warming world no longer counts as
El Niño-like. NOAA publishes both as 3-month seasons from 1950.

For each rainy season this classes every past season twice, once by each
index and in the same way, so only the index differs:

* the season's value is the mean of the 3-month values lying wholly inside
  it (FMA and MAM for the Belg, JJA and JAS for the Kiremt, OND for the Bega);
* El Niño (La Niña) when that value, rounded to 0.1 °C, is at or beyond
  +0.5 (-0.5) °C and the season overlaps an episode of that index (at or
  beyond the threshold for 5 consecutive overlapping seasons, NOAA's rule);
  anything else is neutral.

The live outlook classes seasons from monthly ONI-basis values instead, so
a few seasons differ from the "ONI" here; `method_differs` counts them.

Then it runs the outlook's leave-one-out test (outlook.build: each season
forecast from the others of its phase, shrunk towards a third each) with
each set of classes, on the same seasons, and scores both with the RPSS
against always forecasting a third each: over the rainy-season map (area-
weighted), for the Ethiopia average, and as the share of the rainy area
above zero. A bootstrap over seasons gives a 90% interval on the map
difference. The verdict is fixed in advance: RONI is "better" (or "worse")
only if the map RPSS moves by at least outlook.COMBINE_MARGIN AND the
interval excludes zero; otherwise "same". The outlook keeps the ONI unless
RONI is better.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from app.services.ocean import enso_diagnostics, enso_events
from app.services.ocean.indices import ENSO_THRESHOLD
from app.services.rainfall.enso_rain import SEASON_LABELS, RainfallUnavailable, _data, _tercile, season_classes
from app.services.rainfall.outlook import CATS, COMBINE_MARGIN, PHASE_KEYS, PRIOR_YEARS, _rps, _shrunk

# Centre months of the 3-month seasons lying wholly inside each rainy season.
CENTRES = {"belg": (3, 4), "kiremt": (7, 8), "ond": (11,)}
INDICES = ("oni", "roni")
BOOT_DRAWS = 2000
BOOT_SEED = 1950  # fixed, so the interval is the same on every run
INTERVAL = 90
MIN_SEASONS = 10


def _series(payload: dict | None) -> pd.Series | None:
    if not payload or not payload.get("values"):
        return None
    vals = payload["values"]
    idx = pd.date_range(payload["start"], periods=len(vals), freq="MS")
    s = pd.Series([np.nan if v is None else float(v) for v in vals], index=idx)
    return s.dropna()


def oni_series() -> pd.Series | None:
    """NOAA's ONI by centre month (rounded to 0.1 °C as published)."""
    return _series((enso_events.load_events() or {}).get("oni_series"))


def roni_series() -> pd.Series | None:
    """NOAA's RONI by centre month. Falls back to the seed until the first
    diagnostics update after the field was added."""
    d = enso_diagnostics.load_diagnostics() or {}
    payload = d.get("roni_series") or (enso_diagnostics._read(enso_diagnostics.SEED_PATH) or {}).get("roni_series")
    return _series(payload)


def classify(series: pd.Series, season: str, years: list[int], threshold: float = ENSO_THRESHOLD) -> dict[int, dict]:
    """{year: {phase, value}} for each year whose 3-month values are all out."""
    episodes = enso_events.find_episodes(series, threshold=threshold)
    months = enso_events.SEASONS[season]["months"]
    out: dict[int, dict] = {}
    for y in years:
        v = series.reindex([pd.Timestamp(y, m, 1) for m in CENTRES[season]])
        if v.isna().any():
            continue
        value = float(v.mean())
        v1 = enso_events._round1(value)
        lo, hi = f"{y}-{months[0]:02d}", f"{y}-{months[-1]:02d}"
        sign = 1 if v1 >= threshold else -1 if v1 <= -threshold else 0
        want = {1: "El Niño", -1: "La Niña"}.get(sign)
        match = want and any(e["phase"] == want and e["start"] <= hi and e["end"] >= lo for e in episodes)
        out[y] = {"phase": want if match else "Neutral", "value": round(value, 2)}
    return out


def _loo(obs: np.ndarray, labels: np.ndarray) -> np.ndarray:
    """Leave-one-out RPS of each season (T, ...): forecast from the other
    seasons with the same label, as the outlook does; NaN where no obs."""
    ok_all = np.isfinite(obs)
    oh = np.stack([(obs == c) & ok_all for c in CATS]).astype(float)  # (3, T, ...)
    out = np.full(obs.shape, np.nan)
    for t in range(len(obs)):
        m = labels == labels[t]
        m[t] = False
        cnt = oh[:, m].sum(axis=1)
        p = _shrunk(cnt, cnt.sum(axis=0))
        out[t] = np.where(ok_all[t], _rps(p, obs[t]), np.nan)
    return out


def _clim(obs: np.ndarray) -> np.ndarray:
    p = np.full((3, *obs.shape), 1 / 3)
    return np.where(np.isfinite(obs), _rps(p, obs), np.nan)


def check(season: str) -> dict:
    if season not in SEASON_LABELS:
        raise RainfallUnavailable(f"Unknown season '{season}'.")
    oni, roni = oni_series(), roni_series()
    if oni is None or roni is None:
        raise RainfallUnavailable("The ONI or RONI series is not available yet.")
    data = _data()
    s = data["seasons"][season]
    done = [(i, int(y)) for i, (y, d) in enumerate(zip(data["years"], s["done"])) if d]
    years = [y for _, y in done]
    by = {"oni": classify(oni, season, years), "roni": classify(roni, season, years)}
    keep = [(i, y) for i, y in done if y in by["oni"] and y in by["roni"]]
    if len(keep) < MIN_SEASONS:
        raise RainfallUnavailable(f"Too few past {SEASON_LABELS[season]} seasons with both indices.")
    idx = np.array([i for i, _ in keep])
    yrs = [y for _, y in keep]
    cat = s["cat"][idx]
    eobs = np.array([np.nan if (t := _tercile(float(s["eth_tot"][i]), s["eth_t1"], s["eth_t2"])) is None else t for i in idx], dtype=float)
    ww = np.where(s["wet"], s["eth_w"], 0.0)

    clim_cells = _clim(cat)
    clim_sum = np.nansum(clim_cells, axis=0)
    scored = s["wet"] & (clim_sum > 0)
    wsc = np.where(scored, ww, 0.0)
    clim_t = np.nansum(clim_cells * wsc, axis=(1, 2))  # per season, area-weighted
    clim_e = _clim(eobs)

    res: dict[str, dict] = {}
    per_season: dict[str, np.ndarray] = {}
    eth_rps: dict[str, np.ndarray] = {}
    for key in INDICES:
        labels = np.array([by[key][y]["phase"] for y in yrs])
        cells = _loo(cat, labels)
        f_t = np.nansum(cells * wsc, axis=(1, 2))
        with np.errstate(invalid="ignore", divide="ignore"):
            r = np.where(scored, 1.0 - np.nansum(cells, axis=0) / clim_sum, np.nan)
        good = np.isfinite(r)
        e = _loo(eobs[:, None], labels)[:, 0]
        per_season[key] = f_t
        eth_rps[key] = e
        res[key] = {
            "key": key,
            "rpss_map": round(1.0 - float(f_t.sum()) / float(clim_t.sum()), 3),
            "rpss_ethiopia": round(1.0 - float(np.nansum(e)) / float(np.nansum(clim_e)), 3),
            "area_positive_pct": round(float(np.sum(np.where(good & (r > 0), ww, 0.0)) / max(float(np.sum(np.where(good, ww, 0.0))), 1e-9) * 100)),
            "phases": {PHASE_KEYS[p]: int((labels == p).sum()) for p in PHASE_KEYS},
        }

    # Paired bootstrap over seasons of the map RPSS difference (RONI - ONI).
    rng = np.random.default_rng(BOOT_SEED)
    draws = rng.integers(0, len(yrs), size=(BOOT_DRAWS, len(yrs)))
    gain = per_season["oni"] - per_season["roni"]
    diffs = gain[draws].sum(axis=1) / clim_t[draws].sum(axis=1)
    lo, hi = np.percentile(diffs, [(100 - INTERVAL) / 2, 100 - (100 - INTERVAL) / 2])
    diff = res["roni"]["rpss_map"] - res["oni"]["rpss_map"]
    if diff >= COMBINE_MARGIN and lo > 0:
        verdict = "better"
    elif diff <= -COMBINE_MARGIN and hi < 0:
        verdict = "worse"
    else:
        verdict = "same"

    live = season_classes(season)
    method_differs = sum(1 for y in yrs if (live.get(y) or {}).get("enso") not in (None, by["oni"][y]["phase"]))
    reclassed = []
    for k, y in enumerate(yrs):
        a, b = by["oni"][y], by["roni"][y]
        if a["phase"] == b["phase"]:
            continue
        ob = None if np.isnan(eobs[k]) else int(eobs[k])
        ro, rr = eth_rps["oni"][k], eth_rps["roni"][k]
        closer = None if ob is None or abs(ro - rr) < 1e-9 else "roni" if rr < ro else "oni"
        reclassed.append({
            "year": y,
            "oni": PHASE_KEYS[a["phase"]], "oni_value": a["value"],
            "roni": PHASE_KEYS[b["phase"]], "roni_value": b["value"],
            "observed": ob,
            "closer": closer,
        })
    return {
        "season": season,
        "season_label": SEASON_LABELS[season],
        "years": len(yrs),
        "first_year": yrs[0],
        "last_year": yrs[-1],
        "indices": [res[k] for k in INDICES],
        "difference": {"rpss_map": round(diff, 3), "lo": round(float(lo), 3), "hi": round(float(hi), 3), "interval": INTERVAL},
        "verdict": verdict,
        "reclassed": reclassed,
        "method_differs": method_differs,
    }


def latest_season(series: pd.Series | None) -> str | None:
    if series is None or series.empty:
        return None
    return enso_events.season_label(series.index[-1])


def overview() -> dict:
    oni, roni = oni_series(), roni_series()
    seasons = [check(s) for s in ("belg", "kiremt", "ond")]
    return {
        "seasons": seasons,
        "oni_through": latest_season(oni),
        "roni_through": latest_season(roni),
        "margin": COMBINE_MARGIN,
        "switch": [s["season"] for s in seasons if s["verdict"] == "better"],
        "method": (
            "Each past season is classed twice, by the ONI and by the RONI, in the same way: the mean of the 3-month values lying "
            f"wholly inside the season, El Niño (La Niña) at or beyond ±{ENSO_THRESHOLD:g} °C when the season overlaps an episode of "
            "that index (5 consecutive 3-month seasons beyond the threshold). The outlook's leave-one-out test is then run with each, "
            f"on the same seasons (odds pulled towards a third each with the weight of {PRIOR_YEARS:g} seasons), and scored with the "
            "RPSS against always forecasting a third each. RONI counts as better (or worse) only if the map skill moves by at least "
            f"{COMBINE_MARGIN:g} and the {INTERVAL}% bootstrap interval over seasons excludes zero."
        ),
        "source": "NOAA CPC: oni.ascii.txt and RONI.ascii.txt (ERSSTv5); rainfall CHIRPS v3.0, 1991–2020 terciles",
    }
