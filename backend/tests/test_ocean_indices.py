import numpy as np
import pandas as pd
import pytest
import xarray as xr

from app.services.ocean import updater
from app.services.ocean.indices import (
    OCEAN_BOXES,
    add_dmi,
    box_mean,
    box_weights,
    classify_enso,
    classify_iod,
    monthly_anomalies,
    monthly_climatology,
    parse_cpc_sstoi,
    three_month_label,
)

CPC_SAMPLE = """ YR MON  NINO1+2   ANOM   NINO3    ANOM   NINO4    ANOM NINO3.4    ANOM
2026  10   26.12    5.25   29.24    4.16   29.88    1.20   30.01    3.25
2026  11   27.30    5.68   29.61    4.41   30.04    1.36   30.02    3.20
"""


def _grid(lat_step=2.0, lon_step=2.0):
    lat = np.arange(12.0, -12.0 - 1e-9, -lat_step)  # descending, like ERSSTv5
    lon = np.arange(0.0, 360.0, lon_step)
    return lat, lon


def test_box_weights_partial_edge_cells():
    lat, lon = _grid()
    w = box_weights(lat, lon, OCEAN_BOXES["nino34"])  # 5N-5S, 190-240
    # 4N cell (3-5N) fully in; 6N cell (5-7N) out; ERSST has no cell centred on 5N
    assert w.sel(lat=4.0, lon=200.0) > 0
    assert w.sel(lat=6.0, lon=200.0) == 0
    # lon 190 cell spans 189-191: half inside the box
    assert w.sel(lat=0.0, lon=190.0) == pytest.approx(0.5 * w.sel(lat=0.0, lon=200.0))
    assert float(w.sel(lon=slice(100, 180)).sum()) == 0


def test_box_mean_uniform_field_and_land_mask():
    lat, lon = _grid()
    t = pd.date_range("2000-01-01", periods=2, freq="MS")
    data = np.full((2, lat.size, lon.size), 27.0)
    sst = xr.DataArray(data, coords={"time": t, "lat": lat, "lon": lon}, dims=("time", "lat", "lon"))
    assert np.allclose(box_mean(sst, OCEAN_BOXES["nino4"]).values, 27.0)
    # NaN (land) cells are excluded, not treated as zero
    sst2 = sst.copy()
    sst2.loc[dict(lat=0.0, lon=200.0)] = np.nan
    assert np.allclose(box_mean(sst2, OCEAN_BOXES["nino4"]).values, 27.0)


def test_box_mean_dateline_box_picks_up_only_inside():
    lat, lon = _grid()
    t = pd.date_range("2000-01-01", periods=1, freq="MS")
    field = np.where((lon >= 162) & (lon <= 208), 1.0, 0.0)  # cells fully inside Nino-4
    data = np.broadcast_to(field, (1, lat.size, lon.size)).copy()
    sst = xr.DataArray(data, coords={"time": t, "lat": lat, "lon": lon}, dims=("time", "lat", "lon"))
    v = float(box_mean(sst, OCEAN_BOXES["nino4"]).values[0])
    assert 0.9 < v < 1.0  # only the two half-weight edge columns (160, 210) are 0


