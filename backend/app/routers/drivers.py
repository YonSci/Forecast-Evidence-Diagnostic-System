"""Observed ocean drivers (ENSO / IOD) -- the one live-updating part of the API.

Everything else this API serves is a fixed NMME/ERA5/CFSv2 snapshot curated
into static_data/. These endpoints instead serve NOAA's observed indices,
which a background thread (app/services/ocean/updater.py, started from the
app lifespan in app/main.py) re-checks every OCEAN_REFRESH_HOURS hours.
"""
from __future__ import annotations

import threading
from functools import lru_cache
from datetime import date, datetime, timezone
from typing import Literal

import gzip

from fastapi import APIRouter, HTTPException, Query, Request, Response

from app.config import OCEAN_INCLUDE_PROVISIONAL, OCEAN_MANUAL_COOLDOWN_S, OCEAN_REFRESH_HOURS
from app.services.ocean import enso_diagnostics, enso_events, nmme_outlook, nmme_record, sst_maps, updater

router = APIRouter(prefix="/api/drivers", tags=["oceanic drivers (observed)"])

# Set by app.main's lifespan when OCEAN_REFRESH_HOURS > 0.
scheduler: updater.OceanIndexScheduler | None = None


def _status() -> dict:
    status = updater.load_status()
    status["auto_update_enabled"] = scheduler is not None
    status["refresh_interval_hours"] = OCEAN_REFRESH_HOURS
    next_check = scheduler.next_check if scheduler else None
    status["next_check"] = next_check.isoformat(timespec="seconds") if next_check else None
    status["rainfall"] = rainfall_status()
    return status


def rainfall_status() -> dict:
    """The CHIRPS downloads after the committed files: monthly (Drought
    monitor) and dekadal (Season so far and everything built on it). Each:
    status ok / up to date / error, the error text, when it last ran and
    when it will next fetch (an hour after an error), and the latest period
    it holds. Nothing has run yet on a fresh start: all None."""
    from app.services.rainfall import drought, season_progress

    def pick(st: dict, *extra: str) -> dict:
        return {k: st.get(k) for k in ("status", "error", "last_check", "next_check", *extra)}

    return {
        "months": pick(drought.update_status(), "last_month"),
        "dekads": pick(season_progress.update_status(), "last_final_dekad", "last_prelim_dekad"),
    }


def _seconds_since_last_check(status: dict) -> float | None:
    last = status.get("last_checked")
    if not last:
        return None
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds()
    except ValueError:
        return None


@router.get("/indices")
def get_indices() -> dict:
    """Monthly observed ENSO / IOD indices (Nino 1+2, 3, 3.4, 4, IOD West,
    IOD East, DMI) from 1982 to the latest released month, as anomalies vs
    1991-2020, plus an OISST month-to-date provisional value for the next
    month and the derived ENSO / IOD state. `status` says when NOAA was last
    checked and when the next automatic check is due."""
    data = updater.load_indices()
    if data is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Observed ocean indices have not been fetched yet. They download automatically a few "
                "seconds after the API starts (needs internet access to NOAA), or run "
                "`python scripts/update_ocean_indices.py` from backend/."
            ),
        )
    data["status"] = _status()
    return data


@router.get("/status")
def get_status() -> dict:
    return _status()


@router.post("/refresh", status_code=202)
def refresh() -> dict:
    """Start a check for new NOAA data now. Runs in the background: poll
    GET /api/drivers/status until `refreshing` is false and `last_checked`
    has moved. Refused while a check is running, or within
    OCEAN_MANUAL_COOLDOWN_S of the previous one."""
    status = _status()
    if status.get("refreshing"):
        return {"accepted": False, "detail": "A check is already running.", "status": status}
    since = _seconds_since_last_check(status)
    if since is not None and since < OCEAN_MANUAL_COOLDOWN_S:
        return {
            "accepted": False,
            "detail": f"NOAA was checked {int(since)} s ago; try again in {int(OCEAN_MANUAL_COOLDOWN_S - since) + 1} s.",
            "status": status,
        }
    if scheduler is not None:
        scheduler.trigger_now()
    else:
        threading.Thread(
            target=updater.update_ocean_indices,
            kwargs={"include_provisional": OCEAN_INCLUDE_PROVISIONAL},
            name="ocean-index-manual-refresh",
            daemon=True,
        ).start()
    return {"accepted": True, "status": status}


@router.get("/enso-events")
def get_enso_events() -> dict:
    """Historical El Niño / La Niña / neutral years since 1950, classified
    separately for Kiremt (June-September), Belg (February-May) and Bega
    (October-December), plus
    NOAA's ONI episodes. Re-checked with the indices every
    OCEAN_REFRESH_HOURS hours."""
    data = enso_events.load_events()
    if data is None:
        raise HTTPException(
            status_code=404,
            detail="The ENSO year list has not been built yet; it downloads from NOAA CPC shortly after the API starts.",
        )
    return data


