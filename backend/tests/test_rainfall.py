import numpy as np
import pytest

from app.services.rainfall import enso_rain as r


def test_seasons_ordering_after_a_month():
    assert r._season_after(10) == [("belg", 1), ("kiremt", 1)]
    assert r._season_after(5) == [("kiremt", 0), ("ond", 0)]
    assert r._season_after(1) == [("belg", 0), ("kiremt", 0)]


def test_tercile():
    assert r._tercile(1.0, 2.0, 3.0) == -1 and r._tercile(2.5, 2.0, 3.0) == 0 and r._tercile(4, 2, 3) == 1
    assert r._tercile(float("nan"), 2.0, 3.0) is None


def test_data_loads_and_masks():
    d = r._data()
    assert d["lat"][0] < d["lat"][-1] and d["years"][0] == 1981
    assert 1300 < int(d["mask"].sum()) < 1700  # ~1.1 million km2 at 0.25 deg
    s = d["seasons"]["kiremt"]
    # 1991-2020 terciles split the base years about evenly everywhere
    base = (d["years"] >= 1991) & (d["years"] <= 2020)
    frac_below = np.nanmean(s["cat"][base] == -1, axis=0)[s["wet"]]
    assert 0.25 < float(np.median(frac_below)) < 0.4


def test_kiremt_el_nino_dry_and_la_nina_wet():
    """The well-known signal: El Niño Kiremts drier than normal over Ethiopia, La Niña wetter."""
    en = r.composite("kiremt", r.select_years("kiremt", "El Niño"))
    ln = r.composite("kiremt", r.select_years("kiremt", "La Niña"))
    assert en["ethiopia"]["anom_pct"] < -5 < 5 < ln["ethiopia"]["anom_pct"]
    assert en["ethiopia"]["below"] > en["ethiopia"]["above"]
    assert len(en["anom_pct"]) == len(en["lats"]) and len(en["anom_pct"][0]) == len(en["lons"])
    assert en["years"][0] >= 1981  # CHIRPS starts in 1981


def test_filters_and_explicit_years():
    strong = r.select_years("kiremt", "El Niño", "strong")
    assert set(strong) <= set(r.select_years("kiremt", "El Niño"))
    pos = r.select_years("ond", "any", iod="Positive")
    assert 1997 in pos and all(y >= 1982 for y in pos)  # DMI starts in 1982
    c = r.composite("ond", [1997, 1997, 2023, 1800])
    assert c["years"] == [1997, 2023] and c["n"] == 2
    with pytest.raises(r.RainfallUnavailable):
        r.composite("ond", [1800])


def test_history_point_and_dry_season():
    h = r.history("kiremt", 9.0, 38.75)  # central highlands
    assert h["where"]["kind"] == "point" and h["normal_mm"] > 500
    assert any(row["year"] == 2015 and row["enso"] == "El Niño" for row in h["rows"])
    with pytest.raises(r.RainfallUnavailable):
        r.history("kiremt", 6.0, 46.0)  # Somali region: dry in JJAS
    with pytest.raises(r.RainfallUnavailable):
        r.history("kiremt", 20.0, 40.0)  # outside the grid


def test_analogs_shape():
    a = r.analogs(6, 3)
    assert len(a["analogs"]) == 3 and len(a["current"]["oni"]) == 6
    assert a["analogs"][0]["rmse"] <= a["analogs"][-1]["rmse"]
    assert all(len(x["next"]) == 2 for x in a["analogs"])


def test_endpoints():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    res = c.get("/api/rainfall/enso-composite", params={"season": "ond", "enso": "La Niña", "iod": "Negative"})
    assert res.status_code == 200 and res.json()["filter"]["iod"] == "Negative"
    assert c.get("/api/rainfall/enso-composite", params={"years": "1997,x"}).status_code == 422
    assert c.get("/api/rainfall/enso-composite", params={"years": "1800"}).status_code == 404
    assert c.get("/api/rainfall/history", params={"season": "belg"}).json()["where"]["kind"] == "ethiopia"
    assert c.get("/api/rainfall/history", params={"season": "kiremt", "lat": 20, "lon": 40}).status_code == 404
    assert c.get("/api/rainfall/analogs", params={"window": 2}).status_code == 422


def test_concurrent_first_load_is_safe():
    """Cold-start requests arriving together must not open the netCDF file
    at the same time (HDF5 is not thread-safe; it used to crash the API)."""
    import threading

    r._data.cache_clear()
    results, errors = [], []

    def call():
        try:
            results.append(r._data())
        except Exception as exc:  # pragma: no cover - the failure being tested
            errors.append(exc)

    threads = [threading.Thread(target=call) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors and len(results) == 8
    assert all(x is results[0] for x in results)
