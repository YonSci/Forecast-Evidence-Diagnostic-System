from datetime import date

import pytest

from app.services import decision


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
    assert not decision.usefulness(0.0, 0.0)["counts"] and decision.usefulness(0.2, 0.0)["counts"]
    row = {"season": "belg", "year": 2027, "enso_probs": {"el_nino": 100, "neutral": 0, "la_nina": 0}}
    text = decision.usefulness_message(row, decision.usefulness(-0.04, -0.01), "Ethiopia")
    assert text.startswith("El Niño is strongly indicated for Belg 2027")
    assert "has not demonstrated reliable rainfall prediction for Belg across Ethiopia as a whole" in text
    assert "EMI and ICPAC" in text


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


def test_record_ethiopia_and_region():
    today = date(2026, 12, 12)
    try:
        d = decision.decision("ET", today)
    except Exception as exc:  # pragma: no cover - data not available
        pytest.skip(f"No data: {exc}")
    assert d["level"]["key"] in {k for _, k, _ in decision.LEVELS}
    assert [t["key"] for t in d["timelines"]] == ["observed", "current", "next"]
    assert d["exposure"]["status"] == "missing" and d["exposure"]["needed"]
    assert "not a probability of harm" in d["brief"]
    assert d["assessment"]["next_review"]["date"] >= today.isoformat() or d["assessment"]["updates"]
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
