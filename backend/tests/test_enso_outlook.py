"""NMME outlook and ENSO diagnostics: parsing and payload logic (offline)."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
import xarray as xr

from app.services.ocean import enso_diagnostics as diag
from app.services.ocean import nmme_outlook as nm

# --------------------------------------------------------------------------
# NMME
# --------------------------------------------------------------------------

LISTING = """
<a href="2026100800/">2026100800/</a> <a href="2026110800/">2026110800/</a>
<a href="2026120800/">2026120800/</a> <a href="archive/">archive/</a>
"""

RUN_LISTING = """
<a href="CFSv2.tmpsfc.202612.ENSMEAN.anom.nc">x</a>
<a href="CFSv2.tmpsfc.202612.ENSMEAN.fcst.nc">x</a>
<a href="CFSv2.prate.202612.ENSMEAN.anom.nc">x</a>
<a href="NMME.tmpsfc.202612.ENSMEAN.anom.nc">x</a>
<a href="GEM5.2_NEMO.tmpsfc.202612.ENSMEAN.anom.nc">x</a>
<a href="CanESM5.tmpsfc.202611.ENSMEAN.anom.nc">x</a>
"""


def test_latest_run_and_models():
    assert nm.latest_run(LISTING) == "202612"
    assert nm.latest_run("nothing here") is None
    assert nm.run_models(RUN_LISTING, "202612") == ["NMME", "CFSv2", "GEM5.2_NEMO"]


def test_category_probs():
    p = nm.category_probs(0.0, 0.5)
    assert p["la_nina"] == p["el_nino"] == 16 and p["neutral"] == 68
    p = nm.category_probs(3.0, 0.3)
    assert p["el_nino"] == 100 and p["la_nina"] == 0 and p["strong_el_nino"] == 100
    p = nm.category_probs(-1.0, 0.6)
    assert p["la_nina"] > 70 and p["el_nino"] < 2
    for m in (-2.0, -0.3, 0.4, 1.7):
        q = nm.category_probs(m, 0.7)
        assert q["la_nina"] + q["neutral"] + q["el_nino"] == 100


def _nmme_file(tmp_path, name, nino34_by_month, n_empty=3):
    """A fake NMME ensemble-mean file: uniform anomaly per target over the
    Pacific, +0.5 over the west Indian Ocean, trailing all-zero targets."""
    lat = np.arange(90.0, -91.0, -1.0)
    lon = np.arange(0.0, 360.0, 1.0)
    vals = list(nino34_by_month) + [None] * n_empty
    data = np.zeros((len(vals), lat.size, lon.size), dtype="float32")
    for i, v in enumerate(vals):
        if v is None:
            continue
        data[i] = v
        data[i][:, (lon >= 40) & (lon <= 80)] = 0.5  # IOD west warmer
        data[i][:, (lon >= 85) & (lon <= 115)] = 0.1
    target = 803.0 + np.arange(len(vals))  # months since 1960-01 -> 2026-12 ...
    ds = xr.Dataset({"fcst": (("target", "lat", "lon"), data)}, coords={"target": target, "lat": lat, "lon": lon})
    path = tmp_path / f"{name}.nc"
    ds.to_netcdf(path)
    return path


def test_file_indices_drops_empty_targets(tmp_path):
    path = _nmme_file(tmp_path, "NMME", [3.0, 2.8, 2.5, 2.0, 1.6, 1.2, 0.8, 0.4, 0.0])
    df = nm.file_indices(path)
    assert list(df.index.strftime("%Y-%m")) == [f"2026-12", *[f"2027-0{m}" for m in range(1, 9)]]
    assert df["nino34"].iloc[0] == pytest.approx(3.0, abs=1e-5)
    assert df["dmi"].iloc[0] == pytest.approx(0.4, abs=1e-5)


def test_build_outlook_seasons_and_ethiopia(tmp_path):
    mean = nm.file_indices(_nmme_file(tmp_path, "NMME", [3.0, 2.8, 2.5, 2.0, 1.6, 1.2, 0.8, 0.4, 0.0]))
    a = nm.file_indices(_nmme_file(tmp_path, "A", [3.2, 3.0, 2.7, 2.2, 1.8, 1.4, 1.0, 0.6, 0.2]))
    b = nm.file_indices(_nmme_file(tmp_path, "B", [2.8, 2.6, 2.3, 1.8, 1.4, 1.0, 0.6, 0.2, -0.2]))
    out = nm.build_outlook("202612", {"NMME": mean, "A": a, "B": b})
    assert out["run"] == "2026-12" and len(out["targets"]) == 9
    assert [m["key"] for m in out["models"]] == ["A", "B"]
    labels = [s["label"] for s in out["seasons"]]
    assert labels[0] == "DJF 2026–27" and labels[1] == "JFM 2027" and labels[-1] == "JJA 2027"
    djf = out["seasons"][0]
    assert djf["lead"] == 1 and djf["nino34"] == pytest.approx(2.77, abs=0.01)
    assert djf["model_min"] < djf["nino34"] < djf["model_max"]
    assert djf["probs"]["el_nino"] == 100
    eth = {e["season"]: e for e in out["ethiopia_seasons"]}
    assert set(eth) == {"belg", "kiremt"}  # no Bega: Oct-Dec 2027 is past the horizon
    assert eth["belg"]["covered"] == "FMAM" and not eth["belg"]["partial"]
    assert eth["kiremt"]["covered"] == "JJA" and eth["kiremt"]["partial"]
    assert eth["kiremt"]["nino34"] == pytest.approx(0.4, abs=0.01)


def test_build_outlook_without_mean_file(tmp_path):
    a = nm.file_indices(_nmme_file(tmp_path, "A", [1.0] * 9))
    b = nm.file_indices(_nmme_file(tmp_path, "B", [0.0] * 9))
    out = nm.build_outlook("202612", {"A": a, "B": b})
    assert out["mean"]["nino34"][0] == pytest.approx(0.5, abs=0.01)


def test_file_indices_ignores_unmasked_land(tmp_path):
    """Some CPC runs leave land unmasked (absolute temperatures, fill values):
    Sumatra and Java sit inside the IOD East box and must not reach the DMI."""
    path = _nmme_file(tmp_path, "NMME", [1.0] * 9)
    with xr.open_dataset(path) as ds:
        ds = ds.load()
    f = ds["fcst"].values
    lat, lon = ds["lat"].values, ds["lon"].values
    land = (lat[:, None] >= -8) & (lat[:, None] <= -2) & (lon[None, :] >= 100) & (lon[None, :] <= 106)
    f[:9, land] = 285.0
    f[:9, (lat[:, None] == -9) & (lon[None, :] == 108)] = -4.2e13
    ds["fcst"].values = f
    bad = tmp_path / "bad.nc"
    ds.to_netcdf(bad)
    df = nm.file_indices(bad)
    assert df["dmi"].iloc[0] == pytest.approx(0.4, abs=1e-5)
    assert df["nino34"].iloc[0] == pytest.approx(1.0, abs=1e-5)


def test_iod_category_probs():
    p = nm.iod_category_probs(0.0, 0.4)
    assert p["negative"] == p["positive"] == 16 and p["neutral"] == 68
    p = nm.iod_category_probs(1.2, 0.3)
    assert p["positive"] == 100 and p["negative"] == 0
    for m in (-1.0, -0.2, 0.3, 0.9):
        q = nm.iod_category_probs(m, 0.5)
        assert q["negative"] + q["neutral"] + q["positive"] == 100


def test_iod_error_grows_with_the_forecast_and_stops_at_the_cap():
    floor = nm.IOD_ERROR_FLOOR_BY_LEAD[1]
    assert nm._iod_error_sd(1, "2026-12", 0.0) == pytest.approx(floor)
    small, mid = nm._iod_error_sd(1, "2026-12", 0.3), nm._iod_error_sd(1, "2026-12", -0.6)
    assert floor < small < mid  # the sign does not matter
    cap = nm._iod_error_sd(1, "2026-12", nm.IOD_AMP_CAP)
    assert nm._iod_error_sd(1, "2026-12", 3.0) == pytest.approx(cap)
    assert cap == pytest.approx((floor ** 2 + (nm.IOD_AMP_K * nm.IOD_AMP_CAP) ** 2) ** 0.5)
    # Runs started February-May use the wider spring floor.
    assert nm._iod_error_sd(6, "2027-03", 0.0) > nm._iod_error_sd(6, "2026-12", 0.0)
    # A strong forecast is still near-certain; one at the threshold is a coin toss.
    assert nm.iod_category_probs(1.5, nm._iod_error_sd(2, "2026-09", 1.5))["positive"] >= 95
    assert 45 <= nm.iod_category_probs(0.4, nm._iod_error_sd(2, "2026-09", 0.4))["positive"] <= 55


def test_with_iod_probs_widens_with_lead(tmp_path):
    mean = nm.file_indices(_nmme_file(tmp_path, "NMME", [3.0, 2.8, 2.5, 2.0, 1.6, 1.2, 0.8, 0.4, 0.0]))
    out = nm.with_iod_probs(nm.build_outlook("202612", {"NMME": mean}))
    assert out["iod_threshold"] == 0.4 and "DMI" in out["iod_method"]
    first, last = out["seasons"][0], out["seasons"][-1]
    assert first["iod_sd"] < last["iod_sd"] and not out["iod_spring_run"]
    # A run started in March uses the wider spring-barrier errors.
    spring = nm.with_iod_probs({**nm.build_outlook("202612", {"NMME": mean}), "run": "2027-03"})
    assert spring["iod_spring_run"] and spring["seasons"][-1]["iod_sd"] > last["iod_sd"]
    # DMI is 0.4 (exactly the threshold) throughout: about half positive.
    assert 45 <= first["iod_probs"]["positive"] <= 55
    for e in out["ethiopia_seasons"]:
        assert sum(e["iod_probs"].values()) == 100


def test_load_outlook_adds_iod_probs_to_seed():
    out = nm.load_outlook()
    assert out is not None
    assert all("iod_probs" in s for s in out["seasons"] if s.get("dmi") is not None)


# --------------------------------------------------------------------------
# Diagnostics
# --------------------------------------------------------------------------

CPC_TABLE = """OUTGOING LONG WAVE RADIATION EQUATOR/160E-160W
                    ORIGINAL        DATA

