"""CSV downloads (/api/downloads): one per main table, built from the same
endpoint the page reads, with note lines first."""
import io
import math

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import csvout

client = TestClient(app)  # no lifespan: no scheduler thread


def _csv(path: str):
    r = client.get(path)
    assert r.status_code == 200, r.text[:300]
    assert r.headers["content-type"] == "text/csv; charset=utf-8"
    assert r.headers["content-disposition"].startswith('attachment; filename="')
    assert r.content.startswith("﻿# ".encode("utf-8"))  # BOM, then the notes
    text = r.content.decode("utf-8-sig")
    lines = text.split("\r\n")
    notes = [x for x in lines if x.startswith("# ")]
    body = lines[len(notes):]
    assert lines[: len(notes)] == notes  # notes come first, together
    assert not any("#" in x for x in body)  # pandas' comment="#" would cut a row short
    df = pd.read_csv(io.BytesIO(r.content), comment="#")
    return notes, df, r


def _nan(xs):
    """None (a missing value) as NaN, for comparing with a blank CSV cell."""
    return [math.nan if x is None else x for x in xs]


def test_catalogue_lists_every_download():
    body = client.get("/api/downloads").json()
    names = [d["name"] for d in body["datasets"]]
    assert names == ["ocean-indices", "spi", "regions", "season-so-far", "season-regions",
                     "onset-dekads", "onset-years", "onset-regions", "dry-spells-dekads", "dry-spells-years",
                     "dry-spells-regions", "track-record", "track-record-reliability", "season-end-reliability", "frozen-outlooks", "nmme-record", "alerts"]
    routes = {r.path for r in app.routes}
    for d in body["datasets"]:
        assert d["path"] in routes and d["page"].startswith("/dashboard/") and d["title"]


def test_nmme_record_every_forecast_with_what_came():
    notes, df, r = _csv("/api/downloads/nmme-record.csv?index=dmi")
    assert 'filename="nmme-record-dmi.csv"' in r.headers["content-disposition"]
    assert list(df.columns) == ["run", "lead_months", "season_centre", "forecast_c", "observed_c", "pct_negative",
                                "pct_neutral", "pct_positive", "forecast_phase", "observed_phase"]
    assert df["run"].iloc[0] == "2018-04" and set(df["lead_months"]) == set(range(1, 8))
    assert ((df["pct_negative"] + df["pct_neutral"] + df["pct_positive"]) == 100).all()
    assert df["forecast_phase"].notna().all() and df["observed_c"].isna().any()  # the latest runs are still to come
    assert any("Barnston" not in n and "same runs" in n for n in notes)
    _, e, _ = _csv("/api/downloads/nmme-record.csv?index=nino34")
    assert "pct_el_nino" in e.columns


def test_ocean_indices_match_the_endpoint():
    j = client.get("/api/drivers/indices").json()
    notes, df, _ = _csv("/api/downloads/ocean-indices.csv")
    final = df[df["kind"] == "final"]
    assert list(final["month"]) == j["monthly"]["months"]
    for key in ("nino34", "dmi", "iod_east"):
        assert final[f"{key}_anom"].tolist() == pytest.approx(j["monthly"]["anom"][key], nan_ok=True)
    assert "dmi_sst" not in df.columns and "nino34_sst" in df.columns
    if j.get("provisional"):
        last = df.iloc[-1]
        assert last["month"] == j["provisional"]["month"] and last["kind"].startswith("provisional")
        assert math.isnan(last["nino34_sst"])
    assert notes[0] == "# ENSO and IOD indices, monthly"
    assert any("1991-2020" in n for n in notes) and any(n.startswith("# Downloaded ") for n in notes)


def test_spi_matches_the_endpoint_and_names_its_scale():
    j = client.get("/api/rainfall/spi/series", params={"scale": 12}).json()
    notes, df, r = _csv("/api/downloads/spi.csv?scale=12")
    assert len(df) == len(j["months"]) and df["month"].iloc[-1] == j["last_month"]
    assert df["spi_area_mean"].tolist() == pytest.approx(j["mean"], nan_ok=True)
    assert df["pct_spi_le_-1.0"].tolist() == pytest.approx(j["d1"], nan_ok=True)
    assert f'spi12-ethiopia-{j["last_month"]}.csv' in r.headers["content-disposition"]
    assert any("SPI-12" in n for n in notes)
    assert client.get("/api/downloads/spi.csv?scale=5").status_code == 422


