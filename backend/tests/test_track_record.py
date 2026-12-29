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
    assert all(b["seasons"] <= 12 for b in rel)


def test_reliability_ranges_resample_seasons():
    # 30 seasons of 10 areas each: in each, a 0.5 chance for one category,
    # and the whole season either hits (in 15 of them) or misses together.
    rows = []
    for y in range(1990, 2020):
        for _ in range(10):
            rows.append({"year": y, "obs": 1 if y % 2 else -1, "knowing": np.array([0.25, 0.25, 0.5])})
    b = {x["lo"]: x for x in tr.reliability(rows, "knowing")}[50]
    assert b["n"] == 300 and b["seasons"] == 30 and b["observed_pct"] == 50
    # 300 independent tries would give about +-5 points; 30 seasons about +-15.
    assert b["observed_hi90"] - b["observed_lo90"] >= 22
    assert b["observed_lo90"] <= 50 <= b["observed_hi90"]
    # All misses in a few seasons still get a range above zero.
    few = [{"year": y, "obs": -1, "knowing": np.array([0.2, 0.2, 0.6])} for y in range(2000, 2008)]
    top = {x["lo"]: x for x in tr.reliability(few, "knowing")}[60]
    assert top["observed_pct"] == 0 and top["observed_lo90"] == 0 and top["observed_hi90"] >= 20
    assert {x["lo"]: x for x in tr.reliability(few[:4], "knowing")}[60]["observed_hi90"] is None  # under 5 seasons
    fav = tr.reliability(rows, "knowing", (tr.LIKELY_MIN - 1e-9, 1.01))[0]
    assert fav["n"] == 300 and fav["mean_pct"] == 50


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


def test_nmme_record_uses_the_run_out_on_the_issue_date():
    try:
        d = tr.nmme_record("ond", "ET")
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")
    assert d["run_month"] == "Aug" and d["issue"]["issued"] == "1 Sep" and d["driver"] == outlook.season_driver("ond")
    assert d["first_year"] >= 2018 and len(d["areas"]) == 15 and d["areas"][0]["pcode"] == "ET"
    for r in d["rows"]:
        assert r["run"] == f"{r['year']}-08"
        assert abs(sum(r["iod_odds"].values()) - 100) <= 2 and abs(sum(r["enso_odds"].values()) - 100) <= 2
        for v in tr.NMME_VERSIONS:
            assert abs(sum(r[v].values()) - 100) <= 2
        assert r["obs"] in (-1, 0, 1) and r["iod"] in ("Positive", "Neutral", "Negative")
    s = d["summary"]
    assert s["iod_nmme"]["n"] == s["enso_nmme"]["n"] == s["enso_before"]["n"] == len(d["rows"])
    # The same seasons scored by the main record, knowing the phase.
    full = {r["year"]: r for r in tr.area("ond", "ET")["rows"]}
    assert all(r["enso_knowing"] == full[r["year"]]["knowing"] for r in d["rows"])
    # The whole record is scored too, for scale.
    assert d["full"]["iod_knowing"]["n"] > 40 and d["full"]["first_year"] == 1981 and d["full"]["enso_before"]["n"] > 40
    with pytest.raises(tr.TrackUnavailable):
        tr.nmme_record("ond", "ETH.999")


def test_nmme_record_mixes_the_odds():
    """P(category) = sum over phases of NMME's chance x P(category | phase),
    with the season itself left out of P(category | phase)."""
    phases = ["Positive"] * 5 + ["Negative"] * 5 + ["Neutral"] * 5
    cats = [1, 1, 1, 1, 0, -1, -1, -1, -1, 0, 0, 0, 0, 1, -1]
    c = tr._cond_loo_by(phases, cats, 0, ("Positive", "Neutral", "Negative"))
    assert np.allclose(c["Positive"], outlook._cond(np.array([0.0, 1.0, 3.0]), np.array(4.0)))
    assert np.allclose(c["Negative"], outlook._cond(np.array([4.0, 1.0, 0.0]), np.array(5.0)))
    p = tr._mix({"positive": 0.5, "neutral": 0.5, "negative": 0.0}, c, tr._KEYS["iod"])
    assert np.allclose(p, 0.5 * c["Positive"] + 0.5 * c["Neutral"])
    rows = [{"obs": 1, "x": np.array([0.1, 0.2, 0.7])}] * 5
    s = tr._summ(rows, "x")
    assert s["n"] == 5 and s["calls"] == 5 and s["hits"] == 5 and s["rpss"] > 0.5
    assert tr._summ(rows[:4], "x") is None


