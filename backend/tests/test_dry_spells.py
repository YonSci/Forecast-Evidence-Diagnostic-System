import numpy as np
import pytest

from app.services.rainfall import dry_spells as ds


def test_runs_counts_consecutive_dry_dekads():
    dry = np.array([[0, 1, 1, 0, 1, 1, 1, 0]], dtype=bool)  # (year, L)
    run, longest = ds.runs(dry)
    assert run[0].tolist() == [0, 1, 2, 0, 1, 2, 3, 0]
    assert longest[0].tolist() == [0, 1, 2, 2, 2, 2, 3, 3]
    # Extra trailing axes (cells) work the same way.
    run2, longest2 = ds.runs(np.stack([dry, ~dry], axis=-1))
    assert run2[0, :, 0].tolist() == run[0].tolist()
    assert longest2[0, -1, 1] == 1


@pytest.fixture(scope="module")
def kiremt():
    try:
        return ds._cube("kiremt")
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")


def test_dry_only_after_the_start_and_in_usually_wet_dekads(kiremt):
    c = kiremt
    pos = np.arange(c["L"])[None, :, None, None]
    on = np.nan_to_num(c["onset"], nan=1e9)[:, None]
    before = ~c["continuing"][None, None] & (pos <= on)
    assert not (c["dry"] & before).any()
    assert not (c["dry"] & ~c["counts"][None]).any()
    with np.errstate(invalid="ignore"):
        assert np.all(c["D"][c["dry"]] < ds.DRY_FRACTION * np.broadcast_to(c["normal"][None], c["D"].shape)[c["dry"]])
    assert np.all((c["longest"] >= c["run"]))


def test_shares_are_fractions(kiremt):
    for k in ("spell_share", "now_share", "dry_share", "started_share"):
        v = kiremt[k]
        ok = np.isfinite(v)
        assert ok.any() and v[ok].min() >= 0 and v[ok].max() <= 1 + 1e-9, k
    # Having had a spell includes being in one now.
    s, n = kiremt["spell_share"], kiremt["now_share"]
    ok = np.isfinite(s) & np.isfinite(n)
    assert np.all(s[ok] + 1e-9 >= n[ok])


def test_el_nino_kiremts_have_more_dry_spells(kiremt):
    o = ds.overview("kiremt", 2015)
    st = o["ethiopia"]["stats"]
    by = st["spell_pct_by_enso"]
    assert by["El Niño"] > by["Neutral"] > by["La Niña"]
    assert st["spell_pct"] > st["normal_spell_pct"]
    assert st["complete"] and o["reached"] == o["n_dekads"]
    flat = [v for row in o["longest"] for v in row if v is not None]
    assert set(flat) <= {-1, 0, 1, 2, 3}


def test_series_point_and_region(kiremt):
    r = ds.series("kiremt", 2015, region="ETH.002")
    assert r["place"]["name"] == "Afar"
    assert len(r["now"]) == r["reached"] and len(r["now_normal"]) == r["n_dekads"]
    assert len(r["history"]) == len(r["years"])
    p = ds.series("kiremt", 2015, lat=9.0, lon=38.75)
    assert p["place"]["kind"] == "point" and len(p["rain"]) == p["reached"]
    assert all(p["counts"][k] for k in p["dry"])
    assert p["longest"] == max(p["run"], default=0)
    with pytest.raises(ds.sp.ProgressUnavailable):
        ds.series("kiremt", 2015, region="ETH.999")
