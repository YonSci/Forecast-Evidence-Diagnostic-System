"""Sector advisories for Ethiopia or a region. See app/services/advisory.py."""
from __future__ import annotations

from datetime import date
from functools import lru_cache

from fastapi import APIRouter, HTTPException, Query

from app.routers.decision import preparing
from app.services import advisory, decision
from app.services.rainfall import drought
from app.services.rainfall import season_progress as sp

router = APIRouter(prefix="/api/advisory", tags=["decision"])


@lru_cache(maxsize=32)
def _advisory(region: str, today: date, token: tuple) -> dict:
    return advisory.advisory(region, today, stale_ok=True)


@router.get("")
def sector_advisories(region: str = Query("ET", description="Region pcode, or ET for Ethiopia")) -> dict:
    """Agriculture, livestock, water and health advisories: what the signals
    mean for each sector, where, who and what is exposed, likely
    consequences, actions with leads and last useful dates, what to watch,
    opportunities and confidence. Built from the decision record, and like
    it served at once while new data is worked in (503 only right after a
    restart)."""
    today = date.today()
    try:
        return _advisory(region, today, decision.cache_token(today))
    except decision.DecisionPreparing as exc:
        raise preparing(exc) from exc
    except (decision.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
