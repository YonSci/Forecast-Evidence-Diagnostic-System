"""GET /api/data-status: each live source's latest data, checks and problems."""
from datetime import date, timedelta

import pytest

from app.services import data_status as ds
from app.services.rainfall import drought
from app.services.rainfall import season_progress as sp

KEYS = ["rain_dekads", "rain_months", "ocean_indices", "enso_events", "enso_diagnostics", "nmme", "frozen_outlooks"]


@pytest.fixture(autouse=True)
def _checks(tmp_path, monkeypatch):
    monkeypatch.setattr(ds, "CHECKS_PATH", tmp_path / "checks.json")


def _by_key(rep):
    return {s["key"]: s for s in rep["sources"]}


@pytest.mark.parametrize("raw, words", [
    ("<urlopen error timed out>", "did not answer in time"),
    ("<urlopen error [SSL: CERTIFICATE_VERIFY_FAILED] self-signed certificate>", "secure connection"),
    ("HTTP Error 404: Not Found", "not found"),
    ("HTTP Error 503: Service Unavailable", "reported an error"),
    ("<urlopen error [Errno -2] Name or service not known>", "could not be reached"),
    ("[Errno -101] NetCDF: HDF error: 'https://data.chc.ucsb.edu/x.nc#mode=bytes'", "could not be read"),
    ("something else", "the download failed"),
])
def test_plain_error(raw, words):
    assert words in ds.plain_error(raw)
    assert ds.plain_error(None) is None


def test_report_lists_every_source():
    rep = ds.report(today=date(2026, 12, 15))
    assert [s["key"] for s in rep["sources"]] == KEYS
    for s in rep["sources"]:
        assert s["status"] in ("ok", "late", "error", "waiting", "off")
        assert s["text"] and s["name"] and s["provider"] and s["feeds"]
    assert rep["worst"] in ("ok", "late", "error", "waiting", "off")
    assert set(rep["record"]) >= {"built_at", "updating", "failed"}


def test_error_is_reported_in_words(monkeypatch):
    now = "2026-12-15T09:19:52+00:00"
    monkeypatch.setattr(sp, "update_status", lambda: {
        "status": "error", "error": "prelim: [Errno -101] NetCDF: HDF error", "last_check": now,
        "next_check": "2026-12-15T10:19:52+00:00"})
    s = _by_key(ds.report(today=date(2026, 12, 15)))["rain_dekads"]
    assert s["status"] == "error"
    assert "could not be read" in s["text"] and "Next check 15 Dec 10:19 UTC" in s["text"]
    assert s["error"].startswith("prelim:")


def test_late_when_the_next_release_is_overdue(monkeypatch):
    monkeypatch.setattr(sp, "update_status", lambda: {"status": "ok", "last_check": "2026-12-15T09:00:00+00:00",
                                                      "next_check": "2026-12-15T21:00:00+00:00"})
    s = _by_key(ds.report(today=date(2027, 3, 1)))["rain_dekads"]
    assert s["status"] == "late" and s["overdue"]
    assert "was expected by" in s["text"] and "is not in yet" in s["text"]
    d = sp._data()
    nxt = int(d["dek"][-1]) + 1
    assert s["expected"] == (sp.dekad_start(nxt + 1) - timedelta(days=1) + timedelta(days=5)).isoformat()


def test_waiting_before_the_first_check(monkeypatch):
    monkeypatch.setattr(drought, "update_status", lambda: {"next_check": None})
    s = _by_key(ds.report(today=date(2026, 12, 15)))["rain_months"]
    assert s["status"] == "waiting" and s["text"].startswith("Not checked yet")


def test_recorded_checks(monkeypatch):
    ds.record("nmme_outlook", {"result": "error", "error": "HTTP Error 503: Service Unavailable"})
    ds.record("enso_events", {"result": "no_new_data", "latest_month": "2026-11"})
    rep = _by_key(ds.report(today=date(2026, 12, 15), scheduler_next="2026-12-15T15:00:00+00:00"))
    assert rep["nmme"]["status"] == "error" and "reported an error" in rep["nmme"]["text"]
    assert rep["enso_events"]["status"] in ("ok", "late") and rep["enso_events"]["last_check"]
    assert rep["enso_events"]["next_check"] == "2026-12-15T15:00:00+00:00"
    ds.record("nmme_outlook", {"result": "updated", "run": "2026-12"})
    assert _by_key(ds.report(today=date(2026, 12, 15)))["nmme"]["status"] != "error"


def test_record_never_raises(monkeypatch, tmp_path):
    monkeypatch.setattr(ds, "CHECKS_PATH", tmp_path / "missing" / "\0bad")
    ds.record("nmme_outlook", {"result": "updated"})  # no exception


def test_due_after():
    assert ds._due_after("2026-10", 25) == date(2026, 12, 25)  # November's final CHIRPS, by 25 Dec
    assert ds._due_after("2026-11", 10) == date(2027, 1, 10)
    assert ds._due_after("2026-12", 31) == date(2027, 2, 28)


def test_endpoint():
    from fastapi.testclient import TestClient

    from app.main import app

    r = TestClient(app).get("/api/data-status")
    assert r.status_code == 200
    body = r.json()
    assert [s["key"] for s in body["sources"]] == KEYS and "record" in body and "problems" in body
    assert body["checking_now"] is False and body["rain_checking_now"] is False  # no scheduler in tests