def test_regions_one_row_each():
    j = client.get("/api/rainfall/regions", params={"season": "belg"}).json()
    _, df, _ = _csv("/api/downloads/regions.csv?season=belg")
    assert df["pcode"].tolist() == [r["pcode"] for r in j["regions"]]
    assert df["spi3"].tolist() == pytest.approx([(r.get("drought") or {}).get("spi3") for r in j["regions"]], nan_ok=True)
    assert set(df["season"]) == {j["season_label"]}
    assert client.get("/api/downloads/regions.csv?season=summer").status_code == 422


def test_regions_has_latest_onset_and_dry_spells():
    o = client.get("/api/rainfall/onset", params={"season": "kiremt"}).json()
    ds = client.get("/api/rainfall/dry-spells", params={"season": "kiremt"}).json()
    notes, df, _ = _csv("/api/downloads/regions.csv?season=kiremt")
    on = {r["pcode"]: r.get("stats") or {} for r in o["regions"]}
    sp = {r["pcode"]: r.get("stats") or {} for r in ds["regions"]}
    assert df["onset_dekads_late"].tolist() == pytest.approx(_nan([on.get(p, {}).get("half_anom") for p in df["pcode"]]), nan_ok=True)
    assert df["dry_spell_pct"].tolist() == pytest.approx(_nan([sp.get(p, {}).get("spell_pct") for p in df["pcode"]]), nan_ok=True)
    with_onset = df[df["onset_started_pct"].notna()]
    assert len(with_onset) and set(with_onset["onset_year"]) == {o["year"]}
    assert any(f"{o['season_label']} {o['year']}" in n for n in notes)


def test_season_so_far_for_a_region_and_a_past_year():
    params = {"season": "kiremt", "year": 2015, "region": "ETH.001"}
    j = client.get("/api/rainfall/season-progress/series", params=params).json()
    notes, df, r = _csv("/api/downloads/season-so-far.csv?season=kiremt&year=2015&region=ETH.001")
    assert df["dekad"].tolist() == j["dekads"]
    assert df["rain_so_far_mm"].tolist()[: len(j["this_year"])] == pytest.approx(j["this_year"])
    assert df["normal_mm"].tolist() == pytest.approx(j["normal"])
    assert set(df["kind"]) == {"final"}  # a past season: all final
    assert "season-so-far-kiremt-2015-ETH.001.csv" in r.headers["content-disposition"]
    assert any(j["place"]["name"] in n for n in notes)
    assert client.get("/api/downloads/season-so-far.csv?region=ETH.999").status_code == 404


def test_season_so_far_now_marks_preliminary_and_to_come():
    j = client.get("/api/rainfall/season-progress/series").json()
    _, df, _ = _csv("/api/downloads/season-so-far.csv")
    kinds = df["kind"].tolist()
    reached = len(j["this_year"])
    assert kinds[reached:] == ["to come"] * (len(kinds) - reached)
    assert df["rain_so_far_mm"].iloc[reached:].isna().all()
    if j.get("prelim_from") is not None:
        assert set(kinds[j["prelim_from"]:reached]) <= {"preliminary"}
    assert [c for c in df.columns if c.startswith("past_")] == [f"past_{a['year']}_mm" for a in j["analogs"]]


def test_season_regions_has_ethiopia_first():
    _, df, _ = _csv("/api/downloads/season-regions.csv")
    assert df["pcode"].iloc[0] == "ET" and len(df) > 10
    assert set(df["category"].dropna()) <= set(csvout.CATEGORY.values())


