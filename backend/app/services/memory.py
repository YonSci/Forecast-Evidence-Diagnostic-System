"""Keeping the API's memory under the free server's 512 MB (Linux only).

glibc gives each thread its own malloc arena and keeps memory freed in it
for reuse rather than returning it, so a multi-threaded server's footprint
creeps up after every large temporary array. limit_arenas() (called before
any thread starts) caps the arenas at two, as MALLOC_ARENA_MAX=2 would;
trim() hands freed memory back to the system after a big rebuild. Both do
nothing on other systems or C libraries.
"""
from __future__ import annotations

import ctypes
import logging
import os
import sys

log = logging.getLogger(__name__)

_M_ARENA_MAX = -8  # mallopt() parameter, glibc malloc.h
ARENAS = 2


def _libc():
    if not sys.platform.startswith("linux"):
        return None
    try:
        libc = ctypes.CDLL("libc.so.6")
        return libc if hasattr(libc, "mallopt") and hasattr(libc, "malloc_trim") else None
    except OSError:
        return None


def limit_arenas() -> bool:
    """Cap glibc's malloc arenas unless MALLOC_ARENA_MAX is set already."""
    libc = _libc()
    if libc is None or "MALLOC_ARENA_MAX" in os.environ:
        return False
    ok = bool(libc.mallopt(_M_ARENA_MAX, ARENAS))
    if not ok:
        log.warning("mallopt(M_ARENA_MAX) failed")
    return ok


def trim() -> None:
    """Return freed heap memory to the system (after large rebuilds)."""
    libc = _libc()
    if libc is not None:
        try:
            libc.malloc_trim(0)
        except Exception:  # noqa: BLE001 - best effort
            pass