@router.get("/enso-outlook")
def get_enso_outlook() -> dict:
    """ENSO and IOD outlook from the latest NMME run: each model's
    ensemble-mean Niño 3.4 and DMI by target month, the multi-model mean,
    La Niña / neutral / El Niño chances for each 3-month season, and for
    the coming Belg, Kiremt and Bega seasons. Re-checked with the indices;
    NMME publishes a new run around the 8th-10th of each month."""
    data = nmme_outlook.load_outlook()
    if data is None:
        raise HTTPException(status_code=404, detail="The NMME outlook has not been downloaded yet; it is fetched shortly after the API starts.")
    # The last 12 observed months (CPC ERSSTv5, same 1991-2020 base) lead into the forecast.
    obs = (updater.load_indices() or {}).get("monthly")
    if obs:
        n = 12
        data["observed"] = {
            "months": obs["months"][-n:],
            "nino34": obs["anom"]["nino34"][-n:],
            "dmi": obs["anom"]["dmi"][-n:],
            "source": "NOAA CPC monthly Niño 3.4 (ERSSTv5) and DMI from ERSSTv5, 1991–2020 base",
        }
    return data


@lru_cache(maxsize=12)
def _nmme_record(index: str, season: str, key: tuple) -> dict:
    return nmme_record.record(index, season)


@router.get("/nmme-record")
def get_nmme_record(
    index: Literal["dmi", "nino34"] = Query("dmi", description="dmi (Indian Ocean Dipole) or nino34 (ENSO)"),
    season: Literal["belg", "kiremt", "ond"] = Query("ond", description="Ethiopian season for the season-by-season calls"),
) -> dict:
    """NMME's track record for the IOD (DMI) or Niño 3.4: every archived
    multi-model-mean run since April 2018 against the observed CPC index --
    typical error, bias, phase called right and skill against climatology by
    lead (all runs, runs started February-May, the rest), how honest its
    chances were, the forecast and observed 3-month values at each lead, and
    for each year's Belg, Kiremt or Bega the chances from the runs 1-3
    months before against what came."""
    try:
        return _nmme_record(index, season, nmme_record.data_key())
    except nmme_record.RecordUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/enso-diagnostics")
def get_enso_diagnostics() -> dict:
    """Below-surface and atmospheric ENSO indicators: SOI, OLR near the date
    line and the central-Pacific trade winds (standardised), whether they are
    responding to the ocean ("coupling"), the Relative ONI next to the ONI,
    equatorial upper-ocean heat content, and an equatorial SST anomaly
    time-longitude section (Hovmöller)."""
    data = enso_diagnostics.load_diagnostics()
    if data is None:
        raise HTTPException(status_code=404, detail="ENSO diagnostics have not been downloaded yet; they are fetched shortly after the API starts.")
    return data


@router.get("/sst-map/periods")
def get_sst_map_periods() -> dict:
    """What the SST map controls can offer: first and latest OISST day, the
    latest month with a published monthly mean, the default week (latest 7
    days), default comparison years, and the map domains."""
    try:
        return sst_maps.periods_payload()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=f"NOAA OISST is unreachable right now: {exc}") from exc


@router.get("/sst-map")
def get_sst_map(
    request: Request,
    res: Literal["week", "month"] = Query("week", description="week = the Sunday-Saturday week containing `start` (CPC convention); month = the month containing `start`"),
    start: date = Query(..., description="Any day in the week or month (YYYY-MM-DD)"),
    domain: Literal["pacific", "indian", "tropics"] = Query("pacific"),
) -> Response:
    """Absolute SST and SST anomaly (vs OISST 1991-2020) for one week or
    month, on a 0.5-degree grid over the domain, plus Niño / IOD box means.
    A period not yet cached is fetched from NOAA first (roughly 5-20 s);
    after that the ready-made gzipped response is served from memory.

    A completed period never changes, so it is sent with a long-lived
    Cache-Control and the browser doesn't ask again; a partial (current)
    period may be cached for 10 minutes. Both carry an ETag."""
    try:
        entry = sst_maps.map_response(res, start, domain)
    except sst_maps.SstMapUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=f"Could not fetch OISST from NOAA: {exc}") from exc

    headers = {
        "ETag": entry["etag"],
        "Cache-Control": "public, max-age=600" if entry["partial"] else "public, max-age=2592000, immutable",
        "Vary": "Accept-Encoding",
    }
    if request.headers.get("if-none-match") == entry["etag"]:
        return Response(status_code=304, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", "").lower():
        # Already compressed: GZipMiddleware leaves a response that sets
        # Content-Encoding alone.
        return Response(entry["body"], media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
    return Response(gzip.decompress(entry["body"]), media_type="application/json", headers=headers)
