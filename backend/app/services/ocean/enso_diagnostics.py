"""Is the atmosphere answering the ocean? Below-surface and atmospheric ENSO
indicators, from NOAA CPC's public index files:

* soi      -- Southern Oscillation Index (standardised Tahiti - Darwin sea-level
              pressure). Negative = weaker Walker circulation (El Niño-like).
* olr      -- outgoing long-wave radiation at the equator, 160°E-160°W,
              standardised anomaly. Negative = more deep cloud and rain over
              the central Pacific (El Niño-like).
* cpac850  -- 850-hPa zonal wind (trade-wind index), 5°N-5°S, 175°W-140°W,
              standardised anomaly. Negative = weaker easterly trades /
              westerly anomalies (El Niño-like).
* RONI     -- the Relative Oceanic Niño Index: Niño 3.4 minus the tropical
              mean (20°N-20°S), rescaled. Removes tropics-wide warming.
* heat content -- upper-300 m equatorial ocean temperature anomaly
              (130°E-80°W, 160°E-80°W, 180°-100°W; 1981-2010 base). The warm
              water that feeds an El Niño; it drains as the event decays.

Plus `hovmoller` (an equatorial SST anomaly time-longitude section built
from ERSSTv5 by the ocean-index updater; see build_hovmoller()).

Everything is cached to OCEAN_DATA_DIR/enso_diagnostics.json with a
committed seed, like the other ocean data.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import xarray as xr

from app.config import OCEAN_DATA_DIR, OCEAN_SEED_DIR
from app.services.ocean.enso_events import _SEASON_CODES, CPC_ONI_URL, _fetch_text, parse_cpc_oni
from app.services.ocean.indices import BASELINE_END_YEAR, BASELINE_START_YEAR, ENSO_THRESHOLD

logger = logging.getLogger(__name__)

CPC_INDEX_URL = "https://www.cpc.ncep.noaa.gov/data/indices/"
RONI_URL = CPC_INDEX_URL + "RONI.ascii.txt"
HEAT_CONTENT_URL = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/ocean/index/heat_content_index.txt"

DIAG_PATH = OCEAN_DATA_DIR / "enso_diagnostics.json"
SEED_PATH = OCEAN_SEED_DIR / "enso_diagnostics.json"
HOV_PATH = OCEAN_DATA_DIR / "hovmoller.json"
HOV_SEED_PATH = OCEAN_SEED_DIR / "hovmoller.json"
SCHEMA_VERSION = 1
KEEP_MONTHS = 60
COUPLED_Z = 0.5  # a standardised index beyond this, in the event's direction, counts as responding

# key: (file, section heading word, label, what a negative value means, El Niño sign)
ATMOS = {
    "soi": {
        "file": "soi",
        "section": "STANDARDIZED",
        "label": "Southern Oscillation Index",
        "short": "SOI",
        "where": "Tahiti − Darwin sea-level pressure",
        "el_nino_sign": -1,
        "el_nino_means": "Weaker Walker circulation: pressure falls in the east Pacific and rises over Australia–Indonesia",
    },
    "olr": {
        "file": "olr",
        "section": "STANDARDIZED",
        "label": "Cloudiness near the date line (OLR)",
        "short": "OLR",
        "where": "Outgoing long-wave radiation, equator 160°E–160°W",
        "el_nino_sign": -1,
        "el_nino_means": "More deep cloud and rain over the central Pacific (less heat escaping to space)",
    },
    "u850": {
        "file": "cpac850",
        "section": "STANDARDIZED",
        "label": "Trade winds (850 hPa)",
        "short": "Trades",
        "where": "850-hPa zonal wind, 5°N–5°S, 175°W–140°W",
        "el_nino_sign": -1,
        "el_nino_means": "Weaker easterly trade winds, or westerly anomalies",
    },
}

_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _r2(x) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), 2)


# --------------------------------------------------------------------------
# Parsers (pure)
# --------------------------------------------------------------------------

def parse_cpc_monthly_table(text: str, section: str) -> pd.Series:
    """One section ('ORIGINAL', 'ANOMALY' or 'STANDARDIZED') of a CPC
    YEAR-by-month index file (soi, olr, cpac850 ...) as a monthly series.
    Rows are fixed width: a 4-character year then twelve 6-character
    values, which can run together ('2027-999.9-999.9'); -999.9 is missing."""
    lines = text.splitlines()
    start = None
    for i, line in enumerate(lines):
        if section.upper() in line.upper() and not line.strip().upper().startswith("YEAR"):
            start = i
            break
    if start is None:
        raise ValueError(f"No '{section}' section in CPC table")
    values: dict[pd.Timestamp, float] = {}
    seen_rows = False
    for line in lines[start + 1 :]:
        head = line[:4]
        if head.strip().upper() == "YEAR" or not line.strip():
            continue
        if not head.isdigit():
            if seen_rows:  # the next section's title
                break
            continue
        seen_rows = True
        year = int(head)
        body = line[4:].rstrip()
        for m in range(12):
            chunk = body[m * 6 : (m + 1) * 6].strip()
            if not chunk:
                continue
            v = float(chunk)
            if v > -999:
                values[pd.Timestamp(year, m + 1, 1)] = v
    if not values:
        raise ValueError(f"'{section}' section of CPC table is empty")
    return pd.Series(values).sort_index()


def parse_heat_content(text: str) -> pd.DataFrame:
    """CPC equatorial upper-300 m heat content: YR MON and three regions."""
    rows = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 5 and parts[0].isdigit() and parts[1].isdigit():
            rows.append((pd.Timestamp(int(parts[0]), int(parts[1]), 1), *map(float, parts[2:])))
    if not rows:
        raise ValueError("No rows in CPC heat-content file")
    df = pd.DataFrame(rows, columns=["month", "130E-80W", "160E-80W", "180W-100W"]).set_index("month")
    return df.mask(df < -90)


# --------------------------------------------------------------------------
# Payload
# --------------------------------------------------------------------------

def coupling(z: dict[str, pd.Series], oni_phase: str | None) -> dict:
    """How many atmospheric indices are responding to the current ocean
    state: each index's latest 3-month mean, flipped so + means El Niño-like."""
    items = []
    for key, s in z.items():
        meta = ATMOS[key]
        recent = s.dropna().iloc[-3:]
        if recent.empty:
            continue
        signed = float(recent.mean()) * meta["el_nino_sign"]
        items.append({"key": key, "value_3m": _r2(float(recent.mean())), "el_nino_like": _r2(signed),
                      "through": recent.index[-1].strftime("%Y-%m")})
    if oni_phase == "El Niño":
        agree = [i for i in items if i["el_nino_like"] is not None and i["el_nino_like"] >= COUPLED_Z]
    elif oni_phase == "La Niña":
        agree = [i for i in items if i["el_nino_like"] is not None and i["el_nino_like"] <= -COUPLED_Z]
    else:
        agree = []
    n, k = len(items), len(agree)
    if oni_phase not in ("El Niño", "La Niña"):
        verdict, text = "neutral", "The ocean is near normal, so there is no event for the atmosphere to respond to."
    elif k == n and n:
        verdict, text = "strong", f"All {n} atmospheric indicators are responding: the ocean and atmosphere are locked together, which keeps the event going."
    elif k >= 2:
        verdict, text = "coupled", f"{k} of {n} atmospheric indicators are responding: the event is coupled."
    elif k == 1:
        verdict, text = "weak", f"Only {k} of {n} atmospheric indicators is responding: a weakly coupled event, which can fade quickly."
    else:
        verdict, text = "none", "The atmosphere is not responding yet: warm or cool water alone, without the winds and rain shifts that sustain an event."
    return {"phase": oni_phase, "agree": k, "of": n, "verdict": verdict, "text": text, "items": items}


