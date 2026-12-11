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


def _full_grid():
    """A stand-in for the OISST 0.25-degree grid, ascending lat, 0..360 lon."""
    lat = np.arange(-89.875, 90.0, 0.25, dtype="float32")
    lon = np.arange(0.125, 360.0, 0.25, dtype="float32")
    return xr.DataArray(np.zeros((lat.size, lon.size), dtype="float32"), coords={"lat": lat, "lon": lon}, dims=("lat", "lon"))


def _fake_field(domain="pacific"):
    grid = m._domain_isel(_full_grid(), domain)
    lat, lon = grid["lat"].values, grid["lon"].values
    sst = np.full((lat.size, lon.size), 27.0, dtype="float32")
    sst[0, 0] = np.nan  # "land"
    anom = np.full_like(sst, 1.5)
    da_s = xr.DataArray(sst, coords={"lat": lat, "lon": lon}, dims=("lat", "lon"))
    da_a = xr.DataArray(anom, coords={"lat": lat, "lon": lon}, dims=("lat", "lon"))
    return {
        "res": "week", "start": "2026-11-29", "end": "2026-12-05", "label_date": "2026-12-02",
        "days": 7, "expected_days": 7, "partial": False, "domain": domain,
        "box_means": m._box_means(da_s, da_a, domain), "source": m.SOURCE, "created": 0.0,
        "lat": lat, "lon": lon, "sst": sst, "anom": anom,
    }


def test_domain_isel_reads_only_the_domain_at_its_stride():
    full = _full_grid()
    pac = m._domain_isel(full, "pacific")
    assert pac["lon"].values[0] >= 120 and pac["lon"].values[-1] <= 290
    assert pac["lat"].values[0] >= -30 and pac["lat"].values[-1] <= 30
    assert float(pac["lon"].values[1] - pac["lon"].values[0]) == 0.5
    tro = m._domain_isel(full, "tropics")
    assert tro["lon"].size == 360 and float(tro["lat"].values[1] - tro["lat"].values[0]) == 1.0
    assert tro.size < pac.size  # the whole belt at 1 degree is lighter than the Pacific at 0.5


def test_box_means_and_payload():
    f = _fake_field("pacific")
    assert f["box_means"]["nino34"] == {"sst": 27.0, "anom": 1.5}
    assert set(f["box_means"]) == {"nino12", "nino3", "nino34", "nino4"}
    p = m.map_payload(f, "pacific")
    assert p["lons"][0] >= 120 and p["lons"][-1] <= 290
    assert len(p["sst"]) == len(p["lats"]) and len(p["sst"][0]) == len(p["lons"])
    assert p["bounds"][0][1] == pytest.approx(p["lons"][0] - 0.25)
    indian = _fake_field("indian")
    assert set(indian["box_means"]) == {"iod_west", "iod_east", "dmi"}
    assert indian["box_means"]["dmi"] == {"sst": None, "anom": 0.0}
    tropics = m.map_payload(_fake_field("tropics"), "tropics")
    assert tropics["sst"][0][0] is None  # NaN -> null
    assert len(tropics["lons"]) == 360  # read at 1 degree
    assert tropics["bounds"][0][1] == pytest.approx(tropics["lons"][0] - 0.5)
    assert set(tropics["box_means"]) == {"nino12", "nino3", "nino34", "nino4", "iod_west", "iod_east", "dmi"}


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
    m._write_cache("week_2026-11-29_pacific", _fake_field())

    def boom(*a, **k):
        raise AssertionError("should not hit NOAA")

    monkeypatch.setattr(m, "_build", boom)
    f = m.get_field("week", date(2026, 12, 2), latest_day=date(2026, 12, 9))
    assert f["label_date"] == "2026-12-02"


def _no_noaa(monkeypatch):
    """Pin the latest OISST dates and start from an empty response cache."""
    monkeypatch.setattr(m, "latest_available", lambda: {"latest_day": date(2026, 12, 9), "latest_month": date(2026, 11, 1)})
    monkeypatch.setattr(m, "_payload_cache", m.OrderedDict())


