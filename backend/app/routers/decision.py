"""Decision record for Ethiopia or a region. See app/services/decision.py."""
from __future__ import annotations

from datetime import date
from functools import lru_cache

from fastapi import APIRouter, HTTPException, Query

from app.services import decision
from app.services.rainfall import drought
from app.services.rainfall import season_progress as sp

router = APIRouter(prefix="/api/decision", tags=["decision"])


@lru_cache(maxsize=32)
def _decision(region: str, today: date, token: tuple) -> dict:
    return decision.decision(region, today, stale_ok=True)


def preparing(exc: Exception) -> HTTPException:
    """503 while the first record after a restart is built; the page retries."""
    return HTTPException(status_code=503, detail=str(exc), headers={"Retry-After": "15"})


@router.get("")
def decision_record(region: str = Query("ET", description="Region pcode, or ET for Ethiopia")) -> dict:
    """What the evidence means for preparedness: dry- and wet-stress
    signals in three timelines (already observed, the rest of this season,
    the next seasons), a concern level counting them, how far the outlook
    has earned trust, an action register with suggested leads, triggers and
    last useful dates, priority regions, evidence gaps (exposure is not
    loaded) and recent changes. While new data is being worked in, the last
    record is served with freshness.updating set; right after a restart,
    before any record exists, the answer is 503 with Retry-After."""
    today = date.today()
    try:
        return _decision(region, today, decision.cache_token(today))
    except decision.DecisionPreparing as exc:
        raise preparing(exc) from exc
    except (decision.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@lru_cache(maxsize=32)
def _exposure_map(region: str, today: date, token: tuple) -> dict:
    return decision.exposure_map(region, today, stale_ok=True)


@router.get("/exposure-map")
def exposure_map(region: str = Query("ET", description="Region pcode, or ET for Ethiopia")) -> dict:
    """The cells behind the record's exposure counts: people (WorldPop 2026)
    and cropland (ESA WorldCover 2021) in each 0.25-degree cell of Ethiopia
    or a region, with bit flags for the rainfall conditions that hold there
    now (keys, in order). Served from the same build as the record."""
    today = date.today()
    try:
        return _exposure_map(region, today, decision.cache_token(today))
    except decision.DecisionPreparing as exc:
        raise preparing(exc) from exc
    except (decision.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