def _series_payload(s: pd.Series, months: list[pd.Timestamp]) -> list[float | None]:
    return [_r2(s.get(m, np.nan)) for m in months]


def _full_series(s: pd.Series | None) -> dict | None:
    """{start: "1950-01", values: [...]} by centre month, gaps as None."""
    if s is None or s.empty:
        return None
    s = s.asfreq("MS")
    return {"start": s.index[0].strftime("%Y-%m"), "values": [None if pd.isna(x) else float(x) for x in s.values]}


def build_diagnostics(atmos: dict[str, pd.Series], roni: pd.Series | None, oni: pd.Series | None,
                      heat: pd.DataFrame | None) -> dict:
    ends = [s.dropna().index[-1] for s in atmos.values() if not s.dropna().empty]
    if heat is not None:
        ends.append(heat.dropna(how="all").index[-1])
    if not ends:
        raise ValueError("No diagnostic series")
    last = max(ends)
    months = list(pd.date_range(end=last, periods=KEEP_MONTHS, freq="MS"))

    oni_phase = None
    if oni is not None and not oni.empty:
        v = float(oni.iloc[-1])
        oni_phase = "El Niño" if v >= ENSO_THRESHOLD else "La Niña" if v <= -ENSO_THRESHOLD else "Neutral"

    atmos_out = []
    for key, s in atmos.items():
        meta = ATMOS[key]
        latest = s.dropna()
        atmos_out.append({
            "key": key,
            "label": meta["label"],
            "short": meta["short"],
            "where": meta["where"],
            "el_nino_sign": meta["el_nino_sign"],
            "el_nino_means": meta["el_nino_means"],
            "latest": _r2(float(latest.iloc[-1])) if not latest.empty else None,
            "latest_month": latest.index[-1].strftime("%Y-%m") if not latest.empty else None,
            "values": _series_payload(s, months),
        })

    roni_out = None
    if roni is not None and not roni.empty:
        both = pd.DataFrame({"roni": roni, "oni": oni}).dropna(subset=["roni"]) if oni is not None else pd.DataFrame({"roni": roni})
        both = both.loc[both.index >= months[0]]
        roni_out = {
            "centres": [t.strftime("%Y-%m") for t in both.index],
            "seasons": [_SEASON_CODES[t.month - 1] for t in both.index],
            "roni": [_r2(v) for v in both["roni"]],
            "oni": [_r2(v) for v in both["oni"]] if "oni" in both else None,
            "latest": _r2(float(roni.iloc[-1])),
            "latest_oni": _r2(float(oni.iloc[-1])) if oni is not None and not oni.empty else None,
            "latest_season": f"{_SEASON_CODES[roni.index[-1].month - 1]} {roni.index[-1].year}",
        }

    heat_out = None
    if heat is not None:
        h = heat.reindex(months)
        hc = heat["160E-80W"].dropna()
        peak_idx = hc.loc[hc.index >= months[0]].idxmax() if not hc.empty else None
        heat_out = {
            "regions": list(heat.columns),
            "default": "160E-80W",
            "values": {c: [_r2(v) for v in h[c]] for c in heat.columns},
            "latest": _r2(float(hc.iloc[-1])) if not hc.empty else None,
            "latest_month": hc.index[-1].strftime("%Y-%m") if not hc.empty else None,
            "change_3m": _r2(float(hc.iloc[-1] - hc.iloc[-4])) if len(hc) >= 4 else None,
            "peak_month": peak_idx.strftime("%Y-%m") if peak_idx is not None else None,
            "peak": _r2(float(hc.loc[peak_idx])) if peak_idx is not None else None,
            "base": "1981–2010",
        }

    return {
        "schema_version": SCHEMA_VERSION,
        "months": [m.strftime("%Y-%m") for m in months],
        "atmosphere": atmos_out,
        "coupling": coupling(atmos, oni_phase),
        "roni": roni_out,
        # The whole RONI, 1950 on, for the RONI check on the Track Record tab
        # (app.services.rainfall.roni_check); the panel above keeps 60 months.
        "roni_series": _full_series(roni),
        "heat_content": heat_out,
        "sources": {
            "atmosphere": CPC_INDEX_URL + "{soi,olr,cpac850}",
            "roni": RONI_URL,
            "heat_content": HEAT_CONTENT_URL,
        },
    }


