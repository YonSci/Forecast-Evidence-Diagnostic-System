"""CHC preliminary dekads: downloaded whole and read from disk, retried when a
transfer fails, and the dekads already fetched kept when a later one fails."""
import io
from datetime import datetime, timedelta, timezone

import netCDF4
import numpy as np
import pytest

from app.services.rainfall import season_progress as sp


def _chc_file(path, lat, lon, rng):
    """A small CHC-like file: 0.05° cells around Ethiopia, ascending latitude."""
    # CHC's centres sit at 0.025 + 0.05 n: 0.1 below each 0.25° centre is one of them.
    slat = np.round(lat[0] - 0.4 + 0.05 * np.arange(int(round((lat[-1] - lat[0] + 0.8) / 0.05))), 3)
    slon = np.round(lon[0] - 0.4 + 0.05 * np.arange(int(round((lon[-1] - lon[0] + 0.8) / 0.05))), 3)
    p = rng.gamma(1.5, 20.0, size=(1, slat.size, slon.size)).astype("float32")
    p[0, :5, :5] = -9999.0  # CHC's sea / missing value
    with netCDF4.Dataset(path, "w") as ds:
        ds.createDimension("time", 1)
        ds.createDimension("latitude", slat.size)
        ds.createDimension("longitude", slon.size)
        ds.createVariable("latitude", "f4", ("latitude",))[:] = slat
        ds.createVariable("longitude", "f4", ("longitude",))[:] = slon
        ds.createVariable("precip", "f4", ("time", "latitude", "longitude"))[:] = p
    return slat.astype("float32").astype("float64"), slon.astype("float32").astype("float64"), p[0].astype("float64")


class _Resp(io.BytesIO):
    def __init__(self, body: bytes, length: int | None = None):
        super().__init__(body)
        self.headers = {"Content-Length": str(len(body) if length is None else length)}

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()
        return False


@pytest.fixture
def grid():
    c = sp._read_nc(sp.DATA_PATH, coords_only=True)
    return c["lat"], c["lon"]


@pytest.fixture
def downloads(tmp_path, monkeypatch):
    d = tmp_path / "chc_download"
    monkeypatch.setattr(sp, "PRELIM_DOWNLOAD_DIR", d)
    return d


def test_fetch_prelim_reads_the_downloaded_file(tmp_path, grid, downloads, monkeypatch):
    lat, lon = grid
    src = tmp_path / "chc.nc"
    slat, slon, p = _chc_file(src, lat, lon, np.random.default_rng(3))
    asked = []

    def fake_urlopen(req, timeout=None):
        asked.append(req.get_method())
        return _Resp(b"" if req.get_method() == "HEAD" else src.read_bytes())

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    got = sp.fetch_prelim(sp.dekad_index(2026, 11, 3), lat, lon)
    assert asked == ["HEAD", "GET"]
    p[p < 0] = np.nan
    i0, i1 = np.searchsorted(slat, lat[0] - 0.125), np.searchsorted(slat, lat[-1] + 0.125)
    j0, j1 = np.searchsorted(slon, lon[0] - 0.125), np.searchsorted(slon, lon[-1] + 0.125)
    want = sp.block_mean(p[i0:i1, j0:j1], slat[i0:i1], slon[j0:j1], lat, lon)
    assert got.shape == (lat.size, lon.size)
    assert np.allclose(got, want, equal_nan=True)
    assert not any(downloads.iterdir())  # the 57 MB file is not kept


def test_cut_off_download_is_an_error(tmp_path, grid, downloads, monkeypatch):
    lat, lon = grid
    src = tmp_path / "chc.nc"
    _chc_file(src, lat, lon, np.random.default_rng(4))
    body = src.read_bytes()

    def fake_urlopen(req, timeout=None):
        if req.get_method() == "HEAD":
            return _Resp(b"")
        return _Resp(body[: len(body) // 2], length=len(body))  # the server stops half-way

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(OSError, match="incomplete download"):
        sp.fetch_prelim(sp.dekad_index(2026, 11, 3), lat, lon)
    assert not any(downloads.iterdir())


def test_not_out_yet_is_none(grid, downloads, monkeypatch):
    import urllib.error

    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    assert sp.fetch_prelim(sp.dekad_index(2026, 12, 2), *grid) is None


def test_retry_then_success(grid, monkeypatch):
    calls, waits = [], []

    def flaky(i, lat, lon):
        calls.append(i)
        if len(calls) < 3:
            raise OSError("[Errno -51] NetCDF: Unknown file format")
        return np.ones((lat.size, lon.size))

    monkeypatch.setattr(sp, "fetch_prelim", flaky)
    monkeypatch.setattr(sp, "_sleep", waits.append)
    got = sp._fetch_prelim_retrying(5, *grid)
    assert got is not None and len(calls) == 3 and waits == list(sp.PRELIM_RETRY_WAITS)


def test_retry_gives_up(grid, monkeypatch):
    def broken(i, lat, lon):
        raise OSError("timed out")

    monkeypatch.setattr(sp, "fetch_prelim", broken)
    monkeypatch.setattr(sp, "_sleep", lambda s: None)
    with pytest.raises(OSError, match="timed out"):
        sp._fetch_prelim_retrying(5, *grid)


def test_dekads_fetched_before_a_failure_are_kept(tmp_path, monkeypatch):
    monkeypatch.setattr(sp, "FINAL_PATH", tmp_path / "final.nc")
    monkeypatch.setattr(sp, "PRELIM_PATH", tmp_path / "prelim.nc")
    monkeypatch.setattr(sp, "STATUS_PATH", tmp_path / "status.json")
    monkeypatch.setattr(sp, "_sleep", lambda s: None)
    sp._state.clear()
    static = sp._read_nc(sp.DATA_PATH, coords_only=True)
    last = int(static["dek"][-1])
    shape = (static["lat"].size, static["lon"].size)

    def iridl_down(req, timeout=None):
        raise OSError("IRIDL down")

    monkeypatch.setattr(sp.urllib.request, "urlopen", iridl_down)
    asked = []

    def chc(i, lat, lon):  # the third new dekad fails every time
        asked.append(i)
        if i == last + 3:
            raise OSError("[Errno -51] NetCDF: Unknown file format")
        return np.full(shape, float(i - last))

    monkeypatch.setattr(sp, "fetch_prelim", chc)
    now = datetime.combine(sp.dekad_start(last + 5), datetime.min.time(), tzinfo=timezone.utc)
    st = sp.update_dekads(now=now)
    assert st["status"] == "error" and f"prelim {sp.dekad_str(last + 3)}" in st["error"]
    assert st["last_prelim_dekad"] == sp.dekad_str(last + 2)  # 1st and 2nd kept
    d = sp._read_nc(sp.PRELIM_PATH)
    assert list(d["dek"]) == [last + 1, last + 2] and np.allclose(d["p"][1], 2.0)
    assert asked.count(last + 3) == 1 + len(sp.PRELIM_RETRY_WAITS)

    # An hour later only the missing dekads are fetched.
    asked.clear()
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: asked.append(i) or np.full(shape, float(i - last)))
    st = sp.update_dekads(now=now + timedelta(minutes=61))
    assert asked[0] == last + 3 and last + 1 not in asked
    assert sp.dekad_str(last + 4) == st["last_prelim_dekad"]
    sp._state.clear()
