from fastapi.testclient import TestClient

from app.main import app
from app.services import startup


def test_health_reports_startup():
    r = TestClient(app).get("/api/health")  # no lifespan: no scheduler, no start-up build
    assert r.status_code == 200
    s = r.json()["startup"]
    assert s["started_at"].endswith("Z") and s["uptime_s"] >= 0
    assert s["checking"] is False and s["auto_update"] is False
    assert s["warming"] is (not startup.prewarmed.is_set())


def test_checking_follows_the_rain_scheduler(monkeypatch):
    from app.routers import drivers
    from app.services.ocean import updater

    rain = updater.RainfallScheduler()

    class Fake:
        pass

    fake = Fake()
    fake.rain = rain
    monkeypatch.setattr(drivers, "scheduler", fake)
    assert startup.report()["checking"] is True and startup.report()["auto_update"] is True
    rain.runs = 1
    assert startup.report()["checking"] is False


def test_rain_data_without_loading(monkeypatch):
    from app.services.rainfall import season_progress as sp

    monkeypatch.setattr(sp, "_state", {})
    assert startup._rain_data() == (None, None)
    import numpy as np

    i = sp.dekad_index(2026, 10, 3)
    monkeypatch.setattr(sp, "_state", {"data": {"dek": np.array([i - 1, i]), "static_last": i}})
    assert startup._rain_data() == ("21–31 Oct 2026", True)
    monkeypatch.setattr(sp, "_state", {"data": {"dek": np.array([i, i + 1]), "static_last": i}})
    assert startup._rain_data() == ("1–10 Nov 2026", False)
