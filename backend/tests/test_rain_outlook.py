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
