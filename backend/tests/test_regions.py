import numpy as np

from app.services.rainfall import regions as rg


def test_weights_cover_ethiopia_once():
    reg = rg._regions()
    W = reg["W"]
    names = [r["name"] for r in reg["regions"]]
    assert len(names) == 14 and "Sidama" in names and "Contested" not in names
    assert reg["excluded"] and reg["excluded"][0]["name"] == "Contested"
    # Regions do not overlap: summed shares per cell never exceed one cell.
    coslat = np.cos(np.deg2rad(3.125 + 0.25 * np.arange(W.shape[1])))[:, None]
    assert (W / coslat).sum(axis=0).max() <= 1.005  # shares are stored to 3 decimals
    small = {r["name"] for r in reg["regions"] if r["cell_equivalents"] < rg.SMALL_CELLS}
    assert small == {"Harari", "Addis Ababa", "Dire Dawa"}


def test_means_weighting():
    W = np.zeros((2, 2, 2))
    W[0, 0, 0], W[0, 0, 1] = 1.0, 3.0
    W[1, 1, :] = 1.0
    f = np.array([[1.0, 5.0], [np.nan, 2.0]])
    m, cover = rg._means(f, W)
    assert m[0] == 4.0 and m[1] == 2.0 and cover[0] == 1.0 and cover[1] == 0.5


def test_summary_kiremt_signal():
    s = rg.summary("kiremt")
    by = {r["name"]: r for r in s["regions"]}
    tig = by["Tigray"]["season"]
    # El Niño Kiremts are dry in the north, La Niña ones wet.
    assert tig["anom_pct"]["el_nino"] < -5 < 5 < tig["anom_pct"]["la_nina"]
    assert tig["by_phase"]["el_nino"]["below"] >= 6 and tig["skill"]["rpss"] > 0.05
    # Somali is mostly dry in Kiremt (a third of it rainy on CHIRPS v3.0), Amhara rainy throughout.
    assert by["Somali"]["season"]["rainy_share_pct"] < 50 < 95 < by["Amhara"]["season"]["rainy_share_pct"]
    for r in s["regions"]:
        se = r["season"]
        assert se["minor"] == (se["rainy_share_pct"] is None or se["rainy_share_pct"] < rg.MINOR_SEASON_SHARE * 100)
        for ph in se["by_phase"].values():
            assert abs(ph["p_below"] + ph["p_near"] + ph["p_above"] - 100) < 0.5
        if se["outlook"]:
            assert abs(sum(se["outlook"].values()) - 100) < 1
        assert r["drought"]["month"] == s["drought_month"]


def test_region_partly_in_season_and_detail():
    s = rg.summary("ond")
    addis = next(r for r in s["regions"] if r["name"] == "Addis Ababa")
    # Bega is Addis Ababa's dry season: under half of it has 50 mm in a normal OND.
    assert addis["season"]["rainy_share_pct"] < 50 and addis["season"]["normal_mm"] is not None
    d = rg.detail("ETH.003", "kiremt")
    assert d["name"] == "Amhara" and d["years"][0]["year"] == 1981
    assert len(d["spi3"]["months"]) == len(d["spi3"]["values"])
    assert all(y["enso"] in ("El Niño", "La Niña", "Neutral", None) for y in d["years"])


def test_endpoints():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    r = c.get("/api/rainfall/regions", params={"season": "belg"})
    assert r.status_code == 200 and len(r.json()["regions"]) == 14
    assert c.get("/api/rainfall/regions/ETH.014", params={"season": "belg"}).json()["name"] == "Sidama"
    assert c.get("/api/rainfall/regions/ETH.015").status_code == 404  # the contested area
    assert c.get("/api/rainfall/regions/XYZ").status_code == 404
    assert c.get("/api/rainfall/regions", params={"season": "jjas"}).status_code == 422


def test_hit_rate_counts_el_nino_and_la_nina_seasons_only():
    """Tigray's 30 neutral Kiremts split 10/10/10, which leave-one-out can
    never 'hit'; counting them gave 30 %, below chance, for a method that
    called every El Niño Kiremt there right."""
    tig = next(r for r in rg.summary("kiremt")["regions"] if r["name"] == "Tigray")
    sk = tig["season"]["skill"]
    bp = tig["season"]["by_phase"]
    assert sk["hit_n"] == bp["el_nino"]["n"] + bp["la_nina"]["n"] < sk["n"]
    assert sk["hit_pct"] >= 70


def test_outlook_hit_rate_is_over_enso_seasons():
    from app.services.rainfall import outlook

    eth = outlook.build("kiremt")["skill"]["ethiopia"]
    assert eth["hit_n"] < eth["n"] and eth["hit_pct"] > 50  # chance: 33%


