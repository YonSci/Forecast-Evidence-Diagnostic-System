"""Every netCDF-C / HDF5 call takes one process-wide lock (app.services.ncsafe):
two threads opening different files at once crashed the API (SIGSEGV)."""
import threading
import time

import xarray as xr
from xarray.backends import locks
from xarray.backends import netCDF4_ as nc4_backend

from app.config import STATIC_DATA
from app.services.ncsafe import NC_LOCK

FILE = STATIC_DATA / "rainfall" / "chirps_monthly_eth.nc"


def test_xarray_locks_are_the_shared_lock():
    assert locks.HDF5_LOCK.lock is NC_LOCK
    assert locks.NETCDFC_LOCK.lock is NC_LOCK
    assert getattr(nc4_backend.CachingFileManager, "_nc_safe", False)


def test_open_waits_for_the_lock():
    """An open in another thread waits while the lock is held elsewhere (our
    direct netCDF4 reads hold it as HDF5_LOCK)."""
    opened = threading.Event()

    def open_file():
        with xr.open_dataset(FILE, decode_times=False) as ds:
            ds["time"].values
        opened.set()

    with locks.HDF5_LOCK:
        t = threading.Thread(target=open_file)
        t.start()
        time.sleep(0.5)
        assert not opened.is_set()
    t.join(10)
    assert opened.is_set()


def test_lock_is_reentrant_and_reports_state():
    assert not NC_LOCK.locked()
    with NC_LOCK:
        # Opening (which reads coordinates under the same lock) while holding it.
        with xr.open_dataset(FILE, decode_times=False) as ds:
            assert ds.sizes["time"] > 0
        assert NC_LOCK.locked()
    assert not NC_LOCK.locked()


def test_concurrent_opens_and_reads():
    errors = []

    def work():
        try:
            for _ in range(5):
                with xr.open_dataset(FILE, decode_times=False) as ds:
                    float(ds["precip"].isel(time=-1).mean()) if "precip" in ds else ds["time"].values
        except Exception as exc:  # pragma: no cover - reported below
            errors.append(exc)

    threads = [threading.Thread(target=work) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert not errors
    assert not NC_LOCK.locked()
