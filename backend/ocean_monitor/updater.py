"""Observed ocean index updater: fetch -> compute -> write JSON.

`update_ocean_indices()` is run by scripts/update_ocean_indices.py, normally
from the daily GitHub Actions workflow. Each run:

1. Downloads CPC's monthly Nino file (~40 kB) and HEADs the ERSSTv5 file for
   its Last-Modified stamp -- cheap checks for newly released months.
2. Recomputes the monthly table only if either changed (or `force`).
3. Recomputes the OISST month-to-date provisional value for the month after
   the latest released one (OISST updates daily).
4. Writes app/static_data/oceanic/ocean_indices.json (served by
   GET /api/oceanic/observed) only if the content changed, so the workflow
   commits -- and the site redeploys -- only when there is something new.

A failed run never deletes or corrupts the existing file.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from ocean_monitor import sources as src
from ocean_monitor.indices import (
    BASELINE_END_YEAR,
    BASELINE_START_YEAR,
    INDEX_KEYS,
    INDEX_META,
    IOD_BOX_KEYS,
    NINO_KEYS,
    OCEAN_BOXES,
    add_dmi,
    box_as_dict,
    box_means_frame,
    classify_enso,
    classify_iod,
    monthly_anomalies,
    monthly_climatology,
    parse_cpc_sstoi,
    round_or_none,
)

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).resolve().parent.parent
INDICES_PATH = BACKEND_DIR / "app" / "static_data" / "oceanic" / "ocean_indices.json"
SCHEMA_VERSION = 1
OUTPUT_START = "1982-01-01"  # CPC's ERSSTv5 Nino file starts January 1982


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _write_json_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def load_indices() -> dict | None:
    return _read_json(INDICES_PATH)


# --------------------------------------------------------------------------
# Building the payload
# --------------------------------------------------------------------------

def _month_str(ts: pd.Timestamp) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m")


def build_monthly(cpc: pd.DataFrame | None, ersst_sst) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """(anomaly frame, total-SST frame, provenance) with one column per
    index in INDEX_KEYS (no SST column for DMI)."""
    boxes = box_means_frame(ersst_sst, tuple(OCEAN_BOXES))
    boxes.index = pd.DatetimeIndex(boxes.index).to_period("M").to_timestamp()
    clim = monthly_climatology(boxes, BASELINE_START_YEAR, BASELINE_END_YEAR)
    ersst_anom = monthly_anomalies(boxes, clim)

    provenance: dict = {"iod": "ersst_v5_computed"}
    if cpc is not None:
        nino_anom = cpc[list(NINO_KEYS)]
        nino_sst = cpc[[f"{k}_sst" for k in NINO_KEYS]].rename(columns=lambda c: c.removesuffix("_sst"))
        provenance["nino"] = "cpc_official"
        overlap = (ersst_anom["nino34"] - cpc["nino34"]).dropna().loc["2015":]
        if len(overlap):
            provenance["nino34_ersst_vs_cpc_rmse_since_2015"] = round(float(np.sqrt((overlap**2).mean())), 3)
    else:
        nino_anom = ersst_anom[list(NINO_KEYS)]
        nino_sst = boxes[list(NINO_KEYS)]
        provenance["nino"] = "ersst_v5_computed"

    anom = add_dmi(pd.concat([nino_anom, ersst_anom[list(IOD_BOX_KEYS)]], axis=1))
    sst = pd.concat([nino_sst, boxes[list(IOD_BOX_KEYS)]], axis=1)
    anom = anom.loc[OUTPUT_START:][list(INDEX_KEYS)]
    sst = sst.loc[OUTPUT_START:]
    return anom, sst, provenance


def _latest_complete_month(anom: pd.DataFrame) -> pd.Timestamp:
    complete = anom.dropna(how="any")
    if complete.empty:
        raise ValueError("No month has all ocean indices available.")
    return complete.index[-1]


def _payload(anom: pd.DataFrame, sst: pd.DataFrame, provenance: dict, provisional: dict | None, sources: dict) -> dict:
    latest = _latest_complete_month(anom)
    anom = anom.loc[:latest]
    sst = sst.loc[:latest]
    source_label = {
        "cpc_official": "NOAA CPC monthly Niño indices (ERSSTv5)",
        "ersst_v5_computed": "Computed from NOAA ERSSTv5 (area-weighted box mean)",
    }
    indices = []
    for k in INDEX_KEYS:
        meta = dict(INDEX_META[k])
        meta["source"] = source_label[provenance["nino" if k in NINO_KEYS else "iod"]]
        meta["box"] = box_as_dict(k) if k in OCEAN_BOXES else None
        meta["latest"] = round_or_none(anom[k].iloc[-1])
        meta["previous"] = round_or_none(anom[k].iloc[-2]) if len(anom) > 1 else None
        meta["latest_sst"] = round_or_none(sst[k].iloc[-1]) if k in sst else None
        indices.append(meta)

    prov_out = None
    if provisional:
        prov_out = {
            "month": _month_str(provisional["month"]),
            "first_day": provisional["first_day"].strftime("%Y-%m-%d"),
            "through": provisional["last_day"].strftime("%Y-%m-%d"),
            "days": provisional["days"],
            "days_in_month": provisional["days_in_month"],
            "source": "NOAA OISST v2.1 daily (month-to-date mean vs OISST 1991-2020 daily climatology)",
            "anom": {k: round_or_none(provisional["anom"][k]) for k in INDEX_KEYS},
        }

    return {
        "schema_version": SCHEMA_VERSION,
        "baseline": f"{BASELINE_START_YEAR}-{BASELINE_END_YEAR}",
        "units": "°C",
        "latest_month": _month_str(latest),
        "indices": indices,
        "monthly": {
            "months": [_month_str(t) for t in anom.index],
            "anom": {k: [round_or_none(v) for v in anom[k].to_numpy()] for k in INDEX_KEYS},
            "sst": {k: [round_or_none(v) for v in sst[k].to_numpy()] for k in sst.columns},
        },
        "provisional": prov_out,
        "state": {
            "enso": classify_enso(anom["nino34"]),
            "iod": classify_iod(anom["dmi"]),
        },
        "provenance": provenance,
        "sources": sources,
    }


def _content_key(payload: dict | None) -> str:
    """What counts as a change worth committing: the values, not the
    bookkeeping (timestamps, source Last-Modified stamps, warnings)."""
    if payload is None:
        return ""
    stripped = {k: v for k, v in payload.items() if k not in ("generated_at", "sources", "warnings")}
    return json.dumps(stripped, sort_keys=True, ensure_ascii=False)


def _cached_frames(cached: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    idx = pd.to_datetime(cached["monthly"]["months"], format="%Y-%m")
    anom = pd.DataFrame(cached["monthly"]["anom"], index=idx, dtype=float)
    sst = pd.DataFrame(cached["monthly"]["sst"], index=idx, dtype=float)
    return anom, sst


def _cached_provisional(cached: dict | None, latest: pd.Timestamp) -> dict | None:
    """Last good provisional value, if it is still ahead of the monthly data."""
    prev = (cached or {}).get("provisional")
    if not prev or prev["month"] <= _month_str(latest):
        return None
    return {
        "month": pd.Timestamp(prev["month"] + "-01"),
        "first_day": pd.Timestamp(prev["first_day"]),
        "last_day": pd.Timestamp(prev["through"]),
        "days": prev["days"],
        "days_in_month": prev["days_in_month"],
        "anom": prev["anom"],
    }


# --------------------------------------------------------------------------
# Public entry point
# --------------------------------------------------------------------------

def update_ocean_indices(force: bool = False, include_provisional: bool = True) -> dict:
    """Check every source and rewrite INDICES_PATH if anything new is
    available. Returns {"result": "updated" | "no_new_data" | "error", ...}."""
    try:
        cached = load_indices()
        if cached and cached.get("schema_version") != SCHEMA_VERSION:
            cached = None
        cached_sources = (cached or {}).get("sources", {})
        sources: dict = {}
        warnings: list[str] = []

        # --- cheap change detection ------------------------------------
        cpc = None
        try:
            cpc_text, cpc_lm = src.fetch_cpc_sstoi()
            cpc = parse_cpc_sstoi(cpc_text)
            sources["cpc"] = {"url": src.CPC_SSTOI_URL, "last_modified": cpc_lm, "latest_month": _month_str(cpc.index[-1])}
        except Exception as exc:  # noqa: BLE001 - recorded, not fatal
            warnings.append(f"CPC Niño file unavailable ({exc}).")
            logger.warning(warnings[-1])

        cached_ersst_lm = cached_sources.get("ersst", {}).get("last_modified")
        try:
            ersst_lm = src.head_last_modified(src.ERSST_FILE_URL)
        except Exception as exc:  # noqa: BLE001
            # Keep the last known stamp: a new ERSSTv5 month is still caught
            # via CPC (both are released together) or the next successful HEAD.
            ersst_lm = cached_ersst_lm
            warnings.append(f"Could not check ERSSTv5 for updates ({exc}).")
            logger.warning(warnings[-1])

        if cpc is None and cached is not None:
            # A transient CPC outage must not flip the published Nino values
            # to a different source: keep the monthly table until CPC is back.
            recompute = False
        else:
            cpc_changed = cpc is not None and cached_sources.get("cpc", {}).get("latest_month") != sources["cpc"]["latest_month"]
            ersst_changed = ersst_lm is None or cached_ersst_lm != ersst_lm
            nino_source_changed = cached is not None and cached.get("provenance", {}).get("nino") != "cpc_official"
            recompute = force or cached is None or cpc_changed or ersst_changed or nino_source_changed

        # --- monthly table ----------------------------------------------
        if recompute:
            logger.info("Recomputing monthly ocean indices (force=%s)", force)
            ersst_sst = src.fetch_ersst_tropics(start="1982-01-01", last_modified=ersst_lm)
            anom, sst, provenance = build_monthly(cpc, ersst_sst)
            sources["ersst"] = {
                "url": src.ERSST_DAP_URL,
                "last_modified": ersst_lm,
                "latest_month": _month_str(pd.Timestamp(ersst_sst["time"].values[-1])),
            }
        else:
            anom, sst = _cached_frames(cached)
            provenance = cached["provenance"]
            sources["ersst"] = cached_sources.get("ersst", {})
            if cpc is None and "cpc" in cached_sources:
                sources["cpc"] = cached_sources["cpc"]

        # --- provisional month-to-date ------------------------------------
        provisional = None
        if include_provisional:
            latest = _latest_complete_month(anom)
            try:
                provisional = src.fetch_oisst_month_to_date(latest)
                sources["oisst"] = {
                    "url": src.OISST_DAILY_DAP_URL.format(year="YYYY"),
                    "through": provisional["last_day"].strftime("%Y-%m-%d") if provisional else None,
                }
            except Exception as exc:  # noqa: BLE001 - provisional value is optional
                warnings.append(f"Provisional OISST month-to-date value unavailable ({exc}).")
                logger.warning(warnings[-1])
                provisional = _cached_provisional(cached, latest)
                if provisional:
                    sources["oisst"] = cached_sources.get("oisst", {})

        payload = _payload(anom, sst, provenance, provisional, sources)
        payload["warnings"] = warnings
        if _content_key(payload) == _content_key(cached):
            return {"result": "no_new_data", "latest_month": payload["latest_month"], "warnings": warnings}

        payload["generated_at"] = _now()
        _write_json_atomic(INDICES_PATH, payload)
        logger.info("Ocean indices updated: latest month %s", payload["latest_month"])
        return {"result": "updated", "latest_month": payload["latest_month"], "warnings": warnings}
    except Exception as exc:  # noqa: BLE001 - reported; the existing file stays untouched
        logger.exception("Ocean index update failed")
        return {"result": "error", "error": str(exc)}
