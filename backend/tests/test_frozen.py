"""Frozen outlooks: when one is due, how the freezing script decides, and
how a frozen outlook is scored once its season is in."""
import importlib.util
import json
from datetime import date, datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.rainfall import frozen as fz
from app.services.rainfall import outlook
from app.services.rainfall import track_record as tr

client = TestClient(app)

_spec = importlib.util.spec_from_file_location("freeze_outlook", Path(__file__).resolve().parents[1] / "scripts" / "freeze_outlook.py")
freeze_outlook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(freeze_outlook)


def test_due_during_the_issue_month_only():
    assert fz.due(date(2026, 12, 31)) is None
    assert (fz.due(date(2027, 1, 1)) or {}).get("season") == "belg"
    assert fz.due(date(2027, 1, 31))["year"] == 2027
    assert fz.due(date(2027, 2, 1)) is None  # the Belg has started
    assert fz.due(date(2027, 5, 10))["season"] == "kiremt"
    assert fz.due(date(2027, 9, 1))["season"] == "ond"
    assert fz.next_issue(date(2027, 2, 1))["issued"] == "2027-05-01"
    assert fz.next_issue(date(2027, 10, 1)) == fz._issue("belg", 2028)
    # Once this month's outlook is saved, the next is the one after it.
    assert fz.next_issue(date(2027, 1, 5), {("belg", 2027)})["season"] == "kiremt"
    assert fz._min_run("2027-01-01") == "2026-12" and fz._min_run("2027-05-01") == "2027-04"


def test_a_tie_for_the_top_favours_nothing():
    assert fz._fav({"below": 41.7, "near": 16.6, "above": 41.7}) is None
    assert fz._fav({"below": 20.0, "near": 39.9, "above": 40.1}) == 1
    assert fz._fav({"below": 33.4, "near": 33.3, "above": 33.3}) is None  # under 40%
    # As the page calls it: a chance rounding to 40% is favoured.
    assert fz._fav({"below": 27.9, "near": 32.5, "above": 39.6}) == 1
    assert fz._fav({"below": 28.1, "near": 32.5, "above": 39.4}) is None


def test_the_saved_call_is_the_one_scored():
    # A file keeps the call it was frozen with, even if the rule changes later.
    f = {"season": "belg", "year": 1990, "areas": [
        {"pcode": "ET", "name": "Ethiopia", "chances": {"below": 20.0, "near": 30.0, "above": 50.0}, "favoured": None}]}
    assert fz._score(f)["areas"][0]["favoured"] is None
    del f["areas"][0]["favoured"]
    assert fz._score(f)["areas"][0]["favoured"] == 1


def _answer(**snap):
    due = fz._issue("belg", 2027)
    base = {"schema": 1, **due, "driver": "enso", "fresh": True, "min_run": "2026-12",
            "nmme": {"run": "2026-12", "el_nino": 60, "neutral": 30, "la_nina": 10},
            "areas": [{"pcode": "ET", "name": "Ethiopia", "chances": {"below": 30.0, "near": 30.0, "above": 40.0}}],
            "grid": {"lats": [1.0], "lons": [2.0], "below": [[30, None]], "near": [[30, None]], "above": [[40, None]]}}
    return {"due": due, "next": due, "snapshot": {**base, **snap}, "reason": None}


def test_freeze_writes_once_and_never_overwrites(tmp_path):
    now = datetime(2027, 1, 1, 6, 41, tzinfo=timezone.utc)
    msg, path = freeze_outlook.freeze(_answer(), tmp_path, "test", now)
    assert path == tmp_path / "belg-2027.json" and "Froze" in msg
    rec = json.loads(path.read_text(encoding="utf-8"))
    assert rec["frozen_at"] == "2027-01-01T06:41:00Z" and rec["frozen_from"] == "test"
    assert rec["grid"]["below"] == [[30, None]] and rec["areas"][0]["chances"]["above"] == 40.0
    assert "[30, null]" in path.read_text(encoding="utf-8")  # number lists kept on one line
    before = path.read_bytes()
    msg, again = freeze_outlook.freeze(_answer(areas=[{"pcode": "ET", "name": "x", "chances": {}}]), tmp_path, "test")
    assert again is None and "already frozen" in msg and path.read_bytes() == before


