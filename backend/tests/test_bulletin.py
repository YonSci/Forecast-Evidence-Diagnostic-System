import pytest

from app.services.rainfall import bulletin


def test_spi_class_edges():
    assert bulletin.spi_class(-2.3) == "extremely dry"
    assert bulletin.spi_class(-2.0) == "extremely dry"
    assert bulletin.spi_class(-1.2) == "moderately dry"
    assert bulletin.spi_class(-0.4) == "near normal"
    assert bulletin.spi_class(0.99) == "near normal"
    assert bulletin.spi_class(1.0) == "moderately wet"
    assert bulletin.spi_class(2.4) == "extremely wet"
    assert bulletin.spi_class(None) is None


def test_messages_from_parts():
    s = {
        "season_label": "Kiremt (JJAS)", "year": 2015, "name": "Afar", "first_dekad": "1–10 Jun", "through": "21–30 Sep 2015",
        "minor": False, "rainy_share_pct": 70,
        "stats": {"mm": 120, "normal_mm": 200, "pct_of_normal": 60, "category": -1, "rank_driest": 2, "of": 46, "complete": True},
        "outcomes": {"n": 10, "category_now": -1, "ended": {"below": 8, "near": 2, "above": 0}},
    }
    text = bulletin._season_message(s)
    assert text.startswith("Kiremt 2015 ended (1 Jun to 30 Sep 2015): 120 mm, 60% of the normal 200 mm, below normal")
    assert "the 2nd-driest season in 46 years" in text
    assert "8 ended below normal" in bulletin._outcome_message(s)
    assert "CHIRPS v3.0" not in text
    assert "From 11–20 Dec 2026 the rainfall is CHIRPS v3.0" in bulletin._season_message({**s, "v3_from_dekad": "2026-12-2"})
    assert bulletin._headline(s, {"half_anom": 2.0}) == "Kiremt 2015 ended: below normal (60% of normal), rains started late"
    o = {
        "shares_pct": {"early": 5, "normal": 40, "late": 30, "late_waiting": 0, "failed": 10, "pending": 0, "waiting": 0},
        "started_pct": 90, "complete": True, "half_label": "1–10 Aug", "usual_half_label": "11–20 Jul", "half_anom": 2.0,
    }
    text = bulletin._onset_message(o, s)
    assert "reaching half of it by 1–10 Aug (2 dekads late; usually 11–20 Jul)" in text
    assert "Late or no onset over 40% of it." in text
    d = {"month": "2026-10", "spi3": -1.3, "spi12": 0.2, "pct_in_drought": 63}
    assert bulletin._drought_message(d).startswith("Drought index for the 3 months to October 2026: area-average SPI-3 −1.3 (moderately dry)")
    r = {
        "season_label": "Belg (FMAM)", "year": 2027, "driver": "enso",
        "phase_probs": {"el_nino": 100, "neutral": 0, "la_nina": 0},
        "partial": False, "covered": "FMAM", "favoured": "below", "favoured_pct": 50, "skill": {"rpss": 0.01}, "minor": False,
    }
    text = bulletin._outlook_message(r, "Afar")
    assert text.startswith("Belg 2027: NMME gives El Niño an over 99% chance; past seasons with those odds favour below normal rain in Afar (50%)")
    assert "weak signal" in text and "IOD" not in text
    # A season that follows the IOD names it.
    r = {**r, "season_label": "Bega (OND)", "driver": "iod", "phase_probs": {"positive": 62, "neutral": 35, "negative": 3},
         "favoured": "above", "skill": {"rpss": 0.04}}
    text = bulletin._outlook_message(r, "Somali")
    assert text.startswith("Bega 2027: NMME gives a positive IOD a 62% chance; past seasons with those odds favour above normal rain in Somali")
    assert text.endswith("(IOD-based: of the two oceans it has the better record for the Bega.)")
    r["phase_probs"] = {"positive": 10, "neutral": 80, "negative": 10}
    assert bulletin._outlook_message(r, "Somali").startswith("Bega 2027: NMME gives neutral IOD an 80% chance")



def test_a_tie_at_the_top_favours_no_category():
    assert bulletin._favoured({"below": 16.7, "near": 41.7, "above": 41.7}) == (None, 41.7, ["near", "above"])
    assert bulletin._favoured({"below": 20.0, "near": 39.6, "above": 40.4})[0] == "above"
    assert bulletin._favoured({"below": 39.4, "near": 21.2, "above": 39.4}) == (None, 39.4, None)  # under the line
    r = {"season_label": "Belg (FMAM)", "year": 2027, "driver": "enso", "phase_probs": {"el_nino": 100, "neutral": 0, "la_nina": 0},
         "partial": False, "covered": "FMAM", "favoured": None, "favoured_pct": 42, "favoured_tie": ["near", "above"],
         "skill": {"rpss": 0.1}, "minor": False}
    assert ("past seasons with those odds give near and above normal rain in Somali the same chance (42% each), "
            "so no single category is favoured") in bulletin._outlook_message(r, "Somali")


@pytest.fixture(scope="module")
def eth():
    try:
        return bulletin.bulletin("ET")
    except Exception as exc:  # pragma: no cover
        pytest.skip(f"data not available: {exc}")


def test_bulletin_ethiopia(eth):
    assert eth["name"] == "Ethiopia" and eth["headline"]
    assert len(eth["messages"]) >= 3
    assert eth["season"]["stats"] is not None
    assert eth["drought"]["month"] and eth["drought"]["spi3"] is not None
    assert eth["regions"][0]["pcode"] == "ET" and len(eth["regions"]) == 15
    for r in eth["outlook"]:
        assert abs(sum(r["probs"].values()) - 100) < 1.5


