"""The rainfall step, in a thread of its own: paced by the sources' next
checks (an hour after a failed download), never held up by a stalled NOAA
check, and reported by /api/drivers/status."""
from datetime import datetime, timedelta, timezone

from app.services import alerts, decision
from app.services.ocean import updater
from app.services.rainfall import drought, dry_spells, onset, season_end, season_progress


def _quiet(monkeypatch, months: dict, dekads: dict) -> list:
    ran = []
    for mod, name in [
        (drought, "update_chirps_recent"),
        (drought, "prewarm"),
        (season_progress, "update_dekads"),
        (season_progress, "prewarm"),
        (onset, "prewarm"),
        (dry_spells, "prewarm"),
        (season_end, "prewarm"),
        (alerts, "prewarm"),
        (decision, "prewarm"),
    ]:
        monkeypatch.setattr(mod, name, lambda *a, _n=f"{mod.__name__}.{name}", **k: ran.append(_n))
    monkeypatch.setattr(drought, "update_status", lambda: months)
    monkeypatch.setattr(season_progress, "update_status", lambda: dekads)
    return ran


def test_update_rainfall_reports_the_next_check(monkeypatch):
    now = datetime.now(timezone.utc)
    months = {"status": "ok", "next_check": (now + timedelta(hours=20)).isoformat()}
    dekads = {"status": "ok", "next_check": (now + timedelta(hours=12)).isoformat()}
    ran = _quiet(monkeypatch, months, dekads)
    assert 12 * 3600 - 60 < updater.update_rainfall() <= 12 * 3600
    assert "app.services.rainfall.season_progress.update_dekads" in ran
    assert ran[-1] == "app.services.decision.prewarm"  # last: it reads everything above

    failed = {"status": "error", "error": "CHC down", "next_check": (now + timedelta(minutes=40)).isoformat()}
    _quiet(monkeypatch, months, failed)
    assert 39 * 60 < updater.update_rainfall() <= 40 * 60
    overdue = {**failed, "next_check": (now - timedelta(minutes=5)).isoformat()}
    _quiet(monkeypatch, overdue, failed)
    assert updater.update_rainfall() == 0.0
    _quiet(monkeypatch, {}, {})
    assert updater.update_rainfall() is None


def test_update_rainfall_survives_a_crash(monkeypatch):
    _quiet(monkeypatch, {}, {})

    def boom(*a, **k):
        raise RuntimeError("bad file")

    monkeypatch.setattr(season_progress, "update_dekads", boom)
    assert updater.update_rainfall() is None  # logged, thread keeps going


def _fake_waits(monkeypatch, sched, n: int) -> list:
    """Make sched's waits instant, recording them; stop after n."""
    waits = []

    def fake_wait(timeout=None):
        waits.append(timeout)
        if len(waits) == n:
            sched._stop.set()
        return False

    monkeypatch.setattr(sched._wake, "wait", fake_wait)
    return waits


def test_noaa_scheduler_wakes_the_rainfall_thread(monkeypatch):
    """NOAA keeps its own interval and never runs the rainfall step itself;
    after each check it wakes the rainfall thread (for the alerts)."""
    rain = updater.RainfallScheduler()
    woken = []
    monkeypatch.setattr(rain, "trigger_now", lambda: woken.append(1))
    sched = updater.OceanIndexScheduler(interval_hours=6, startup_delay_s=0.0, rain=rain)
    calls = []
    monkeypatch.setattr(sched, "_first_delay", lambda: 0.0)
    monkeypatch.setattr(sched, "_full_check", lambda: calls.append("full"))
    monkeypatch.setattr(updater, "update_rainfall", lambda: calls.append("rain"))
    waits = _fake_waits(monkeypatch, sched, 3)
    sched._run()
    assert waits == [0.0, 6 * 3600, 6 * 3600]
    assert calls == ["full", "full"] and len(woken) == 2


def test_rainfall_thread_paces_itself(monkeypatch):
    """It sleeps until the sources' next check: an hour after a failure,
    12 h when all is well, at least a minute, an hour if nothing is known."""
    rain = updater.RainfallScheduler(startup_delay_s=5.0)
    answers = iter([1800.0, 12 * 3600.0, 0.0, None])
    monkeypatch.setattr(updater, "update_rainfall", lambda: next(answers))
    waits = _fake_waits(monkeypatch, rain, 5)
    rain._run()
    assert waits == [5.0, 1800.0, 12 * 3600.0, 60.0, 3600.0]
    assert rain.running is False


def test_rainfall_runs_while_noaa_stalls(monkeypatch):
    """A NOAA check that hangs (a stalled OPeNDAP read) no longer holds up
    the rainfall downloads -- real threads."""
    import threading

    stalled, release, rained = threading.Event(), threading.Event(), threading.Event()

    def full_check():
        stalled.set()
        release.wait(10)

    monkeypatch.setattr(updater, "update_rainfall", lambda: rained.set() or 3600.0)
    rain = updater.RainfallScheduler(startup_delay_s=0.0)
    sched = updater.OceanIndexScheduler(interval_hours=6, startup_delay_s=0.0, rain=rain)
    monkeypatch.setattr(sched, "_first_delay", lambda: 0.0)
    monkeypatch.setattr(sched, "_full_check", full_check)
    sched.start()
    try:
        assert stalled.wait(5)
        assert rained.wait(5)  # while the NOAA check is still stuck
        assert sched.next_check is None  # NOAA: checking now
    finally:
        release.set()
        sched.stop()


def test_rainfall_waits_for_the_startup_build(monkeypatch):
    import threading
    import time

    ready, rained = threading.Event(), threading.Event()
    monkeypatch.setattr(updater, "update_rainfall", lambda: rained.set() or 3600.0)
    rain = updater.RainfallScheduler(startup_delay_s=0.0, ready=ready)
    rain.start()
    try:
        time.sleep(0.5)
        assert not rained.is_set()
        ready.set()
        assert rained.wait(5)
    finally:
        rain.stop()


def test_status_endpoint_has_rainfall(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    monkeypatch.setattr(drought, "update_status", lambda: {"status": "ok", "last_check": now, "next_check": now, "last_month": "2026-11", "extra": 1})
    monkeypatch.setattr(season_progress, "update_status", lambda: {"status": "error", "error": "CHC down", "last_check": now, "next_check": now, "last_final_dekad": "2026-10-3", "last_prelim_dekad": None})
    r = TestClient(app).get("/api/drivers/status")  # no lifespan: no scheduler thread
    assert r.status_code == 200
    rain = r.json()["rainfall"]
    assert rain["months"] == {"status": "ok", "error": None, "last_check": now, "next_check": now, "last_month": "2026-11"}
    assert rain["dekads"]["status"] == "error" and rain["dekads"]["error"] == "CHC down"
    assert rain["dekads"]["last_final_dekad"] == "2026-10-3"