def test_onset_dekads_for_an_area_follow_the_endpoint():
    params = {"season": "kiremt", "year": 2015, "region": "ETH.003"}
    j = client.get("/api/rainfall/onset/series", params=params).json()
    notes, df, r = _csv("/api/downloads/onset-dekads.csv?season=kiremt&year=2015&region=ETH.003")
    assert df["dekad"].tolist() == [j["pre_dekad"], *j["dekads"][: len(j["normal"]) - 1]]
    assert df["position"].tolist() == list(range(-1, len(j["normal"]) - 1))
    assert df["pct_started"].tolist()[: len(j["this_year"])] == pytest.approx(j["this_year"])
    assert df["pct_started_normal"].tolist() == pytest.approx(j["normal"])
    assert (df["pct_started_earliest_year"] >= df["pct_started_latest_year"]).all()
    assert df["kind"].iloc[0] == "before the season" and set(df["kind"].iloc[1:]) == {"final"}
    assert "onset-dekads-kiremt-2015-ETH.003.csv" in r.headers["content-disposition"]
    assert any("Amhara" in n for n in notes) and any("&region=ETH.003" in n for n in notes)


def test_onset_dekads_for_a_point_mark_the_onset():
    j = client.get("/api/rainfall/onset/series", params={"season": "kiremt", "year": 2015, "lat": 7.1, "lon": 39.4}).json()
    _, df, r = _csv("/api/downloads/onset-dekads.csv?season=kiremt&year=2015&lat=7.1&lon=39.4")
    assert df["rain_mm"].tolist()[: len(j["rain"]) + 1] == pytest.approx([j["pre_rain"], *j["rain"]])
    assert math.isnan(df["normal_mm"].iloc[0]) and df["normal_mm"].iloc[1:].tolist() == pytest.approx(j["normal_rain"])
    events = dict(zip(df["position"], df["event"]))
    if j["place"]["continuing"]:
        assert events[-1] == "rains already under way"
    elif j["onset_pos"] is not None:
        assert events[int(j["onset_pos"])] == "onset"
    for k in j["false_starts"]:
        assert events[k] == "false start"
    for k in j["dry"]:
        assert events[k] == "dry dekad"
    assert r.headers["content-disposition"].endswith('-point.csv"')


def test_onset_years_every_season_with_the_enso_phase():
    j = client.get("/api/rainfall/onset/series", params={"season": "belg", "region": "ETH.004"}).json()
    _, df, _ = _csv("/api/downloads/onset-years.csv?season=belg&region=ETH.004")
    assert df["year"].tolist() == [h["year"] for h in j["history"]]
    assert df["enso_phase"].fillna("").tolist() == [h["enso"] or "" for h in j["history"]]
    assert df["position"].tolist() == pytest.approx(_nan([h["pos"] for h in j["history"]]), nan_ok=True)
    started = df[df["position"].notna()]
    assert (started["outcome"] == "half started").all() and started["half_started_by"].notna().all()
    assert set(df["outcome"]) <= {"half started", "half never started", "not yet"}


def test_onset_regions_shares_and_errors():
    j = client.get("/api/rainfall/onset", params={"season": "kiremt", "year": 2015}).json()
    _, df, _ = _csv("/api/downloads/onset-regions.csv?season=kiremt&year=2015")
    assert df["pcode"].tolist() == ["ET", *[r["pcode"] for r in j["regions"]]]
    assert df["pct_late"].tolist() == pytest.approx(_nan(
        [(r.get("stats") or {}).get("shares_pct", {}).get("late") for r in [j["ethiopia"], *j["regions"]]]), nan_ok=True)
    assert client.get("/api/downloads/onset-regions.csv?season=summer").status_code == 422
    assert client.get("/api/downloads/onset-dekads.csv?region=ETH.999").status_code == 404
    assert client.get("/api/downloads/onset-years.csv?lat=0&lon=0").status_code == 404


