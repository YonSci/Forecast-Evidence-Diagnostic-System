from datetime import date, datetime, timedelta, timezone

import netCDF4
import numpy as np
import pytest

from app.services.rainfall import enso_rain
from app.services.rainfall import season_progress as sp


def test_dekad_helpers():
    i = sp.dekad_index(2026, 11, 3)
    assert sp.dekad_parts(i) == (2026, 11, 3) and sp.dekad_str(i) == "2026-11-3"
    assert sp.dekad_label(i) == "21–30 Nov 2026" and sp.dekad_label(i, year=False) == "21–30 Nov"
    assert sp.dekad_label(sp.dekad_index(2024, 2, 3)) == "21–29 Feb 2024"
    assert sp.dekad_label(sp.dekad_index(2026, 12, 3)) == "21–31 Dec 2026"
    assert sp.dekad_of_date(date(2026, 12, 11)) == sp.dekad_index(2026, 12, 2)
    assert sp.dekad_of_date(date(2026, 1, 10)) == sp.dekad_index(2026, 1, 1)
    assert sp.dekad_start(sp.dekad_index(2026, 3, 2)) == date(2026, 3, 11)
    assert sp.season_len("ond") == 9 and sp.season_len("kiremt") == 12
    assert sp.season_start("kiremt", 2026) == sp.dekad_index(2026, 6, 1)
    # The IRIDL range covers exactly the dekads asked for (T in days since 1960).
    url = sp.final_url(sp.dekad_index(2026, 10, 1), sp.dekad_index(2026, 10, 3))
    a = (date(2026, 10, 1) - date(1960, 1, 1)).days
    assert f"T/{a}/{a + 30}/RANGEEDGES" in url


def test_block_mean_lines_up_with_the_quarter_degree_grid():
    lat = 3.125 + 0.25 * np.arange(4)
    lon = 33.125 + 0.25 * np.arange(3)
    slat = np.round(-49.975 + 0.05 * np.arange(2000), 3)
    slon = np.round(-179.975 + 0.05 * np.arange(7200), 3)
    i0 = int(np.flatnonzero(np.isclose(slat, 3.025))[0])
    j0 = int(np.flatnonzero(np.isclose(slon, 33.025))[0])
    sub_lat, sub_lon = slat[i0 - 3 : i0 + 30], slon[j0 - 2 : j0 + 20]
    a = np.add.outer(sub_lat, sub_lon * 10)  # varies along both axes
    a[3, 2] = np.nan  # a missing 0.05 cell is left out of its block
    m = sp.block_mean(a, sub_lat, sub_lon, lat, lon)
    assert m.shape == (4, 3)
    assert np.isclose(m[1, 2], np.nanmean(a[3 + 5 : 3 + 10, 2 + 10 : 2 + 15]))
    assert np.isclose(m[0, 0], np.nanmean(a[3:8, 2:7]))
    assert np.isclose(m[2, 1], lat[2] + lon[1] * 10)  # block centre = cell centre
    with pytest.raises(ValueError):
        sp.block_mean(a, sub_lat + 0.025, sub_lon, lat, lon)


def test_stats_and_outcomes_on_a_synthetic_series():
    years = np.arange(1981, 2027)
    L = 9
    rng = np.random.default_rng(3)
    dek = rng.gamma(4.0, 10.0, size=(years.size, L))
    x = np.cumsum(dek, axis=1)
    x[-1, 4:] = np.nan  # this year: 4 dekads in
    x[-1, :4] = 0.5 * x[:-1, :4].mean(axis=0)  # a very dry start
    base = (years >= 1991) & (years <= 2020)
    st = sp._stats(x, base, len(years) - 1, 4)
    assert st["category"] == -1 and st["rank_driest"] == 1 and st["of"] == len(years)
    assert 40 < st["pct_of_normal"] < 60 and not st["complete"]
    assert st["needed_for_normal_mm"] == pytest.approx(st["season_normal_mm"] - st["mm"], abs=1)
    assert st["projected_pct_of_normal"] < 100
    o = sp._outcomes(x, years, base, len(years) - 1, 4, {})
    assert o["category_now"] == -1 and o["n_past"] == len(years) - 1
    assert sum(o["ended"].values()) == o["n"] > 5
    assert len(o["analogs"]) == sp.N_ANALOGS
    gaps = [abs(a["to_date_pct"] - st["pct_of_normal"]) for a in o["analogs"]]
    assert gaps == sorted(gaps) or max(gaps) - min(gaps) <= 2  # closest first (to rounding)
    # A finished season has no "how it ends".
    assert sp._outcomes(x, years, base, 5, L, {}) is None
    assert sp._stats(x, base, 5, L)["complete"]


