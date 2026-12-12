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
        "season_label": "Belg (FMAM)", "year": 2027, "enso_probs": {"el_nino": 100, "neutral": 0, "la_nina": 0},
        "partial": False, "covered": "FMAM", "favoured": "below", "favoured_pct": 50, "skill": {"rpss": 0.01}, "minor": False,
    }
    text = bulletin._outlook_message(r, "Afar")
    assert text.startswith("Belg 2027: NMME gives El Niño a 100% chance; past seasons with those odds favour below normal rain in Afar (50%)")
    assert "weak signal" in text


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