def test_dry_spells_dekads_for_an_area_and_a_point():
    j = client.get("/api/rainfall/dry-spells/series").json()
    _, df, _ = _csv("/api/downloads/dry-spells-dekads.csv")
    assert df["dekad"].tolist() == j["dekads"]
    n = len(j["now"])
    assert df["pct_in_dry_spell"].tolist()[:n] == pytest.approx(j["now"])
    assert df["pct_had_dry_spell_normal"].tolist() == pytest.approx(j["spell_normal"])
    assert df["pct_in_dry_spell"].iloc[n:].isna().all() and set(df["kind"].iloc[n:]) <= {"to come"}
    p = client.get("/api/rainfall/dry-spells/series", params={"season": "kiremt", "year": 2015, "lat": 9, "lon": 38.75}).json()
    _, dp, _ = _csv("/api/downloads/dry-spells-dekads.csv?season=kiremt&year=2015&lat=9&lon=38.75")
    assert dp["rain_mm"].tolist() == pytest.approx(p["rain"])
    assert dp["dry_run_dekads"].tolist() == p["run"]
    assert [k for k, d in enumerate(dp["dry_dekad"]) if d == "yes"] == p["dry"]


def test_dry_spells_years_and_regions():
    j = client.get("/api/rainfall/dry-spells/series", params={"season": "kiremt", "region": "ETH.001"}).json()
    _, df, _ = _csv("/api/downloads/dry-spells-years.csv?season=kiremt&region=ETH.001")
    assert df["year"].tolist() == [h["year"] for h in j["history"]]
    assert df["pct_had_dry_spell"].tolist() == pytest.approx(_nan([h["pct"] for h in j["history"]]), nan_ok=True)
    p = client.get("/api/rainfall/dry-spells/series", params={"season": "kiremt", "lat": 9, "lon": 38.75}).json()
    _, dp, _ = _csv("/api/downloads/dry-spells-years.csv?season=kiremt&lat=9&lon=38.75")
    started = dp["rains_started"] == "yes"
    assert dp.loc[started, "longest_dry_run_dekads"].tolist() == [h["longest"] for h in p["history"] if h["started"]]
    assert (dp.loc[started, "had_dry_spell"] == (dp.loc[started, "longest_dry_run_dekads"] >= p["spell_dekads"]).map(
        {True: "yes", False: "no"})).all()
    o = client.get("/api/rainfall/dry-spells", params={"season": "belg", "year": 2015}).json()
    notes, dr, r = _csv("/api/downloads/dry-spells-regions.csv?season=belg&year=2015")
    assert dr["pcode"].tolist() == ["ET", *[x["pcode"] for x in o["regions"]]]
    assert dr["pct_had_dry_spell"].tolist() == pytest.approx(_nan(
        [(x.get("stats") or {}).get("spell_pct") for x in [o["ethiopia"], *o["regions"]]]), nan_ok=True)
    assert "dry-spells-regions-belg-2015.csv" in r.headers["content-disposition"]


def test_track_record_rows_and_categories():
    j = client.get("/api/rainfall/track-record/area", params={"season": "kiremt", "region": "ETH.003"}).json()
    _, df, _ = _csv("/api/downloads/track-record.csv?season=kiremt&region=ETH.003")
    assert df["year"].tolist() == [r["year"] for r in j["rows"]]
    assert df["observed"].tolist() == [csvout.category(r["obs"]) for r in j["rows"]]
    assert df["beforehand_pct_below"].tolist() == pytest.approx([r["beforehand"]["below"] for r in j["rows"]])


def test_alerts_newest_first_with_absolute_links():
    j = client.get("/api/alerts").json()
    _, df, _ = _csv("/api/downloads/alerts.csv")
    assert df["id"].tolist() == [e["id"] for e in j["entries"]]
    assert df["link"].str.startswith("http").all()
    k = client.get("/api/downloads/alerts.csv?kinds=outlook")
    assert k.status_code == 200
    assert set(pd.read_csv(io.BytesIO(k.content), comment="#")["kind"]) <= {"outlook"}


def test_cells():
    assert csvout._cell(None) == "" and csvout._cell(float("nan")) == ""
    assert csvout._cell(True) == "yes" and csvout._cell(False) == "no"
    assert csvout._cell(2.0) == "2" and csvout._cell(0.123456) == "0.1235" and csvout._cell(-1.5) == "-1.5"
    assert csvout._cell("Niño 3.4") == "Niño 3.4"


