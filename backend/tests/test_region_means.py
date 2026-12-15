"""regions._means in blocks gives exactly what the one-go version gives."""
import numpy as np
import pytest

from app.services.rainfall import regions


def _one_go(field, W):
    ok = np.isfinite(field)
    f = np.where(ok, field, 0.0)
    num = np.einsum("...ij,rij->...r", f, W)
    den = np.einsum("...ij,rij->...r", ok.astype(float), W)
    with np.errstate(invalid="ignore", divide="ignore"):
        return num / den, den / W.sum(axis=(1, 2))


@pytest.mark.parametrize("shape", [(49, 62), (7, 49, 62), (46, 12, 49, 62), (0, 49, 62)])
@pytest.mark.parametrize("dtype", ["float64", "float32"])
def test_means_identical(shape, dtype, monkeypatch):
    monkeypatch.setattr(regions, "MEANS_BLOCK_BYTES", 3 * 8 * 49 * 62)  # 3 slices a block
    rng = np.random.default_rng(1)
    W = regions._regions()["W"]
    field = rng.gamma(2.0, 30.0, size=shape).astype(dtype)
    field[rng.random(shape) < 0.3] = np.nan
    got, want = regions._means(field, W), _one_go(field, W)
    for g, w in zip(got, want):
        assert g.shape == w.shape and g.dtype == w.dtype
        assert np.array_equal(g, w, equal_nan=True)
