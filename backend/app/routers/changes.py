"""What changed since the last update. See app/services/changes.py."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.services import changes

router = APIRouter(prefix="/api/changes", tags=["changes"])


@router.get("")
def what_changed(limit: int = Query(changes.MAX_ITEMS, ge=1, le=100, description="Most items to list")) -> dict:
    """The latest dekad against the one before it: rain so far moving
    between terciles, the rains starting over more of the onset area, dry
    spells spreading or easing, for Ethiopia and each region; drought
    (SPI-3) in the latest month against the one before; a new ONI season or
    NOAA ENSO alert. Ethiopia's numbers both times, and a ranked list of
    what moved past a threshold (worse first, then better, then news)."""
    try:
        return changes.changes(limit)
    except changes.ChangesUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
