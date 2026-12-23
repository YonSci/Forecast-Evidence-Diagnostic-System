from datetime import date

import pytest

from app.services import changes


def test_rain_item_only_on_a_tercile_move():
    assert changes.rain_item("Amhara", "ETH.003", 80, 85, 0, 0, "1–10 Aug 2026", "/x") is None
    assert changes.rain_item("Amhara", "ETH.003", 80, 85, None, 0, "1–10 Aug 2026", "/x") is None
    down = changes.rain_item("Amhara", "ETH.003", 62, 81, -1, 0, "1–10 Aug 2026", "/x")
    assert down["direction"] == "worse" and down["title"] == "Rain so far fell into the driest third — Amhara"
    assert "62% of normal by 1–10 Aug 2026, down from near normal (81%)" in down["text"]
    up = changes.rain_item("Afar", "ETH.002", 140, 120, 1, 0, "1–10 Aug 2026", "/x")
    assert up["direction"] == "better" and "climbed into the wettest third" in up["title"]
    back = changes.rain_item("Afar", "ETH.002", 90, 70, 0, -1, "1–10 Aug 2026", "/x")
    assert back["direction"] == "better" and "recovered to near normal" in back["title"]
    slip = changes.rain_item("Afar", "ETH.002", 100, 120, 0, 1, "1–10 Aug 2026", "/x")
    assert slip["direction"] == "worse" and "slipped back to near normal" in slip["title"]


def test_onset_item_threshold_and_half():
    assert changes.onset_item("Oromia", "ETH.004", 40, 30, "/x") is None  # +10 points, under half
    half = changes.onset_item("Oromia", "ETH.004", 52, 45, "/x")
    assert half["title"] == "Rains now started over half of Oromia's onset area" and half["direction"] == "better"
    assert half["kind"] == "onset_half"
    big = changes.onset_item("Oromia", "ETH.004", 80, 60, "/x")
    assert "20 points more" in big["title"]
    assert changes.onset_item("Oromia", "ETH.004", 60, 60, "/x") is None


def test_spell_item_crossing_a_third_either_way():
    assert changes.spell_item("Tigray", "ETH.001", 20, 10, "1–10 Aug", "/x") is None
    up = changes.spell_item("Tigray", "ETH.001", 40, 25, "1–10 Aug", "/x")
    assert up["direction"] == "worse" and up["title"].startswith("A third or more of Tigray")
    down = changes.spell_item("Tigray", "ETH.001", 20, 40, "1–10 Aug", "/x")
    assert down["direction"] == "better" and down["title"] == "Dry spell easing — Tigray"
    wide = changes.spell_item("Tigray", "ETH.001", 75, 50, "1–10 Aug", "/x")
    assert wide["title"] == "Dry spell spreading — Tigray"


def test_drought_item_entering_and_leaving():
    assert changes.drought_item("Afar", "ETH.002", 30, 20, "Nov 2026", "Oct 2026", "/x") is None
    enter = changes.drought_item("Afar", "ETH.002", 55, 40, "Nov 2026", "Oct 2026", "/x")
    assert enter["title"] == "Afar entering drought" and enter["direction"] == "worse"
    assert enter["kind"] == "drought_enter" and enter["month"] == "Nov 2026"
    leave = changes.drought_item("Afar", "ETH.002", 10, 70, "Nov 2026", "Oct 2026", "/x")
    assert leave["title"] == "Afar coming out of drought" and "against 70% in Oct 2026" in leave["text"]
    assert changes.drought_item("Afar", "ETH.002", 10, 35, "Nov 2026", "Oct 2026", "/x")["title"] == "Drought easing — Afar"


def test_rank_worse_then_better_then_news():
    a = changes._item("drought", "better", 50, "b", "", "/x", area="A")
    b = changes._item("dry_spell", "worse", 10, "w", "", "/x", area="B")
    c = changes._item("enso", "news", 1, "n", "", "/x")
    d = changes._item("rain", "worse", 60, "w2", "", "/x", area="C")
    assert [i["title"] for i in changes.rank([a, b, c, d])] == ["w2", "w", "b", "n"]


def _events(values, start="2026-01", alert=None, stage=None):
    return {"oni_series": {"start": start, "values": values}, "alert": alert or {}, "stage": stage or {}}


def test_enso_part_news_only_when_new():
    # Jan..Oct 2026 centres: SON 2026 (centre Oct) is out on 1 December.
    ev = _events([0.1] * 8 + [2.5, 2.7], alert={"status": "El Niño Advisory", "issued": "2026-12-10"},
                 stage={"stage": "growing", "stage_label": "Growing", "phase": "El Niño"})
    out, items = changes.enso_part(ev, since=date(2026, 12, 1))
    assert out["oni"] == {"season": "SON 2026", "value": 2.7} and out["oni_before"]["season"] == "ASO 2026"
    assert out["oni_new"] and out["noaa_new"]
    assert [i["topic"] for i in items] == ["enso", "noaa"]
    assert "up from +2.5 °C in ASO 2026" in items[0]["text"] and "Stage: Growing." in items[0]["text"]
    out, items = changes.enso_part(ev, since=date(2026, 12, 11))
    assert not out["oni_new"] and not out["noaa_new"] and items == []
    out, items = changes.enso_part(_events([]), since=date(2026, 12, 1))
    assert out["oni"] is None and items == []


KINDS = {"rain_tercile", "onset_half", "onset_step", "spell_up", "spell_down", "spell_more", "spell_less",
         "drought_enter", "drought_leave", "drought_more", "drought_less", "oni", "noaa"}


@pytest.fixture(scope="module")
def real():
    try:
        return changes.changes()
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")


def test_real_changes_shape(real):
    assert not real["problems"]
    assert real["dekad"] and real["previous_dekad"] and real["dekad"] != real["previous_dekad"]
    assert len(real["items"]) <= changes.MAX_ITEMS and real["more"] >= 0
    assert "all_items" not in real
    assert changes.rank(real["items"]) == real["items"]
    for i in real["items"]:
        assert i["direction"] in ("worse", "better", "news") and i["period"] and i["link"].startswith(("/", "https://"))
        assert i["kind"] in KINDS
    eth = real["ethiopia"]
    assert eth["drought_pct"] is not None
    assert {r["pcode"] for r in real["regions"]} and all(r["pcode"].startswith("ETH.") for r in real["regions"])
    # Cached, and the limit applies.
    again = changes.changes(limit=1)
    assert len(again["items"]) <= 1 and again["more"] == max(len(real["items"]) + real["more"] - 1, 0)


def test_onset_now_matches_the_onset_page(real):
    # The latest dekad's "now" is the started share the Onset tab shows.
    from app.services.rainfall import onset
    from app.services.rainfall import season_progress as sp

    if not real["in_season"] or real["ethiopia"]["onset_started_pct"] is None:
        pytest.skip("no onset this dekad")
    ov = onset.overview(real["season"], real["year"])
    assert abs(real["ethiopia"]["onset_started_pct"]["now"] - ov["ethiopia"]["stats"]["started_pct"]) <= 1
    _, _, _, yi, K = sp._resolve(real["season"], real["year"])
    by, _ = changes._onset(real["season"], yi, K, real["year"])
    assert by["ET"]["now"] >= by["ET"]["before"]


def test_endpoint(real):
    from fastapi.testclient import TestClient

    from app.main import app

    r = TestClient(app).get("/api/changes", params={"limit": 3})
    assert r.status_code == 200
    assert len(r.json()["items"]) <= 3
    assert TestClient(app).get("/api/changes", params={"limit": 0}).status_code == 422