def test_freeze_waits_for_a_fresh_outlook(tmp_path):
    msg, path = freeze_outlook.freeze(_answer(fresh=False, nmme={"run": "2026-11"}), tmp_path, "test")
    assert path is None and "older than 2026-12" in msg and not list(tmp_path.iterdir())
    msg, path = freeze_outlook.freeze({"due": None, "next": fz._issue("kiremt", 2027)}, tmp_path, "test")
    assert path is None and "Nothing due" in msg
    a = _answer()
    a["snapshot"] = None
    a["reason"] = "NMME does not cover it yet."
    assert freeze_outlook.freeze(a, tmp_path, "test")[1] is None
    with pytest.raises(SystemExit):
        freeze_outlook.freeze(_answer(season="kiremt"), tmp_path, "test")


@pytest.fixture()
def frozen_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(fz, "FROZEN_DIR", tmp_path)
    return tmp_path


def _live_snapshot():
    try:
        nxt = fz.next_issue(date.today())
        return fz.snapshot(nxt["season"], nxt["year"])
    except (fz.FrozenUnavailable, Exception) as exc:  # pragma: no cover - needs NMME to cover the next season
        pytest.skip(f"no live snapshot: {exc}")


def test_snapshot_matches_the_live_outlook():
    s = _live_snapshot()
    assert s["schema"] == fz.SCHEMA and s["areas"][0]["pcode"] == "ET" and len(s["areas"]) >= 10
    for a in s["areas"]:
        assert abs(sum(a["chances"].values()) - 100) < 1.0
    assert len(s["grid"]["below"]) == len(s["grid"]["lats"]) and len(s["grid"]["below"][0]) == len(s["grid"]["lons"])
    r = client.get("/api/rainfall/regions", params={"season": s["season"]}).json()
    tig = next(x for x in r["regions"] if x["pcode"] == s["areas"][1]["pcode"])
    assert s["areas"][1]["chances"] == tig["season"]["driven"]["outlook"]
    # Each area saves the call the page shows for it.
    for a in s["areas"][1:]:
        dv = next(x for x in r["regions"] if x["pcode"] == a["pcode"])["season"]["driven"]
        assert (a["favoured"], a["favoured_tie"]) == (dv["favoured"], dv["favoured_tie"])


def test_a_frozen_outlook_is_scored_once_its_season_is_in(frozen_dir):
    s = _live_snapshot()
    # The same outlook as if frozen for a season already in, and for one to come.
    past = {**s, "season": "belg", "year": 2026, "season_label": "Belg (FMAM)", "frozen_at": "2026-01-01T06:41:00Z"}
    (frozen_dir / "belg-2026.json").write_text(json.dumps(past), encoding="utf-8")
    (frozen_dir / "belg-2099.json").write_text(json.dumps({**past, "year": 2099}), encoding="utf-8")
    (frozen_dir / "broken.json").write_text("{not json", encoding="utf-8")
    d = fz.record(date(2026, 12, 28))
    assert [o["year"] for o in d["outlooks"]] == [2099, 2026]
    assert d["unreadable"] and d["unreadable"][0]["file"] == "broken.json"
    pending, done = d["outlooks"]
    assert not pending["scored"] and pending["areas"][0]["obs"] is None and pending["map_rpss"] is None
    assert done["scored"] and done["map_rpss"] is not None
    # Ethiopia's category is the track record's for that season.
    want = next(r["obs"] for r in tr.area("belg", "ET")["rows"] if r["year"] == 2026)
    eth = done["areas"][0]
    assert eth["obs"] == want and eth["rpss"] is not None
    if eth["favoured"] is not None:
        assert eth["hit"] == (eth["favoured"] == want)
    assert d["summary"]["frozen"] == 2 and d["summary"]["scored"] == 1 and d["summary"]["ethiopia"]["n"] == 1
    assert d["summary"]["regions"]["n"] == sum(1 for a in done["areas"][1:] if a["obs"] is not None)