def test_dekads_add_up_to_the_monthly_season_totals():
    c = sp._cube("kiremt")
    data = enso_rain._data()
    s = data["seasons"]["kiremt"]
    yi = int(np.flatnonzero(c["years"] == 2015)[0])
    yj = int(np.flatnonzero(data["years"] == 2015)[0])
    dek = c["cum"][yi, -1][c["wet"]]
    mon = s["tot"][yj][c["wet"]]
    assert np.nanmean(np.abs(dek - mon) / np.maximum(mon, 1)) < 0.05


def test_overview_and_series():
    o = sp.overview()
    season, year = sp.current()
    assert (o["season"], o["year"]) == (season, year)
    assert 1 <= o["reached"] <= o["n_dekads"] == sp.season_len(season) == len(o["dekads"])
    assert len(o["anom_pct"]) == len(o["lats"]) and len(o["category"][0]) == len(o["lons"])
    assert {v for row in o["category"] for v in row} <= {None, -1, 0, 1}
    names = [r["name"] for r in o["regions"]]
    assert len(names) == 14 and o["ethiopia"]["name"] == "Ethiopia"

    k = sp.overview("kiremt", 2015)  # El Niño: a very dry Kiremt
    e = k["ethiopia"]["stats"]
    assert k["reached"] == 12 and e["complete"] and e["category"] == -1 and e["pct_of_normal"] < 90
    assert e["rank_driest"] <= 5 and k["outcomes"] is None

    s = sp.series("kiremt", 2015)
    assert s["place"]["kind"] == "ethiopia" and len(s["normal"]) == 12 == len(s["this_year"])
    assert all(a <= b for a, b in zip(s["normal"], s["normal"][1:]))  # running totals grow
    assert all(lo <= t1 <= t2 <= hi for lo, t1, t2, hi in zip(s["min"], s["t1"], s["t2"], s["max"]))
    tig = next(r for r in k["regions"] if r["name"] == "Tigray")
    r = sp.series("kiremt", 2015, region=tig["pcode"])
    assert r["place"]["name"] == "Tigray" and r["stats"]["mm"] == tig["stats"]["mm"]
    pt = sp.series("kiremt", 2015, lat=9.0, lon=38.75)
    assert pt["place"]["kind"] == "point" and pt["place"]["in_ethiopia"] and pt["place"]["rainy_season"]
    with pytest.raises(sp.ProgressUnavailable):
        sp.series("kiremt", 2015, region="ET99")
    with pytest.raises(sp.ProgressUnavailable):
        sp.series("kiremt", 2015, lat=30.0, lon=40.0)
    with pytest.raises(sp.ProgressUnavailable):
        sp.overview("kiremt", 1975)

    # Part-way through a season: as if only its first 5 dekads were out.
    full = sp._cube("belg")
    yi = int(np.flatnonzero(full["years"] == 2011)[0])
    st = sp._stats(full["area"][:, :, 0], full["base"], yi, 5)
    oc = sp._outcomes(full["area"][:, :, 0], full["years"], full["base"], yi, 5, enso_rain.season_classes("belg"))
    assert not st["complete"] and st["remaining_normal_mm"] > 0
    assert oc["n"] == sum(oc["ended"].values()) and 5 <= oc["n"] <= 30


def _iridl_dekads(path, dek, lat, lon, p):
    """Shaped like IRIDL's dekad download: T in days since 1960 at the dekad centre, Y descending."""
    with netCDF4.Dataset(path, "w") as ds:
        ds.createDimension("T", len(dek))
        ds.createDimension("Y", len(lat))
        ds.createDimension("X", len(lon))
        ds.createVariable("T", "f4", ("T",))[:] = [(sp.dekad_start(int(d)) - date(1960, 1, 1)).days + 5 for d in dek]
        ds.createVariable("Y", "f4", ("Y",))[:] = lat[::-1]
        ds.createVariable("X", "f4", ("X",))[:] = lon
        ds.createVariable("prcp", "f4", ("T", "Y", "X"))[:] = p[:, ::-1, :]


