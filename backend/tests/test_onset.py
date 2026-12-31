import numpy as np
import pytest

from app.services.rainfall import onset


def _r(*dekads):
    """Dekad rain for one cell: index 0 the dekad before the season."""
    return np.array(dekads, dtype=float)[:, None]


def test_onset_rule():
    # Wet dekad then 12 + 10 mm: confirmed at position 1 (index 2).
    o, p = onset.onset_positions(_r(0, 5, 30, 12, 10, 40, 40), known=7)
    assert o[0] == 1 and np.isnan(p[0])
    # A false start (30 mm then 5 + 5) is skipped; the next wet dekad counts.
    o, _ = onset.onset_positions(_r(0, 30, 5, 5, 26, 25, 0, 0), known=8)
    assert o[0] == 3
    # Rain already under way in the dekad before the season.
    o, _ = onset.onset_positions(_r(40, 30, 30, 30), known=4)
    assert o[0] == -1
    # Never 25 mm: no onset.
    o, p = onset.onset_positions(_r(0, 20, 24, 24, 24, 24), known=6)
    assert np.isnan(o[0]) and np.isnan(p[0])
    # The search stops at the third-last dekad: a wet last-but-one dekad is not an onset.
    o, _ = onset.onset_positions(_r(0, 0, 0, 0, 30, 30), known=6)
    assert np.isnan(o[0])


def test_onset_with_dekads_still_to_come():
    # The latest dekad out is wet: a possible start, not yet confirmed.
    o, p = onset.onset_positions(_r(0, 0, 0, 30, 0, 0, 0), known=4)
    assert np.isnan(o[0]) and p[0] == 2
    # One confirming dekad out that alone brings 20 mm: confirmed.
    o, p = onset.onset_positions(_r(0, 0, 30, 22, 0, 0, 0), known=4)
    assert o[0] == 1 and np.isnan(p[0])
    # One confirming dekad out with too little: still possible.
    o, p = onset.onset_positions(_r(0, 0, 30, 5, 0, 0, 0), known=4)
    assert np.isnan(o[0]) and p[0] == 1


def test_status_codes():
    L = 9
    c = {
        "reached": np.array([L, 4]), "L": L,
        "usual": np.array([2.0, 2.0, 2.0, 2.0, 2.0, np.nan]),
        "onset": np.array([[0, 2, 5, np.nan, np.nan, 1], [np.nan, np.nan, np.nan, 1, np.nan, 1]], dtype=float),
        "pend": np.array([[np.nan] * 6, [np.nan, 3, np.nan, np.nan, np.nan, np.nan]], dtype=float),
        "eligible": np.array([True, True, True, True, True, False]),
        "continuing": np.array([False, False, False, False, False, True]),
    }
    st = onset._status(c, 0)
    assert list(st[:5]) == [onset.EARLY, onset.NORMAL, onset.LATE, onset.FAILED, onset.FAILED]
    assert st[5] == onset.CONTINUING
    st = onset._status(c, 1)  # 4 dekads out, usual onset at position 2
    assert st[0] == onset.LATE_WAITING  # nothing yet and the earliest possible start (4) is 2 dekads late
    assert st[1] == onset.PENDING
    assert st[3] == onset.NORMAL


@pytest.fixture(scope="module")
def kiremt_2015():
    try:
        return onset.overview("kiremt", 2015)
    except Exception as exc:  # pragma: no cover
        pytest.skip(f"dekad data not available: {exc}")


def test_overview_kiremt_2015(kiremt_2015):
    o = kiremt_2015
    assert o["season"] == "kiremt" and o["reached"] == o["n_dekads"] == 12
    assert o["pre_dekad"] == "21–31 May" and o["search_last"] == "1–10 Sep"
    e = o["ethiopia"]["stats"]
    # Most of western Ethiopia's rains are under way before June; a distinct onset elsewhere.
    assert 40 <= e["continuing_pct"] <= 70 and 20 <= e["onset_area_pct"] <= 45
    shares = e["shares_pct"]
    assert shares["waiting"] == 0 and shares["pending"] == 0  # a complete season
    assert abs(sum(v for v in shares.values()) - 100) <= 3
    # The 2015 El Niño drought: as much of the area late or without onset as early (29% each on v3.0).
    assert shares["late"] + shares["failed"] >= shares["early"]
    status = np.array([[np.nan if v is None else v for v in row] for row in o["status"]])
    assert set(np.unique(status[np.isfinite(status)])) <= set(range(len(onset.STATUS)))


def test_series_point_and_region(kiremt_2015):
    s = onset.series("kiremt", 2015, lat=13.5, lon=39.5)  # Tigray
    assert s["place"]["kind"] == "point" and s["place"]["has_onset"]
    assert len(s["rain"]) == 12 and len(s["normal_rain"]) == 12
    assert s["onset_label"] and s["usual_label"]
    assert len(s["history"]) == len(s["years"])
    r = onset.series("kiremt", 2015, region="ETH.002")  # Afar
    assert r["place"]["name"] == "Afar"
    assert len(r["this_year"]) == len(r["normal"]) == 11  # positions −1 .. 9
    assert r["normal"] == sorted(r["normal"])  # a share started can only grow
    assert {b["enso"] for b in r["by_enso"]} == {"El Niño", "Neutral", "La Niña"}
    with pytest.raises(onset.sp.ProgressUnavailable):
        onset.series("kiremt", 2015, region="nowhere")