def test_a_tie_for_the_favoured_category_is_split():
    import numpy as np

    from app.services.rainfall import outlook

    p = np.array([0.2, 0.4, 0.4])
    assert outlook._hit(p, np.array(1.0)) == outlook._hit(p, np.array(0.0)) == 0.5
    assert outlook._hit(p, np.array(-1.0)) == 0
    assert outlook._hit(np.array([0.5, 0.3, 0.2]), np.array(-1.0)) == 1
    assert abs(outlook._hit(np.full(3, 1 / 3), np.array(0.0)) - 1 / 3) < 1e-12
    # Per cell, with a missing observation scoring nothing.
    grid = np.array([[0.4, 0.2], [0.4, 0.3], [0.2, 0.5]])
    assert list(outlook._hit(grid, np.array([0.0, np.nan]))) == [0.5, 0.0]


def test_ocean_leader():
    assert rg._leader({"enso": 0.20, "iod": -0.05}) == "enso"
    assert rg._leader({"enso": 0.01, "iod": 0.07}) == "iod"
    assert rg._leader({"enso": 0.08, "iod": 0.09}) == "close"
    assert rg._leader({"enso": 0.04, "iod": -0.2}) == "neither"  # under 5%: no demonstrated skill


def test_ocean_record_finds_the_ocean_that_matters():
    # Rain that follows the IOD and ignores ENSO: the IOD leads, in both halves.
    rng = np.random.default_rng(1)
    n = 44
    iod = list(rng.choice(["Positive", "Neutral", "Negative"], n))
    ens = list(rng.choice(["El Niño", "Neutral", "La Niña"], n))
    cats = [{"Positive": 1, "Negative": -1}.get(i, int(rng.integers(-1, 2))) for i in iod]
    o = rg._ocean_record(cats, ens, iod)
    assert o["leader"] == "iod" and o["iod"] > 0.3 > o["enso"]
    assert o["first_half"] == o["second_half"] == "iod" and o["n"] == n
    assert rg._ocean_record(cats[:10], ens[:10], iod[:10]) is None  # too few seasons


def test_summary_oceans_shown_not_used():
    s = rg.summary("kiremt")
    recs = [r["season"]["oceans"] for r in s["regions"] if r["season"]["oceans"]]
    assert recs and all(o["leader"] in ("enso", "iod", "close", "neither") for o in recs)
    # Kiremt: ENSO leads wherever either ocean has shown skill.
    assert all(o["leader"] in ("enso", "neither", "close") for o in recs)
    st = s["ocean_stability"]
    assert st["n"] == len(recs) and 0 <= st["agree"] <= st["n"]
    # Each region's outlook still follows the national choice.
    assert {r["season"]["driven"]["driver"] for r in s["regions"]} == {s["driver"]}


def test_iod_record_by_region():
    s = rg.summary("ond")
    for r in s["regions"]:
        io_ = r["season"]["iod"]
        assert set(io_["anom_pct"]) == set(io_["by_phase"]) == {"positive", "neutral", "negative"}
        for p in io_["by_phase"].values():
            assert p["below"] + p["near"] + p["above"] == p["n"]
    # The known Bega signal: Somali wet with a positive IOD, dry with a negative one.
    som = next(r for r in s["regions"] if r["name"] == "Somali")["season"]["iod"]
    assert som["anom_pct"]["positive"] > 50 and som["anom_pct"]["negative"] < -20
    d = rg.detail("ETH.005", "ond")
    assert all(y["iod"] is None for y in d["years"] if y["year"] < 1982)
    assert {y["iod"] for y in d["years"] if y["year"] >= 1982} <= {"Positive", "Neutral", "Negative", None}
    y23 = next(y for y in d["years"] if y["year"] == 2023)
    assert y23["iod"] == "Positive" and y23["dmi"] > 0.4


def test_regions_show_past_calls_beside_the_live_outlook():
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.rainfall import track_record as tr

    d = TestClient(app).get("/api/rainfall/regions", params={"season": "belg"}).json()
    b = d["calls_basis"]
    assert b == {"version": "beforehand", "first_year": 1981, "min_calls": tr.CALL_MIN}
    fc = tr.favoured_calls("belg", d["driver"])
    for r in d["regions"]:
        dv = r["season"]["driven"]
        assert (dv["favoured"], dv["favoured_tie"]) == tr.live_favoured(dv["outlook"])
        rec = fc["areas"][r["pcode"]]
        assert dv["calls"]["all"] == rec["all"]
        if dv["favoured"] is None:
            assert dv["calls"]["now"] is None
        else:
            assert dv["calls"]["now"] == rec[("below", "near", "above")[dv["favoured"] + 1]]
