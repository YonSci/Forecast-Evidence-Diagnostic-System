"""CHC's CHIRPS v3.0 dekads: GeoTIFFs downloaded whole and read from disk on
our grid, retried when a transfer fails, refused when they have no rain over
Ethiopia, and the dekads already fetched kept when a later one fails. Dekads
stored from CHIRPS v2.0 (before the record moved to v3.0) are never used."""
import io
from datetime import datetime, timedelta, timezone

import netCDF4
import numpy as np
import pytest

from app.services.rainfall import season_progress as sp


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


@pytest.fixture(autouse=True)
def small_v3_grids(monkeypatch):
    """20 x 20 degree stand-ins for CHC's global (7200 x 2400) and Africa (1500 x 1600) grids."""
    monkeypatch.setattr(sp, "V3_GRID", {"width": 400, "height": 400, "step": 0.05, "west": 30.0, "north": 20.0})
    monkeypatch.setattr(sp, "V3_AFRICA_GRID", {"width": 360, "height": 360, "step": 0.05, "west": 31.0, "north": 17.0})


@pytest.fixture
def stores(tmp_path, monkeypatch):
    monkeypatch.setattr(sp, "FINAL_PATH", tmp_path / "final.nc")
    monkeypatch.setattr(sp, "PRELIM_PATH", tmp_path / "prelim.nc")
    monkeypatch.setattr(sp, "STATUS_PATH", tmp_path / "status.json")
    monkeypatch.setattr(sp, "_sleep", lambda s: None)
    sp._state.clear()
    static = sp._read_nc(sp.DATA_PATH, coords_only=True)
    yield static, int(static["dek"][-1]), (static["lat"].size, static["lon"].size)
    sp._state.clear()


def _v3_tif(path, field, g, scale=0.05, west=None):
    from PIL import Image

    im = Image.fromarray(field.astype("float32"), mode="F")
    im.save(path, compression="tiff_lzw",
            tiffinfo={33550: (scale, scale, 0.0), 33922: (0.0, 0.0, 0.0, g["west"] if west is None else west, g["north"], 0.0)})
    return path


def _v3_field(g):
    """A v3.0-shaped field whose value is the cell's latitude, with the sea
    (-9999) on the westernmost column."""
    lat = g["north"] - g["step"] / 2 - g["step"] * np.arange(g["height"])
    f = np.repeat(lat[:, None], g["width"], axis=1)
    f[:, 0] = -9999.0
    return f


LAT, LON = np.arange(3.125, 15.5, 0.25), np.arange(33.125, 48.5, 0.25)


def test_v3_tif_lands_on_our_grid(tmp_path):
    for g in (sp.V3_GRID, sp.V3_AFRICA_GRID):
        got = sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", _v3_field(g), g), LAT, LON, g)
        assert got.shape == (LAT.size, LON.size)
        # Each 0.25-degree cell is the mean of its 5 x 5 v3.0 cells: its own centre latitude.
        assert np.allclose(got, LAT[:, None], atol=1e-4)


def test_a_shifted_v3_grid_is_an_error_not_a_shifted_map(tmp_path):
    g = sp.V3_GRID
    with pytest.raises(ValueError, match="grid"):
        sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", _v3_field(g), g, west=g["west"] + 0.05), LAT, LON)
    # An Africa file read as a global one (or the other way round) is refused too.
    a = sp.V3_AFRICA_GRID
    with pytest.raises(ValueError, match="unexpected v3.0"):
        sp.read_v3_tif(_v3_tif(tmp_path / "af.tif", _v3_field(a), a), LAT, LON, sp.V3_GRID)


def test_a_v3_file_with_no_rain_over_ethiopia_is_refused(tmp_path):
    # As CHC's first 11-20 Dec 2026 Africa file: figures elsewhere, none over Ethiopia.
    g = sp.V3_GRID
    f = _v3_field(g)
    rows = slice(int((g["north"] - 16) / g["step"]), int((g["north"] - 2) / g["step"]))
    f[rows, int((32 - g["west"]) / g["step"]):] = -9999.0
    with pytest.raises(ValueError, match="only 0% of the cells over Ethiopia"):
        sp.read_v3_tif(_v3_tif(tmp_path / "v3.tif", f, g), LAT, LON)


