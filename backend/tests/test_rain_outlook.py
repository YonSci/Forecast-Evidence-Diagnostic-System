import numpy as np

from app.services.rainfall import outlook as ro


def _arr(g):
    return np.array([[np.nan if v is None else v for v in row] for row in g], dtype=float)


def test_cond_shrinks_towards_a_third():
    counts = np.array([6.0, 0.0, 0.0])
    p = ro._cond(counts, np.array(6.0))
    assert abs(p.sum() - 1) < 1e-9
    assert 0.5 < p[0] < 1 and p[1] == p[2] > 0  # pulled from 100 % / 0 % towards 1/3
    assert np.allclose(ro._cond(np.zeros(3), np.array(0.0)), 1 / 3)


def test_rps_perfect_and_climatology():
    obs = np.array([-1.0, 0.0, 1.0])
    perfect = np.stack([obs == -1, obs == 0, obs == 1]).astype(float)
    assert np.allclose(ro._rps(perfect, obs), 0)
    clim = np.full((3, 3), 1 / 3)
    # RPS of 1/3 each: 5/9 for an outer category, 2/9 for the middle
    assert np.allclose(ro._rps(clim, obs), [5 / 9, 2 / 9, 5 / 9])


def test_build_kiremt():
    o = ro.build("kiremt")
    shape = (len(o["lats"]), len(o["lons"]))
    for key, c in o["conditional"].items():
        below, near, above = (_arr(c[f"p_{k}"]) for k in ("below", "near", "above"))
        assert below.shape == shape
        tot = (below + near + above)[np.isfinite(below)]
        assert np.all(np.abs(tot - 100) <= 2)  # each rounded to whole %
        assert abs(sum(c["ethiopia"].values()) - 100) < 0.5
        assert c["n"] == len(c["years"]) > 3
    # The known Kiremt signal, and that ENSO has skill for Kiremt.
    en, ln = o["conditional"]["el_nino"]["ethiopia"], o["conditional"]["la_nina"]["ethiopia"]
    assert en["below"] > 45 > en["above"] and ln["above"] > ln["below"]
    assert o["skill"]["ethiopia"]["rpss"] > 0.1
    assert 0 <= o["skill"]["area_positive_pct"] <= 100
    rpss = _arr(o["skill"]["rpss"])
    assert rpss.shape == shape and np.nanmax(rpss) <= 1


def test_endpoint_and_summary():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    full = c.get("/api/rainfall/outlook", params={"season": "belg"})
    assert full.status_code == 200
    d = full.json()
    assert {"conditional", "skill", "nmme", "lats", "bounds"} <= d.keys()
    assert "p_below" in d["conditional"]["el_nino"] and "rpss" in d["skill"]
    s = c.get("/api/rainfall/outlook", params={"season": "belg", "summary": True}).json()
    assert "lats" not in s and "p_below" not in s["conditional"]["el_nino"] and "rpss" not in s["skill"]
    assert s["conditional"]["el_nino"]["ethiopia"] == d["conditional"]["el_nino"]["ethiopia"]
    if s["nmme"]:
        assert s["nmme"]["el_nino"] + s["nmme"]["neutral"] + s["nmme"]["la_nina"] in (99, 100, 101)
    assert c.get("/api/rainfall/outlook", params={"season": "xyz"}).status_code == 422


def test_build_iod_bega():
    o = ro.build("ond", "iod")
    assert o["driver"] == "iod" and set(o["conditional"]) == {"positive", "neutral", "negative"}
    # Seasons before 1982 have no DMI, so they are not counted.
    assert o["skill"]["years"] == sum(c["n"] for c in o["conditional"].values())
    assert all(y >= 1982 for c in o["conditional"].values() for y in c["years"])
    # The known Bega signal: positive IOD wet, negative IOD dry.
    pos, neg = o["conditional"]["positive"]["ethiopia"], o["conditional"]["negative"]["ethiopia"]
    assert pos["above"] > 45 > pos["below"] and neg["below"] > neg["above"]
    assert "DMI" in o["method"]


def test_iod_endpoint_and_joint():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    s = c.get("/api/rainfall/outlook", params={"season": "ond", "driver": "iod", "summary": True}).json()
    assert set(s["conditional"]) == {"positive", "neutral", "negative"}
    if s["nmme"]:
        assert s["nmme"]["positive"] + s["nmme"]["neutral"] + s["nmme"]["negative"] in (99, 100, 101)
    assert c.get("/api/rainfall/outlook", params={"driver": "pdo"}).status_code == 422

    j = c.get("/api/rainfall/enso-iod", params={"season": "ond"}).json()
    rows = {(r["enso"], r["iod"]): r for r in j["rows"]}
    assert len(rows) == 16
    total = rows[("any", "any")]["n"]
    assert total == sum(rows[(e, "any")]["n"] for e in ("El Niño", "Neutral", "La Niña"))
    assert total == sum(rows[("any", i)]["n"] for i in ("Positive", "Neutral", "Negative"))
    for e in ("El Niño", "Neutral", "La Niña"):
        assert rows[(e, "any")]["n"] == sum(rows[(e, i)]["n"] for i in ("Positive", "Neutral", "Negative"))
    r = rows[("El Niño", "Positive")]
    if r["n"]:
        assert r["below"] + r["near"] + r["above"] == r["n"]