YEAR   JAN   FEB   MAR   APR   MAY   JUN   JUL   AUG   SEP   OCT   NOV   DEC
2025  40.0  41.0  42.0  43.0  44.0  45.0  46.0  47.0  48.0  49.0  50.0  51.0
2026  42.7  53.1-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9
OUTGOING LONG WAVE RADIATION EQUATOR/160E-160W
                    STANDARDIZED    DATA

YEAR   JAN   FEB   MAR   APR   MAY   JUN   JUL   AUG   SEP   OCT   NOV   DEC
2025   0.1   0.2   0.3   0.4   0.5   0.6   0.7   0.8   0.9   1.0   1.1   1.2
2026  -1.3   1.2-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9-999.9
"""


def test_parse_cpc_monthly_table_sections():
    orig = diag.parse_cpc_monthly_table(CPC_TABLE, "ORIGINAL")
    std = diag.parse_cpc_monthly_table(CPC_TABLE, "STANDARDIZED")
    assert len(orig) == 14 and orig.iloc[-1] == pytest.approx(53.1)
    assert len(std) == 14 and std.loc["2026-01-01"] == pytest.approx(-1.3) and std.iloc[-1] == pytest.approx(1.2)
    with pytest.raises(ValueError):
        diag.parse_cpc_monthly_table(CPC_TABLE, "ANOMALY")


def test_parse_heat_content():
    text = """Equtorial Upper 300m temperature Average anomaly
