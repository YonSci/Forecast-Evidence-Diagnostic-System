import numpy as np
import pytest

from app.services.rainfall import season_end as se
from app.services.rainfall.outlook import PRIOR_YEARS


def test_year_weights():
    w = se.year_weights(["El Niño", "Neutral", "El Niño", "La Niña"], "El Niño", prior=2.0)
    assert np.isclose(w.sum(), 1.0)
    assert w[0] == w[2] > w[1] == w[3]
    # No same-phase season (or no phase): all equal.
    assert np.allclose(se.year_weights(["Neutral", "La Niña"], "El Niño"), 0.5)
    assert np.allclose(se.year_weights(["Neutral", "La Niña"], None), 0.5)
    # A huge prior: close to all equal.
    assert np.allclose(se.year_weights(["El Niño", "Neutral"], "El Niño", prior=1e9), 0.5)


def test_weighted_quantiles():
    x = np.array([1.0, 2.0, 3.0, 4.0, np.nan])
    q = se.weighted_quantiles(x, np.array([0.1, 0.1, 0.1, 0.6, 0.1]), qs=(0.1, 0.5, 0.9))
    assert list(q) == [1.0, 4.0, 4.0]
    g = se.weighted_quantiles(np.arange(12.0).reshape(4, 3), np.full(4, 0.25), qs=(0.5,))
    assert g.shape == (1, 3) and list(g[0]) == [3.0, 4.0, 5.0]


def test_category_probs_are_shrunk():
    total = np.array([10.0, 20.0, 30.0, 40.0])
    p = se.category_probs(total, np.full(4, 0.25), np.array(15.0), np.array(35.0))
    n = 4
    expect = (np.array([0.25, 0.5, 0.25]) * n + PRIOR_YEARS / 3) / (n + PRIOR_YEARS)
    assert np.allclose(p, expect) and np.isclose(p.sum(), 1.0)
    p = se.category_probs(np.full(40, 50.0), np.full(40, 1 / 40), np.array(15.0), np.array(35.0))
    assert 0.9 < p[2] < 1.0 and p[0] > 0  # never 0 or 100%


def test_outlook_from_synthetic_seasons():
    # 10 past seasons of 4 dekads, 10 mm per dekad each, then one at 2 dekads with 40 mm so far.
    cum = np.cumsum(np.full((11, 4), 10.0), axis=1)
    cum[10, :2] = [20.0, 40.0]
    cum[10, 2:] = np.nan
    o = se.outlook_at(cum, np.arange(10), [None] * 11, cum[10, 1], 2, None, np.array(35.0), np.array(45.0))
    assert np.isclose(o["q"][1], 60.0)  # 40 so far + 20 still to come in every past season
    assert o["probs"][2] > 0.8  # above the upper tercile (45 mm)
    assert list(o["fan"][1]) == [40.0, 50.0, 60.0]


@pytest.fixture(scope="module")
def bega_2026():
    from app.services.rainfall import season_progress as sp

    try:
        season, year = sp.current()
        o = sp.overview(season, year)
    except Exception as exc:  # pragma: no cover
        pytest.skip(f"dekad data not available: {exc}")
    if o["end"] is None:
        pytest.skip("the latest season is complete")
    return o


def test_overview_end(bega_2026):
    e = bega_2026["end"]
    assert e["n_past"] >= 40 and 0 <= e["skill_area_pct"] <= 100
    assert len(e["areas"]) == 1 + len(bega_2026["regions"])
    a = e["areas"][0]
    assert abs(sum(a["probs"].values()) - 100) <= 1
    assert a["p10_pct"] <= a["median_pct"] <= a["p90_pct"]
    # The median end can't be below the rain already fallen.
    assert a["median_pct"] >= bega_2026["ethiopia"]["stats"]["mm"] / bega_2026["ethiopia"]["stats"]["season_normal_mm"] * 100 - 1


def test_series_fan(bega_2026):
    from app.services.rainfall import season_progress as sp

    s = sp.series(bega_2026["season"], bega_2026["year"])
    f = s["end"]
    assert f["from"] == s["reached"] - 1
    assert len(f["p50"]) == s["n_dekads"] - s["reached"] + 1
    assert f["p50"][0] == s["this_year"][-1]  # the fan starts at the latest total
    assert all(a <= b <= c for a, b, c in zip(f["p10"], f["p50"], f["p90"]))


def test_a_tie_at_the_top_is_no_favoured_category():
    cells = [(0.1, 0.45, 0.45), (0.45, 0.35, 0.2), (0.2, 0.35, 0.45)]  # a tie; below; above
    v = se._favoured(np.array(cells).T)  # categories x cells
    assert np.isnan(v[0]) and v[1] == pytest.approx(-45) and v[2] == pytest.approx(45)
    assert se._fav_key(np.array([0.1, 0.45, 0.45])) is None
    assert se._fav_key(np.array([0.1, 0.5, 0.4])) == "near"


def test_a_tie_on_the_whole_percents_shown_is_no_favoured_category():
    # 45.04% and 44.96% are both published as 45%: the page shows a tie, so no call.
    p = np.array([0.1, 0.4504, 0.4496])
    assert se._fav_key(p) is None
    assert np.isnan(se._favoured(p[:, None])[0])
    # 39.6% is published as 40%, which reaches the threshold.
    assert se._fav_key(np.array([0.396, 0.304, 0.3])) == "below"


def test_stages_split_the_season_in_thirds():
    assert se.stage_dekads(12) == {"early": (1, 4), "middle": (5, 8), "late": (9, 11)}
    assert se.stage_dekads(9) == {"early": (1, 3), "middle": (4, 6), "late": (7, 8)}
    assert se.stage_of(5, 12) == "middle" and se.stage_of(8, 9) == "late"
    assert se.stage_of(12, 12) is None  # the season is over


def test_reliability_record_pools_every_chance_left_out():
    r = se.reliability_record("ond")
    assert [s["key"] for s in r["stages"]] == list(se.STAGES)
    assert r["n_seasons"] >= 40 and r["first_year"] == 1981
    for s in r["stages"]:
        dekads = s["to_dekad"] - s["from_dekad"] + 1
        # Each chance of each category, area, dekad and season lands in one bin.
        assert sum(b["n"] for b in s["bins"]) == 3 * r["areas"] * r["n_seasons"] * dekads
        assert [b["lo"] for b in s["bins"]] == [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
        f = s["favoured"]
        assert f["lo"] == 40 and f["n"] == sum(b["n"] for b in s["bins"][4:])
    # More rain in, surer chances.
    means = [s["favoured"]["mean_pct"] for s in r["stages"]]
    assert means == sorted(means)
    assert se.reliability_record("ond") is r  # cached
