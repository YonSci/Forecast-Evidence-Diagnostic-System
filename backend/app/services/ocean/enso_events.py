"""Historical El Niño / La Niña / neutral years, by Ethiopian season.

Two NOAA CPC files, both 1950 to the latest month:

* oni.ascii.txt -- the official Oceanic Niño Index (3-month running mean of
  Niño 3.4, ERSSTv5), the table NOAA's El Niño / La Niña episodes come from.
* detrend.nino34.ascii.txt -- the monthly Niño 3.4 anomalies on the same
  basis (centred 30-year base periods that CPC updates every 5 years, which
  removes the warming trend), for exact season means.

Two steps:

1. NOAA episodes. ONI (rounded to 0.1 °C as NOAA publishes it) at or beyond
   +/-0.5 °C for at least 5 consecutive overlapping seasons is an El Niño /
   La Niña episode, NOAA's own rule.
2. Each year's Kiremt (June-September), Belg (February-May) and Bega
   (October-December) season is classified separately. Its value is the mean of that season's monthly
   ONI-basis anomalies. It is El Niño (La Niña) if that value is >= +0.5
   (<= -0.5) and the season overlaps an El Niño (La Niña) episode; anything
   else is neutral. A neutral season that still overlaps an episode (one
   starting or ending within it) is marked as its onset or decay.

Strength follows the season value: weak 0.5-0.9, moderate 1.0-1.4, strong
1.5-1.9, very strong >= 2.0 °C.

Also here, for the event tracker on the Oceanic Drivers tab:

* `stage` -- where the current (or just-ended) event is in its life cycle,
  from the ONI and its 3-month change, plus how past events of the same
  phase and similar strength wound down;
* `weekly` -- CPC's latest weekly OISST Niño 3.4 (wksst9120.for, 1991-2020
  base), the freshest reading for the gauge;
* `alert` -- NOAA's official ENSO Alert System status and synopsis, read
  from CPC's monthly ENSO diagnostic discussion;
* `oni_series` -- the full ONI by centre month, for the event comparison.
"""
from __future__ import annotations

import html
import io
import json
import logging
import re
import threading
import urllib.request
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from app.config import OCEAN_DATA_DIR, OCEAN_SEED_DIR
from app.services.ocean import sources as src
from app.services.ocean.indices import ENSO_THRESHOLD, _strength

logger = logging.getLogger(__name__)

CPC_ONI_URL = "https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt"
CPC_ONI_MONTHLY_URL = "https://www.cpc.ncep.noaa.gov/data/indices/detrend.nino34.ascii.txt"
CPC_WEEKLY_URL = "https://www.cpc.ncep.noaa.gov/data/indices/wksst9120.for"
CPC_DISCUSSION_URL = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml"
# ONI change over 3 months (°C) that counts as growing / decaying.
STAGE_TREND_C = 0.3
STAGE_LABELS = {
    "neutral": "ENSO-neutral",
    "emerging": "Emerging",
    "onset": "Onset",
    "growing": "Growing",
    "peak": "Near peak",
    "decaying": "Decaying",
    "ended": "Just ended",
}
EVENTS_PATH = OCEAN_DATA_DIR / "enso_events.json"
SEED_PATH = OCEAN_SEED_DIR / "enso_events.json"
SCHEMA_VERSION = 1
EPISODE_MIN_SEASONS = 5

SEASONS = {
    "kiremt": {"label": "Kiremt", "months_label": "JJAS", "name": "June–September", "months": [6, 7, 8, 9]},
    "belg": {"label": "Belg", "months_label": "FMAM", "name": "February–May", "months": [2, 3, 4, 5]},
    # October-December: Bega, the main rains of southern and south-eastern Ethiopia (Deyr / Hagaya).
    "ond": {"label": "Bega", "months_label": "OND", "name": "October–December", "months": [10, 11, 12]},
}
_MONTH_INITIALS = "JFMAMJJASOND"

_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _round1(x: float) -> float:
    """Round half away from zero to 0.1, as NOAA's ONI table does (0.45 -> 0.5)."""
    x2 = round(float(x), 2)
    return float(np.sign(x2) * np.floor(abs(x2) * 10 + 0.5) / 10)


