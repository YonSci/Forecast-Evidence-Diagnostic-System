import json
from datetime import datetime, timedelta, timezone

import netCDF4
import numpy as np
import pytest

from app.services.rainfall import drought as dr


def test_accumulate():
    p = np.arange(1, 7, dtype=float)[:, None, None]
    a = dr.accumulate(p, 3)[:, 0, 0]
    assert np.isnan(a[:2]).all() and list(a[2:]) == [6, 9, 12, 15]
    assert np.isnan(dr.accumulate(p[:2], 3)).all()


def test_spi_on_synthetic_gamma_is_standard_normal():
    rng = np.random.default_rng(1)
    n_years = 60
    months = np.arange((1981 - 1960) * 12, (1981 - 1960 + n_years) * 12)
    wet = rng.gamma(2.0, 40.0, size=(months.size, 3, 3))
    wet[:, 0, 0] = rng.gamma(2.0, 2.0, size=months.size)  # ~4 mm/month: "dry season" all year
    wet[::7, 1, 1] = 0.0  # some zero months
    z = dr.compute_spi(wet, months, 1, base=(1981, 2040))
    vals = z[:, 1:, 1:].ravel()
    assert abs(np.nanmean(vals)) < 0.05 and abs(np.nanstd(vals) - 1) < 0.05
    assert np.isnan(z[:, 0, 0]).all()
    assert np.isfinite(z[::7, 1, 1]).all() and np.nanmax(np.abs(z)) <= dr.SPI_CLIP


def test_real_spi_and_payloads():
    d, z = dr.spi(3)
    yrs = 1960 + d["months"] // 12
    base = z[(yrs >= 1991) & (yrs <= 2020)][:, d["mask"]]
    assert abs(np.nanstd(base) - 1) < 0.02 and 0.12 < np.nanmean(base <= -1) < 0.19

    m = dr.spi_map(3)
    assert m["month"] == m["last_month"] and len(m["values"]) == len(m["lats"]) and len(m["values"][0]) == len(m["lons"])
    e = m["ethiopia"]
    assert e is not None and e["d2"] <= e["d15"] <= e["d1"] <= 100 and 0 < e["assessed"] <= 100
    assert dr.spi_map(3, "1984-08")["month"] == "1984-08"
    with pytest.raises(dr.DroughtUnavailable):
        dr.spi_map(3, "1981-01")  # needs 3 months before it
    with pytest.raises(dr.DroughtUnavailable):
        dr.spi_map(3, "2090-01")

    s = dr.spi_series(3)
    assert len(s["months"]) == len(s["d1"]) == len(s["enso"]) and s["months"][0] == "1981-03"
    assert 1 <= len(s["events"]) <= 8
    peaks = [dr.month_index(ev["month"]) for ev in s["events"]]
    assert all(abs(a - b) >= 12 for i, a in enumerate(peaks) for b in peaks[i + 1 :])
    assert {"El Niño", "La Niña", "Neutral"} >= {p for p in s["enso"] if p}

    pt = dr.spi_point(3, 9.0, 38.75)  # near Addis Ababa
    assert pt["in_ethiopia"] and len(pt["spi"]) == len(pt["months"]) and len(pt["mean_monthly_mm"]) == 12
    with pytest.raises(dr.DroughtUnavailable):
        dr.spi_point(3, 30.0, 40.0)


def _truncated_static(tmp_path, cut):
    """A committed monthly file that ends early, at month index cut."""
    static = tmp_path / "monthly.nc"
    with netCDF4.Dataset(dr.DATA_PATH) as src, netCDF4.Dataset(static, "w") as dst:
        dst.setncatts({k: src.getncattr(k) for k in src.ncattrs()})
        for name, dim in src.dimensions.items():
            dst.createDimension(name, cut if name == "time" else len(dim))
        for name, var in src.variables.items():
            out = dst.createVariable(name, var.datatype, var.dimensions, fill_value=getattr(var, "_FillValue", None))
            out.setncatts({k: var.getncattr(k) for k in var.ncattrs() if k != "_FillValue"})
            out[:] = var[:cut] if "time" in var.dimensions else var[:]
    return static