def test_compare_drivers_real_data():
    # Kiremt follows ENSO and the Bega the IOD; for the Belg neither ocean has
    # beaten climatology, and no way of combining them beats the better one.
    picks = {}
    for season in ("belg", "kiremt", "ond"):
        r = ro.compare_drivers(season)
        by = {m["key"]: m for m in r["methods"]}
        assert set(by) == set(ro.COMPARE_METHODS)
        assert r["first_year"] >= 1982 and r["years"] == sum(r["pair_seasons"].values())
        assert all(-1 < m["rpss_map"] < 1 and 0 <= m["area_positive_pct"] <= 100 for m in r["methods"])
        assert r["combined_helps"] is False
        picks[season] = r["best"]
    assert picks == {"belg": None, "kiremt": "enso", "ond": "iod"}


def test_compare_drivers_finds_a_joint_signal(monkeypatch):
    # Synthetic rain that is wet only when El Niño and a positive IOD come
    # together: neither ocean alone explains it, the pairs do.
    rng = np.random.default_rng(0)
    T, ny, nx = 60, 3, 4
    ens = rng.choice(["El Niño", "Neutral", "La Niña"], T)
    iod = rng.choice(["Positive", "Neutral", "Negative"], T)
    ens[:10], iod[:10] = "El Niño", "Positive"
    cat = rng.choice([-1.0, 0.0], (T, ny, nx))
    both = (ens == "El Niño") & (iod == "Positive")
    cat[both] = 1.0
    years = np.arange(1960, 1960 + T)
    season = {
        "cat": cat, "done": np.ones(T, bool), "wet": np.ones((ny, nx), bool), "eth_w": np.ones((ny, nx)),
        "eth_tot": np.where(both, 300.0, 100.0) + rng.normal(0, 1, T), "eth_t1": 150.0, "eth_t2": 250.0,
    }
    monkeypatch.setattr(ro, "_data", lambda: {"years": years, "seasons": {"kiremt": season}})
    monkeypatch.setattr(ro, "season_classes", lambda s: {int(y): {"enso": e, "iod": i} for y, e, i in zip(years, ens, iod)})
    r = ro.compare_drivers("kiremt")
    by = {m["key"]: m["rpss_map"] for m in r["methods"]}
    assert by["pairs"] > max(by["enso"], by["iod"]) + ro.COMBINE_MARGIN
    assert r["combined_helps"] is True and r["best_combination"] == "pairs"


def test_drivers_endpoint():
    from fastapi.testclient import TestClient

    from app.main import app

    j = TestClient(app).get("/api/rainfall/outlook/drivers").json()
    assert [s["season"] for s in j["seasons"]] == ["belg", "kiremt", "ond"]
    assert {s["season"]: s["best"] for s in j["seasons"]}["kiremt"] == "enso"


def test_national_chance_is_for_the_area_mean_rainfall():
    """Ethiopia's chance comes from its own area-mean series (the one the skill
    is scored on), not from averaging the cell chances, which is kept as the
    expected share of the rainy area."""
    from app.services.rainfall.enso_rain import _data, _tercile

    for season in ("belg", "kiremt", "ond"):
        drv = ro.season_driver(season)
        o = ro.build(season, drv)
        s = _data()["seasons"][season]
        idx, phases = ro._phase_years(season, ro.DRIVERS[drv]["field"])
        cats = [_tercile(float(s["eth_tot"][i]), s["eth_t1"], s["eth_t2"]) for i in idx]
        for phase, key in ro.DRIVERS[drv]["keys"].items():
            c = o["conditional"][key]
            mine = [k for k, q in zip(cats, phases) if q == phase and k is not None]
            want = [(mine.count(k) + 1) / (len(mine) + 3) * 100 for k in ro.CATS]
            assert [c["ethiopia"][k] for k in ro.CAT_KEYS] == [round(v, 1) for v in want]
            assert abs(sum(c["area_share"].values()) - 100) < 0.5
    # Belg after a sure El Niño: the area mean ties near and above normal
    # (2, 5 and 5 of 12 with the shrinkage), though 39.6 % of the area leans wet.
    en = ro.build("belg")["conditional"]["el_nino"]
    if en["n"] == 9:
        assert en["ethiopia"] == {"below": 16.7, "near": 41.7, "above": 41.7}


def test_two_zones_that_cancel_give_a_wet_half_and_a_near_normal_nation(monkeypatch):
    """Two equal zones with opposite anomalies every year: half the area is
    wet and half dry, but the national mean is near normal every year. The
    two Ethiopia numbers must keep saying so."""
    years = np.arange(1991, 2021)
    T = len(years)
    cat = np.empty((T, 1, 2))
    cat[:, 0, 0], cat[:, 0, 1] = 1.0, -1.0
    season = {
        "cat": cat, "done": np.ones(T, bool), "wet": np.ones((1, 2), bool), "eth_w": np.ones((1, 2)),
        "eth_tot": np.full(T, 100.0), "eth_t1": 90.0, "eth_t2": 110.0,
    }
    data = {"years": years, "seasons": {"belg": season}, "lat": np.array([9.0]), "lon": np.array([38.0, 38.25]),
            "last_month": "2020-12"}
    monkeypatch.setattr(ro, "_data", lambda: data)
    monkeypatch.setattr(ro, "season_classes", lambda s: {int(y): {"enso": "El Niño"} for y in years})
    c = ro.build("belg")["conditional"]["el_nino"]
    sure, rare = round(31 / 33 * 100, 1), round(1 / 33 * 100, 1)
    assert c["ethiopia"] == {"below": rare, "near": sure, "above": rare}
    assert c["area_share"]["above"] == c["area_share"]["below"] == round((31 + 1) / 33 / 2 * 100, 1)
    assert c["area_share"]["near"] == rare