def test_reliability_knowing_the_iod_phase():
    try:
        o = tr.overview("ond")
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")
    assert o["driver"] == outlook.season_driver("ond")
    ri = o["reliability_iod"]
    assert ri["first_year"] == 1982  # the DMI record starts there
    b = tr._build("ond")
    n_rows = sum(len(a["iod_rows"]) for a in b["areas"])
    assert sum(x["n"] for x in ri["knowing"]) == 3 * n_rows  # every category of every row, once
    assert ri["favoured"]["lo"] == 40 and ri["favoured"]["n"] > 0
    # Each row is the leave-one-out chance for the phase the season had.
    a = b["areas"][0]
    r = a["iod_rows"][0]
    from app.services.rainfall import enso_rain
    classes = enso_rain.season_classes("ond")
    iph = [(classes.get(y) or {}).get("iod") for y in a["years"]]
    t = a["years"].index(r["year"])
    assert np.allclose(r["iod_knowing"], tr._cond_loo_by(iph, a["cats"], t, enso_rain.IOD_PHASES)[r["iod"]])


def test_favoured_needs_a_single_top_at_the_line():
    assert tr.favoured(np.array([0.2, 0.3, 0.5])) == 1
    assert tr.favoured(np.array([0.45, 0.3, 0.25])) == -1
    assert tr.favoured(np.array([0.35, 0.33, 0.32])) is None  # under 40 %
    assert tr.favoured(np.array([0.2, 0.4, 0.4])) is None  # a tie for the top


def test_live_favoured_follows_the_shown_rule():
    # The pages call a category favoured when its chance rounds to 40 % or more.
    assert tr.live_favoured({"below": 33.3, "near": 27.1, "above": 39.6}) == (1, False)
    assert tr.live_favoured({"below": 33.3, "near": 27.3, "above": 39.4}) == (None, False)
    assert tr.live_favoured({"below": 16.7, "near": 41.7, "above": 41.7}) == (None, True)
    assert tr.live_favoured({"below": 33.3, "near": 33.3, "above": 33.3}) == (None, False)  # a tie under the line
    assert tr.live_favoured(None) == (None, False)


def test_call_record_verdicts():
    few = tr._call_record([(1, 1)] * 2 + [(1, 0)] * 2)
    assert few["calls"] == 4 and few["hits"] == 2 and few["verdict"] == "few" and few["lo90"] is None
    assert tr._call_record([])["pct"] is None
    less = tr._call_record([(1, 1)] + [(1, -1)] * 20)
    assert less["verdict"] == "less" and less["hi90"] < 34
    more = tr._call_record([(0, 0)] * 15 + [(0, 1)] * 5)
    assert more["verdict"] == "more" and more["lo90"] > 33
    assert tr._call_record([(1, 1)] * 4 + [(1, 0)] * 6)["verdict"] == "chance"


def test_favoured_calls_by_area(kiremt):
    fc = tr.favoured_calls("kiremt", "enso")
    assert fc["version"] == "beforehand" and fc["first_year"] == 1981
    b = tr._build("kiremt")
    assert set(fc["areas"]) == {a["pcode"] for a in b["areas"]}
    for a in b["areas"]:
        rec = fc["areas"][a["pcode"]]
        # The categories split all the calls; each season is at most one call.
        assert sum(rec[k]["calls"] for k in ("below", "near", "above")) == rec["all"]["calls"] <= len(a["rows"])
        assert sum(rec[k]["hits"] for k in ("below", "near", "above")) == rec["all"]["hits"]
    a = b["areas"][0]
    calls = [(f, r["obs"]) for r in a["rows"] if (f := tr.favoured(r["beforehand"])) is not None]
    assert fc["areas"][a["pcode"]]["all"]["calls"] == len(calls)


def test_favoured_calls_for_the_iod():
    try:
        fc = tr.favoured_calls("ond", "iod")
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")
    assert fc["version"] == "iod_knowing" and fc["first_year"] == 1982


def test_track_record_calls_skip_ties():
    assert tr._favoured(np.array([0.417, 0.417, 0.166])) is None
    assert tr._favoured(np.array([0.5, 0.25, 0.25])) == -1
    assert tr.favoured is tr._favoured  # one rule for the hit rates and the past calls
