"""One lock for every netCDF-C / HDF5 call in the process.

netCDF-C and the HDF5 build inside the netCDF4 wheels are not thread-safe,
and netCDF4-python (1.7) releases the GIL around its C calls. xarray
serialises *reads* with its HDF5_LOCK / NETCDFC_LOCK, but opens and closes
every file under a lock of that file's own, and our direct netCDF4.Dataset
reads take HDF5_LOCK only. So two threads opening different files at once
(the SST-map prewarm and the OISST latest-day check, both over OPeNDAP)
crashed the API with a segmentation fault -- on Render that is a restart
onto a fresh disk.

Importing this module makes xarray's two locks one re-entrant lock and gives
every netCDF4 file manager that lock as well, so opens, reads, closes and our
own `with HDF5_LOCK, netCDF4.Dataset(...)` blocks all take turns. Re-entrant,
because xarray reads coordinates while a file is being opened, and our code
may open a file while it holds the lock. The cost: a slow OPeNDAP read holds
up other netCDF work for its duration (requests are served from caches).
"""
from __future__ import annotations

import threading


class _NCLock:
    """A re-entrant lock with the interface xarray's locks expose."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._depth = 0  # changed only while holding _lock

    def acquire(self, blocking: bool = True, timeout: float = -1) -> bool:
        ok = self._lock.acquire(blocking, timeout)
        if ok:
            self._depth += 1
        return ok

    def release(self) -> None:
        self._depth -= 1
        self._lock.release()

    def __enter__(self) -> bool:
        return self.acquire()

    def __exit__(self, *exc) -> None:
        self.release()

    def locked(self) -> bool:
        return self._depth > 0


NC_LOCK = _NCLock()


def _install() -> None:
    from xarray.backends import locks
    from xarray.backends import netCDF4_ as nc4_backend

    # xarray's read locks (SerializableLock wrappers) delegate to `.lock`.
    locks.HDF5_LOCK.lock = NC_LOCK
    locks.NETCDFC_LOCK.lock = NC_LOCK

    base = nc4_backend.CachingFileManager
    if getattr(base, "_nc_safe", False):
        return

    class LockedFileManager(base):  # type: ignore[misc, valid-type]
        """Opens and closes netCDF4 files under NC_LOCK."""

        _nc_safe = True

        def __init__(self, *args, **kwargs):
            if not kwargs.get("lock"):
                kwargs["lock"] = NC_LOCK
            super().__init__(*args, **kwargs)

    nc4_backend.CachingFileManager = LockedFileManager


_install()
