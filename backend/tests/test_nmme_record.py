"""NMME's ocean-forecast track record (nmme_record): windows, scores, the
season calls and how the archive grows."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.ocean import nmme_outlook as no
from app.services.ocean import nmme_record as rec

client = TestClient(app)


def _months(first: str, n: int) -> list[str]:
    i = rec._ym(first)
    return [rec._ym_str(i + k) for k in range(n)]


def _fake(monkeypatch, runs: dict, obs_first: str, obs: list[float]):
    """Archive = `runs`; observed DMI and Niño 3.4 = `obs` from `obs_first`."""
    monkeypatch.setattr(rec, "archive", lambda: dict(sorted(runs.items())))
    months = _months(obs_first, len(obs))
    ix = {"latest_month": months[-1], "monthly": {"months": months, "anom": {"dmi": obs, "nino34": obs}}}
    monkeypatch.setattr(rec.updater, "load_indices", lambda: ix)


def test_rps():
    cats = ("negative", "neutral", "positive")
    assert rec._rps({"negative": 0, "neutral": 0, "positive": 100}, cats, "positive") == 0
    assert rec._rps({"negative": 100, "neutral": 0, "positive": 0}, cats, "positive") == 1
    assert rec._rps({"negative": 0, "neutral": 100, "positive": 0}, cats, "positive") == pytest.approx(0.5)


def test_perfect_forecasts_score_perfectly(monkeypatch):
    # Observed DMI swings between +1 and -1 by year; each run forecasts exactly what came.
    obs = [1.0 if (k // 12) % 2 else -1.0 for k in range(12 * 40)]  # 1990-01 on
    first = rec._ym("1990-01")
    runs = {}
    for r in range(rec._ym("2018-04"), rec._ym("2019-04")):
        runs[rec._ym_str(r)] = {"dmi": obs[r - first : r - first + 9], "nino34": obs[r - first : r - first + 9]}
    _fake(monkeypatch, runs, "1990-01", obs)
    d = rec.record("dmi", "ond")
    assert d["runs"] == 12 and d["first_run"] == "2018-04" and d["last_run"] == "2019-03"
    o = d["overall"]
    assert o["rmse"] == 0 and o["bias"] == 0 and o["phase_right_pct"] == 100
    assert o["rpss"] > 0.5 and o["call_hits"] == o["calls"] > 0
    assert [b["lead"] for b in d["by_lead"]] == list(rec.LEADS)
    # Each lead's series is [centre, forecast, observed, run] with forecast == observed.
    assert all(f == ob for _, f, ob, _ in d["series"]["1"])


def test_window_and_lead(monkeypatch):
    # One run, 2020-01: lead 1 is the season centred on Feb (Jan-Mar), lead 7 on Aug (Jul-Sep).
    _fake(monkeypatch, {"2020-01": {"dmi": [0.0, 0.3, 0.6, 0.9, 0, 0, 0.6, 0.6, 0.6], "nino34": [0] * 9}},
          "2019-01", [0.0] * 24)
    rows = {r["lead"]: r for r in rec.forecasts("dmi")}
    assert set(rows) == set(range(1, 8))
    assert rows[1]["centre"] == "2020-02" and rows[1]["forecast"] == pytest.approx(0.3)
    assert rows[7]["centre"] == "2020-08" and rows[7]["forecast"] == pytest.approx(0.6)
    assert rows[7]["fc_cat"] == "positive" and rows[7]["obs_cat"] == "neutral"


def test_unobserved_months_are_not_scored(monkeypatch):
    _fake(monkeypatch, {"2020-01": {"dmi": [0.5] * 9, "nino34": [0.5] * 9}}, "2019-01", [0.0] * 15)  # to 2020-03
    rows = rec.forecasts("dmi")
    assert all(r["observed"] is None for r in rows if r["lead"] >= 2)
    assert rows[0]["observed"] == 0 and rows[0]["fc_cat"] == "positive"
    d = rec.record("dmi", "ond")
    assert d["forecasts_scored"] == 1


def test_season_rows_bega(monkeypatch):
    # Runs Jul, Aug and Sep 2024 forecast Bega (Oct-Dec) 2024; the Jun run does too but is too early.
    runs = {r: {"dmi": [0.0] * 3 + [-0.8] * 6, "nino34": [0.0] * 9} for r in ("2024-06", "2024-07", "2024-08")}
    runs["2024-09"] = {"dmi": [0.0] * 9, "nino34": [0.0] * 9}
    _fake(monkeypatch, runs, "2023-01", [0.0] * 21 + [-0.5, -0.6, -0.7])  # Oct-Dec 2024 observed
    rows = rec.record("dmi", "ond")["season_rows"]
    y = next(r for r in rows if r["year"] == 2024)
    assert y["observed"] == pytest.approx(-0.6) and y["observed_cat"] == "negative"
    assert [c["run"] for c in y["calls"]] == ["2024-07", "2024-08", "2024-09"]
    assert [c["months_before"] for c in y["calls"]] == [3, 2, 1]
    sep = y["calls"][-1]  # Sep run: all 0.0
    assert sep["value"] == 0 and sep["likely"] == "neutral"
    jul = y["calls"][0]  # Jul run: Oct-Dec are months 3-5, all -0.8
    assert jul["value"] == pytest.approx(-0.8) and jul["likely"] == "negative" and jul["probs"]["negative"] > 80


def test_archive_merges_seed_live_and_current(monkeypatch, tmp_path):
    live = tmp_path / "nmme_archive.json"
    live.write_text(json.dumps({"runs": {"2030-01": {"dmi": [1], "nino34": [2]}}}), encoding="utf-8")
    monkeypatch.setattr(no, "ARCHIVE_PATH", live)
    monkeypatch.setattr(no, "load_outlook", lambda: {"run": "2030-02", "targets": ["2030-02"],
                                                     "mean": {"dmi": [3], "nino34": [4]}})
    runs = rec.archive()
    assert "2018-04" in runs and len(runs) >= 105  # committed seed
    assert runs["2030-01"] == {"dmi": [1], "nino34": [2]}
    assert runs["2030-02"] == {"dmi": [3], "nino34": [4]}
    assert list(runs) == sorted(runs)


def test_remember_adds_the_run(monkeypatch, tmp_path):
    monkeypatch.setattr(no, "ARCHIVE_PATH", tmp_path / "nmme_archive.json")
    no._remember({"run": "2030-01", "mean": {"dmi": [0.1], "nino34": [0.2]}})
    no._remember({"run": "2030-02", "mean": {"dmi": [0.3], "nino34": [0.4]}})
    got = json.loads((tmp_path / "nmme_archive.json").read_text(encoding="utf-8"))["runs"]
    assert got == {"2030-01": {"dmi": [0.1], "nino34": [0.2]}, "2030-02": {"dmi": [0.3], "nino34": [0.4]}}


def test_endpoint_on_the_committed_data():
    r = client.get("/api/drivers/nmme-record", params={"index": "dmi", "season": "ond"})
    assert r.status_code == 200, r.text[:300]
    d = r.json()
    assert d["first_run"] == "2018-04" and d["runs"] >= 105
    assert d["cats"] == ["negative", "neutral", "positive"]
    lead1 = d["by_lead"][0]["all"]
    assert lead1["n"] > 90 and 0.15 < lead1["rmse"] < 0.4
    assert d["by_lead"][0]["spring"]["n"] + d["by_lead"][0]["rest"]["n"] == lead1["n"]
    assert sum(b["n"] for b in d["reliability"]) == 2 * d["forecasts_scored"]
    assert any(s["year"] == 2019 and s["observed_cat"] == "positive" for s in d["season_rows"])
    e = client.get("/api/drivers/nmme-record", params={"index": "nino34", "season": "kiremt"}).json()
    assert e["names"]["el_nino"] == "El Niño" and e["season_label"] == "Kiremt"
    assert client.get("/api/drivers/nmme-record", params={"index": "oni"}).status_code == 422