def test_fetch_final_and_prelim_read_their_own_files(tmp_path, grid, downloads, monkeypatch):
    lat, lon = grid
    files = {"africa": _v3_tif(tmp_path / "af.tif", _v3_field(sp.V3_AFRICA_GRID), sp.V3_AFRICA_GRID),
             "global": _v3_tif(tmp_path / "gl.tif", _v3_field(sp.V3_GRID), sp.V3_GRID)}
    asked = []

    def fake_urlopen(req, timeout=None):
        asked.append((req.get_method(), req.full_url))
        if req.get_method() == "HEAD":
            return _Resp(b"")
        return _Resp(files["africa" if "/dekads/africa/" in req.full_url else "global"].read_bytes())

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    i = sp.dekad_index(2026, 11, 3)
    got = sp.fetch_final(i, lat, lon)
    assert [m for m, _ in asked] == ["HEAD", "GET"] and asked[1][1].endswith("/v3.0/dekads/africa/tifs/chirps-v3.0.2026.11.3.tif")
    assert np.allclose(got, lat[:, None], atol=1e-4)
    asked.clear()
    got = sp.fetch_prelim(i, lat, lon)
    assert asked[1][1].endswith("/v3.0/prelim/dekads/global/tifs/chirps-v3.0.2026.11.3.tif")
    assert np.allclose(got, lat[:, None], atol=1e-4)
    assert not any(downloads.iterdir())  # the files are not kept


def test_cut_off_download_is_an_error(tmp_path, grid, downloads, monkeypatch):
    body = _v3_tif(tmp_path / "gl.tif", _v3_field(sp.V3_GRID), sp.V3_GRID).read_bytes()

    def fake_urlopen(req, timeout=None):
        if req.get_method() == "HEAD":
            return _Resp(b"")
        return _Resp(body[: len(body) // 2], length=len(body))  # the server stops half-way

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(OSError, match="incomplete download"):
        sp.fetch_prelim(sp.dekad_index(2026, 11, 3), *grid)
    assert not any(downloads.iterdir())


def test_not_out_yet_is_none(grid, downloads, monkeypatch):
    import urllib.error

    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)

    monkeypatch.setattr(sp.urllib.request, "urlopen", fake_urlopen)
    assert sp.fetch_prelim(sp.dekad_index(2026, 12, 2), *grid) is None
    assert sp.fetch_final(sp.dekad_index(2026, 12, 2), *grid) is None


def test_retry_then_success(grid, monkeypatch):
    calls, waits = [], []

    def flaky(i, lat, lon):
        calls.append(i)
        if len(calls) < 3:
            raise OSError("cannot identify image file")
        return np.ones((lat.size, lon.size))

    monkeypatch.setattr(sp, "_sleep", waits.append)
    got = sp._fetch_retrying(flaky, 5, *grid)
    assert got is not None and len(calls) == 3 and waits == list(sp.PRELIM_RETRY_WAITS)


def test_retry_gives_up(grid, monkeypatch):
    def broken(i, lat, lon):
        raise OSError("timed out")

    monkeypatch.setattr(sp, "_sleep", lambda s: None)
    with pytest.raises(OSError, match="timed out"):
        sp._fetch_retrying(broken, 5, *grid)


def test_dekads_fetched_before_a_failure_are_kept(stores, monkeypatch):
    static, last, shape = stores
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: None)  # no final dekad out yet
    asked = []

    def chc(i, lat, lon):  # the third new dekad fails every time
        asked.append(i)
        if i == last + 3:
            raise OSError("cannot identify image file")
        return np.full(shape, float(i - last))

    monkeypatch.setattr(sp, "fetch_prelim", chc)
    now = datetime.combine(sp.dekad_start(last + 5), datetime.min.time(), tzinfo=timezone.utc)
    st = sp.update_dekads(now=now)
    assert st["status"] == "error" and f"prelim {sp.dekad_str(last + 3)}" in st["error"]
    assert st["last_prelim_dekad"] == sp.dekad_str(last + 2)  # 1st and 2nd kept
    d = sp._read_nc(sp.PRELIM_PATH)
    assert list(d["dek"]) == [last + 1, last + 2] and np.allclose(d["p"][1], 2.0) and list(d["version"]) == [3, 3]
    assert asked.count(last + 3) == 1 + len(sp.PRELIM_RETRY_WAITS)

    # An hour later only the missing dekads are fetched.
    asked.clear()
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: asked.append(i) or np.full(shape, float(i - last)))
    st = sp.update_dekads(now=now + timedelta(minutes=61))
    assert asked[0] == last + 3 and last + 1 not in asked
    assert sp.dekad_str(last + 4) == st["last_prelim_dekad"]


def test_final_dekads_replace_preliminary_ones(stores, monkeypatch):
    static, last, shape = stores
    sp._write_compact(sp.PRELIM_PATH, [last + 1, last + 2, last + 3], np.stack([np.full(shape, 9.0)] * 3),
                      static["lat"], static["lon"])
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: np.full(shape, 1.0) if i <= last + 2 else None)
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: pytest.fail(f"refetched {i}"))
    now = datetime.combine(sp.dekad_start(last + 4), datetime.min.time(), tzinfo=timezone.utc)
    st = sp.update_dekads(now=now)
    assert st["status"] == "ok" and st["last_final_dekad"] == sp.dekad_str(last + 2)
    assert st["last_prelim_dekad"] == sp.dekad_str(last + 3)
    assert list(sp._read_nc(sp.PRELIM_PATH)["dek"]) == [last + 3]  # the two now final are dropped
    d = sp._data()
    assert list(d["dek"][-3:]) == [last + 1, last + 2, last + 3] and d["prelim_from"] == last + 3
    assert np.allclose(d["p"][-3], 1.0) and np.allclose(d["p"][-1], 9.0)
    # Months are built from the final dekads only.
    rec = sp.final_record()
    assert int(rec["dek"][-1]) == last + 2