def test_sst_map_endpoint_errors(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    _no_noaa(monkeypatch)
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


def test_map_response_cached_and_http_caching(monkeypatch):
    import gzip
    import json

    from fastapi.testclient import TestClient

    from app.main import app

    _no_noaa(monkeypatch)
    builds = []

    def fake_get_field(*a, **k):
        builds.append(1)
        return _fake_field()

    monkeypatch.setattr(m, "get_field", fake_get_field)
    client = TestClient(app)
    url = "/api/drivers/sst-map"

    # Any day of the week maps to the same period -> one build only.
    r1 = client.get(url, params={"start": "2026-12-02"})
    r2 = client.get(url, params={"start": "2026-11-30"})
    assert len(builds) == 1
    assert r1.status_code == 200 and r1.headers["content-encoding"] == "gzip"
    assert r1.json()["label_date"] == "2026-12-02"  # TestClient transparently gunzips
    assert "immutable" in r1.headers["cache-control"]
    assert r1.headers["etag"] == r2.headers["etag"]

    # Conditional request -> 304, no body.
    r3 = client.get(url, params={"start": "2026-12-02"}, headers={"If-None-Match": r1.headers["etag"]})
    assert r3.status_code == 304 and r3.content == b""

    # A client that doesn't take gzip still gets plain JSON.
    r4 = client.get(url, params={"start": "2026-12-02"}, headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in r4.headers and json.loads(r4.content)["domain"] == "pacific"

    # Another domain is its own entry; the stored body is valid gzip.
    client.get(url, params={"start": "2026-12-02", "domain": "indian"})
    assert len(builds) == 2
    entry = m._payload_cache["week_2026-11-29_indian"]
    assert json.loads(gzip.decompress(entry["body"]))["domain"] == "indian"


def test_partial_period_short_cache_and_rebuild(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    _no_noaa(monkeypatch)
    partial = {**_fake_field(), "start": "2026-12-06", "end": "2026-12-09", "days": 4, "partial": True, "created": m.time.time()}
    monkeypatch.setattr(m, "get_field", lambda *a, **k: partial)
    r = TestClient(app).get("/api/drivers/sst-map", params={"start": "2026-12-09"})
    assert r.headers["cache-control"] == "public, max-age=600"
    entry = m._payload_cache["week_2026-12-06_pacific"]
    assert m._payload_fresh(entry, date(2026, 12, 9))
    assert not m._payload_fresh(entry, date(2026, 12, 10))  # a newer day is out -> rebuild
    assert not m._payload_fresh({**entry, "created": 0.0}, date(2026, 12, 9))  # too old -> rebuild


def test_dataset_handles_are_reused_and_dropped_on_error(monkeypatch):
    opened = []

    class FakeDs:
        pass

    def fake_open(url, **kw):
        opened.append(url)
        return FakeDs()

    monkeypatch.setattr(m, "_open", fake_open)
    monkeypatch.setattr(m, "_ds_cache", m.OrderedDict())
    url = m.DAILY_LTM_URL
    with m._dataset(url) as a:
        pass
    with m._dataset(url) as b:
        pass
    assert a is b and opened == [url]
    with pytest.raises(OSError):
        with m._dataset(url):
            raise OSError("DAP read failed")
    with m._dataset(url) as c:
        pass
    assert c is not a and opened == [url, url]
    # A "no data for this month" answer is not a broken handle.
    with pytest.raises(m.SstMapUnavailable):
        with m._dataset(url):
            raise m.SstMapUnavailable("no month")
    with m._dataset(url) as d:
        pass
    assert d is c


def test_latest_available_serves_stale_and_refreshes_in_background(monkeypatch):
    value = {"latest_day": date(2026, 12, 8), "latest_month": date(2026, 11, 1)}
    monkeypatch.setattr(m, "_meta_cache", {"at": 0.0, "value": value})  # long expired
    started = []
    monkeypatch.setattr(m, "_refresh_latest_in_background", lambda: started.append(1))
    assert m.latest_available() == value and started == [1]


def test_cold_start_dates_come_from_index_cache(monkeypatch):
    from app.services.ocean import updater

    monkeypatch.setattr(m, "_meta_cache", {})
    monkeypatch.setattr(updater, "load_indices", lambda: {"provisional": {"through": "2026-12-09"}})
    started = []
    monkeypatch.setattr(m, "_refresh_latest_in_background", lambda: started.append(1))
    monkeypatch.setattr(m, "_fetch_latest", lambda: (_ for _ in ()).throw(AssertionError("blocked on NOAA")))
    assert m.latest_available() == {"latest_day": date(2026, 12, 9), "latest_month": date(2026, 11, 1)}
    assert started == [1]


def test_daily_ltm_fetches_only_missing_days(monkeypatch):
    loads = []

    class FakeBand:
        def isel(self, time):
            loads.append((time.start, time.stop))
            n = time.stop - time.start
            vals = np.stack([np.full((2, 2), float(k)) for k in range(time.start, time.stop)])
            return type("L", (), {"values": vals})()

    from contextlib import contextmanager

    @contextmanager
    def fake_dataset(url, **kw):
        yield {"sst": None}

    monkeypatch.setattr(m, "_dataset", fake_dataset)
    monkeypatch.setattr(m, "_domain_isel", lambda da, domain: FakeBand())
    monkeypatch.setattr(m, "_load", lambda da, what: da)
    monkeypatch.setattr(m, "_ltm_days", m.OrderedDict())

    wk1 = [date(2026, 11, 29) + m.timedelta(days=i) for i in range(7)]  # yday idx 332..338
    wk2 = [date(1997, 11, 30) + m.timedelta(days=i) for i in range(7)]  # 333..339
    assert float(m._daily_ltm_mean(wk1, "pacific")[0, 0]) == np.mean(range(332, 339))
    assert loads == [(332, 339)]
    m._daily_ltm_mean(wk2, "pacific")
    assert loads == [(332, 339), (339, 340)]  # only the one new day
    m._daily_ltm_mean(wk1, "indian")  # another region has its own cache entries
    assert loads[-1] == (332, 339)
