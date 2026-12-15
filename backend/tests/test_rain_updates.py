"""The scheduler's rainfall step: retried within the hour after a failed
download, without re-checking NOAA, and reported by /api/drivers/status."""
from datetime import datetime, timedelta, timezone

from app.services import alerts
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
    ]:
        monkeypatch.setattr(mod, name, lambda *a, _n=f"{mod.__name__}.{name}", **k: ran.append(_n))
    monkeypatch.setattr(drought, "update_status", lambda: months)
    monkeypatch.setattr(season_progress, "update_status", lambda: dekads)
    return ran


def test_update_rainfall_reports_retry(monkeypatch):
    now = datetime.now(timezone.utc)
    ok = {"status": "ok", "next_check": (now + timedelta(hours=12)).isoformat()}
    ran = _quiet(monkeypatch, ok, ok)
    assert updater.update_rainfall() is None
    assert "app.services.rainfall.season_progress.update_dekads" in ran

    failed = {"status": "error", "error": "CHC down", "next_check": (now + timedelta(minutes=40)).isoformat()}
    _quiet(monkeypatch, ok, failed)
    assert 39 * 60 < updater.update_rainfall() <= 40 * 60
    overdue = {**failed, "next_check": (now - timedelta(minutes=5)).isoformat()}
    _quiet(monkeypatch, overdue, failed)
    assert updater.update_rainfall() == 0.0


def test_update_rainfall_survives_a_crash(monkeypatch):
    _quiet(monkeypatch, {}, {})

    def boom(*a, **k):
        raise RuntimeError("bad file")

    monkeypatch.setattr(season_progress, "update_dekads", boom)
    assert updater.update_rainfall() is None  # logged, thread keeps going


def test_scheduler_retries_rainfall_only(monkeypatch):
    """After a failed rainfall download the scheduler wakes at the retry time
    and runs only the rainfall step; NOAA waits for its own interval."""
    t0 = datetime(2026, 12, 15, 9, 0, tzinfo=timezone.utc)

    class Clock(datetime):
        now_ = t0

        @classmethod
        def now(cls, tz=None):
            return cls.now_

    monkeypatch.setattr(updater, "datetime", Clock)
    sched = updater.OceanIndexScheduler(interval_hours=6, startup_delay_s=0.0)
    calls, waits = [], []
    retries = iter([1800.0, None, None, None])

    def fake_wait(timeout=None):
        waits.append(timeout)
        Clock.now_ += timedelta(seconds=timeout)
        if len(waits) == 4:
            sched._stop.set()
        return False

    monkeypatch.setattr(sched, "_first_delay", lambda: 0.0)
    monkeypatch.setattr(sched._wake, "wait", fake_wait)
    monkeypatch.setattr(sched, "_full_check", lambda: calls.append("full"))
    monkeypatch.setattr(updater, "update_rainfall", lambda: calls.append("rain") or next(retries))
    sched._run()
    # start: everything; +30 min: the rainfall retry only; +6 h: everything.
    assert waits == [0.0, 1800.0, 6 * 3600 - 1800, 6 * 3600]
    assert calls == ["full", "rain", "rain", "full", "rain"]
    assert sched.next_check == t0 + timedelta(hours=12)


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