def test_v2_dekads_from_before_the_move_are_never_used(stores, monkeypatch):
    static, last, shape = stores
    # A runtime store from before the move: one v2.0 dekad, then a v3.0 one.
    sp._write_compact(sp.PRELIM_PATH, [last + 1, last + 2], np.stack([np.full(shape, 1.0), np.full(shape, 3.0)]),
                      static["lat"], static["lon"], [2, 3])
    # ... and IRIDL's own final-dekad netCDF (v2.0).
    with netCDF4.Dataset(sp.FINAL_PATH, "w") as ds:
        ds.createDimension("T", 1)
        ds.createVariable("T", "f4", ("T",))[:] = [1]
        ds.createVariable("prcp", "f4", ("T",))[:] = [1]
    d = sp._data()
    assert int(d["dek"][-1]) == last and d["prelim_from"] is None  # the v2.0 dekad breaks the run

    asked = []
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: None)
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: asked.append(i) or (np.full(shape, 2.0) if i == last + 1 else None))
    now = datetime.combine(sp.dekad_start(last + 4), datetime.min.time(), tzinfo=timezone.utc)
    sp.update_dekads(now=now)
    assert asked == [last + 1, last + 3]  # the v2.0 dekad fetched again as v3.0; the stored v3.0 one kept
    assert not sp.FINAL_PATH.exists()  # the v2.0 final file is gone
    f = sp._read_nc(sp.PRELIM_PATH)
    assert list(f["dek"]) == [last + 1, last + 2] and list(f["version"]) == [3, 3] and np.allclose(f["p"][0], 2.0)


def test_a_stored_blank_dekad_is_fetched_again(stores, monkeypatch):
    static, last, shape = stores
    sp._write_compact(sp.PRELIM_PATH, [last + 1, last + 2], np.stack([np.full(shape, 1.0), np.full(shape, np.nan)]),
                      static["lat"], static["lon"])
    asked = []
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: None)
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: asked.append(i) or (np.full(shape, 2.0) if i == last + 2 else None))
    now = datetime.combine(sp.dekad_start(last + 4), datetime.min.time(), tzinfo=timezone.utc)
    sp.update_dekads(force=True, now=now)
    assert asked[0] == last + 2
    f = sp._read_nc(sp.PRELIM_PATH)
    assert list(f["dek"]) == [last + 1, last + 2] and np.allclose(f["p"][1], 2.0)


def test_an_unchanged_store_is_not_rewritten(stores, monkeypatch):
    static, last, shape = stores
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: None)
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: np.full(shape, 1.0) if i == last + 1 else None)
    now = datetime.combine(sp.dekad_start(last + 3), datetime.min.time(), tzinfo=timezone.utc)
    sp.update_dekads(now=now)
    before = sp.PRELIM_PATH.stat().st_mtime_ns
    sp.update_dekads(now=now + timedelta(hours=13))
    assert sp.PRELIM_PATH.stat().st_mtime_ns == before  # the products are not recomputed for nothing


def test_the_committed_record_is_v3():
    d = sp._read_nc(sp.DATA_PATH)
    assert (d["version"] == 3).all()
    assert sp.overview()["chirps_version"] == "3.0" and "CHIRPS v3.0" in sp.overview()["source"]


def test_a_status_from_before_v3_does_not_hold_the_update_back(stores, monkeypatch):
    """The v2.0 code's status file (no chirps_version) checked a moment ago:
    its dekads are ignored now, so the v3.0 fetch runs at once, and then the
    usual CHECK_EVERY applies."""
    import json

    static, last, shape = stores
    asked = []
    monkeypatch.setattr(sp, "fetch_final", lambda i, lat, lon: None)
    monkeypatch.setattr(sp, "fetch_prelim", lambda i, lat, lon: asked.append(i) or np.full(shape, 1.0))
    now = datetime.combine(sp.dekad_start(last + 3), datetime.min.time(), tzinfo=timezone.utc)
    sp.STATUS_PATH.write_text(json.dumps({"last_check": now.isoformat(), "status": "ok",
                                          "last_final_dekad": sp.dekad_str(last), "v3_from_dekad": "2026-12-2"}))
    st = sp.update_dekads(now=now)
    assert not st.get("skipped") and asked and st["chirps_version"] == "3.0"
    assert sp.update_dekads(now=now + timedelta(minutes=5)).get("skipped")
