"""GET /api/data-status: how current each live data source is."""
from __future__ import annotations

from fastapi import APIRouter

from app.routers import drivers
from app.services import data_status

router = APIRouter(prefix="/api", tags=["data status"])


@router.get("/data-status")
def get_data_status() -> dict:
    """Each source the dashboard downloads while it runs (CHIRPS dekads and
    months, NOAA ocean indices, ONI and NOAA's ENSO alert, ENSO diagnostics,
    NMME): the latest period held and whether it is only the copy stored with
    the app, the last and next check, the next release and whether it is late,
    and the last error in plain words (`text`) and as reported (`error`).
    `status` is ok, late, error, waiting (not checked yet since start-up) or
    off (automatic updates disabled). `record`: the decision record's build; `checking_now`: the NOAA / NMME
    check is running at this moment; `rain_checking_now`: the CHIRPS check
    (its own thread) is."""
    sched = drivers.scheduler
    nxt = sched.next_check.isoformat(timespec="seconds") if sched and sched.next_check else None
    rep = data_status.report(scheduler_next=nxt)
    # The scheduler clears its next-check time while a check runs.
    rep["checking_now"] = sched is not None and sched.next_check is None
    rain = sched.rain if sched is not None else None
    rep["rain_checking_now"] = rain is not None and rain.running
    return rep