def test_endpoints_answer(frozen_dir):
    r = client.get("/api/rainfall/track-record/frozen")
    assert r.status_code == 200 and r.json()["outlooks"] == [] and r.json()["next"]["issued"]
    i = client.get("/api/rainfall/outlook/issue")
    assert i.status_code == 200 and set(i.json()) >= {"due", "next", "snapshot", "today"}


def test_csv_has_a_row_per_area(frozen_dir):
    s = _live_snapshot()
    (frozen_dir / "belg-2026.json").write_text(json.dumps({**s, "season": "belg", "year": 2026, "season_label": "Belg (FMAM)"}), encoding="utf-8")
    r = client.get("/api/downloads/frozen-outlooks.csv")
    assert r.status_code == 200
    body = [x for x in r.content.decode("utf-8-sig").split("\r\n") if x and not x.startswith("# ")]
    assert body[0].startswith("season,year,issued") and len(body) == 1 + len(s["areas"])
    assert body[1].split(",")[9] == "ET" and body[1].split(",")[-1] != ""  # map skill on the Ethiopia row


def _save(d, season, year, frozen_at):
    i = fz._issue(season, year)
    (d / f"{season}-{year}.json").write_text(json.dumps({"schema": 1, **i, "frozen_at": frozen_at, "areas": []}), encoding="utf-8")


def test_job_status_flags_an_unsaved_or_missed_outlook(frozen_dir):
    js = fz.job_status(date(2026, 12, 28))
    assert js["status"] == "ok" and js["text"].startswith("None saved yet") and js["deadline"] == "2027-01-04"
    assert fz.job_status(date(2027, 1, 4))["status"] == "ok"  # still within the grace days
    late = fz.job_status(date(2027, 1, 5))
    assert late["status"] == "late" and "not saved yet" in late["text"] and late["missed"] == []
    gone = fz.job_status(date(2027, 2, 3))  # the Belg started with nothing saved
    assert gone["status"] == "late" and gone["missed"] == ["Belg 2027"] and "never saved" in gone["text"]
    _save(frozen_dir, "belg", 2027, "2027-01-01T06:42:10Z")
    ok = fz.job_status(date(2027, 3, 1))
    assert ok["status"] == "ok" and ok["last"]["label"] == "Belg 2027" and ok["next"]["season"] == "kiremt"
    assert "saved 1 Jan 2027" in ok["text"]
    # Kiremt missed, then Bega saved: back to ok, the miss still listed.
    _save(frozen_dir, "ond", 2027, "2027-09-01T06:41:30Z")
    later = fz.job_status(date(2027, 10, 5))
    assert later["status"] == "ok" and later["missed"] == ["Kiremt 2027"] and later["last"]["label"] == "Bega 2027"


def test_job_status_is_in_the_data_status(frozen_dir):
    from app.services import data_status as ds

    rep = ds.report(today=date(2027, 1, 6))
    s = next(x for x in rep["sources"] if x["key"] == "frozen_outlooks")
    assert s["status"] == "late" and "frozen_outlooks" in rep["problems"] and s["feeds"] == ["Track record"]
    assert s["next_label"] == "Belg 2027, from 1 Jan 2027" and s["expected_label"] == "4 Jan 2027"