def test_update_adds_final_then_preliminary_dekads(tmp_path, monkeypatch):
    full = sp._read_nc(sp.DATA_PATH)
    cut = len(full["dek"]) - 6
    static = tmp_path / "dekads.nc"
    with netCDF4.Dataset(sp.DATA_PATH) as src, netCDF4.Dataset(static, "w") as dst:
        for name, dim in src.dimensions.items():
            dst.createDimension(name, cut if name == "time" else len(dim))
        for name, var in src.variables.items():
            fill = var.getncattr("_FillValue") if "_FillValue" in var.ncattrs() else None
            v = dst.createVariable(name, var.dtype, var.dimensions, fill_value=fill)
            v.setncatts({k: var.getncattr(k) for k in var.ncattrs() if k != "_FillValue"})
            v[:] = var[:cut] if "time" in var.dimensions else var[:]
    monkeypatch.setattr(sp, "DATA_PATH", static)
    monkeypatch.setattr(sp, "FINAL_PATH", tmp_path / "final.nc")
    monkeypatch.setattr(sp, "PRELIM_PATH", tmp_path / "prelim.nc")
    monkeypatch.setattr(sp, "STATUS_PATH", tmp_path / "status.json")
    sp._state.clear()

    last_static = int(full["dek"][cut - 1])
    final_dek = full["dek"][cut - 2 : cut + 3]  # overlaps the committed file by 2, adds 3
    iridl = tmp_path / "iridl.nc"
    _iridl_dekads(iridl, final_dek, full["lat"], full["lon"], full["p"][cut - 2 : cut + 3])

    class Resp:
        def __init__(self, body):
            self.body = body

        def read(self):
            return self.body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    urls = []

    def fake_urlopen(req, timeout=None):
        urls.append(req.full_url)
        return Resp(iridl.read_bytes())

    prelim_asked = []

    def fake_prelim(i, lat, lon):
        prelim_asked.append(i)
        k = i - int(full["dek"][0])
        return full["p"][k] + 1.0 if i <= last_static + 5 else None  # 2 prelim dekads out, then none

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(sp, "fetch_prelim", fake_prelim)
    monkeypatch.setattr(sp, "fetch_prelim_v3", lambda i, lat, lon: None)  # v3.0 has none either
    now = datetime.combine(sp.dekad_start(last_static + 8), datetime.min.time(), tzinfo=timezone.utc)
    st = sp.update_dekads(now=now)
    assert st["status"] == "ok", st
    assert st["last_final_dekad"] == sp.dekad_str(last_static + 3)
    assert st["last_prelim_dekad"] == sp.dekad_str(last_static + 5)
    assert prelim_asked == [last_static + 4, last_static + 5, last_static + 6]
    assert f"T/{(sp.dekad_start(last_static - 2) - date(1960, 1, 1)).days}/" in urls[0]

    d = sp._data()
    assert int(d["dek"][-1]) == last_static + 5 and d["prelim_from"] == last_static + 4
    assert np.allclose(d["p"][cut : cut + 3], full["p"][cut : cut + 3], equal_nan=True, atol=0.06)
    assert np.allclose(d["p"][cut + 3], full["p"][cut + 3] + 1.0, equal_nan=True, atol=0.06)

    # Within CHECK_EVERY nothing is fetched again.
    assert sp.update_dekads(now=now)["skipped"]
    assert len(urls) == 1
    # A failing source is recorded, not raised.
    monkeypatch.setattr(sp.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError("down")))
    st = sp.update_dekads(force=True, now=now)
    assert st["status"] == "error" and "down" in st["error"]
    # ... and retried an hour later rather than after CHECK_EVERY.
    assert sp.update_status()["next_check"] == (now + sp.drought.RETRY_AFTER_ERROR).isoformat(timespec="seconds")
    assert sp.update_dekads(now=now + timedelta(minutes=30))["skipped"]
    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    st = sp.update_dekads(now=now + timedelta(minutes=61))
    assert st["status"] == "ok" and st["error"] is None and len(urls) == 2
    sp._state.clear()
