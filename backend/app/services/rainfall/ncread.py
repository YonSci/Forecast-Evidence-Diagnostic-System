"""Reading the committed CHIRPS files without large temporary copies.

The committed monthly and dekadal files store rain as int16 tenths of a mm
(scale_factor 0.1, _FillValue -32768). netCDF4's own unpacking builds a
float64 masked array of the whole variable (40 MB for the dekads, plus its
mask), which callers then copy again to float32: ~90 MB at once for a 19 MB
result, at start-up and again whenever new dekads arrive. unpack() does the
same arithmetic (float64 scale and offset, then the cast, fill values to
NaN) a block of time steps at a time, so the values are identical and only
the result is held whole.
"""
from __future__ import annotations

import numpy as np

BLOCK = 120  # time steps per block: ~3 MB of float64 on the 49 x 62 grid


def unpack(var, dtype: str = "float32", block: int = BLOCK) -> np.ndarray:
    """An open netCDF4 variable (time first) as `dtype`, scaled and offset as
    its attributes say, with _FillValue / missing_value as NaN: what
    np.ma.filled(var[:].astype(dtype), nan) gives, block by block."""
    attrs = set(var.ncattrs())
    if not np.issubdtype(var.dtype, np.integer) or var.ndim == 0 or attrs & {"valid_min", "valid_max", "valid_range"}:
        v = var[:]  # not packed (or unusual): netCDF4's own unpacking
        return np.ma.filled(v.astype(dtype), np.nan) if np.ma.isMaskedArray(v) else np.asarray(v, dtype=dtype)
    scale = var.getncattr("scale_factor") if "scale_factor" in attrs else None
    offset = var.getncattr("add_offset") if "add_offset" in attrs else None
    fills = [var.getncattr(k) for k in ("_FillValue", "missing_value") if k in attrs]
    out = np.empty(var.shape, dtype=dtype)
    var.set_auto_maskandscale(False)
    try:
        for i in range(0, var.shape[0], block):
            raw = np.asarray(var[i : i + block])
            x = raw.astype("float64") if scale is not None or offset is not None else raw.astype(dtype)
            if scale is not None:
                x *= scale
            if offset is not None:
                x += offset
            x = x.astype(dtype, copy=False)
            for f in fills:
                x[np.isin(raw, np.atleast_1d(f))] = np.nan
            out[i : i + block] = x
    finally:
        var.set_auto_maskandscale(True)
    return out
