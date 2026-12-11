from datetime import date

import numpy as np
import pytest
import xarray as xr

from app.services.ocean import sst_maps as m


def test_week_start_is_sunday_and_cpc_centre_wednesday():
    # 2 Dec 2026 is a Wednesday: its CPC week is Sun 29 Nov - Sat 5 Dec.
    assert m.week_start(date(2026, 12, 2)) == date(2026, 11, 29)
    assert m.week_start(date(2026, 11, 29)) == date(2026, 11, 29)  # Sunday maps to itself
    assert m.week_start(date(2026, 12, 5)) == date(2026, 11, 29)  # Saturday


def test_period_window_week_month_and_clipping():
    latest = date(2026, 12, 9)
    assert m.period_window("week", date(2026, 12, 2), latest) == (date(2026, 11, 29), date(2026, 12, 5), 7)
    # current week, not over yet -> clipped to the latest day
    assert m.period_window("week", date(2026, 12, 9), latest) == (date(2026, 12, 6), date(2026, 12, 9), 7)
    assert m.period_window("month", date(2026, 11, 17), latest) == (date(2026, 11, 1), date(2026, 11, 30), 30)
    assert m.period_window("month", date(2026, 12, 1), latest) == (date(2026, 12, 1), date(2026, 12, 9), 31)
    with pytest.raises(m.SstMapUnavailable):
        m.period_window("week", date(2026, 12, 20), latest)
    with pytest.raises(m.SstMapUnavailable):
        m.period_window("month", date(1981, 8, 1), latest)


def test_latest_complete_week():
    assert m._latest_complete_week(date(2026, 12, 9)) == date(2026, 11, 29)  # Wed: current week incomplete
    assert m._latest_complete_week(date(2026, 12, 12)) == date(2026, 12, 6)  # Sat: current week complete


def test_ltm_day_index_and_leap_day():
    assert m.ltm_day_index(date(1997, 1, 1)) == 0
    assert m.ltm_day_index(date(2024, 12, 31)) == 364  # leap year still maps into the 365-day climatology
    assert m.ltm_day_index(date(2024, 2, 29)) == m.ltm_day_index(date(2024, 2, 28))


def test_contiguous_runs_wraps_year_end():
    assert m.contiguous_runs([0, 1, 2, 362, 363, 364]) == [(0, 3), (362, 365)]
    assert m.contiguous_runs([58, 58, 59]) == [(58, 59), (58, 60)]


def test_same_day_in_year():
    assert m.same_day_in_year(date(2024, 2, 29), 1997) == date(1997, 2, 28)
    assert m.same_day_in_year(date(2026, 12, 2), 2015) == date(2015, 12, 2)


def _fake_field():
    lat = np.arange(-29.875, 30.0, 0.5, dtype="float32")
    lon = np.arange(0.125, 360.0, 0.5, dtype="float32")
    sst = np.full((lat.size, lon.size), 27.0, dtype="float32")
    sst[0, 0] = np.nan  # "land"
    anom = np.full_like(sst, 1.5)
    da_s = xr.DataArray(sst, coords={"lat": lat, "lon": lon}, dims=("lat", "lon"))
    da_a = xr.DataArray(anom, coords={"lat": lat, "lon": lon}, dims=("lat", "lon"))
    return {
        "res": "week", "start": "2026-11-29", "end": "2026-12-05", "label_date": "2026-12-02",
        "days": 7, "expected_days": 7, "partial": False,
        "box_means": m._box_means(da_s, da_a), "source": m.SOURCE, "created": 0.0,
        "lat": lat, "lon": lon, "sst": sst, "anom": anom,
    }


def test_box_means_and_payload_subset():
    f = _fake_field()
    assert f["box_means"]["nino34"] == {"sst": 27.0, "anom": 1.5}
    assert f["box_means"]["dmi"] == {"sst": None, "anom": 0.0}
    p = m.map_payload(f, "pacific")
    assert p["lons"][0] >= 120 and p["lons"][-1] <= 290
    assert len(p["sst"]) == len(p["lats"]) and len(p["sst"][0]) == len(p["lons"])
    assert set(p["box_means"]) == {"nino12", "nino3", "nino34", "nino4"}
    assert p["bounds"][0][1] == pytest.approx(p["lons"][0] - 0.25)
    indian = m.map_payload(f, "indian")
    assert set(indian["box_means"]) == {"iod_west", "iod_east", "dmi"}
    tropics = m.map_payload(f, "tropics")
    assert tropics["sst"][0][0] is None  # NaN -> null
    assert len(tropics["lons"]) == 360  # thinned to 1 degree


def test_cache_roundtrip_and_partial_expiry(tmp_path, monkeypatch):
    monkeypatch.setattr(m, "CACHE_DIR", tmp_path)
    f = _fake_field()
    m._write_cache("week_2026-11-29", f)
    back = m._read_cache("week_2026-11-29")
    assert back["box_means"] == f["box_means"] and np.array_equal(back["anom"], f["anom"])
    f2 = {**_fake_field(), "partial": True, "created": 0.0}  # partial and long expired
    m._write_cache("week_2026-12-06", f2)
    assert m._read_cache("week_2026-12-06") is None


def test_get_field_uses_cache_without_noaa(tmp_path, monkeypatch):
    monkeypatch.setattr(m, "CACHE_DIR", tmp_path)
    m._write_cache("week_2026-11-29", _fake_field())

    def boom(*a, **k):
        raise AssertionError("should not hit NOAA")

    monkeypatch.setattr(m, "_build", boom)
    f = m.get_field("week", date(2026, 12, 2), latest_day=date(2026, 12, 9))
    assert f["label_date"] == "2026-12-02"


def test_sst_map_endpoint_errors(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    client = TestClient(app)
    assert client.get("/api/drivers/sst-map", params={"res": "day", "start": "2026-12-02"}).status_code == 422
    assert client.get("/api/drivers/sst-map", params={"start": "not-a-date"}).status_code == 422

    def unavailable(*a, **k):
        raise m.SstMapUnavailable("No OISST data yet")

    monkeypatch.setattr(m, "get_field", unavailable)
    r = client.get("/api/drivers/sst-map", params={"start": "2030-01-01"})
    assert r.status_code == 404 and "No OISST" in r.json()["detail"]

    monkeypatch.setattr(m, "get_field", lambda *a, **k: _fake_field())
    r = client.get("/api/drivers/sst-map", params={"start": "2026-12-02", "domain": "indian"})
    assert r.status_code == 200 and r.json()["domain"] == "indian"