def test_anomalies_and_dmi():
    idx = pd.date_range("1991-01-01", "2021-12-01", freq="MS")
    seasonal = np.tile(np.arange(12, dtype=float), len(idx) // 12)
    df = pd.DataFrame({"iod_west": 27 + seasonal, "iod_east": 28 + seasonal}, index=idx)
    df.loc["2021-06-01", "iod_west"] += 1.0
    df.loc["2021-06-01", "iod_east"] -= 0.5
    anom = add_dmi(monthly_anomalies(df, monthly_climatology(df)))
    assert anom.loc["2021-06-01", "dmi"] == pytest.approx(1.5, abs=0.06)
    assert anom.loc["2021-05-01", "dmi"] == pytest.approx(0.0, abs=1e-9)


def test_climatology_requires_baseline_coverage():
    df = pd.DataFrame({"x": [1.0]}, index=pd.DatetimeIndex(["2024-01-01"]))
    with pytest.raises(ValueError):
        monthly_climatology(df)


def test_parse_cpc_sstoi():
    df = parse_cpc_sstoi(CPC_SAMPLE)
    assert list(df.index.strftime("%Y-%m")) == ["2026-10", "2026-11"]
    assert df.loc["2026-11-01", "nino34"] == pytest.approx(3.20)
    assert df.loc["2026-11-01", "nino12_sst"] == pytest.approx(27.30)
    with pytest.raises(ValueError):
        parse_cpc_sstoi("garbage\nmore garbage")


def test_three_month_label_wraps_year():
    assert three_month_label(pd.Timestamp("2026-11-01")) == "SON 2026"
    assert three_month_label(pd.Timestamp("2027-01-01")) == "NDJ 2027"


def test_classify_enso_phases():
    idx = pd.date_range("2026-01-01", periods=8, freq="MS")
    warm = pd.Series([0.6, 0.7, 0.9, 1.1, 1.4, 1.8, 2.1, 2.4], index=idx)
    s = classify_enso(warm)
    assert s["phase"] == "El Niño"
    assert s["strength"] == "very strong"
    assert s["consecutive_seasons"] == 6
    assert s["episode_criterion_met"]
    assert classify_enso(-warm)["phase"] == "La Niña"
    assert classify_enso(warm * 0.1)["phase"] == "Neutral"


def test_classify_iod_threshold_and_season():
    idx = pd.date_range("2026-08-01", periods=4, freq="MS")
    s = classify_iod(pd.Series([0.2, 0.5, 0.8, 0.6], index=idx))
    assert s["phase"] == "Positive IOD"
    assert s["consecutive_months"] == 3
    assert s["in_iod_season"]
    dec = classify_iod(pd.Series([-0.5], index=pd.DatetimeIndex(["2026-12-01"])))
    assert dec["phase"] == "Negative IOD" and not dec["in_iod_season"]


def test_build_monthly_uses_cpc_for_nino_and_ersst_for_iod():
    times = pd.date_range("1991-01-01", "2026-11-01", freq="MS")
    lat, lon = _grid()
    rng = np.random.default_rng(0)
    data = 27 + rng.normal(0, 0.3, (times.size, lat.size, lon.size))
    sst = xr.DataArray(data, coords={"time": times, "lat": lat, "lon": lon}, dims=("time", "lat", "lon"))
    cpc = parse_cpc_sstoi(CPC_SAMPLE)
    anom, sst_df, prov = updater.build_monthly(cpc, sst)
    assert prov["nino"] == "cpc_official" and prov["iod"] == "ersst_v5_computed"
    assert anom.loc["2026-11-01", "nino34"] == pytest.approx(3.20)
    assert anom.loc["2026-11-01", "dmi"] == pytest.approx(anom.loc["2026-11-01", "iod_west"] - anom.loc["2026-11-01", "iod_east"])
    # without CPC everything comes from ERSSTv5
    anom2, _, prov2 = updater.build_monthly(None, sst)
    assert prov2["nino"] == "ersst_v5_computed"
    assert anom2[["nino34", "dmi"]].notna().all().all()


def test_update_keeps_cache_on_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(updater, "INDICES_PATH", tmp_path / "ocean_indices.json")
    monkeypatch.setattr(updater, "STATUS_PATH", tmp_path / "update_status.json")
    monkeypatch.setattr(updater, "CPC_CACHE_PATH", tmp_path / "cpc.txt")
    monkeypatch.setattr(updater, "SEED_PATH", tmp_path / "seed.json")
    (tmp_path / "ocean_indices.json").write_text('{"schema_version": 1, "keep": true}')

    def boom(*a, **k):
        raise RuntimeError("network down")

    monkeypatch.setattr(updater.src, "fetch_cpc_sstoi", boom)
    monkeypatch.setattr(updater.src, "head_last_modified", boom)
    monkeypatch.setattr(updater.src, "fetch_ersst_tropics", boom)
    status = updater.update_ocean_indices()
    assert status["last_result"] == "error"
    assert "network down" in status["last_error"]
    assert (tmp_path / "ocean_indices.json").read_text() == '{"schema_version": 1, "keep": true}'


# --- this repo's additions: seed fallback + the public refresh endpoint -----

def _isolate(tmp_path, monkeypatch):
    monkeypatch.setattr(updater, "INDICES_PATH", tmp_path / "ocean_indices.json")
    monkeypatch.setattr(updater, "STATUS_PATH", tmp_path / "update_status.json")
    monkeypatch.setattr(updater, "SEED_PATH", tmp_path / "seed.json")
    monkeypatch.setattr(updater, "CPC_CACHE_PATH", tmp_path / "cpc.txt")


def test_load_indices_falls_back_to_seed(tmp_path, monkeypatch):
    _isolate(tmp_path, monkeypatch)
    assert updater.load_indices() is None and not updater.has_indices()
    (tmp_path / "seed.json").write_text('{"schema_version": 1, "latest_month": "2026-10"}')
    seed = updater.load_indices()
    assert seed["latest_month"] == "2026-10" and seed["from_seed"] is True
    (tmp_path / "ocean_indices.json").write_text('{"schema_version": 1, "latest_month": "2026-11"}')
    live = updater.load_indices()
    assert live["latest_month"] == "2026-11" and "from_seed" not in live


def test_refresh_endpoint_cooldown(tmp_path, monkeypatch):
    from datetime import datetime, timezone

    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers import drivers

    _isolate(tmp_path, monkeypatch)
    started = []
    monkeypatch.setattr(updater, "update_ocean_indices", lambda **kw: started.append(kw))
    monkeypatch.setattr(drivers, "scheduler", None)
    client = TestClient(app)  # no `with`: the lifespan scheduler is not started

    # never checked -> accepted, runs a background update
    r = client.post("/api/drivers/refresh")
    assert r.status_code == 202 and r.json()["accepted"] is True

    # checked a moment ago -> refused, no second NOAA hit
    (tmp_path / "update_status.json").write_text(
        '{"last_checked": "%s"}' % datetime.now(timezone.utc).isoformat(timespec="seconds")
    )
    r = client.post("/api/drivers/refresh")
    assert r.json()["accepted"] is False and "try again" in r.json()["detail"]

    assert client.get("/api/drivers/indices").status_code == 404
    status = client.get("/api/drivers/status").json()
    assert status["auto_update_enabled"] is False and status["refreshing"] is False
