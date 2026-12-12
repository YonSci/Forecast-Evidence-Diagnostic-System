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
def _decision(region: str, today: date, data_key: tuple) -> dict:
    return decision.decision(region, today)


@router.get("")
def decision_record(region: str = Query("ET", description="Region pcode, or ET for Ethiopia")) -> dict:
    """What the evidence means for preparedness: dry- and wet-stress
    signals in three timelines (already observed, the rest of this season,
    the next seasons), a concern level counting them, how far the outlook
    has earned trust, an action register with suggested leads, triggers and
    last useful dates, priority regions, evidence gaps (exposure is not
    loaded) and recent changes."""
    try:
        return _decision(region, date.today(), decision.data_key())
    except (decision.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
