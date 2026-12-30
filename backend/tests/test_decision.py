from datetime import date

import pytest

from app.services import decision
from app.services.rainfall import drought
from app.services.rainfall import season_progress as sp

NO_DATA = (decision.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable)


def test_calendar():
    assert decision.prev_season("ond", 2026) == ("kiremt", 2026)
    assert decision.prev_season("belg", 2027) == ("ond", 2026)
    assert decision.next_season("ond", 2026) == ("belg", 2027)
    assert decision.next_season("belg", 2027) == ("kiremt", 2027)
    assert decision.season_dates("belg", 2027) == (date(2027, 2, 1), date(2027, 5, 31))
    assert decision.season_dates("ond", 2026) == (date(2026, 10, 1), date(2026, 12, 31))


def test_usefulness():
    assert decision.usefulness(None, None)["key"] == "unknown"
    assert decision.usefulness(-0.04, 0.10)["key"] == "none"  # no skill even knowing ENSO
    assert decision.usefulness(0.22, 0.01)["key"] == "conditional"
    assert decision.usefulness(0.22, 0.07)["key"] == "some"
    # Only advance skill counts: a known-phase score alone is a scenario for review.
    assert not decision.usefulness(0.0, 0.0)["counts"] and not decision.usefulness(0.2, 0.0)["counts"]
    assert not decision.usefulness(0.22, 0.01)["counts"] and decision.usefulness(0.22, 0.07)["counts"]
    # NMME's archived runs at the issue month are a second advance test: both must pass.
    assert decision.usefulness(0.22, 0.07, -0.02)["key"] == "conditional"
    assert decision.usefulness(0.22, 0.07, 0.06)["key"] == "some"
    # No advance test at all (an IOD row with too short an archive) is missing skill, not skill.
    assert decision.usefulness(0.10, None, None)["key"] == "conditional"
    assert decision.usefulness(0.10, None, 0.17)["key"] == "some"
    row = {"season": "belg", "year": 2027, "driver": "enso", "phase_probs": {"el_nino": 100, "neutral": 0, "la_nina": 0}}
    text = decision.usefulness_message(row, decision.usefulness(-0.04, -0.01), "Ethiopia")
    assert text.startswith("El Niño is strongly indicated for Belg 2027")
    assert "the ENSO-only method has not demonstrated reliable rainfall prediction for Belg across Ethiopia as a whole" in text
    assert "EMI and ICPAC" in text
    # An IOD-based season: named as such, judged on its skill knowing the phase.
    row = {"season": "ond", "year": 2027, "driver": "iod", "phase_probs": {"positive": 55, "neutral": 40, "negative": 5}}
    text = decision.usefulness_message(row, decision.usefulness(0.08, None, 0.17), "Somali")
    assert text.startswith("A positive IOD is favoured for Bega 2027 (55% in NMME); the IOD has the better record for the Bega.")
    assert "The IOD-only method has shown some skill in Somali when the IOD phase was known." in text


def _s(key, group, kind, met):
    return {"key": key, "group": group, "kind": kind, "met": met, "label": key, "value": ""}


def test_level_counts_only_dry_now():
    sigs = [_s("a", "observed", "dry", True), _s("b", "current", "dry", True), _s("c", "observed", "dry", None),
            _s("d", "next", "dry", True), _s("e", "observed", "wet", True)]
    lvl = decision._level(sigs)
    assert lvl["dry_signals"] == 2 and lvl["key"] == "elevated"
    assert lvl["outlook_dry"] and lvl["wet_watch"]
    assert decision._level([])["key"] == "none"
    assert decision._level([_s(str(i), "observed", "dry", True) for i in range(4)])["key"] == "high"


def test_triggers():
    keys = ("prev_dry", "season_dry", "onset_late", "dry_spells", "spi3", "spi12", "end_dry", "end_wet", "wet_now", "next_dry_belg")
    sig = {k: _s(k, "observed", "dry", False) for k in keys}
    b = {"outlook": [{"season": "belg", "minor": False}], "enso": {"phase": "El Niño"}}
    lvl = {"key": "watch", "label": "Watch"}
    sig["season_dry"]["met"] = True
    t = decision._triggers(sig, lvl, b, ("belg", 2027))
    assert t["crop_monitoring"][0] and not t["drainage"][0] and not t["inputs"][0]
    sig["wet_now"]["met"] = True
    t = decision._triggers(sig, lvl, b, ("belg", 2027))
    assert t["drainage"][0] and t["harvest_water"][0] and t["health"][0]
    sig["prev_dry"]["met"] = sig["spi12"]["met"] = True
    assert decision._triggers(sig, lvl, b, ("belg", 2027))["inputs"][0]
    b["outlook"][0]["minor"] = True  # no input support for a minor season
    assert not decision._triggers(sig, lvl, b, ("belg", 2027))["inputs"][0]


