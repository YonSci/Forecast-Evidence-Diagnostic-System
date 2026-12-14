import numpy as np
import pytest

from app.services import exposure


def test_text():
    assert exposure.people_text(135_510_083) == "136 million"
    assert exposure.people_text(2_078_593) == "2.1 million"
    assert exposure.people_text(203_460) == "203,000"
    assert exposure.people_text(9_840) == "9,800"
    assert exposure.people_text(0) == "0"
    assert exposure.area_text(190_517) == "191,000 km²"
    assert exposure.area_text(4_036) == "4,040 km²"
    assert exposure.area_text(87.4) == "87 km²"


def _layers():
    try:
        return exposure._load()
    except exposure.ExposureUnavailable as exc:  # pragma: no cover - file not built
        pytest.skip(str(exc))


def test_layers_add_up():
    d = _layers()
    regions = [k for k in d["pop"] if k != "ET"]
    assert len(regions) == 14
    total = d["pop"]["ET"].sum()
    assert 90e6 < total < 160e6
    assert abs(sum(d["pop"][k].sum() for k in regions) - total) < 1
    assert all(d["crop"][k].min() >= 0 for k in regions)


def test_conditions():
    d = _layers()
    shape = d["shape"]
    cat = [[None] * shape[1] for _ in range(shape[0])]
    spi3 = np.zeros(shape)
    spi3[:10] = -1.5  # southern rows in short-term drought
    for j in range(shape[1]):
        cat[20][j] = -1  # one row dry so far
        cat[30][j] = 1   # one row wet so far
    m = exposure.condition_masks(cat, spi3, None)
    assert set(m) == {"season_dry", "season_wet", "spi3", "dry_now"}  # no SPI-12 grid: left out
    a = exposure.area("ET", m)
    rows = {r["key"]: r for r in a["rows"]}
    assert rows["dry_now"]["people"] == rows["season_dry"]["people"] + rows["spi3"]["people"]  # disjoint here
    assert all(0 <= r["people_pct"] <= 100 for r in a["rows"])
    none = exposure.area("ETH.006", exposure.condition_masks(None, np.zeros(shape), np.zeros(shape)))
    assert {r["key"]: r["people"] for r in none["rows"]} == {"dry_now": 0, "spi3": 0, "spi12": 0}
    with pytest.raises(exposure.ExposureUnavailable):
        exposure.area("ETH.999", m)