def test_recent_months_are_appended(tmp_path, monkeypatch):
    full = dr._read_nc(dr.DATA_PATH)
    assert full["version"] == "3.0"
    cut = len(full["months"]) - 4
    static = _truncated_static(tmp_path, cut)
    monkeypatch.setattr(dr, "DATA_PATH", static)
    monkeypatch.setattr(dr, "RAIN_DATA_DIR", tmp_path / "rain")
    monkeypatch.setattr(dr, "RECENT_PATH", tmp_path / "rain" / "recent.nc")
    # A recent file that overlaps the committed one by 2 months.
    dr._write_recent(list(full["months"][cut - 2 :]), full["p"][cut - 2 :], dr._read_nc(static, coords_only=True))
    dr._state.clear()
    try:
        d = dr._data()
        assert len(d["months"]) == len(full["months"]) and d["static_last"] == full["months"][cut - 1]
        assert np.allclose(np.nan_to_num(d["p"]), np.nan_to_num(full["p"]), atol=0.06)
        assert dr.spi_map(1)["live_from"] == dr.month_str(int(full["months"][cut]))

        # A recent file from before the move to v3.0 is left out.
        with netCDF4.Dataset(dr.RECENT_PATH, "a") as ds:
            ds.chirps_version = "2.0"
        dr._state.clear()
        assert len(dr._data()["months"]) == cut
    finally:
        dr._state.clear()


def test_update_recent_sums_the_final_dekads(tmp_path, monkeypatch):
    from app.services.rainfall import season_progress as sp

    full = dr._read_nc(dr.DATA_PATH)
    last = int(full["months"][-1])
    shape = (full["lat"].size, full["lon"].size)
    # The dekad record: the committed months' dekads plus final dekads for two
    # more months and one dekad of a third.
    dek = np.arange(3 * (last - 2), 3 * (last + 3) + 1)
    p = np.stack([np.full(shape, float(t % 7)) for t in dek])
    rec = {"dek": dek, "p": p, "lat": full["lat"], "lon": full["lon"]}
    calls = []

    def final_record():
        calls.append(1)
        return rec

    monkeypatch.setattr(sp, "final_record", final_record)
    monkeypatch.setattr(dr, "RAIN_DATA_DIR", tmp_path / "rain")
    monkeypatch.setattr(dr, "RECENT_PATH", tmp_path / "rain" / "recent.nc")
    monkeypatch.setattr(dr, "STATUS_PATH", tmp_path / "rain" / "status.json")
    now = datetime(1960 + (last + 3) // 12, (last + 3) % 12 + 1, 20, tzinfo=timezone.utc)
    # A status the v2.0 code wrote a moment ago (no chirps_version) does not hold the update back.
    dr.STATUS_PATH.parent.mkdir(parents=True)
    dr.STATUS_PATH.write_text(json.dumps({"last_check": now.isoformat(), "status": "ok", "last_month": "2026-11"}))
    st = dr.update_chirps_recent(now=now)
    assert st["status"] == "ok" and st["last_month"] == dr.month_str(last + 2)
    r = dr._read_nc(dr.RECENT_PATH)
    assert list(r["months"]) == [last + 1, last + 2] and r["version"] == "3.0"
    want = sum(float((3 * (last + 1) + k) % 7) for k in range(3))
    assert np.allclose(r["p"][0], want)  # a month is the sum of its three final dekads
    assert dr.update_chirps_recent(now=now).get("skipped")  # rate-limited
    assert len(calls) == 1

    def broken():
        raise OSError("bad dekad file")

    monkeypatch.setattr(sp, "final_record", broken)
    st = dr.update_chirps_recent(force=True, now=now)
    assert st["status"] == "error" and "bad dekad file" in st["error"]
    assert dr.RECENT_PATH.exists()  # the good file is kept

    # After an error the next try is an hour away, not CHECK_EVERY.
    assert dr.update_status()["next_check"] == (now + dr.RETRY_AFTER_ERROR).isoformat(timespec="seconds")
    assert dr.update_chirps_recent(now=now + timedelta(minutes=30)).get("skipped")
    monkeypatch.setattr(sp, "final_record", final_record)
    st = dr.update_chirps_recent(now=now + timedelta(minutes=61))
    assert st["status"] == "ok" and st["error"] is None and len(calls) == 2
    assert dr.update_status()["next_check"] == (now + timedelta(minutes=61) + dr.CHECK_EVERY).isoformat(timespec="seconds")


def test_spi_endpoints():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    r = c.get("/api/rainfall/spi", params={"scale": 6})
    assert r.status_code == 200 and r.json()["scale"] == 6
    assert c.get("/api/rainfall/spi", params={"scale": 2}).status_code == 422
    assert c.get("/api/rainfall/spi", params={"month": "2026/01"}).status_code == 422
    assert c.get("/api/rainfall/spi", params={"month": "1900-01"}).status_code == 404
    assert c.get("/api/rainfall/spi/series", params={"scale": 12}).json()["months"][0] == "1981-12"
    assert c.get("/api/rainfall/spi/point", params={"lat": 9, "lon": 38.75}).status_code == 200
    assert c.get("/api/rainfall/spi/point", params={"lat": 12.0, "lon": 46.0}).status_code in (200, 404)


def test_prewarm_fills_the_cache():
    dr.prewarm((3, 12))
    assert {3, 12} <= set(dr._state["stats"])
