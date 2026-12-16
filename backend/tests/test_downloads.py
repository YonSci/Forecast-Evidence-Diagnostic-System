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


def test_catalogue_lists_every_download():
    body = client.get("/api/downloads").json()
    names = [d["name"] for d in body["datasets"]]
    assert names == ["ocean-indices", "spi", "regions", "season-so-far", "season-regions", "track-record", "alerts"]
    routes = {r.path for r in app.routes}
    for d in body["datasets"]:
        assert d["path"] in routes and d["page"].startswith("/dashboard/") and d["title"]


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
