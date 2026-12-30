from datetime import date
from xml.etree import ElementTree as ET

import pytest

from app.services import alerts


def _events(values: list[float], start: str = "2020-01", episodes: list[dict] | None = None, alert: dict | None = None) -> dict:
    return {
        "oni_series": {"start": start, "values": values},
        "episode_min_seasons": 5,
        "threshold": 0.5,
        "episodes": episodes or [],
        "alert": alert or {},
    }


def test_season_dates_and_codes():
    assert alerts._season_code("2026-08") == "JAS 2026"
    assert alerts._season_code("2026-01") == "DJF 2026"
    assert alerts._season_code("2026-12") == "NDJ 2026"
    # JAS 2026 is out once September has ended.
    assert alerts._season_known("2026-08") == date(2026, 10, 1)
    assert alerts._season_known("2026-12") == date(2027, 2, 1)


def test_enso_entries_start_strength_end():
    # Jan..Dec 2020 then Jan..Mar 2021: an El Niño from 2020-03 to 2020-12.
    vals = [0.2, 0.4, 0.6, 0.8, 1.1, 1.2, 1.4, 1.6, 2.1, 1.8, 1.0, 0.6, 0.3, 0.1, 0.0]
    ep = {"phase": "El Niño", "name": "2020", "start": "2020-03", "end": "2020-12", "start_season": "FMA 2020",
          "end_season": "NDJ 2020", "seasons": 10, "peak": 2.1, "peak_season": "ASO 2020", "strength": "very strong",
          "ongoing": False}
    out = alerts.enso_entries(_events(vals, episodes=[ep]), since=date(2019, 1, 1))
    kinds = [(e["kind"], e["id"], e["date"][:10]) for e in out]
    # Confirmed by the 5th season (JJA 2020, centred on July), out on 1 September.
    assert ("enso_start", "enso_start/2020-03", "2020-09-01") in kinds
    start = next(e for e in out if e["kind"] == "enso_start")
    assert "already moderate" in start["summary"]
    # Strong (1.6, centre Aug) and very strong (2.1, centre Sep) come after confirmation.
    assert ("enso_strength", "enso_strength/2020-03/strong", "2020-10-01") in kinds
    assert ("enso_strength", "enso_strength/2020-03/very-strong", "2020-11-01") in kinds
    assert not any(k[1].endswith("/moderate") for k in kinds)
    # Ended: the first season inside ±0.5 is centred 2021-01, out 1 Mar 2021.
    assert ("enso_end", "enso_end/2020-03", "2021-03-01") in kinds
    # The window drops older entries.
    late = alerts.enso_entries(_events(vals, episodes=[ep]), since=date(2020, 10, 15))
    assert {e["kind"] for e in late} == {"enso_strength", "enso_end"}


def test_noaa_entry():
    ev = _events([], alert={"status": "El Niño Watch", "issued": "2026-05-14", "synopsis": "El Niño is favored.",
                            "next_update": "2026-06-11", "url": "https://example.org/d"})
    e = alerts.noaa_entry(ev)
    assert e["id"] == "noaa_alert/2026-05-14" and e["date"] == "2026-05-14T00:00:00Z"
    assert e["title"] == "NOAA: El Niño Watch" and "“El Niño is favored.”" in e["summary"]
    assert alerts.noaa_entry(_events([])) is None


def _months(start: str, n: int) -> list[str]:
    y, m = (int(x) for x in start.split("-"))
    out = []
    for _ in range(n):
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def test_iod_episodes_rules():
    months = _months("2025-01", 24)
    #       J    F    M    A    M    J    J    A    S    O    N    D
    dmi = [0.6, 0.7, 0.1, 0.0, 0.1, 0.2, 0.3, 0.5, 0.8, 1.1, 0.6, 0.2,  # 2025: Jan-Feb don't count; Aug-Nov positive
           0.0, -0.1, 0.0, 0.1, -0.5, 0.2, -0.45, -0.6, -0.9, -0.7, -0.5, -0.5]  # 2026: lone May; Jul-Dec negative, ongoing
    eps = alerts.iod_episodes(months, dmi)
    assert [(e["phase"], e["start"], e["end"], e["ongoing"]) for e in eps] == [
        ("Positive", "2025-08", "2025-11", False),
        ("Negative", "2026-07", "2026-12", True),
    ]
    pos = eps[0]
    assert pos["months"] == 4 and pos["peak"] == 1.1 and pos["peak_month"] == "2025-10"
    assert pos["after"] == {"month": "2025-12", "dmi": 0.2}
    # A gap in the data breaks a run.
    assert alerts.iod_episodes(["2025-08", "2025-10"], [0.9, 0.9]) == []