def _act(key, met, days, weeks=6, opportunity=False, regions_met=None):
    return {"key": key, "sector": "S", "title": f"Do {key}", "lead": "the lead", "trigger": f"when {key}", "met": met,
            "because": [key] if met else [], "impact_window": "w", "last_useful": "2026-12-21",
            "last_useful_label": "21 Dec 2026", "lead_weeks": weeks, "days_left": days,
            "timing": "past" if days < 0 else "soon" if days <= 21 else "open", "escalate": "Worse.",
            "stand_down": "Better.", "opportunity": opportunity, "consequence": "harm", "reduces": "harm",
            **({"regions_met": regions_met} if regions_met is not None else {})}


def test_policy():
    asm = {"next_review": {"date": "2026-12-15", "label": "15 Dec 2026", "what": "Rainfall for 1–10 Dec 2026",
                           "overdue": False, "when": "on 15 Dec 2026"}}
    b = {"name": "Amhara", "sources": ["CHIRPS"]}
    acts = [_act("contingency", True, 7), _act("inputs", True, -7), _act("crop_monitoring", True, 17, weeks=0),
            _act("water_points", True, 30), _act("health", False, 17, weeks=0), _act("harvest_water", True, 17, 0, True)]
    p = decision._policy(b, asm, acts)
    # most urgent first, past ones last, opportunities never requested, at most three
    assert [r["key"] for r in p["requests"]] == ["contingency", "crop_monitoring", "water_points"]
    assert p["requests"][0]["text"].startswith("Decide by 21 Dec 2026 whether to approve: Do contingency (Amhara;")
    assert p["requests"][1]["by"].startswith("as soon as possible")
    assert [a["key"] for a in p["package"]["also_met"]] == ["inputs"] and p["package"]["also_met"][0]["late"]
    assert [o["key"] for o in p["package"]["opportunities"]] == ["harvest_water"]
    assert {c["then"] for c in p["package"]["conditional"] if c["kind"] == "trigger"} == {"Do health"}
    rows = p["options"][0]["rows"]
    assert [r["kind"] for r in rows] == ["act", "alternative", "wait", "none"]
    assert "6 days after the review" in rows[2]["tradeoffs"]
    assert p["validity"]["until"] == "2026-12-15" and p["no_request"] is None
    # nothing met anywhere: an explicit no-request statement
    quiet = decision._policy(b, asm, [_act("health", False, 17, weeks=0), _act("inputs", False, 30, regions_met=[])])
    assert not quiet["requests"] and "No decision is requested for Amhara" in quiet["no_request"]
    # Ethiopia: requested where met in regions even when not met nationally
    et = decision._policy({"name": "Ethiopia"}, asm, [_act("water_points", False, 30, regions_met=["Afar", "Somali"])])
    assert et["requests"][0]["where"] == "the 2 regions where the trigger is met: Afar, Somali"
    # overdue data: due for review now, no later validity date
    ups = [{"what": "Rainfall for 1–10 Nov 2026", "date": "2026-11-15", "label": "15 Nov 2026", "overdue": True},
           {"what": "NMME run 2027-01", "date": "2027-01-12", "label": "12 Jan 2027", "overdue": False}]
    late = {"next_review": decision._next_review(ups, date(2026, 12, 14))}
    assert late["next_review"]["overdue"] and late["next_review"]["date"] == "2026-12-14"
    lp = decision._policy(b, late, acts)
    assert lp["validity"]["text"].startswith("Due for review now") and "12 Jan" not in lp["validity"]["text"]
    assert lp["options"][0]["rows"][2]["option"] == "Prepare, and decide when the rainfall for 1–10 Nov 2026 is in"
    assert "overdue" in lp["options"][0]["rows"][2]["tradeoffs"]
    ok = decision._next_review([{**u, "overdue": False} for u in ups[1:]], date(2026, 12, 14))
    assert not ok["overdue"] and ok["when"] == "on 12 Jan 2027"