def parse_cpc_monthly(text: str) -> pd.Series:
    """CPC 'YR MON TOTAL ClimAdjust ANOM' -> monthly ANOM indexed by month start."""
    df = pd.read_csv(io.StringIO(text), sep=r"\s+")
    df.columns = [c.upper() for c in df.columns]
    if not {"YR", "MON", "ANOM"} <= set(df.columns):
        raise ValueError(f"Unexpected CPC Niño 3.4 header: {list(df.columns)}")
    idx = pd.to_datetime({"year": df["YR"], "month": df["MON"], "day": 1})
    s = pd.Series(df["ANOM"].astype(float).values, index=idx).sort_index()
    s = s.where(s > -90)  # -99.9 = missing
    return s.asfreq("MS")


def season_label(centre: pd.Timestamp) -> str:
    """'JAS 1997' for the 3-month season centred on August 1997."""
    m = centre.month - 1
    letters = "".join(_MONTH_INITIALS[(m + k) % 12] for k in (-1, 0, 1))
    return f"{letters} {centre.year}"


_SEASON_CODES = ["DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ"]


def parse_cpc_oni(text: str) -> pd.Series:
    """CPC 'SEAS YR TOTAL ANOM' -> ONI indexed by the season's centre month
    (DJF 1998 -> 1998-01, NDJ 1997 -> 1997-12), rounded to 0.1 °C like
    NOAA's published table."""
    df = pd.read_csv(io.StringIO(text), sep=r"\s+")
    df.columns = [c.upper() for c in df.columns]
    if not {"SEAS", "YR", "ANOM"} <= set(df.columns):
        raise ValueError(f"Unexpected CPC ONI header: {list(df.columns)}")
    centre = [pd.Timestamp(int(y), _SEASON_CODES.index(sea) + 1, 1) for sea, y in zip(df["SEAS"], df["YR"])]
    s = pd.Series(df["ANOM"].astype(float).values, index=pd.DatetimeIndex(centre)).sort_index()
    return s[s > -90].map(_round1)


def find_episodes(oni_series: pd.Series, threshold: float = ENSO_THRESHOLD, min_seasons: int = EPISODE_MIN_SEASONS) -> list[dict]:
    """NOAA episodes: >= `min_seasons` consecutive ONI seasons beyond +/-threshold."""
    episodes: list[dict] = []
    vals = oni_series.values
    idx = oni_series.index
    last = idx[-1] if len(idx) else None
    for sign, phase in ((1, "El Niño"), (-1, "La Niña")):
        i = 0
        while i < len(vals):
            j = i
            while j < len(vals) and sign * vals[j] >= threshold:
                j += 1
            if j - i >= min_seasons:
                seg = oni_series.iloc[i:j]
                peak_at = (seg * sign).idxmax()
                start, end = idx[i], idx[j - 1]
                episodes.append({
                    "phase": phase,
                    "name": f"{start.year}" if start.year == end.year else f"{start.year}–{str(end.year)[-2:]}",
                    "start": start.strftime("%Y-%m"),
                    "end": end.strftime("%Y-%m"),
                    "start_season": season_label(start),
                    "end_season": season_label(end),
                    "seasons": int(j - i),
                    "peak": float(seg[peak_at]),
                    "peak_season": season_label(peak_at),
                    "peak_month": peak_at.strftime("%Y-%m"),
                    "strength": _strength(float(seg[peak_at])),
                    "ongoing": bool(end == last),
                })
            i = max(j, i + 1)
    return sorted(episodes, key=lambda e: e["start"])


def classify_season(monthly: pd.Series, episodes: list[dict], year: int, season: str, threshold: float = ENSO_THRESHOLD) -> dict | None:
    """One year's Kiremt or Belg season; None until all its months are out."""
    months = [pd.Timestamp(year, m, 1) for m in SEASONS[season]["months"]]
    vals = monthly.reindex(months)
    if vals.isna().any():
        return None
    value = round(float(vals.mean()), 2)
    v1 = _round1(value)
    lo, hi = months[0].strftime("%Y-%m"), months[-1].strftime("%Y-%m")
    overlapping = [e for e in episodes if e["start"] <= hi and e["end"] >= lo]
    sign = 1 if v1 >= threshold else -1 if v1 <= -threshold else 0
    phase_of_sign = {1: "El Niño", -1: "La Niña"}.get(sign)
    match = next((e for e in overlapping if e["phase"] == phase_of_sign), None)
    out: dict = {"value": value, "phase": "Neutral", "strength": None, "episode": None, "transition": None}
    if match:
        out.update(phase=match["phase"], strength=_strength(v1), episode=match["name"])
    elif overlapping:
        e = overlapping[0]
        # Starts inside the season -> onset; otherwise it ends inside it -> decay.
        out.update(episode=e["name"], transition=f"{e['phase']} {'onset' if e['start'] >= lo else 'decay'}")
    return out


