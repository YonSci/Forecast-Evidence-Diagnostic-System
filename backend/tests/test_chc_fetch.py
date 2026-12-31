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


# --------------------------------------------------------------------------
# CHIRPS v3.0, where v2.0 (ended after Dec 2026) has no dekad


@pytest.fixture(autouse=True)
def small_v3_grid(monkeypatch):
    """A 20 x 20 degree stand-in for the 7200 x 2400 global v3.0 grid."""
    monkeypatch.setattr(sp, "V3_GRID", {"width": 400, "height": 400, "step": 0.05, "west": 30.0, "north": 20.0})


def _v3_tif(path, field, scale=0.05, west=None, north=None):
    from PIL import Image

    west = sp.V3_GRID["west"] if west is None else west
    north = sp.V3_GRID["north"] if north is None else north

    im = Image.fromarray(field.astype("float32"), mode="F")
    im.save(path, compression="tiff_lzw", tiffinfo={33550: (scale, scale, 0.0), 33922: (0.0, 0.0, 0.0, west, north, 0.0)})
    return path


def _v3_field():
    """A v3.0-shaped field whose value is the cell's latitude, with the sea
    (-9999) on the westernmost column."""
    g = sp.V3_GRID
    lat = g["north"] - g["step"] / 2 - g["step"] * np.arange(g["height"])
    f = np.repeat(lat[:, None], g["width"], axis=1)
    f[:, 0] = -9999.0
    return f


def test_v3_tif_lands_on_our_grid(tmp_path):
    lat = np.arange(3.125, 15.5, 0.25)
    lon = np.arange(33.125, 48.5, 0.25)
    got = sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", _v3_field()), lat, lon)
    assert got.shape == (lat.size, lon.size)
    # Each 0.25-degree cell is the mean of its 5 x 5 v3.0 cells: its own centre latitude.
    assert np.allclose(got, lat[:, None], atol=1e-4)


def test_a_shifted_v3_grid_is_an_error_not_a_shifted_map(tmp_path):
    lat, lon = np.arange(3.125, 15.5, 0.25), np.arange(33.125, 48.5, 0.25)
    with pytest.raises(ValueError, match="grid"):
        sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", _v3_field(), west=sp.V3_GRID["west"] + 0.05), lat, lon)


def test_a_v3_file_with_no_rain_over_ethiopia_is_refused(tmp_path):
    # As CHC's first 11-20 Dec 2026 Africa file: figures elsewhere, none over Ethiopia.
    # (Here the westernmost column is sea and columns from 32 E are blank.)
    lat, lon = np.arange(3.125, 15.5, 0.25), np.arange(33.125, 48.5, 0.25)
    f = _v3_field()
    g = sp.V3_GRID
    rows = slice(int((g["north"] - 16) / g["step"]), int((g["north"] - 2) / g["step"]))
    f[rows, int((32 - g["west"]) / g["step"]):] = -9999.0
    with pytest.raises(ValueError, match="only 0% of the cells over Ethiopia"):
        sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", f), lat, lon)


def test_a_stored_blank_dekad_is_fetched_again(tmp_path, monkeypatch):
    monkeypatch.setattr(sp, "FINAL_PATH", tmp_path / "final.nc")
    monkeypatch.setattr(sp, "PRELIM_PATH", tmp_path / "prelim.nc")
    monkeypatch.setattr(sp, "STATUS_PATH", tmp_path / "status.json")
    monkeypatch.setattr(sp, "_sleep", lambda s: None)
    sp._state.clear()
    static = sp._read_nc(sp.DATA_PATH, coords_only=True)
    last = int(static["dek"][-1])
    shape = (static["lat"].size, static["lon"].size)
    sp._write_compact(sp.PRELIM_PATH, [last + 1, last + 2], np.stack([np.full(shape, 1.0), np.full(shape, np.nan)]),
                      static["lat"], static["lon"], [2, 3])

    def iridl_down(req, timeout=None):
        raise OSError("IRIDL down")

    monkeypatch.setattr(sp.urllib.request, "urlopen", iridl_down)
    asked = []
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: None)
    monkeypatch.setattr(sp, "fetch_prelim_v3", lambda i, lat, lon: asked.append(i) or (np.full(shape, 2.0) if i == last + 2 else None))
    now = datetime.combine(sp.dekad_start(last + 4), datetime.min.time(), tzinfo=timezone.utc)
    sp.update_dekads(force=True, now=now)
    assert asked[0] == last + 2
    f = sp._read_nc(sp.PRELIM_PATH)
    assert list(f["dek"]) == [last + 1, last + 2] and np.allclose(f["p"][1], 2.0)
    sp._state.clear()


def test_v3_fills_in_only_where_v2_has_no_dekad(tmp_path, monkeypatch):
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
    # v2.0 has only the first new dekad; v3.0 has the next two, then none.
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: np.full(shape, 1.0) if i == last + 1 else None)
    monkeypatch.setattr(sp, "fetch_prelim_v3", lambda i, lat, lon: np.full(shape, 3.0) if i <= last + 3 else None)
    now = datetime.combine(sp.dekad_start(last + 6), datetime.min.time(), tzinfo=timezone.utc)
    st = sp.update_dekads(now=now)
    assert st["last_prelim_dekad"] == sp.dekad_str(last + 3)
    assert st["v3_from_dekad"] == sp.dekad_str(last + 2)
    f = sp._read_nc(sp.PRELIM_PATH)
    assert list(f["dek"]) == [last + 1, last + 2, last + 3] and list(f["version"]) == [2, 3, 3]

    d = sp._data()
    assert d["v3_from"] == last + 2 and d["v3_dekads"] == [last + 2, last + 3]
    src = sp.source_text(sp.SOURCE, d)
    assert src.startswith(sp.SOURCE) and f"from {sp.dekad_label(last + 2)} CHIRPS v3.0" in src

    # The next check keeps each dekad's version and does not fetch them again.
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: pytest.fail("refetched") if i <= last + 3 else None)
    sp.update_dekads(now=now + timedelta(hours=13))
    assert list(sp._read_nc(sp.PRELIM_PATH)["version"]) == [2, 3, 3]
    sp._state.clear()


def test_v2_only_files_read_as_v2(tmp_path):
    lat, lon = np.arange(3.125, 4.0, 0.25), np.arange(33.125, 34.0, 0.25)
    path = tmp_path / "old.nc"
    sp._write_compact(path, [5, 6], np.ones((2, lat.size, lon.size)), lat, lon)
    assert list(sp._read_nc(path)["version"]) == [2, 2]
