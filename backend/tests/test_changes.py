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


def _dmi_months(first: str, vals: list[float | None]) -> list[str]:
    y, m = (int(x) for x in first.split("-"))
    out = []
    for _ in vals:
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def test_iod_part_new_month_and_events():
    # DMI from Jan 2026: a positive IOD from Aug (Aug, Sep beyond +0.4), still on in Nov.
    vals = [0.0] * 7 + [0.5, 0.7, 0.9, 0.6]
    months = _dmi_months("2026-01", vals)
    out, items = changes.iod_part(months, vals, since=date(2026, 12, 1))  # Nov is out on 1 December
    assert out["dmi"] == {"month": "2026-11", "value": 0.6} and out["dmi_before"]["month"] == "2026-10"
    assert out["dmi_new"] and out["phase"] == "positive"
    assert out["event"]["phase"] == "positive" and out["event"]["start"] == "2026-08" and out["event"]["peak"] == 0.9
    assert [i["kind"] for i in items] == ["dmi"]
    assert "down from +0.90 °C in Oct 2026" in items[0]["text"] and "under way since Aug 2026" in items[0]["text"]
    # The event was confirmed by September's DMI, out on 1 October.
    _, items = changes.iod_part(months, vals, since=date(2026, 10, 1))
    assert {i["kind"] for i in items} == {"dmi", "iod_start"}
    # Nothing new after the November value had been out a while.
    _, items = changes.iod_part(months, vals, since=date(2026, 12, 11))
    assert items == []
    # The event ends when a month falls back inside: news once that month is out.
    vals2 = vals + [0.2]
    out, items = changes.iod_part(_dmi_months("2026-01", vals2), vals2, since=date(2027, 1, 1))
    assert out["event"] is None and out["phase"] == "neutral"
    ends = [i for i in items if i["kind"] == "iod_end"]
    assert len(ends) == 1 and "after 4 months, peaking at +0.90 °C in Oct 2026" in ends[0]["text"]


def test_iod_odds_items_only_for_a_real_move_in_a_new_run():
    nm = {"run": "2027-06", "ethiopia_seasons": [
        {"season": "ond", "label": "Bega", "year": 2027, "dmi": 0.7, "iod_probs": {"negative": 1, "neutral": 31, "positive": 68}},
        {"season": "kiremt", "label": "Kiremt", "year": 2027, "dmi": 0.1, "iod_probs": {"negative": 5, "neutral": 85, "positive": 10}},
    ]}
    prev = [0.0, 0.0, 0.05, 0.1, 0.1]  # a May run to September only: Bega out of its range
    items = changes.iod_odds_items(nm, "2027-05", prev, since=date(2027, 6, 1))
    assert items == []  # Bega not covered by the May run, Kiremt barely moved
    prev = [0.0, 0.0, 0.0, 0.0, 0.0, 0.1, 0.1, 0.1, 0.1, 0.1]  # covers Oct-Dec at ~0.1
    items = changes.iod_odds_items(nm, "2027-05", prev, since=date(2027, 6, 1))
    assert [i["season"] for i in items] == ["ond"]
    i = items[0]
    assert i["kind"] == "iod_odds" and i["phase"] == "positive" and i["now"] == 68 and i["before"] < 68 - changes.IOD_ODDS_STEP
    assert i["title"] == "NMME: chance of a positive IOD for Bega 2027 up to 68%" and "May 2027 run" in i["text"]
    # Before the new run is out (the 10th), nothing.
    assert changes.iod_odds_items(nm, "2027-05", prev, since=date(2027, 6, 11)) == []


KINDS = {"rain_tercile", "onset_half", "onset_step", "spell_up", "spell_down", "spell_more", "spell_less",
         "drought_enter", "drought_leave", "drought_more", "drought_less", "oni", "noaa",
         "dmi", "iod_start", "iod_end", "iod_odds"}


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
    assert real["iod"]["dmi"]["month"] and real["iod"]["phase"] in ("positive", "neutral", "negative")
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
