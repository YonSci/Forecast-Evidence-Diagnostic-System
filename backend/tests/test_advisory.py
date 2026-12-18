from datetime import date

import pytest

from app.services import advisory
from app.services import decision as dec
from app.services.rainfall import drought
from app.services.rainfall import season_progress as sp

NO_DATA = (dec.DecisionUnavailable, sp.ProgressUnavailable, drought.DroughtUnavailable)


def _sig(key, kind="dry", met=True, group="observed"):
    return {"key": key, "kind": kind, "met": met, "group": group, "label": key}


def _act(key, met, opportunity=False):
    return {"key": key, "met": met, "opportunity": opportunity}


def test_status():
    agri = next(s for s in advisory.SECTORS if s["key"] == "agriculture")
    # an action met for the sector
    assert advisory._status(agri, [_sig("season_dry")], [_act("crop_monitoring", True)]) == "action"
    # a sector signal but no action
    assert advisory._status(agri, [_sig("season_dry")], [_act("crop_monitoring", False)]) == "watch"
    # a met opportunity alone is not an action
    assert advisory._status(agri, [], [_act("harvest_water", True, True)]) == "none"
    # SPI-12 does not speak to agriculture here, but does to water
    water = next(s for s in advisory.SECTORS if s["key"] == "water")
    assert advisory._status(agri, [_sig("spi12")], []) == "none"
    assert advisory._status(water, [_sig("spi12")], []) == "watch"
    assert advisory._meaning_key("next_dry_belg") == "next_dry"


def test_onset_and_dry_spells_reach_every_sector():
    for s in advisory.SECTORS:
        assert "onset_late" in s["meaning"]
    assert all("dry_spells" in s["meaning"] for s in advisory.SECTORS if s["key"] != "health")


def test_meaning_names_regions():
    agri = next(s for s in advisory.SECTORS if s["key"] == "agriculture")
    sigs = [
        {**_sig("onset_late", met=False), "value": "late over 5%", "source_label": "CHIRPS"},
        {**_sig("season_dry"), "value": "70% of normal", "source_label": "CHIRPS"},
        {**_sig("dry_spells", met=False), "value": "-", "source_label": "CHIRPS"},
        {**_sig("spi12"), "value": "-1.2", "source_label": "CHIRPS"},  # not an agriculture signal
    ]
    by_region = {"onset_late": ["Afar", "Somali"], "season_dry": ["Afar"], "spi12": ["Tigray"]}
    m = {x["key"]: x for x in advisory._meaning(agri, sigs, by_region, 14)}
    assert set(m) == {"onset_late", "season_dry"}  # dry spells: met nowhere; SPI-12: not for agriculture
    assert m["onset_late"]["regional"] and m["onset_late"]["value"] == "met in 2 of 14 regions"
    assert m["onset_late"]["regions"] == ["Afar", "Somali"]
    assert not m["season_dry"]["regional"] and m["season_dry"]["value"] == "70% of normal"
    # a region's own advisory: met signals only, no region lists
    r = advisory._meaning(agri, sigs, None, 14)
    assert [x["key"] for x in r] == ["season_dry"] and r[0]["regions"] == []
    # the headline leads with a nationwide signal, then says when it is only regional
    assert advisory._headline("Ethiopia", agri, "watch", [m["onset_late"]]).endswith("onset_late in some regions")
    assert advisory._headline("Ethiopia", agri, "watch", [m["onset_late"], m["season_dry"]]).endswith("— season_dry")


def test_sectors_complete():
    for s in advisory.SECTORS:
        assert s["actions"] and s["watch"] and s["caveats"] and s["missing"] and s["unit"] in ("people", "cropland")
        assert all(advisory._meaning_key(k) == k for k in s["meaning"])


def test_advisory_ethiopia_and_region():
    today = date(2026, 12, 15)
    try:
        a = advisory.advisory("ET", today)
    except NO_DATA as exc:  # pragma: no cover - data not available
        pytest.skip(f"No data: {exc}")
    assert [s["key"] for s in a["sectors"]] == list(advisory.SECTOR_KEYS)
    for s in a["sectors"]:
        assert s["status"] in advisory.STATUS and s["headline"].startswith(s["title"])
        assert len(s["where"]) >= 10  # Ethiopia ranks every region
        order = ["action", "watch", "opportunity", "none"]
        assert [order.index(w["status"]) for w in s["where"]] == sorted(order.index(w["status"]) for w in s["where"])
        assert all(m["text"] for m in s["meaning"])
        assert all(m["regions"] for m in s["meaning"] if m["regional"])
        assert {r["key"] for r in s["exposure"]["rows"]} >= {"onset_late", "dry_spell"} or not s["exposure"]["available"]
        assert all(not x["opportunity"] for x in s["actions"])
    r = advisory.advisory(a["sectors"][0]["where"][0]["pcode"], today)
    assert all(not s["where"] for s in r["sectors"])
