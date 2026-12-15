"""ncread.unpack gives exactly what netCDF4's own unpacking gives."""
import netCDF4
import numpy as np
import pytest

from app.config import STATIC_DATA
from app.services.rainfall import ncread

FILES = [STATIC_DATA / "rainfall" / "chirps_dekad_eth.nc", STATIC_DATA / "rainfall" / "chirps_monthly_eth.nc"]


def _reference(v, dtype):
    a = v[:]
    return np.ma.filled(a.astype(dtype), np.nan) if np.ma.isMaskedArray(a) else np.asarray(a, dtype=dtype)


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.name)
@pytest.mark.parametrize("dtype", ["float32", "float64"])
@pytest.mark.parametrize("block", [ncread.BLOCK, 7])
def test_unpack_matches_netcdf4(path, dtype, block):
    with netCDF4.Dataset(path) as ds:
        want = _reference(ds["precip"], dtype)
        got = ncread.unpack(ds["precip"], dtype, block=block)
        assert ds["precip"].mask and ds["precip"].scale  # auto unpacking switched back on
    assert got.dtype == want.dtype and got.shape == want.shape
    assert np.array_equal(got, want, equal_nan=True)
    assert np.isnan(got).any()  # the fills (sea cells) are NaN


def test_unpack_fill_without_scale(tmp_path):
    path = tmp_path / "t.nc"
    with netCDF4.Dataset(path, "w") as ds:
        ds.createDimension("t", 5)
        v = ds.createVariable("x", "i2", ("t",), fill_value=np.int16(-1))
        v[:] = np.array([1, -1, 3, 4, 5], dtype="int16")
    with netCDF4.Dataset(path) as ds:
        got = ncread.unpack(ds["x"], "float32", block=2)
        want = _reference(ds["x"], "float32")
    assert np.array_equal(got, want, equal_nan=True) and np.isnan(got[1])


def test_coords_only_reads():
    from app.services.rainfall import drought, season_progress

    c = season_progress._read_nc(season_progress.DATA_PATH, coords_only=True)
    assert "p" not in c and c["lat"].size == 49 and c["lon"].size == 62 and c["dek"].size > 1000
    m = drought._read_nc(drought.DATA_PATH, coords_only=True)
    assert "p" not in m and m["months"].size > 500