def test_iod_entries_dated_and_worded():
    months = _months("2025-01", 24)
    dmi = [0.0] * 7 + [0.5, 0.8, 1.1, 0.6, 0.2] + [0.0] * 12
    ep = {"phase": "El Niño", "name": "2025", "start": "2025-06", "end": "2026-02", "ongoing": False}
    out = alerts.iod_entries(months, dmi, _events([], episodes=[ep]), since=date(2024, 1, 1))
    got = {(e["kind"], e["id"], e["date"][:10]) for e in out}
    # Aug and Sep beyond +0.4: known once September has ended. Ends with December.
    assert got == {("iod_start", "iod_start/2025-08", "2025-10-01"), ("iod_end", "iod_end/2025-08", "2026-01-01")}
    start = next(e for e in out if e["kind"] == "iod_start")
    assert "+0.50" in start["summary"] and "+0.80" in start["summary"]
    assert "Bega" in start["summary"] and "El Niño is under way too" in start["summary"]
    end = next(e for e in out if e["kind"] == "iod_end")
    assert "+0.20 °C in Dec 2025" in end["summary"] and "peaked at +1.10 °C in Oct 2025" in end["summary"]
    assert alerts.iod_entries(months, dmi, _events([]), since=date(2025, 12, 1))[0]["kind"] == "iod_end"


def test_iod_outlook_entries_threshold():
    nm = {"run": "2027-06", "generated_at": "2027-06-10T09:00:00+00:00", "ethiopia_seasons": [
        {"season": "ond", "label": "Bega", "months_label": "Oct–Dec", "year": 2027, "dmi": 0.7, "lead": 5.0,
         "iod_probs": {"negative": 2, "neutral": 30, "positive": 68}},
        {"season": "kiremt", "label": "Kiremt", "months_label": "Jun–Sep", "year": 2027, "dmi": 0.3, "lead": 1.5,
         "iod_probs": {"negative": 5, "neutral": 55, "positive": 40}},
    ]}
    out = alerts.iod_outlook_entries(nm)
    assert [e["id"] for e in out] == ["iod_outlook/2027-06/ond-2027"]
    e = out[0]
    assert e["title"] == "NMME: positive IOD likely for Bega 2027" and e["date"] == "2027-06-10T09:00:00Z"
    assert "68% chance" in e["summary"] and "past positive-IOD Bega seasons" in e["summary"]
    assert e["link"] == "/dashboard/enso-outlook?driver=iod&season=ond"
    assert alerts.iod_outlook_entries({}) == []


def _dry(pcode: str, name: str, pct: int, when: str = "2026-07-01") -> dict:
    return alerts._entry("season_dry", f"kiremt-2026/{pcode}", date.fromisoformat(when), f"t {name}", f"s {name}.",
                         "/dashboard/season?season=kiremt&year=2026", pcode=pcode, name=name, season="kiremt", year=2026,
                         preliminary=False, pct_of_normal=pct)


def test_group_merges_same_day_areas():
    es = [_dry("ET", "Ethiopia", 74), _dry("ETH.001", "Tigray", 60), _dry("ETH.002", "Afar", 55),
          _dry("ETH.003", "Amhara", 70), _dry("ETH.004", "Oromia", 80, when="2026-07-11")]
    out = alerts._group(es)
    assert len(out) == 2
    g = next(e for e in out if e["date"].startswith("2026-07-01"))
    assert g["title"] == "Kiremt 2026 in the driest third — Ethiopia and 3 regions"
    assert g["summary"].startswith("s Ethiopia. Also Afar (55% of normal), Amhara (70% of normal), Tigray (60% of normal).")
    assert g["id"] == "season_dry/kiremt-2026/2026-07-01" and set(g["areas"]) == {"ET", "ETH.001", "ETH.002", "ETH.003"}
    single = next(e for e in out if e["date"].startswith("2026-07-11"))
    assert single["pcode"] == "ETH.004"
    two = alerts._group([_dry("ETH.001", "Tigray", 60), _dry("ETH.002", "Afar", 55)])
    assert two[0]["title"] == "Kiremt 2026 in the driest third — Afar and Tigray"


def test_atom_is_valid_and_escaped():
    feed = {
        "title": "Alerts", "region": None, "updated": "2026-07-01T00:00:00Z",
        "entries": [_dry("ETH.002", "Afar <&>", 55)],
    }
    xml = alerts.atom(feed, "https://api.example/api/alerts/feed.atom")
    root = ET.fromstring(xml)
    ns = {"a": alerts.ATOM_NS}
    assert root.tag == f"{{{alerts.ATOM_NS}}}feed"
    assert root.find("a:id", ns).text.startswith("tag:")
    entry = root.find("a:entry", ns)
    assert entry.find("a:title", ns).text == "t Afar <&>"
    assert entry.find("a:link", ns).get("href") == alerts.SITE_URL + "/dashboard/season?season=kiremt&year=2026"
    assert entry.find("a:category", ns).get("term") == "season_dry"
    assert entry.find("a:updated", ns).text == "2026-07-01T00:00:00Z"


