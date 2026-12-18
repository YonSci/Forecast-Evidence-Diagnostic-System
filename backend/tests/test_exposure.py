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


def test_onset_and_dry_spell_conditions():
    d = _layers()
    shape = d["shape"]
    status = [[None] * shape[1] for _ in range(shape[0])]
    longest = [[None] * shape[1] for _ in range(shape[0])]
    for j in range(shape[1]):
        status[10][j], status[11][j], status[12][j], status[13][j] = 2, 3, 4, 1  # late, late waiting, no onset; on time
        longest[20][j], longest[21][j] = 2, 1  # a dry spell; one dry dekad only
    m = exposure.condition_masks(None, None, None, status, longest)
    assert set(m) == {"onset_late", "dry_spell"}
    assert m["onset_late"].sum() == 3 * shape[1] and m["onset_late"][10:13].all() and not m["onset_late"][13].any()
    assert m["dry_spell"].sum() == shape[1] and m["dry_spell"][20].all()
    rows = {r["key"]: r for r in exposure.area("ET", m)["rows"]}
    assert set(rows) == {"onset_late", "dry_spell"} and rows["onset_late"]["kind"] == "dry"
    # a grid of the wrong shape is left out
    assert exposure.condition_masks(None, None, None, [[2]], [[3]]) == {}


def test_cells_add_up_to_area_counts():
    if not exposure.available():
        pytest.skip("No exposure file")
    shape = exposure._load()["shape"]
    rng = np.random.default_rng(3)
    masks = {"season_dry": rng.random(shape) < 0.4, "spi3": rng.random(shape) < 0.3}
    masks["dry_now"] = masks["season_dry"] | masks["spi3"]
    for pcode in ("ET", "ETH.014"):
        c = exposure.cells(pcode, masks)
        a = exposure.area(pcode, masks)
        assert c["keys"] == ["dry_now", "season_dry", "spi3"]
        assert abs(sum(x[2] for x in c["cells"]) - a["population"]) <= len(c["cells"])
        for n, key in enumerate(c["keys"]):
            row = next(r for r in a["rows"] if r["key"] == key)
            people = sum(x[2] for x in c["cells"] if x[4] >> n & 1)
            assert abs(people - row["people"]) <= len(c["cells"])
            # the flags are the masks
            assert all(bool(x[4] >> n & 1) == bool(masks[key][x[0], x[1]]) for x in c["cells"])
        assert all(0 <= x[5] < len(c["region_codes"]) for x in c["cells"])
    # A region's cells are all its own: its code is the dominant one in most of them.
    c = exposure.cells("ETH.014", masks)
    own = c["region_codes"].index("ETH.014")
    assert sum(x[5] == own for x in c["cells"]) >= len(c["cells"]) // 2
