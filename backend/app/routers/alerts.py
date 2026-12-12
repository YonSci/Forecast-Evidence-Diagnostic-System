"""ENSO and rainfall alerts, as JSON and as an Atom feed. See app/services/alerts.py."""
from __future__ import annotations

from functools import lru_cache

from fastapi import APIRouter, HTTPException, Query, Request, Response

from app.services import alerts

router = APIRouter(prefix="/api/alerts", tags=["alerts"])

_REGION = Query(None, description="Region pcode (e.g. ETH.002) for that region's alerts; none for Ethiopia and every region")
_KINDS = Query(None, description="Comma-separated alert kinds: " + ", ".join(alerts.KINDS))


@lru_cache(maxsize=64)
def _alerts(region: str | None, kinds: tuple[str, ...] | None, data_key: tuple) -> dict:
    return alerts.alerts(region, list(kinds) if kinds else None)


def _get(region: str | None, kinds: str | None) -> dict:
    region = None if not region or region == "ET" else region
    k = tuple(sorted({x.strip() for x in kinds.split(",") if x.strip()})) if kinds else None
    try:
        return _alerts(region, k or None, alerts.data_key())
    except alerts.AlertsUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("")
def alert_list(region: str | None = _REGION, kinds: str | None = _KINDS) -> dict:
    """Alerts newest first: ENSO episodes confirmed, strengthening or
    ending; NOAA's latest ENSO alert status; the newest NMME outlook; a
    season's rain so far falling into the driest third (and seasons ending
    there); rains starting late. Each dated when it could first be known."""
    return _get(region, kinds)


@router.get("/feed.atom", response_class=Response)
def alert_feed(request: Request, region: str | None = _REGION, kinds: str | None = _KINDS) -> Response:
    """The same alerts as an Atom 1.0 feed, for a feed reader."""
    feed = _get(region, kinds)
    url = request.url
    proto = request.headers.get("x-forwarded-proto", url.scheme).split(",")[0].strip()
    self_url = str(url.replace(scheme=proto))
    return Response(
        content=alerts.atom(feed, self_url),
        media_type="application/atom+xml; charset=utf-8",
        headers={"Cache-Control": "public, max-age=1800"},
    )
