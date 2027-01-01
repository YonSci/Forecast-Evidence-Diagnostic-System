import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.rainfall import outlook as ro
from app.services.rainfall import roni_check as rc


def _series(vals: dict[str, float], start: str = "2000-01", end: str = "2003-12") -> pd.Series:
    idx = pd.date_range(start, end, freq="MS")
    return pd.Series([vals.get(t.strftime("%Y-%m"), 0.0) for t in idx], index=idx)


def test_classify_needs_an_episode():
    # Kiremt 2001: JJA and JAS at +0.8, inside a 6-season run -> El Niño.
    run = {f"2001-{m:02d}": 0.8 for m in range(5, 11)}
    # Kiremt 2002: JJA and JAS at +0.9, but only those 2 seasons -> no episode -> neutral.
    spike = {"2002-07": 0.9, "2002-08": 0.9}
    # Kiremt 2003: -0.5 for 5 seasons -> La Niña at the threshold.
    nina = {f"2003-{m:02d}": -0.5 for m in range(5, 10)}
    c = rc.classify(_series({**run, **spike, **nina}), "kiremt", [2000, 2001, 2002, 2003])
    assert c[2000]["phase"] == "Neutral"
    assert c[2001] == {"phase": "El Niño", "value": 0.8}
    assert c[2002]["phase"] == "Neutral" and c[2002]["value"] == 0.9
    assert c[2003]["phase"] == "La Niña"


def test_classify_skips_seasons_not_yet_out():
    s = _series({}, end="2003-07")  # JAS 2003 (centre Aug) not out yet
    c = rc.classify(s, "kiremt", [2002, 2003])
    assert 2002 in c and 2003 not in c
    # The Belg uses FMA and MAM only, the Bega OND only.
    assert 2003 in rc.classify(s, "belg", [2003])
    assert 2003 not in rc.classify(s, "ond", [2003])


def test_loo_matches_the_outlook(monkeypatch):
    """With the same classes, the check scores Ethiopia exactly as the
    outlook's own leave-one-out test does."""
    r = rc.check("kiremt")
    oni = rc.oni_series()
    years = list(range(r["first_year"], r["last_year"] + 1))
    classes = {y: {"enso": v["phase"], "iod": None} for y, v in rc.classify(oni, "kiremt", years).items()}
    monkeypatch.setattr(ro, "season_classes", lambda season: classes)
    b = ro.build("kiremt")
    oni_row = next(i for i in r["indices"] if i["key"] == "oni")
    assert abs(oni_row["rpss_ethiopia"] - b["skill"]["ethiopia"]["rpss"]) < 0.006  # build rounds to 0.01
    assert oni_row["area_positive_pct"] == b["skill"]["area_positive_pct"]


def test_same_index_gives_no_difference(monkeypatch):
    monkeypatch.setattr(rc, "roni_series", rc.oni_series)
    r = rc.check("belg")
    a, b = r["indices"]
    assert {k: v for k, v in a.items() if k != "key"} == {k: v for k, v in b.items() if k != "key"}
    assert r["difference"] == {"rpss_map": 0.0, "lo": 0.0, "hi": 0.0, "interval": 90}
    assert r["verdict"] == "same" and r["reclassed"] == []


def test_real_data_check():
    for season in ("belg", "kiremt", "ond"):
        r = rc.check(season)
        assert r["years"] >= 40 and r["first_year"] == 1981
        assert [i["key"] for i in r["indices"]] == ["oni", "roni"]
        for i in r["indices"]:
            assert sum(i["phases"].values()) == r["years"]
            assert -1 < i["rpss_map"] < 1 and 0 <= i["area_positive_pct"] <= 100
        d = r["difference"]
        assert d["lo"] <= d["rpss_map"] + 1e-3 and d["rpss_map"] - 1e-3 <= d["hi"]
        assert r["verdict"] in ("better", "worse", "same")
        for x in r["reclassed"]:
            assert x["oni"] != x["roni"] and x["closer"] in ("oni", "roni", None)
    # The warming trend: RONI runs below the ONI in recent years, so it
    # classes some recent neutral Kiremts as La Niña.
    k = rc.check("kiremt")
    assert any(x["year"] >= 2016 and x["oni"] == "neutral" and x["roni"] == "la_nina" for x in k["reclassed"])


def test_verdict_rule():
    # Fixed in advance: at least the margin AND an interval clear of zero.
    assert rc.COMBINE_MARGIN == ro.COMBINE_MARGIN == 0.02
    assert rc.INTERVAL == 90 and rc.BOOT_SEED == 1950


def test_endpoint():
    j = TestClient(app).get("/api/rainfall/track-record/roni").json()
    assert [s["season"] for s in j["seasons"]] == ["belg", "kiremt", "ond"]
    assert j["roni_through"] and j["oni_through"]
    assert j["switch"] == [s["season"] for s in j["seasons"] if s["verdict"] == "better"]
    assert "RONI" in j["method"] and "RPSS" in j["method"]


def test_roni_series_from_the_seed():
    s = rc.roni_series()
    assert s.index[0] == pd.Timestamp("1950-01-01") and len(s) > 900
    assert np.isfinite(s.values).all()