# --------------------------------------------------------------------------
# Equatorial SST time-longitude section (from the updater's ERSSTv5 grid)
# --------------------------------------------------------------------------

HOV_LAT = (-5.0, 5.0)
HOV_LON = (120.0, 280.0)
HOV_MONTHS = 48


def build_hovmoller(sst: xr.DataArray, months: int = HOV_MONTHS) -> dict:
    """Monthly SST anomaly (vs the 1991-2020 calendar-month mean at each
    grid point) averaged over 5°S-5°N, by longitude 120°E-80°W, for the
    last `months` months. `sst` is (time, lat, lon) with 0..360 longitudes."""
    lat = sst["lat"]
    band = sst.where((lat >= HOV_LAT[0]) & (lat <= HOV_LAT[1]), drop=True)
    band = band.where((band["lon"] >= HOV_LON[0]) & (band["lon"] <= HOV_LON[1]), drop=True)
    w = np.cos(np.deg2rad(band["lat"]))
    prof = band.weighted(w).mean("lat")  # (time, lon)
    t = pd.DatetimeIndex(prof["time"].values).to_period("M").to_timestamp()
    prof = prof.assign_coords(time=t)
    base = prof.sel(time=(t.year >= BASELINE_START_YEAR) & (t.year <= BASELINE_END_YEAR))
    if base.sizes["time"] < 24:
        raise ValueError("Not enough baseline years for the Hovmöller anomaly")
    clim = base.groupby("time.month").mean("time")
    anom = prof.groupby("time.month") - clim
    anom = anom.isel(time=slice(-months, None))
    vals = anom.transpose("time", "lon").values
    return {
        "schema_version": SCHEMA_VERSION,
        "months": [pd.Timestamp(x).strftime("%Y-%m") for x in anom["time"].values],
        "lons": [float(x) for x in anom["lon"].values],
        "anom": [[None if not np.isfinite(v) else round(float(v), 2) for v in row] for row in vals],
        "lat_band": "5°S–5°N",
        "base": f"{BASELINE_START_YEAR}–{BASELINE_END_YEAR}",
        "source": "NOAA ERSSTv5 monthly, 2° grid",
        "generated_at": _now(),
    }


