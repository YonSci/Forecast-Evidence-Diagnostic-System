import warnings

import numpy as np
import pytest

from app.services.rainfall import stats


@pytest.mark.parametrize("dtype", ["float64", "float32"])
@pytest.mark.parametrize("axis", [0, 1, 2])
@pytest.mark.parametrize("q", [100 / 3, [100 / 3, 200 / 3], [0, 50, 100]])
def test_nanpercentile_matches_numpy(dtype, axis, q):
    rng = np.random.default_rng(1)
    x = rng.gamma(2.0, 30.0, size=(30, 12, 9)).astype(dtype)
    x[rng.random(x.shape) < 0.25] = np.nan   # scattered gaps
    x[:, 4, :] = np.nan                       # whole slices missing
    x[:3, :, 2] = np.nan
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        want = np.nanpercentile(x, q, axis=axis)
        got = stats.nanpercentile(x, q, axis=axis)
    assert got.dtype == want.dtype and got.shape == want.shape
    assert np.array_equal(got, want, equal_nan=True)


def test_nanpercentile_without_nans_and_1d():
    x = np.arange(10.0)
    assert stats.nanpercentile(x, 50) == np.percentile(x, 50)
    x[[1, 4]] = np.nan
    assert stats.nanpercentile(x, 100 / 3) == np.nanpercentile(x, 100 / 3)