def test_record_ethiopia_and_region():
    today = date(2026, 12, 12)
    try:
        d = decision.decision("ET", today)
    except NO_DATA as exc:  # pragma: no cover - data not available
        pytest.skip(f"No data: {exc}")
    assert d["level"]["key"] in {k for _, k, _ in decision.LEVELS}
    assert [t["key"] for t in d["timelines"]] == ["observed", "current", "next"]
    ex = d["exposure"]
    assert ex["status"] in ("missing", "partial") and ex["needed"]
    if ex["status"] == "partial":
        assert ex["population"] > 90e6 and {r["key"] for r in ex["rows"]} >= {"dry_now", "spi3"}
        assert not any(x["layer"] == "Population" for x in ex["needed"])
        assert "not people affected" in d["brief"]
        assert all(r["people_dry"] is not None for r in d["priorities"])
    assert "not a probability of harm" in d["brief"]
    pol = d["policy"]
    assert bool(pol["requests"]) != bool(pol["no_request"]) and pol["assumptions"] and pol["sources"]
    assert all(r["text"] in d["brief"] for r in pol["requests"])
    assert all("regions_met" in a for a in d["actions"])
    nr = d["assessment"]["next_review"]
    assert nr["date"] >= today.isoformat() and nr["overdue"] == any(u["overdue"] for u in d["assessment"]["updates"])
    pri = d["priorities"]
    assert [r["rank"] for r in pri] == list(range(1, len(pri) + 1)) and len(pri) >= 10
    assert all(pri[i]["dry_signals"] >= pri[i + 1]["dry_signals"] for i in range(len(pri) - 1))
    assert sum(d["level_counts"].values()) == len(pri)
    for a in d["actions"]:
        assert a["lead"] and a["trigger"] and date.fromisoformat(a["last_useful"])
        assert a["timing"] in ("past", "soon", "open")
        assert a["met"] == bool(a["because"]) or not a["met"]
    for s in d["signals"]:
        assert s["met"] in (True, False, None) and s["rule"] and s["source_label"]
    top = pri[0]["pcode"]
    r = decision.decision(top, today)
    assert r["rank"].startswith("1st of ")
    assert r["name"] in r["headline"]
    assert all(top == "ET" or "with " in a["lead"] for a in r["actions"])
    with pytest.raises(decision.DecisionUnavailable):
        decision.decision("ETH.999", today)


# --------------------------------------------------------------------------
# Serving the record: stale while rebuilding, saved to disk, 503 before any


def _fresh_state(monkeypatch, tmp_path, compute):
    import threading

    monkeypatch.setattr(decision, "_state", {"entry": None, "loaded": False, "building": None, "failed": {}})
    monkeypatch.setattr(decision, "_build_lock", threading.Lock())
    monkeypatch.setattr(decision, "SNAPSHOT_PATH", tmp_path / "record.pkl")
    monkeypatch.setattr(decision, "data_key", lambda: ("k",))
    monkeypatch.setattr(decision, "_compute", compute)


def _wait_idle(timeout=10.0):
    import time

    end = time.monotonic() + timeout
    while decision._state["building"] is not None and time.monotonic() < end:
        time.sleep(0.02)
    assert decision._state["building"] is None


def test_record_served_stale_while_rebuilding(monkeypatch, tmp_path):
    import threading

    gate = threading.Event()
    calls = []

    def compute(today):
        calls.append(today)
        if len(calls) > 1:
            gate.wait(5)
        return {"areas": {}, "built": today}

    _fresh_state(monkeypatch, tmp_path, compute)
    d1, d2 = date(2026, 12, 14), date(2026, 12, 15)
    entry, updating = decision._entry(d1, stale_ok=False)
    assert not updating and entry["value"]["built"] == d1
    # A new day: yesterday's record at once, one rebuild however many ask.
    for _ in range(3):
        entry, updating = decision._entry(d2, stale_ok=True)
        assert updating and entry["value"]["built"] == d1
    gate.set()
    _wait_idle()
    entry, updating = decision._entry(d2, stale_ok=True)
    assert not updating and entry["value"]["built"] == d2
    assert calls == [d1, d2]
    # The token changes with what is served, so response caches follow it.
    assert decision.cache_token(d2) == ((("k",), d2), entry["built_at"], False)


def test_record_saved_and_reloaded(monkeypatch, tmp_path):
    _fresh_state(monkeypatch, tmp_path, lambda today: {"areas": {}, "built": today})
    d1 = date(2026, 12, 14)
    decision._entry(d1, stale_ok=False)
    assert (tmp_path / "record.pkl").exists()
    # A restart: nothing in memory, the saved record is served at once.
    monkeypatch.setattr(decision, "_state", {"entry": None, "loaded": False, "building": None, "failed": {}})
    monkeypatch.setattr(decision, "_compute", lambda today: pytest.fail("should not rebuild"))
    entry, updating = decision._entry(d1, stale_ok=True)
    assert not updating and entry["value"]["built"] == d1
    # A record saved by other code is never served.
    monkeypatch.setattr(decision, "CODE_VERSION", "other")
    assert decision._load() is None


