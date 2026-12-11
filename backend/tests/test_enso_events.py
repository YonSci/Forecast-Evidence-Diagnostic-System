import pandas as pd
import pytest

from app.services.ocean import enso_events as ev

CODES = ["DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ"]


def _monthly_text(values: dict[tuple[int, int], float], years=(2000, 2001, 2002)) -> str:
    lines = [" YR   MON  TOTAL ClimAdjust ANOM"]
    for y in years:
        for m in range(1, 13):
            a = values.get((y, m), 0.0)
            lines.append(f"{y} {m:3d} {27 + a:7.2f} {27:7.2f} {a:7.2f}")
    return "\n".join(lines) + "\n"


def _oni_text(monthly: pd.Series) -> str:
    run = monthly.rolling(3, center=True).mean().dropna()
    lines = [" SEAS  YR   TOTAL   ANOM"]
    for t, v in run.items():
        lines.append(f"  {CODES[t.month - 1]} {t.year} {27 + v:7.2f} {v:7.2f}")
    return "\n".join(lines) + "\n"


def _build(values):
    monthly = ev.parse_cpc_monthly(_monthly_text(values))
    return ev.build_events(monthly, ev.parse_cpc_oni(_oni_text(monthly)))


def test_round_half_away_from_zero():
    assert ev._round1(0.45) == 0.5 and ev._round1(-0.45) == -0.5
    assert ev._round1(0.44) == 0.4 and ev._round1(1.99) == 2.0


def test_parse_oni_centre_months_and_labels():
    s = ev.parse_cpc_oni(" SEAS  YR   TOTAL   ANOM\n  DJF 1998  28.9  2.24\n  NDJ 1997  29.0  2.44\n")
    assert list(s.index) == [pd.Timestamp(1997, 12, 1), pd.Timestamp(1998, 1, 1)]
    assert list(s.values) == [2.4, 2.2]
    assert ev.season_label(pd.Timestamp(1997, 8, 1)) == "JAS 1997"
    assert ev.season_label(pd.Timestamp(1998, 1, 1)) == "DJF 1998"


def test_parse_rejects_unexpected_files():
    with pytest.raises(ValueError):
        ev.parse_cpc_monthly("<html>Service unavailable</html>\n")


def test_kiremt_el_nino_and_belg_neutral_onset():
    # Warm May-December 2001: the 3-month means pass 0.5 from MAM 2001 to DJF 2002.
    warm = {(2001, m): 1.6 for m in range(5, 13)}
    p = _build(warm)
    (ep,) = p["episodes"]
    assert ep["phase"] == "El Niño" and ep["start_season"] == "MAM 2001" and ep["peak"] == 1.6
    assert ep["strength"] == "strong" and not ep["ongoing"]
    y = {r["year"]: r for r in p["years"]}
    assert y[2001]["kiremt"] == {"value": 1.6, "phase": "El Niño", "strength": "strong", "episode": "2001–02", "transition": None}
    # Feb-May mean is only 0.4 but the episode starts inside the season.
    assert y[2001]["belg"]["phase"] == "Neutral" and y[2001]["belg"]["transition"] == "El Niño onset"
    assert y[2000]["kiremt"]["phase"] == "Neutral" and y[2000]["kiremt"]["episode"] is None


def test_short_warm_spell_is_not_an_episode():
    # Four warm months -> fewer than 5 overlapping seasons beyond threshold.
    p = _build({(2001, m): 1.0 for m in range(6, 10)})
    assert p["episodes"] == []
    assert {r["year"]: r for r in p["years"]}[2001]["kiremt"]["phase"] == "Neutral"


def test_la_nina_belg_and_incomplete_season_skipped():
    cold = {(y, m): -1.2 for y in (2000, 2001) for m in range(1, 13) if (y, m) >= (2000, 10) and (y, m) <= (2001, 6)}
    text = _monthly_text(cold, years=(2000, 2001))
    # Drop the last 5 months of 2001 so its Kiremt is incomplete.
    text = "\n".join(text.splitlines()[:-5]) + "\n"
    monthly = ev.parse_cpc_monthly(text)
    p = ev.build_events(monthly, ev.parse_cpc_oni(_oni_text(monthly)))
    r2001 = {r["year"]: r for r in p["years"]}[2001]
    assert r2001["belg"]["phase"] == "La Niña" and r2001["belg"]["strength"] == "moderate"
    assert r2001["kiremt"] is None
    assert p["latest_month"] == "2001-07"


def test_update_keeps_cache_on_failure_and_reports_no_change(tmp_path, monkeypatch):
    monkeypatch.setattr(ev, "EVENTS_PATH", tmp_path / "enso_events.json")
    monkeypatch.setattr(ev, "SEED_PATH", tmp_path / "seed.json")
    warm = {(2001, m): 1.6 for m in range(5, 13)}
    monthly_text = _monthly_text(warm)
    oni_text = _oni_text(ev.parse_cpc_monthly(monthly_text))
    monkeypatch.setattr(ev, "_fetch_text", lambda url: oni_text if url == ev.CPC_ONI_URL else monthly_text)
    assert ev.update_enso_events()["result"] == "updated"
    assert ev.update_enso_events()["result"] == "no_new_data"

    def down(url):
        raise RuntimeError("CPC unreachable")

    monkeypatch.setattr(ev, "_fetch_text", down)
    assert ev.update_enso_events()["result"] == "error"
    assert ev.load_events()["episodes"][0]["name"] == "2001–02"


