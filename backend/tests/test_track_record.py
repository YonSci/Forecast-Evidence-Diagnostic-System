import numpy as np
import pytest

from app.services.rainfall import outlook
from app.services.rainfall import track_record as tr


def test_issue_info():
    k = tr.issue_info("kiremt", 2015)
    assert k["issued"] == "2015-05-01" and k["oni_centre"] == "2015-03" and k["oni_season"] == "FMA 2015"
    b = tr.issue_info("belg", 2016)
    assert b["issued"] == "2016-01-01" and b["oni_centre"] == "2015-11" and b["oni_season"] == "OND 2015"
    o = tr.issue_info("ond", 2023)
    assert o["issued"] == "2023-09-01" and o["oni_season"] == "JJA 2023"


def test_leave_one_out_and_mixing():
    years = list(range(2000, 2012))
    phases = ["El Niño"] * 6 + ["La Niña"] * 6
    cats = [-1, -1, -1, -1, -1, 0, 1, 1, 1, 1, 1, 0]
    fc = {y: {"el_nino": 1.0, "neutral": 0.0, "la_nina": 0.0} for y in years}
    rows = tr.score_series(years, phases, cats, fc)
    assert len(rows) == 12
    # 2000: the other El Niño seasons are 4 below and 1 near.
    want = outlook._cond(np.array([4.0, 1.0, 0.0]), np.array(5.0))
    assert np.allclose(rows[0]["knowing"], want)
    assert np.allclose(rows[0]["beforehand"], want)  # all the odds on El Niño
    # A La Niña season forecast with all the odds on El Niño uses the El Niño odds.
    assert np.allclose(rows[6]["beforehand"], outlook._cond(np.array([5.0, 1.0, 0.0]), np.array(6.0)))
    s = tr.summarize(rows, "knowing")
    assert s["n"] == 12 and s["rpss"] > 0.2 and s["hits"] == 10 and s["calls"] == 12
    assert s["below_calls"] == 6 and s["below_hits"] == 5
    rel = tr.reliability(rows, "knowing")
    assert sum(b["n"] for b in rel) == 36


@pytest.fixture(scope="module")
def kiremt():
    try:
        return tr.overview("kiremt")
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")


def test_enso_forecasts_are_probabilities():
    fc = tr.enso_forecasts("kiremt")
    assert min(fc) <= 1960 and len(fc) > 60
    for f in fc.values():
        assert abs(f["el_nino"] + f["neutral"] + f["la_nina"] - 1) < 1e-6
        assert 0 <= f["el_nino"] <= 1 and 0 <= f["la_nina"] <= 1
    # A warm, warming spring favours El Niño; a cold, cooling one La Niña.
    warm = max(fc.values(), key=lambda f: f["oni"] + f["trend"])
    cold = min(fc.values(), key=lambda f: f["oni"] + f["trend"])
    assert warm["el_nino"] > 0.5 and cold["la_nina"] > 0.5


def test_knowing_matches_the_outlook_skill(kiremt):
    eth = kiremt["areas"][0]
    assert eth["pcode"] == "ET" and len(kiremt["areas"]) == 15
    skill = outlook.build("kiremt")["skill"]["ethiopia"]
    assert eth["knowing"]["rpss"] == pytest.approx(skill["rpss"], abs=0.011)
    assert eth["knowing"]["n"] == skill["n"]
    # Knowing the phase is the best case for the Kiremt.
    assert eth["knowing"]["rpss"] > eth["beforehand"]["rpss"]
    assert len(kiremt["rpss"]["beforehand"]) == len(kiremt["lats"])


def test_area_detail(kiremt):
    d = tr.area("kiremt", "ETH.002")
    assert d["name"] == "Afar" and len(d["rows"]) == d["summary"]["beforehand"]["n"]
    r = d["rows"][0]
    assert abs(sum(r["beforehand"].values()) - 100) <= 2 and r["obs"] in (-1, 0, 1)
    assert set(r["favoured"]) == {"beforehand", "knowing"}
    with pytest.raises(tr.TrackUnavailable):
        tr.area("kiremt", "ETH.999")