_WEEK_RE = re.compile(r"^\s*(\d{2}[A-Za-z]{3}\d{4})\s+(.*)$")
_NUM_RE = re.compile(r"-?\d+\.\d")


def parse_cpc_weekly(text: str, keep: int = 13) -> dict:
    """CPC wksst9120.for -> the latest `keep` weekly Niño 3.4 anomalies.
    Columns can run together ("20.6-0.1"), so numbers are matched, not split."""
    rows = []
    for line in text.splitlines():
        m = _WEEK_RE.match(line)
        if not m:
            continue
        nums = [float(x) for x in _NUM_RE.findall(m.group(2))]
        if len(nums) != 8:
            continue
        week = datetime.strptime(m.group(1), "%d%b%Y").date()
        rows.append({"week": week.isoformat(), "sst": nums[4], "value": nums[5]})
    if not rows:
        raise ValueError("No weeks found in the CPC weekly Niño file")
    last = rows[-1]
    return {
        "week": last["week"],
        "value": last["value"],
        "sst": last["sst"],
        "recent": [{"week": r["week"], "value": r["value"]} for r in rows[-keep:]],
        "basis": "OISST v2.1 weekly Niño 3.4 anomaly vs 1991–2020 (week centred on the date)",
        "url": CPC_WEEKLY_URL,
    }


def _date_iso(text: str | None) -> str | None:
    if not text:
        return None
    try:
        return datetime.strptime(text, "%d %B %Y").date().isoformat()
    except ValueError:
        return None


def parse_enso_discussion(page: str) -> dict:
    """NOAA's ENSO Alert System status, synopsis and issue / next-update dates
    from CPC's ENSO diagnostic discussion page."""
    txt = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", page)))
    m = re.search(r"ENSO Alert System Status:\s*(.+?)\s*(?:Synopsis:|$)", txt)
    if not m or len(m.group(1)) > 80:
        raise ValueError("ENSO Alert System Status not found in the CPC discussion")
    syn = re.search(r"Synopsis:\s*(.+?\.)(?=\s+[A-Z]|$)", txt)
    issued = re.search(r"issued by [^0-9]*?(\d{1,2} [A-Z][a-z]+ \d{4})", txt)
    nxt = re.search(r"next ENSO[^.]*?scheduled for (\d{1,2} [A-Z][a-z]+ \d{4})", txt, re.I)
    return {
        "status": m.group(1).strip(" .-–"),
        "synopsis": syn.group(1).strip() if syn else None,
        "issued": _date_iso(issued.group(1) if issued else None),
        "next_update": _date_iso(nxt.group(1) if nxt else None),
        "url": CPC_DISCUSSION_URL,
    }


def _months_between(a: str | pd.Timestamp, b: str | pd.Timestamp) -> int:
    a, b = pd.Timestamp(a), pd.Timestamp(b)
    return (b.year - a.year) * 12 + (b.month - a.month)


def decay_stats(episodes: list[dict], phase: str, min_abs_peak: float) -> dict | None:
    """How completed past episodes of `phase` with |peak| >= min_abs_peak
    wound down: months from the peak season to the first neutral season,
    total length, and how many were followed by the opposite phase within
    12 months of ending."""
    done = [e for e in episodes if e["phase"] == phase and not e["ongoing"] and abs(e["peak"]) >= min_abs_peak]
    if not done:
        return None
    to_neutral = [_months_between(e["peak_month"], e["end"]) + 1 for e in done]
    opposite = "La Niña" if phase == "El Niño" else "El Niño"
    followed = [
        e["name"] for e in done
        if any(o["phase"] == opposite and 0 < _months_between(e["end"], o["start"]) <= 12 for o in episodes)
    ]
    return {
        "phase": phase,
        "min_abs_peak": min_abs_peak,
        "n": len(done),
        "episodes": [e["name"] for e in done],
        "median_months_peak_to_neutral": float(np.median(to_neutral)),
        "range_months_peak_to_neutral": [int(min(to_neutral)), int(max(to_neutral))],
        "median_length_seasons": float(np.median([e["seasons"] for e in done])),
        "followed_by_opposite_within_12mo": followed,
    }