def test_endpoint_serves_seed(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from app.main import app

    monkeypatch.setattr(ev, "EVENTS_PATH", tmp_path / "missing.json")
    r = TestClient(app).get("/api/drivers/enso-events")
    assert r.status_code == 200
    body = r.json()
    assert body["from_seed"] is True and set(body["seasons"]) == {"kiremt", "belg", "ond"}
    y1997 = next(y for y in body["years"] if y["year"] == 1997)
    assert y1997["kiremt"]["phase"] == "El Niño"


WEEKLY_TEXT = """ Weekly SST data starts week centered on 2Sept1981

                Nino1+2      Nino3        Nino34        Nino4
 Week          SST SSTA     SST SSTA     SST SSTA     SST SSTA
 02SEP1981     20.6-0.1     24.8-0.1     26.5-0.2     28.3-0.3
 25NOV2026     28.0 5.9     29.8 4.7     30.1 3.4     30.1 1.6
 02DEC2026     28.7 6.4     30.0 4.9     30.2 3.5     29.9 1.4
"""

DISCUSSION_HTML = """<html><body><p>ENSO DIAGNOSTIC DISCUSSION</p>
<p>issued by<br>CLIMATE PREDICTION CENTER/NCEP/NWS<br>10 December 2026</p>
<p><b>ENSO Alert System Status:</b> El Ni&ntilde;o Advisory</p>
<p><b>Synopsis:</b> A strong El Ni&ntilde;o is likely through January-March 2027 (greater than an 81% chance), before weakening. During November, El Ni&ntilde;o strengthened [Fig. 1].</p>
<p>The next ENSO diagnostics discussion is scheduled for 14 January 2027.</p></body></html>"""


def test_parse_weekly_runs_together_columns():
    w = ev.parse_cpc_weekly(WEEKLY_TEXT)
    assert w["week"] == "2026-12-02" and w["value"] == 3.5 and w["sst"] == 30.2
    assert [r["value"] for r in w["recent"]] == [-0.2, 3.4, 3.5]


def test_parse_enso_discussion():
    a = ev.parse_enso_discussion(DISCUSSION_HTML)
    assert a["status"] == "El Niño Advisory"
    assert a["synopsis"].startswith("A strong El Niño is likely") and a["synopsis"].endswith("weakening.")
    assert a["issued"] == "2026-12-10" and a["next_update"] == "2027-01-14"
    with pytest.raises(ValueError):
        ev.parse_enso_discussion("<html>Maintenance</html>")


def _series(values: dict[str, float], start="2000-01", end="2003-12") -> pd.Series:
    idx = pd.date_range(start, end, freq="MS")
    return pd.Series([values.get(t.strftime("%Y-%m"), 0.0) for t in idx], index=idx)


def test_stage_growing_peak_decaying_ended_onset():
    # A warm event from 2001-05 rising to 2.0 in 2001-12, then falling.
    ramp = {"2001-05": 0.6, "2001-06": 0.8, "2001-07": 1.0, "2001-08": 1.2, "2001-09": 1.5, "2001-10": 1.8,
            "2001-11": 1.9, "2001-12": 2.0, "2002-01": 2.0, "2002-02": 1.9, "2002-03": 1.5, "2002-04": 1.0,
            "2002-05": 0.6}
    full = _series(ramp)
    monthly = full.copy()

    def stage_at(month):
        s = full[:month]
        return ev.event_stage(s, monthly[:month], ev.find_episodes(s))

    assert stage_at("2001-07")["stage"] == "onset"  # 3 seasons beyond threshold
    st = stage_at("2001-10")
    assert st["stage"] == "growing" and st["episode"]["months_since_start"] == 5
    assert stage_at("2002-01")["stage"] == "peak"
    assert stage_at("2002-03")["stage"] == "decaying"
    ended = stage_at("2002-07")
    assert ended["stage"] == "ended" and ended["episode"]["name"] == "2001–02" and ended["phase"] == "Neutral"
    calm = ev.event_stage(full, monthly, ev.find_episodes(full))
    assert calm["stage"] == "neutral"
    emerging = ev.event_stage(full, monthly, ev.find_episodes(full), weekly={"week": "2003-12-31", "value": -0.7})
    assert emerging["stage"] == "emerging"


def test_decay_stats_and_following_phase():
    episodes = [
        {"phase": "El Niño", "name": "A", "start": "2000-05", "end": "2001-04", "peak": 2.1, "peak_month": "2000-12", "seasons": 12, "ongoing": False},
        {"phase": "La Niña", "name": "B", "start": "2001-08", "end": "2002-02", "peak": -1.0, "peak_month": "2001-12", "seasons": 7, "ongoing": False},
        {"phase": "El Niño", "name": "C", "start": "2005-06", "end": "2006-03", "peak": 1.6, "peak_month": "2005-11", "seasons": 10, "ongoing": False},
        {"phase": "El Niño", "name": "D", "start": "2008-06", "end": "2009-01", "peak": 0.8, "peak_month": "2008-10", "seasons": 8, "ongoing": False},
        {"phase": "El Niño", "name": "Now", "start": "2010-05", "end": "2010-11", "peak": 2.0, "peak_month": "2010-11", "seasons": 7, "ongoing": True},
    ]
    d = ev.decay_stats(episodes, "El Niño", 1.5)
    assert d["n"] == 2 and d["episodes"] == ["A", "C"]  # weak D and ongoing Now excluded
    assert d["range_months_peak_to_neutral"] == [5, 5] and d["followed_by_opposite_within_12mo"] == ["A"]
    assert ev.decay_stats(episodes, "La Niña", 1.5) is None