@pytest.fixture(scope="module")
def feed():
    try:
        return alerts.alerts()
    except Exception as exc:  # pragma: no cover - needs the committed data
        pytest.skip(f"no data: {exc}")


def test_real_feed_is_sorted_unique_and_stable(feed):
    es = feed["entries"]
    assert es and not feed["problems"]
    assert [e["date"] for e in es] == sorted((e["date"] for e in es), reverse=True)
    assert len({e["id"] for e in es}) == len(es)
    assert {e["id"] for e in alerts.alerts()["entries"]} == {e["id"] for e in es}
    assert {e["kind"] for e in es} <= set(alerts.KINDS)


def test_region_feed_only_that_region(feed):
    code = feed["areas"][2]["pcode"]
    r = alerts.alerts(code)
    assert all(e["pcode"] in (None, code) for e in r["entries"])
    with pytest.raises(alerts.AlertsUnavailable):
        alerts.alerts("ETH.999")
    with pytest.raises(alerts.AlertsUnavailable):
        alerts.alerts(kinds=["nope"])
    only = alerts.alerts(kinds=["enso_start", "enso_end"])
    assert {e["kind"] for e in only["entries"]} <= {"enso_start", "enso_end"}


def test_group_dry_spells():
    def spell(pcode, name, pct):
        return alerts._entry("dry_spell", f"kiremt-2026/{pcode}/2026-08-1", date(2026, 8, 11), f"t {name}", f"s {name}.",
                             "/dashboard/dry-spells", pcode=pcode, name=name, season="kiremt", year=2026, spell_pct=pct)
    g = alerts._group([spell("ETH.008", "South Ethiopia", 56), spell("ETH.002", "Afar", 40)])
    assert len(g) == 1
    assert g[0]["title"] == "Kiremt 2026 dry spell — Afar and South Ethiopia"
    assert g[0]["summary"] == "In Afar (40% in a dry spell), South Ethiopia (56% in a dry spell)."
    assert g[0]["link"] == "/dashboard/dry-spells?season=kiremt&year=2026"


def test_a_late_input_is_an_alert(monkeypatch):
    from app.services import data_status

    late = [{"key": "rain_dekads", "name": "Rainfall by dekad", "status": "late", "feeds": ["Decisions", "Alerts"],
             "latest": "1–10 Dec 2026", "expected": "2026-12-25", "expected_label": "25 Dec 2026",
             "text": "Rainfall for 11–20 Dec 2026 was expected by 25 Dec 2026 and is not in yet. Using 1–10 Dec 2026."},
            {"key": "frozen_outlooks", "name": "Outlooks saved as issued", "status": "late", "feeds": ["Track record"],
             "latest": None, "expected": "2027-01-04", "expected_label": "4 Jan 2027", "text": "The Belg 2027 outlook is not saved."},
            {"key": "enso_diagnostics", "name": "ENSO diagnostics", "status": "error", "feeds": ["Oceanic drivers"],
             "latest": None, "expected": None, "expected_label": None, "text": "x"}]
    monkeypatch.setattr(data_status, "stale", lambda feed=None, today=None: late)
    es = alerts.data_entries(date(2026, 12, 30))
    assert [e["source"] for e in es] == ["rain_dekads", "frozen_outlooks"]  # diagnostics feed no product here
    assert es[0]["kind"] == "data_late" and es[0]["date"] == "2026-12-26T00:00:00Z" and "Hold and check" in es[0]["summary"]
    assert es[0]["link"] == "/dashboard/methodology#data-status" and es[1]["title"].endswith("late")


def test_stale_never_raises_and_drops_the_next_check_time(monkeypatch):
    from app.services import data_status

    src = {"key": "rain_dekads", "name": "Rainfall by dekad", "status": "late", "feeds": ["Bulletin"], "latest": "x",
           "expected": "2026-12-25", "expected_label": "25 Dec 2026", "text": "Not in yet. Using x. Next check 31 Dec 00:19 UTC."}
    monkeypatch.setattr(data_status, "report", lambda today=None: {"sources": [src, {**src, "key": "ok", "status": "ok"}]})
    assert data_status.stale("Bulletin") == [{**{k: src[k] for k in ("key", "name", "status", "feeds", "latest", "expected",
                                                                        "expected_label")}, "text": "Not in yet. Using x."}]
    assert data_status.stale("Regions") == []

    def boom(today=None):
        raise RuntimeError("disk")
    monkeypatch.setattr(data_status, "report", boom)
    assert data_status.stale("Bulletin")[0]["status"] == "error"