def test_to_csv_layout_and_quoting():
    text = csvout.to_csv(["Title", "two\nlines"], ["a", "b"], [[1, 'say "hi", then go'], [None, 2.5]])
    assert text == '﻿# Title\r\n# two lines\r\na,b\r\n1,"say ""hi"", then go"\r\n,2.5\r\n'
    with pytest.raises(ValueError):
        csvout.to_csv([], ["a", "b"], [[1]])


def test_regions_csv_has_which_ocean():
    j = client.get("/api/rainfall/regions", params={"season": "ond"}).json()
    notes, df, _ = _csv("/api/downloads/regions.csv?season=ond")
    assert set(df["outlook_ocean"].dropna()) == {j["driver"]}
    want = [((r["season"].get("oceans") or {}).get("iod")) for r in j["regions"]]
    assert df["here_iod_rpss"].tolist() == pytest.approx(_nan(want), nan_ok=True)
    assert set(df["here_leader"].dropna()) <= {"enso", "iod", "close", "neither"}
    assert any("does not switch on it" in n for n in notes)


def test_regions_csv_has_iod_record():
    j = client.get("/api/rainfall/regions", params={"season": "ond"}).json()
    _, df, _ = _csv("/api/downloads/regions.csv?season=ond")
    want = [r["season"]["iod"]["anom_pct"]["positive"] for r in j["regions"]]
    assert df["anom_pct_iod_positive"].tolist() == pytest.approx(_nan(want), nan_ok=True)
    assert "iod_negative_seasons" in df.columns


def test_track_record_csv_has_the_nmme_odds_from_2018():
    j = client.get("/api/rainfall/track-record/nmme", params={"season": "ond", "region": "ETH.005"}).json()
    assert client.get("/api/rainfall/track-record/iod", params={"season": "ond"}).status_code == 200  # the old name
    _, df, _ = _csv("/api/downloads/track-record.csv?season=ond&region=ETH.005")
    got = df[df["nmme_run"].notna()]
    assert got["year"].tolist() == [r["year"] for r in j["rows"]]
    assert got["iod_odds_pct_above"].tolist() == pytest.approx([r["iod_nmme"]["above"] for r in j["rows"]])
    assert got["enso_nmme_odds_pct_below"].tolist() == pytest.approx([r["enso_nmme"]["below"] for r in j["rows"]])
    assert df[df["year"] < 2018]["nmme_run"].isna().all()


def test_track_record_reliability_csv_matches_the_page():
    o = client.get("/api/rainfall/track-record", params={"season": "belg"}).json()
    notes, df, r = _csv("/api/downloads/track-record-reliability.csv?season=belg")
    assert 'filename="track-record-reliability-belg.csv"' in r.headers["content-disposition"]
    before = df[df["version"] == "beforehand"]
    assert before["came_pct"].tolist() == pytest.approx(
        [b["observed_pct"] for b in o["reliability"]["beforehand"]], nan_ok=True)
    fav = df[df["version"] == "knowing, favoured"].iloc[0]
    assert fav["forecasts"] == o["reliability_favoured"]["knowing"]["n"]
    assert any("resampling whole seasons" in x for x in notes)
    iod = df[df["version"] == "iod knowing, favoured"].iloc[0]
    assert iod["forecasts"] == o["reliability_iod"]["favoured"]["n"]
    assert len(df[df["version"] == "iod knowing"]) == len(o["reliability_iod"]["knowing"])


def test_season_end_reliability_csv_matches_the_api():
    o = client.get("/api/rainfall/season-end/reliability", params={"season": "ond"}).json()
    notes, df, r = _csv("/api/downloads/season-end-reliability.csv?season=ond")
    assert 'filename="season-end-reliability-ond.csv"' in r.headers["content-disposition"]
    for st in o["stages"]:
        got = df[df["stage"] == st["key"]]
        assert got["came_pct"].tolist() == pytest.approx([b["observed_pct"] for b in st["bins"]], nan_ok=True)
        fav = df[df["stage"] == f"{st['key']}, favoured"].iloc[0]
        assert fav["forecasts"] == st["favoured"]["n"] and fav["after_dekads_from"] == st["from_dekad"]
    assert any("left out of its own odds" in x for x in notes)
