"""What the server is doing just after it starts, for /api/health: the
page uses it to say "the server has just started" and, once the first
rainfall check is done, to offer a reload.

A free Render server sleeps after a quiet spell and its disk is wiped on
every start, so a fresh server answers from the copy of the data stored
with the app until its first download check (a few minutes) is done.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime, timezone

STARTED_AT = datetime.now(timezone.utc)
_t0 = time.monotonic()
prewarmed = threading.Event()  # set by app.main once the start-up build is done


def _rain_scheduler():
    from app.routers import drivers

    s = drivers.scheduler
    return getattr(s, "rain", None) if s is not None else None


def _rain_data() -> tuple[str | None, bool | None]:
    """The latest dekad loaded and whether it is the stored copy, without
    loading anything (None before the start-up build has read the data)."""
    from app.services.rainfall import season_progress as sp

    d = sp._state.get("data")
    if not d:
        return None, None
    last = int(d["dek"][-1])
    return sp.dekad_label(last), last <= int(d["static_last"])


def report() -> dict:
    rain = _rain_scheduler()
    through, from_seed = _rain_data()
    checking = rain is not None and rain.runs == 0
    return {
        "started_at": STARTED_AT.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "uptime_s": int(time.monotonic() - _t0),
        # The start-up build (caches for the first pages) is still running.
        "warming": not prewarmed.is_set(),
        # The first check for newer rainfall has not finished yet.
        "checking": checking,
        "auto_update": rain is not None,
        "rain_through": through,
        "rain_from_seed": from_seed,
    }