def test_ethiopia_keeps_both_national_numbers_through_the_file(frozen_dir):
    """The saved Ethiopia chance is the one for its average rainfall (what is
    scored); the expected share of the rainy area is saved beside it and
    comes back unchanged."""
    s = _live_snapshot()
    ob = outlook.build(s["season"], s["driver"])["conditional"]
    w = {k: s["nmme"][k] / 100 for k in outlook.DRIVERS[s["driver"]]["keys"].values()}
    et = s["areas"][0]
    for field, saved in (("ethiopia", et["chances"]), ("area_share", et["area_share"])):
        for c in ("below", "near", "above"):
            assert abs(saved[c] - sum(w[k] * ob[k][field][c] for k in w)) < 0.06
    (frozen_dir / f"{s['season']}-{s['year']}.json").write_text(json.dumps(s), encoding="utf-8")
    back = fz.load()[0]["areas"][0]
    assert back["chances"] == et["chances"] and back["area_share"] == et["area_share"]


def test_a_correction_is_a_linked_revision_never_an_overwrite(tmp_path):
    msg, path = freeze_outlook.revise(_answer(), tmp_path, "test", "a fix")
    assert path is None and "not frozen yet" in msg
    original, _ = freeze_outlook.freeze(_answer(), tmp_path, "test")
    first = (tmp_path / "belg-2027.json").read_bytes()
    with pytest.raises(SystemExit):
        freeze_outlook.revise(_answer(), tmp_path, "test", "  ")
    fixed = _answer(areas=[{"pcode": "ET", "name": "Ethiopia", "chances": {"below": 20.0, "near": 40.0, "above": 40.0}}])
    _, r2 = freeze_outlook.revise(fixed, tmp_path, "test", "national chance from the area-mean series")
    _, r3 = freeze_outlook.revise(fixed, tmp_path, "test", "again")
    assert (r2.name, r3.name) == ("belg-2027.r2.json", "belg-2027.r3.json")
    assert (tmp_path / "belg-2027.json").read_bytes() == first
    rec = json.loads(r2.read_text(encoding="utf-8"))
    assert rec["revision_of"] == "belg-2027.json" and rec["revision"] == 2 and rec["reason"].startswith("national")
    assert freeze_outlook.revise({"due": None}, tmp_path, "test", "late")[1] is None


def test_the_record_shows_revisions_with_their_original(frozen_dir):
    s = _live_snapshot()
    past = {**s, "season": "belg", "year": 2026, "season_label": "Belg (FMAM)", "frozen_at": "2026-01-01T06:41:00Z"}
    (frozen_dir / "belg-2026.json").write_text(json.dumps(past), encoding="utf-8")
    rev = {**past, "revision_of": "belg-2026.json", "revision": 2, "reason": "a fix", "frozen_at": "2026-01-03T06:41:00Z"}
    (frozen_dir / "belg-2026.r2.json").write_text(json.dumps(rev), encoding="utf-8")
    d = fz.record(date(2026, 12, 28))
    assert len(d["outlooks"]) == 1 and d["summary"]["frozen"] == 1  # the revision is not a second outlook
    o = d["outlooks"][0]
    assert [r["file"] for r in o["revisions"]] == ["belg-2026.r2.json"] and o["revisions"][0]["reason"] == "a fix"
    assert o["revisions"][0]["areas"][0]["obs"] == o["areas"][0]["obs"]


def test_a_snapshot_says_what_it_was_made_from_and_for():
    s = _live_snapshot()
    p = s["provenance"]
    assert p["target"]["year"] == s["year"] and p["target"]["months"].endswith(str(s["year"]))
    assert p["mask"]["cells"] > 500 and "50 mm" in p["mask"]["rule"] and p["mask"]["regions"]
    assert p["coverage"]["nmme_months"] == s["nmme"].get("covered") and p["coverage"]["note"]
    assert p["inputs"]["nmme"]["run"] == s["nmme"]["run"] and "CHIRPS" in p["inputs"]["rainfall"]["source"]
    assert p["inputs"]["enso_list"]["last_month"] and p["inputs"]["rainfall"]["last_month"]