def test_bulletin_region_and_unknown(eth):
    b = bulletin.bulletin("ETH.006")  # Benishangul-Gumuz
    assert b["name"] == "Benishangul-Gumuz"
    assert b["drought"]["pct_in_drought"] is not None
    with pytest.raises(bulletin.BulletinUnavailable):
        bulletin.bulletin("nowhere")


def test_spell_message():
    sp_ = {"spell_pct": 18, "started_pct": 99, "normal_spell_pct": 6, "spell_pct_by_enso": {"El Niño": 16},
           "complete": True, "spell_now_pct": 0}
    assert bulletin._spell_message(sp_, {"enso": "El Niño"}) == (
        "Dry spells (two or more dekads under half their normal rain) hit 18% of the area where the rains started, "
        "against 6% usually (16% in El Niño seasons)."
    )
    sp_.update(complete=False, spell_now_pct=5)
    assert bulletin._spell_message(sp_, {"enso": "Neutral"}).endswith("against 6% usually by now. 5% is in one now.")
    assert bulletin._spell_message({**sp_, "spell_pct": None}, {}) is None


def test_outlook_rows_follow_the_better_ocean(monkeypatch):
    # A run reaching the Bega: the Bega follows the IOD (its better record),
    # the Belg and Kiremt stay with ENSO, for Ethiopia and for a region.
    from app.services.ocean import nmme_outlook
    from app.services.rainfall import outlook

    real = nmme_outlook.load_outlook()
    if not real:
        pytest.skip("no NMME outlook")
    bega = {"season": "ond", "label": "Bega", "months_label": "OND", "year": 2027, "covered": "OND", "partial": False,
            "nino34": 1.0, "dmi": 0.7, "probs": {"la_nina": 0, "neutral": 30, "el_nino": 70},
            "iod_probs": {"negative": 2, "neutral": 28, "positive": 70}}
    fake = {**real, "ethiopia_seasons": [s for s in real["ethiopia_seasons"] if s["season"] != "ond"] + [bega]}
    monkeypatch.setattr(nmme_outlook, "load_outlook", lambda: fake)
    monkeypatch.setattr(bulletin, "_summary_cache", {})
    monkeypatch.setattr(bulletin, "_outlook_cache", {})
    assert outlook.season_driver("ond") == "iod" and outlook.season_driver("kiremt") == "enso"
    for pcode in ("ET", "ETH.005"):
        b = bulletin.bulletin(pcode)
        rows = {r["season"]: r for r in b["outlook"]}
        assert rows["ond"]["driver"] == "iod" and rows["ond"]["phase_probs"] == {"positive": 70, "neutral": 28, "negative": 2}
        assert all(r["driver"] == "enso" for s, r in rows.items() if s != "ond")
        p = rows["ond"]["probs"]
        assert abs(p["below"] + p["near"] + p["above"] - 100) < 0.5
        msg = next(m for m in b["messages"] if m.startswith("Bega 2027"))
        assert "positive IOD a 70% chance" in msg and "IOD-based" in msg
        assert any("Dipole Mode Index" in s for s in b["sources"])
    # Ethiopia's Bega odds are the IOD outlook's, weighted by NMME's IOD odds.
    cond = {k: v["ethiopia"] for k, v in outlook.build("ond", "iod")["conditional"].items()}
    w = bega["iod_probs"]
    want = round(sum(w[k] / 100 * cond[k]["above"] for k in w), 1)
    eth = {r["season"]: r for r in bulletin.bulletin("ET")["outlook"]}
    assert abs(eth["ond"]["probs"]["above"] - want) < 0.2


def test_end_odds_name_both_categories_on_a_tie():
    from app.services.rainfall.bulletin import end_odds
    assert end_odds({"below": 20.0, "near": 40.0, "above": 40.0}) == "a 40% chance each of ending near or above normal"
    assert end_odds({"below": 10.0, "near": 30.0, "above": 60.0}) == "a 60% chance of ending above normal"


def test_ethiopia_outlook_says_which_national_number_it_gives():
    b = bulletin.bulletin("ET")
    for r in b["outlook"]:
        assert r["area_share"] and abs(sum(r["area_share"].values()) - 100) < 0.5
        msg = next(m for m in b["messages"] if m.startswith(f"{r['season_label'].split(' ')[0]} {r['year']}"))
        assert "average rainfall; locally, about" in msg
    # A region's odds are already its own average rainfall's: no second number.
    assert all(r["area_share"] is None for r in bulletin.bulletin("ETH.005")["outlook"])


def test_chances_read_as_said():
    from app.services.rainfall.bulletin import a_or_an, chance_text, end_odds
    assert [chance_text(v) for v in (99.6, 100.0, 48.0, 0.4)] == ["over 99%", "over 99%", "48%", "under 1%"]
    assert [a_or_an(chance_text(v)) for v in (86, 8, 11, 18, 100, 48, 1.4, 0.2)] == ["an", "an", "an", "an", "an", "a", "a", "an"]
    assert end_odds({"below": 4.0, "near": 10.0, "above": 86.0}) == "an 86% chance of ending above normal"
    assert end_odds({"below": 0.0, "near": 0.2, "above": 99.8}) == "an over 99% chance of ending above normal"


def test_the_bulletin_names_the_official_index_and_what_nmme_chances_are():
    b = bulletin.bulletin("ET")
    if b["outlook"]:
        assert bulletin.THRESHOLD_NOTE in b["messages"]
        assert not any("a 100% chance" in m or "an 100%" in m for m in b["messages"])
    e = b["enso"]
    if e and e.get("roni") and e.get("oni") and e["phase"]:
        msg = next(m for m in b["messages"] if "official index" in m)
        assert "RONI" in msg and "traditional ONI" in msg
