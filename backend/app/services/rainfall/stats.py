"""Shared numeric helpers for the rainfall services."""
from __future__ import annotations

import numpy as np


def nanpercentile(a, q, axis: int = 0):
    """np.nanpercentile along `axis`, vectorized.

    np.nanpercentile makes one Python-level call per slice once any NaN is
    present: ~100,000 calls and over a minute for a season cube, several
    minutes on a small server. Here the slices are sorted once (NaNs last),
    grouped by how many values they hold, and each group goes through
    np.percentile as one NaN-free block. That is the computation
    np.nanpercentile does slice by slice (drop the NaNs, then the same
    linear-method percentile), so the results are identical; an all-NaN
    slice gives NaN.
    """
    a = np.moveaxis(np.asarray(a), axis, 0)
    nan = np.isnan(a)
    if not nan.any():
        return np.percentile(a, q, axis=0)
    qa = np.asarray(q)
    n = a.shape[0]
    flat = np.sort(a, axis=0).reshape(n, -1)
    count = (~nan).sum(axis=0).ravel()
    out = np.full(qa.shape + (count.size,), np.nan)
    dtype = None
    for k in np.unique(count):
        if k == 0:
            continue
        cols = np.flatnonzero(count == k)
        block = np.percentile(flat[:k, cols], q, axis=0)
        dtype = dtype or block.dtype
        out[..., cols] = block
    out = out.astype(dtype or np.percentile(np.zeros(1, a.dtype), q).dtype).reshape(qa.shape + a.shape[1:])
    return out[()] if out.ndim == 0 else out
