"""Observed Ethiopian seasonal rainfall (CHIRPS) by ENSO / IOD phase -- the
ENSO & Rainfall tab. See app/services/rainfall/enso_rain.py."""
from __future__ import annotations

from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.services.rainfall import enso_rain

router = APIRouter(prefix="/api/rainfall", tags=["observed rainfall by ENSO phase"])

Season = Literal["belg", "kiremt", "ond"]


@lru_cache(maxsize=256)
def _composite(season: str, years: tuple[int, ...]) -> dict:
    return enso_rain.composite(season, list(years))


def _unavailable(exc: Exception) -> HTTPException:
    return HTTPException(status_code=404, detail=str(exc))


@router.get("/enso-composite")
def enso_composite(
    season: Season = Query("kiremt"),
    enso: Literal["any", "El Niño", "La Niña", "Neutral"] = Query("El Niño"),
    min_strength: Literal["weak", "moderate", "strong", "very strong"] = Query("weak", description="El Niño / La Niña only"),
    iod: Literal["any", "Positive", "Neutral", "Negative"] = Query("any"),
    years: str | None = Query(None, description="Comma-separated years; overrides the ENSO / IOD filter (e.g. analog years)"),
) -> dict:
    """Rainfall in the chosen years as a % change from the 1991-2020 normal
    and as the share of those years below / near / above normal (1991-2020
    terciles) at each 0.25-degree cell, plus an Ethiopia summary."""
    try:
        if years:
            try:
                chosen = [int(y) for y in years.split(",") if y.strip()]
            except ValueError as exc:
                raise HTTPException(status_code=422, detail="years must be comma-separated integers") from exc
            label = {"years": chosen}
        else:
            chosen = enso_rain.select_years(season, enso, min_strength, iod)
            label = {"enso": enso, "min_strength": min_strength, "iod": iod}
        out = dict(_composite(season, tuple(sorted(set(chosen)))))
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc
    out["filter"] = label
    return out


@router.get("/history")
def rainfall_history(
    season: Season = Query("kiremt"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=360),
) -> dict:
    """Every year's seasonal rainfall at a point (~0.75-degree box around it)
    or, without lat/lon, the Ethiopia average, with each year's ENSO and IOD
    phase for that season."""
    try:
        return enso_rain.history(season, lat, lon)
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/analogs")
def rainfall_analogs(
    window: int = Query(6, ge=3, le=12, description="Months of ONI to match"),
    k: int = Query(5, ge=1, le=10, description="Number of analog years"),
) -> dict:
    """Past years whose ONI path over the same calendar months best matches
    this year's, with the ENSO phase and Ethiopia-average rainfall of their
    next two seasons."""
    try:
        return enso_rain.analogs(window, k)
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc
