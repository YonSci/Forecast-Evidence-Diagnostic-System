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
2. Each year's Kiremt (June-September) and Belg (February-May) season is
   classified separately. Its value is the mean of that season's monthly
   ONI-basis anomalies. It is El Niño (La Niña) if that value is >= +0.5
   (<= -0.5) and the season overlaps an El Niño (La Niña) episode; anything
   else is neutral. A neutral season that still overlaps an episode (one
   starting or ending within it) is marked as its onset or decay.

Strength follows the season value: weak 0.5-0.9, moderate 1.0-1.4, strong
1.5-1.9, very strong >= 2.0 °C.
"""
from __future__ import annotations

import io
import json
import logging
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
EVENTS_PATH = OCEAN_DATA_DIR / "enso_events.json"
SEED_PATH = OCEAN_SEED_DIR / "enso_events.json"
SCHEMA_VERSION = 1
EPISODE_MIN_SEASONS = 5

SEASONS = {
    "kiremt": {"label": "Kiremt", "months_label": "JJAS", "name": "June–September", "months": [6, 7, 8, 9]},
    "belg": {"label": "Belg", "months_label": "FMAM", "name": "February–May", "months": [2, 3, 4, 5]},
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


def build_events(monthly: pd.Series, series: pd.Series) -> dict:
    """`monthly`: parse_cpc_monthly(); `series`: parse_cpc_oni()."""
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
        "source": "NOAA CPC Oceanic Niño Index and monthly Niño 3.4 on the same basis (ERSSTv5, centred 30-year base periods updated every 5 years)",
        "source_urls": [CPC_ONI_URL, CPC_ONI_MONTHLY_URL],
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
            return resp.read().decode("utf-8", "replace")

    return src._retry(_do, f"Download {url}", attempts=3, base_delay=3.0)


def update_enso_events() -> dict:
    """Re-download the CPC series and rebuild the year list. Keeps the last
    good cache on failure. Returns {"result": "updated"|"no_new_data"|"error", ...}."""
    with _lock:
        try:
            payload = build_events(parse_cpc_monthly(_fetch_text(CPC_ONI_MONTHLY_URL)), parse_cpc_oni(_fetch_text(CPC_ONI_URL)))
        except Exception as exc:  # network or format problem: keep what we have
            logger.warning("ENSO event list not updated: %s", exc)
            return {"result": "error", "error": str(exc)}
        current = load_events() or {}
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