def _episode_brief(e: dict, now: pd.Timestamp) -> dict:
    return {
        "name": e["name"], "phase": e["phase"], "start": e["start"], "start_season": e["start_season"],
        "end": e["end"], "end_season": e["end_season"], "ongoing": e["ongoing"],
        "peak": e["peak"], "peak_season": e["peak_season"], "strength": e["strength"],
        "months_since_start": _months_between(e["start"], now),
    }


def event_stage(series: pd.Series, monthly: pd.Series, episodes: list[dict], weekly: dict | None = None,
                threshold: float = ENSO_THRESHOLD) -> dict:
    """Where ENSO is in an event's life cycle right now.

    onset    ONI beyond threshold for fewer than 5 seasons (not yet a NOAA episode)
    growing  in an episode, ONI moved >= STAGE_TREND_C further from zero over 3 months
    decaying in an episode, ONI moved >= STAGE_TREND_C towards zero, or is falling
             and already 20% below the episode's peak
    peak     in an episode, neither of the above
    ended    ONI neutral, an episode ended within the last 3 months
    emerging ONI neutral but the latest weekly Niño 3.4 is beyond threshold
    neutral  otherwise
    """
    t = series.index[-1]
    v = float(series.iloc[-1])
    sign = 1 if v >= threshold else -1 if v <= -threshold else 0
    prev = series.get(t - pd.DateOffset(months=3))
    trend = round(v - float(prev), 2) if prev is not None and not pd.isna(prev) else None
    n = 0
    if sign:
        for x in series.values[::-1]:
            if sign * x >= threshold:
                n += 1
            else:
                break
    m_last = monthly.dropna()
    out = {
        "phase": {1: "El Niño", -1: "La Niña"}.get(sign, "Neutral"),
        "strength": _strength(v) if sign else None,
        "oni": {"season": season_label(t), "month": t.strftime("%Y-%m"), "value": v},
        "monthly": {"month": m_last.index[-1].strftime("%Y-%m"), "value": round(float(m_last.iloc[-1]), 2)},
        "weekly": {k: weekly[k] for k in ("week", "value")} if weekly else None,
        "trend_3mo": trend,
        "consecutive_seasons": n,
        "threshold": threshold,
        "episode": None,
        "typical": None,
    }
    phase_of_interest = out["phase"]
    if sign:
        ep = next((e for e in episodes if e["ongoing"] and e["phase"] == out["phase"]), None)
        if n < EPISODE_MIN_SEASONS or ep is None:
            stage = "onset"
        else:
            s = sign * trend if trend is not None else 0.0
            if s >= STAGE_TREND_C:
                stage = "growing"
            elif s <= -STAGE_TREND_C or (s < 0 and sign * v <= 0.8 * abs(ep["peak"])):
                stage = "decaying"
            else:
                stage = "peak"
            out["episode"] = _episode_brief(ep, t)
    else:
        last_ep = max(episodes, key=lambda e: e["end"]) if episodes else None
        if last_ep and 0 < _months_between(last_ep["end"], t) <= 3:
            stage = "ended"
            out["episode"] = _episode_brief(last_ep, t)
            phase_of_interest = last_ep["phase"]
        elif weekly and abs(weekly["value"]) >= threshold:
            stage = "emerging"
            phase_of_interest = "El Niño" if weekly["value"] > 0 else "La Niña"
        else:
            stage = "neutral"
    out["stage"] = stage
    out["stage_label"] = STAGE_LABELS[stage]
    if phase_of_interest != "Neutral":
        ref = abs(out["episode"]["peak"]) if out["episode"] else abs(v)
        min_peak = 1.5 if ref >= 1.5 else 0.5  # strong events vs all events
        out["typical"] = decay_stats(episodes, phase_of_interest, min_peak)
    return out


def _oni_series_payload(series: pd.Series) -> dict:
    s = series.asfreq("MS")
    return {"start": s.index[0].strftime("%Y-%m"), "values": [None if pd.isna(x) else float(x) for x in s.values]}


