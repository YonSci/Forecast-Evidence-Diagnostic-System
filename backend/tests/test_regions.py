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
    assert by["Somali"]["season"]["minor"] and not by["Amhara"]["season"]["minor"]
    for r in s["regions"]:
        se = r["season"]
        for ph in se["by_phase"].values():
            assert abs(ph["p_below"] + ph["p_near"] + ph["p_above"] - 100) < 0.5
        if se["outlook"]:
            assert abs(sum(se["outlook"].values()) - 100) < 1
        assert r["drought"]["month"] == s["drought_month"]


def test_region_without_a_season_and_detail():
    s = rg.summary("ond")
    addis = next(r for r in s["regions"] if r["name"] == "Addis Ababa")
    assert addis["season"]["normal_mm"] is None and addis["season"]["minor"]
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