YR    MON   130E-80W   160E-80W   180W-100W
2026    9     2.23      2.93       3.39
2026   10     2.12      2.91       3.31
"""
    df = diag.parse_heat_content(text)
    assert list(df.columns) == ["130E-80W", "160E-80W", "180W-100W"]
    assert df.loc["2026-10-01", "160E-80W"] == pytest.approx(2.91)


def _series(values, end="2026-11-01"):
    return pd.Series(values, index=pd.date_range(end=end, periods=len(values), freq="MS"))


def test_coupling_verdicts():
    strong = {"soi": _series([-1.0, -1.5, -1.2]), "olr": _series([-1.0, -1.0, -1.3]), "u850": _series([-3.0, -3.4, -3.3])}
    c = diag.coupling(strong, "El Niño")
    assert c["verdict"] == "strong" and c["agree"] == 3
    assert {i["key"]: i["el_nino_like"] for i in c["items"]}["u850"] == pytest.approx(3.23, abs=0.01)
    weak = {"soi": _series([0.1, 0.0, 0.2]), "olr": _series([0.3, 0.1, 0.0]), "u850": _series([-1.0, -0.8, -0.9])}
    assert diag.coupling(weak, "El Niño")["verdict"] == "weak"
    assert diag.coupling(weak, "Neutral")["verdict"] == "neutral"
    la = {"soi": _series([1.2, 1.0, 1.4]), "olr": _series([0.9, 0.8, 1.0]), "u850": _series([0.2, 0.0, 0.1])}
    c = diag.coupling(la, "La Niña")
    assert c["verdict"] == "coupled" and c["agree"] == 2


def test_build_diagnostics_shapes():
    n = 70
    atm = {k: _series(np.linspace(0, -1, n)) for k in diag.ATMOS}
    heat = pd.DataFrame({c: np.linspace(0, 2, n) for c in ("130E-80W", "160E-80W", "180W-100W")},
                        index=pd.date_range(end="2026-11-01", periods=n, freq="MS"))
    heat.iloc[-2:, :] = [[1.8] * 3, [1.5] * 3]
    oni = _series(np.full(n, 2.7))
    out = diag.build_diagnostics(atm, oni - 0.5, oni, heat)
    assert len(out["months"]) == diag.KEEP_MONTHS and out["months"][-1] == "2026-11"
    assert all(len(a["values"]) == diag.KEEP_MONTHS for a in out["atmosphere"])
    assert out["coupling"]["phase"] == "El Niño"
    hc = out["heat_content"]
    assert hc["latest"] == 1.5 and hc["peak_month"] == "2026-09" and hc["change_3m"] < 0
    assert out["roni"]["latest"] == pytest.approx(2.2) and out["roni"]["latest_oni"] == pytest.approx(2.7)
    # The whole RONI too (for the RONI check), not just the panel's months.
    rs = out["roni_series"]
    assert len(rs["values"]) == n and rs["start"] == oni.index[0].strftime("%Y-%m")
    assert diag.build_diagnostics(atm, None, oni, heat)["roni_series"] is None


def test_build_hovmoller():
    time = pd.date_range("1990-01-01", "2026-11-01", freq="MS")
    lat = np.arange(-12.0, 13.0, 2.0)
    lon = np.arange(0.0, 360.0, 2.0)
    month_cycle = np.sin(2 * np.pi * (time.month.values - 1) / 12)[:, None, None]
    data = 27.0 + month_cycle + np.zeros((time.size, lat.size, lon.size))
    # The last 3 months are 2 degC warmer east of the date line.
    data[-3:, :, lon >= 180] += 2.0
    sst = xr.DataArray(data, coords={"time": time, "lat": lat, "lon": lon}, dims=("time", "lat", "lon"))
    out = diag.build_hovmoller(sst, months=12)
    assert out["months"][-1] == "2026-11" and len(out["months"]) == 12
    lons = out["lons"]
    assert lons[0] == 120.0 and lons[-1] == 280.0
    last = out["anom"][-1]
    assert last[lons.index(200.0)] == pytest.approx(2.0, abs=0.01)
    assert last[lons.index(150.0)] == pytest.approx(0.0, abs=0.01)
    assert out["anom"][0][lons.index(200.0)] == pytest.approx(0.0, abs=0.01)


def test_degenerate_ersst_is_rejected():
    from app.services.ocean.sources import has_interannual_signal

    time = pd.date_range("1990-01-01", "2000-12-01", freq="MS")
    cycle = np.sin(2 * np.pi * (time.month.values - 1) / 12)[:, None, None]
    flat = xr.DataArray(27 + cycle + np.zeros((time.size, 3, 4)), coords={"time": time, "lat": [-2.0, 0.0, 2.0], "lon": [0.0, 2.0, 4.0, 6.0]},
                        dims=("time", "lat", "lon"))
    assert not has_interannual_signal(flat)
    rng = np.random.default_rng(1)
    real = flat + rng.normal(0, 0.3, size=(time.size, 1, 1))
    assert has_interannual_signal(real)