def save_hovmoller(sst: xr.DataArray) -> None:
    """Called by the ocean-index updater whenever it has fresh ERSSTv5."""
    try:
        payload = build_hovmoller(sst)
    except Exception as exc:  # optional extra: never fail the index update
        logger.warning("Hovmöller not updated: %s", exc)
        return
    _write(HOV_PATH, payload)


# --------------------------------------------------------------------------
# Cache + update
# --------------------------------------------------------------------------

def _read(path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _write(path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(path)


def _load(path, seed) -> dict | None:
    data = _read(path)
    if data is not None and data.get("schema_version") == SCHEMA_VERSION:
        return data
    s = _read(seed)
    if s is not None:
        s["from_seed"] = True
    return s


def load_diagnostics() -> dict | None:
    data = _load(DIAG_PATH, SEED_PATH)
    if data is not None:
        data["hovmoller"] = _load(HOV_PATH, HOV_SEED_PATH)
    return data


def update_enso_diagnostics() -> dict:
    """Re-download the CPC files (about 80 kB together). Any one file
    failing keeps that part of the previous payload."""
    if not _lock.acquire(blocking=False):
        return {"result": "already_running"}
    try:
        current = _read(DIAG_PATH) or {}
        atmos: dict[str, pd.Series] = {}
        errors = []
        for key, meta in ATMOS.items():
            try:
                atmos[key] = parse_cpc_monthly_table(_fetch_text(CPC_INDEX_URL + meta["file"]), meta["section"])
            except Exception as exc:
                errors.append(f"{key}: {exc}")
        roni = oni = heat = None
        try:
            roni = parse_cpc_oni(_fetch_text(RONI_URL))
        except Exception as exc:
            errors.append(f"roni: {exc}")
        try:
            oni = parse_cpc_oni(_fetch_text(CPC_ONI_URL))
        except Exception as exc:
            errors.append(f"oni: {exc}")
        try:
            heat = parse_heat_content(_fetch_text(HEAT_CONTENT_URL))
        except Exception as exc:
            errors.append(f"heat content: {exc}")
        if len(atmos) < len(ATMOS) and current:
            logger.warning("ENSO diagnostics not updated (%s)", "; ".join(errors))
            return {"result": "error", "error": "; ".join(errors)}
        try:
            payload = build_diagnostics(atmos, roni, oni, heat)
        except Exception as exc:
            logger.warning("ENSO diagnostics not built: %s", exc)
            return {"result": "error", "error": str(exc)}
        # A part that failed this time keeps its last good value.
        for part in ("roni", "roni_series", "heat_content"):
            if payload[part] is None and current.get(part):
                payload[part] = current[part]
        payload["warnings"] = errors
        strip = lambda d: {k: v for k, v in d.items() if k not in ("generated_at", "from_seed")}  # noqa: E731
        if strip(current) == strip(json.loads(json.dumps(payload, ensure_ascii=False))) and DIAG_PATH.exists():
            return {"result": "no_new_data"}
        payload["generated_at"] = _now()
        _write(DIAG_PATH, payload)
        logger.info("ENSO diagnostics updated through %s", payload["months"][-1])
        return {"result": "updated", "through": payload["months"][-1]}
    finally:
        _lock.release()