def build_events(monthly: pd.Series, series: pd.Series, weekly: dict | None = None, alert: dict | None = None) -> dict:
    """`monthly`: parse_cpc_monthly(); `series`: parse_cpc_oni();
    `weekly`: parse_cpc_weekly(); `alert`: parse_enso_discussion()."""
    episodes = find_episodes(series)
    years = []
    for year in range(int(monthly.index[0].year), int(monthly.index[-1].year) + 1):
        row = {"year": year}
        for key in SEASONS:
            row[key] = classify_season(monthly, episodes, year, key)
        if any(row[k] for k in SEASONS):
            years.append(row)
    latest = monthly.dropna().index[-1]
    return {
        "schema_version": SCHEMA_VERSION,
        "latest_month": latest.strftime("%Y-%m"),
        "latest_oni": {"season": season_label(series.index[-1]), "value": float(series.iloc[-1])},
        "seasons": SEASONS,
        "threshold": ENSO_THRESHOLD,
        "episode_min_seasons": EPISODE_MIN_SEASONS,
        "episodes": episodes,
        "years": years,
        "stage": event_stage(series, monthly, episodes, weekly),
        "weekly": weekly,
        "alert": alert,
        "oni_series": _oni_series_payload(series),
        "source": "NOAA CPC Oceanic Niño Index and monthly Niño 3.4 on the same basis (ERSSTv5, centred 30-year base periods updated every 5 years)",
        "source_urls": [CPC_ONI_URL, CPC_ONI_MONTHLY_URL, CPC_WEEKLY_URL, CPC_DISCUSSION_URL],
        "method": (
            "Season value = mean of the season's monthly ONI-basis Niño 3.4 anomalies. El Niño / La Niña when it is at "
            "or beyond ±0.5 °C and the season overlaps a NOAA episode (ONI beyond ±0.5 °C for at least 5 consecutive "
            "overlapping 3-month seasons); otherwise neutral."
        ),
    }


def _read(path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def load_events() -> dict | None:
    """The live cache, or the committed seed (marked `from_seed`)."""
    data = _read(EVENTS_PATH)
    if data is not None:
        return data
    seed = _read(SEED_PATH)
    if seed is not None:
        seed["from_seed"] = True
    return seed


def _fetch_text(url: str) -> str:
    def _do():
        with urllib.request.urlopen(src._request(url), timeout=60) as resp:
            raw = resp.read()
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:  # CPC's HTML pages are Windows-1252
            return raw.decode("cp1252", "replace")

    return src._retry(_do, f"Download {url}", attempts=3, base_delay=3.0)


def update_enso_events() -> dict:
    """Re-download the CPC series and rebuild the year list. Keeps the last
    good cache on failure. Returns {"result": "updated"|"no_new_data"|"error", ...}."""
    with _lock:
        current = load_events() or {}
        # The weekly value and NOAA's alert are extras: if either fails, keep
        # the last good one rather than failing the whole update.
        extras = {}
        for key, url, parse in (("weekly", CPC_WEEKLY_URL, parse_cpc_weekly), ("alert", CPC_DISCUSSION_URL, parse_enso_discussion)):
            try:
                extras[key] = parse(_fetch_text(url))
            except Exception as exc:
                logger.warning("ENSO %s not updated: %s", key, exc)
                extras[key] = current.get(key)
        try:
            payload = build_events(
                parse_cpc_monthly(_fetch_text(CPC_ONI_MONTHLY_URL)), parse_cpc_oni(_fetch_text(CPC_ONI_URL)), **extras
            )
        except Exception as exc:  # network or format problem: keep what we have
            logger.warning("ENSO event list not updated: %s", exc)
            return {"result": "error", "error": str(exc)}
        strip = lambda d: {k: v for k, v in d.items() if k not in ("generated_at", "from_seed")}  # noqa: E731
        if strip(current) == strip(json.loads(json.dumps(payload, ensure_ascii=False))) and EVENTS_PATH.exists():
            return {"result": "no_new_data", "latest_month": payload["latest_month"]}
        payload["generated_at"] = _now()
        EVENTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = EVENTS_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
        tmp.replace(EVENTS_PATH)
        logger.info("ENSO event list updated through %s", payload["latest_month"])
        return {"result": "updated", "latest_month": payload["latest_month"]}