def test_record_preparing_then_ready(monkeypatch, tmp_path):
    import threading

    gate = threading.Event()

    def compute(today):
        gate.wait(5)
        return {"areas": {}, "built": today}

    _fresh_state(monkeypatch, tmp_path, compute)
    monkeypatch.setattr(decision, "WAIT_SECONDS", 0.3)
    with pytest.raises(decision.DecisionPreparing):
        decision._entry(date(2026, 12, 15), stale_ok=True)
    gate.set()
    _wait_idle()
    entry, updating = decision._entry(date(2026, 12, 15), stale_ok=True)
    assert not updating


def test_record_build_failure_is_not_retried_at_once(monkeypatch, tmp_path):
    calls = []

    def compute(today):
        calls.append(today)
        raise RuntimeError("no data")

    _fresh_state(monkeypatch, tmp_path, compute)
    monkeypatch.setattr(decision, "WAIT_SECONDS", 2.0)
    with pytest.raises(decision.DecisionUnavailable):
        decision._entry(date(2026, 12, 15), stale_ok=True)
    _wait_idle()
    with pytest.raises(decision.DecisionUnavailable):
        decision._entry(date(2026, 12, 15), stale_ok=True)
    assert len(calls) == 1


def test_exposure_map_matches_record():
    today = date.today()
    try:
        rec = decision.decision("ETH.004", today)
        m = decision.exposure_map("ETH.004", today)
    except NO_DATA as exc:  # pragma: no cover - data not available
        pytest.skip(f"No data: {exc}")
    if rec["exposure"]["status"] != "partial":
        pytest.skip("No exposure layers")
    assert m["name"] == rec["name"] and m["population"] == rec["exposure"]["population"]
    rows = {r["key"]: r for r in rec["exposure"]["rows"]}
    for n, key in enumerate(m["keys"]):
        people = sum(c[2] for c in m["cells"] if c[4] >> n & 1)
        assert abs(people - rows[key]["people"]) <= len(m["cells"])
    assert m["as_of"]["rain_to"] and m["freshness"]["updating"] is False
    with pytest.raises(decision.DecisionUnavailable):
        decision.exposure_map("ETH.999", today)


def test_a_favoured_outlook_without_advance_skill_goes_to_scenario_review(monkeypatch):
    """The review's rule: weak or missing advance skill cannot alone promote a
    forecast to action. Such odds are marked for scenario review instead."""
    b = {"pcode": "ET", "name": "Ethiopia", "outlook": [{
        "season": "kiremt", "year": 2027, "driver": "enso", "minor": False, "partial": False, "covered": "JJAS",
        "phase_probs": {"el_nino": 80, "neutral": 15, "la_nina": 5}, "favoured": "below",
        "probs": {"below": 60.0, "near": 25.0, "above": 15.0}, "skill": {"rpss": 0.22},
    }]}
    rows = b["outlook"]
    tr = {"kiremt": {"knowing": 0.22, "beforehand": 0.07, "archived": {"rpss": -0.02, "n": 9, "run_month": "Apr",
                                                                         "first_year": 2018, "last_year": 2026}}}
    use = decision._use(rows[0], tr["kiremt"])
    assert use["key"] == "conditional" and not use["counts"]
    assert "scenario for review" in decision.usefulness_message(rows[0], use, "Ethiopia")
    txt = decision._archived_text(tr["kiremt"]["archived"], rows[0])
    assert "−2% with NMME's archived Apr runs as issued (9 seasons, 2018–2026" in txt
    assert "too few" in decision._archived_text({"rpss": None, "n": 3}, rows[0])
    assert "no archived" in decision._archived_text(None, rows[0])


def test_the_record_lists_scenarios_and_late_inputs():
    try:
        r = decision.decision("ET")
    except NO_DATA:  # pragma: no cover
        pytest.skip("no data")
    assert isinstance(r["scenario_review"], list) and isinstance(r["stale_inputs"], list)
    for x in r["scenario_review"]:
        sig = next(s for s in r["signals"] if s.get("season") == x["season"] and s["kind"] == x["kind"] and s["group"] == "next")
        assert sig["scenario"] and not sig["met"]  # shown, never counted
    for o in r["outlooks"]:
        assert "archived" in o["track"] or o["usefulness"]["key"] in ("none", "unknown")
        if o["usefulness"]["counts"]:
            adv = [v for v in (o["track"].get("beforehand"), (o["track"].get("archived") or {}).get("rpss")) if v is not None]
            assert adv and min(adv) >= decision.WEAK
