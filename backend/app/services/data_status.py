"""How current each live data source is (GET /api/data-status).

For each source the dashboard downloads while it runs: the latest period it
holds, whether that is still only the copy committed with the app, when it
was last checked and will be next, the next release and whether it is late,
and the last error in plain words. The scheduler records the result of the
checks that keep no status of their own (ENSO events, ENSO diagnostics, the
NMME outlook) with record().

Release timing (when a source is "late"): a dekad's preliminary CHIRPS a few
days after it ends and NMME's run by about the 12th (both as the decision
record uses them); NOAA's ENSO discussion on the date it announces; the
monthly ERSSTv5 / CPC indices by about the 10th of the next month, and the
final monthly CHIRPS by about the 25th of the next month (both a few days
after they usually appear, so a normal wait is not flagged).
"""
from __future__ import annotations

import json
import re
import threading
from datetime import date, datetime, timedelta, timezone

from app.config import OCEAN_DATA_DIR, OCEAN_REFRESH_HOURS

CHECKS_PATH = OCEAN_DATA_DIR / "source_checks.json"
NOAA_MONTH_DAY = 10  # ERSSTv5 / CPC monthly indices: usually out by about this day of the next month
CHIRPS_MONTH_DAY = 25  # final monthly CHIRPS: usually out by about this day of the next month

_lock = threading.Lock()


# --------------------------------------------------------------------------
# Results of checks that keep no status of their own


def _read_checks() -> dict:
    try:
        return json.loads(CHECKS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def record(key: str, result: dict | None) -> None:
    """Note the outcome of one scheduled check ({"result": "updated" |
    "no_new_data" | "error", "error": ...}). Never raises."""
    try:
        res = result or {}
        entry = {
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "result": res.get("result"),
            "error": res.get("error") if res.get("result") == "error" else None,
        }
        with _lock:
            checks = _read_checks()
            checks[key] = entry
            CHECKS_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = CHECKS_PATH.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(checks), encoding="utf-8")
            tmp.replace(CHECKS_PATH)
    except Exception:  # noqa: BLE001 - status keeping must never break an update
        pass


# --------------------------------------------------------------------------
# Wording


def plain_error(text: str | None) -> str | None:
    """A download error in words a reader can act on (the raw text stays in
    `error`)."""
    if not text:
        return None
    t = text.lower()
    if "timed out" in t or "timeout" in t:
        return "the data server did not answer in time"
    if "certificate" in t or "ssl" in t:
        return "a secure connection to the data server could not be made"
    if re.search(r"\b(404|not found)\b", t):
        return "the file was not found on the data server (not published yet, or moved)"
    if re.search(r"\b5\d\d\b", t) or "service unavailable" in t or "bad gateway" in t:
        return "the data server reported an error"
    if any(s in t for s in ("name or service not known", "getaddrinfo", "connection refused", "connection reset",
                            "network is unreachable", "urlopen error", "remote end closed")):
        return "the data server could not be reached"
    if any(s in t for s in ("hdf error", "netcdf", "unknown file format", "unexpected grid", "truncated")):
        return "the downloaded file could not be read (incomplete or changed format)"
    return "the download failed"


def _day(d: date) -> str:
    return f"{d.day} {d.strftime('%b %Y')}"


def _month_label(ym: str) -> str:
    y, m = map(int, ym.split("-"))
    return date(y, m, 1).strftime("%B %Y")


def _next_month(ym: str) -> str:
    y, m = map(int, ym.split("-"))
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def _due_after(ym: str, day: int) -> date:
    """The next month after `ym` is usually out by `day` of the month after it."""
    nxt = _next_month(ym)
    y, m = map(int, _next_month(nxt).split("-"))
    return date(y, m, min(day, 28))


# --------------------------------------------------------------------------
# The report


def _entry(key: str, name: str, provider: str, feeds: list[str], *, latest: str | None, latest_detail: str | None = None,
           from_seed: bool = False, last_check: str | None, next_check: str | None, error: str | None = None,
           expected_what: str | None = None, expected: date | None = None, today: date, auto: bool) -> dict:
    overdue = expected is not None and today > expected
    if error:
        status = "error"
    elif not auto:
        status = "off"
    elif last_check is None:
        status = "waiting"
    elif overdue:
        status = "late"
    else:
        status = "ok"
    held = latest or "nothing yet"
    seed_note = " (the copy stored with the app)" if from_seed else ""
    nxt = f" Next check {_when(next_check)}." if next_check and auto else ""
    if status == "error":
        text = f"The last check failed: {plain_error(error)}. Using {held}{seed_note}.{nxt}"
    elif status == "off":
        text = f"Automatic updates are off on this server. Using {held}{seed_note}."
    elif status == "waiting":
        text = (f"Not checked yet: the server's first check runs a few minutes after it starts. "
                f"Using {held}{seed_note} meanwhile.")
    elif status == "late":
        text = (f"{expected_what} was expected by {_day(expected)} and is not in yet. Using {held}.{nxt}")
    else:
        text = f"Up to date: {held}." + (f" {expected_what} expected by {_day(expected)}." if expected else "")
    return {
        "key": key, "name": name, "provider": provider, "feeds": feeds,
        "latest": latest, "latest_detail": latest_detail, "from_seed": from_seed,
        "last_check": last_check, "next_check": next_check if auto else None,
        "expected_what": expected_what, "expected": expected.isoformat() if expected else None,
        "expected_label": _day(expected) if expected else None, "overdue": overdue,
        "status": status, "text": text, "error": (error or None) and error[:300],
    }


def _when(iso: str | None) -> str:
    if not iso:
        return "soon"
    try:
        t = datetime.fromisoformat(iso).astimezone(timezone.utc)
    except ValueError:
        return iso
    return f"{t.day} {t.strftime('%b')} {t.strftime('%H:%M')} UTC"


def report(today: date | None = None, scheduler_next: str | None = None) -> dict:
    """Every live source, in a fixed order, and the decision record's build."""
    from app.services import decision as dec
    from app.services.ocean import enso_diagnostics, enso_events, nmme_outlook, updater
    from app.services.rainfall import drought
    from app.services.rainfall import season_progress as sp

    today = today or date.today()
    auto = OCEAN_REFRESH_HOURS > 0
    checks = _read_checks()
    out = []

    # Rainfall dekads (CHIRPS final from IRIDL, preliminary from CHC)
    st = sp.update_status()
    try:
        d = sp._data()
        last = int(d["dek"][-1])
        prelim = d["prelim_from"]
        latest = sp.dekad_label(last)
        detail = (f"preliminary from {sp.dekad_label(prelim)}; final to {sp.dekad_label(prelim - 1)}" if prelim
                  else "final")
        if d.get("v3_from"):
            detail += f"; CHIRPS v3.0 from {sp.dekad_label(d['v3_from'])}, as v2.0 has stopped"
        nxt = last + 1
        exp = sp.dekad_start(nxt + 1) - timedelta(days=1) + timedelta(days=dec.CHIRPS_LATENCY_DAYS)
        what, from_seed = f"Rainfall for {sp.dekad_label(nxt)}", last <= d["static_last"]
    except Exception:  # noqa: BLE001 - reported as nothing held
        latest = detail = what = exp = None
        from_seed = True
    out.append(_entry(
        "rain_dekads", "Rainfall by dekad",
        "CHIRPS v2.0 (UCSB Climate Hazards Center): final via IRI Data Library, preliminary via CHC; "
        "CHIRPS v3.0 preliminary for dekads v2.0 no longer has (v2.0 ends after December 2026)",
        ["Decisions", "Season so far", "Season onset", "Dry spells", "Regions", "Alerts", "Bulletin", "Policy brief"],
        latest=latest, latest_detail=detail, from_seed=from_seed, last_check=st.get("last_check"),
        next_check=st.get("next_check"), error=st.get("error") if st.get("status") == "error" else None,
        expected_what=what, expected=exp, today=today, auto=auto,
    ))

    # Rainfall months (CHIRPS final, IRIDL) -> SPI
    st = drought.update_status()
    try:
        m = drought._data()
        ym = drought.month_str(int(m["months"][-1]))
        latest, from_seed = _month_label(ym), int(m["months"][-1]) <= m["static_last"]
        what, exp = f"Monthly rainfall for {_month_label(_next_month(ym))}", _due_after(ym, CHIRPS_MONTH_DAY)
    except Exception:  # noqa: BLE001
        latest = what = exp = None
        from_seed = True
    out.append(_entry(
        "rain_months", "Rainfall by month (drought index)", "CHIRPS v2.0 final monthly, via IRI Data Library",
        ["Drought monitor", "Regions", "Decisions", "Bulletin", "Policy brief"],
        latest=latest, from_seed=from_seed, last_check=st.get("last_check"), next_check=st.get("next_check"),
        error=st.get("error") if st.get("status") == "error" else None,
        expected_what=what, expected=exp, today=today, auto=auto,
    ))

    # Ocean indices (ERSSTv5 monthly + OISST month to date)
    st = updater.load_status()
    ind = updater.load_indices() or {}
    ym = ind.get("latest_month")
    prov = (ind.get("provisional") or {}).get("through")
    out.append(_entry(
        "ocean_indices", "Ocean indices (Niño 3.4, IOD)", "NOAA ERSSTv5 monthly and OISST v2.1 daily (PSL / CPC)",
        ["Oceanic drivers", "ENSO & rainfall", "Decisions", "Briefing", "Policy brief"],
        latest=_month_label(ym) if ym else None,
        latest_detail=f"daily OISST to {_day(date.fromisoformat(prov))}" if prov else None,
        from_seed=bool(ind.get("from_seed")), last_check=st.get("last_checked"), next_check=scheduler_next,
        error=st.get("last_error") if st.get("last_result") == "error" else None,
        expected_what=f"{_month_label(_next_month(ym))} values" if ym else None,
        expected=_due_after(ym, NOAA_MONTH_DAY) if ym else None, today=today, auto=auto,
    ))

    # ENSO events, ONI and NOAA's ENSO alert (CPC)
    ev = enso_events.load_events() or {}
    ck = checks.get("enso_events", {})
    alert = ev.get("alert") or {}
    nxt_alert = date.fromisoformat(alert["next_update"]) + timedelta(days=1) if alert.get("next_update") else None
    oni = ev.get("latest_oni") or {}
    out.append(_entry(
        "enso_events", "ONI and NOAA's ENSO alert", "NOAA Climate Prediction Center",
        ["ENSO outlook", "ENSO & rainfall", "Decisions", "Alerts", "Bulletin", "Briefing", "Policy brief"],
        latest=(f"ONI {oni['season']}" if oni.get("season") else None),
        latest_detail=(f"{alert.get('status')}, issued {_day(date.fromisoformat(alert['issued']))}" if alert.get("issued") else None),
        from_seed=bool(ev.get("from_seed")), last_check=ck.get("checked_at"), next_check=scheduler_next,
        error=ck.get("error"), expected_what="NOAA's next ENSO discussion" if nxt_alert else None,
        expected=nxt_alert, today=today, auto=auto,
    ))

    # ENSO diagnostics (SOI, OLR, trade winds, RONI, heat content)
    dg = enso_diagnostics.load_diagnostics() or {}
    ck = checks.get("enso_diagnostics", {})
    ym = (dg.get("months") or [None])[-1]
    warn = dg.get("warnings") or []
    out.append(_entry(
        "enso_diagnostics", "ENSO diagnostics (SOI, winds, OLR, RONI, heat content)", "NOAA Climate Prediction Center",
        ["Oceanic drivers"],
        latest=_month_label(ym) if ym else None,
        latest_detail=(f"{len(warn)} part{'s' if len(warn) != 1 else ''} kept from an earlier download" if warn else None),
        from_seed=bool(dg.get("from_seed")), last_check=ck.get("checked_at"), next_check=scheduler_next,
        error=ck.get("error"), expected_what=f"{_month_label(_next_month(ym))} values" if ym else None,
        expected=_due_after(ym, NOAA_MONTH_DAY) if ym else None, today=today, auto=auto,
    ))

    # NMME outlook
    nm = nmme_outlook.load_outlook() or {}
    ck = checks.get("nmme_outlook", {})
    run = nm.get("run")
    if run:
        ny, nmo = map(int, _next_month(run).split("-"))
        exp = date(ny, nmo, dec.NMME_DAY)
    else:
        exp = None
    out.append(_entry(
        "nmme", "Seasonal forecast (NMME)", "North American Multi-Model Ensemble, via NOAA CPC",
        ["ENSO outlook", "Decisions", "Alerts", "Bulletin", "Briefing", "Policy brief"],
        latest=f"{_month_label(run)} run" if run else None, from_seed=bool(nm.get("from_seed")),
        last_check=ck.get("checked_at"), next_check=scheduler_next, error=ck.get("error"),
        expected_what=f"The {_month_label(_next_month(run))} run" if run else None, expected=exp, today=today, auto=auto,
    ))

    # Outlooks saved as issued (the repository's scheduled freeze-outlooks job)
    out.append(_frozen_entry(today))

    rec = _record_status()
    worst = max((s["status"] for s in out), key=lambda s: _RANK[s])
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "auto_update": auto, "sources": out, "record": rec, "worst": worst,
        "problems": [s["key"] for s in out if s["status"] in ("error", "late")],
    }


_RANK = {"ok": 0, "off": 1, "waiting": 2, "late": 3, "error": 4}


def stale(feed: str | None = None, today: date | None = None) -> list[dict]:
    """The sources that are late or failed (optionally only those feeding
    `feed`, a page name as in each source's feeds), so every product built
    on them can say so and be held for review. Never raises."""
    try:
        rep = report(today)
    except Exception as exc:  # noqa: BLE001 - a status that can't be read is not a reason to fail the page
        return [{"key": "data_status", "name": "Data status", "status": "error", "feeds": [], "latest": None,
                 "expected": None, "expected_label": None,
                 "text": f"The data status could not be read ({plain_error(str(exc))}); check the inputs before acting."}]
    # Without the "Next check ..." time, which would go stale in a saved product.
    return [{**{k: s.get(k) for k in ("key", "name", "status", "feeds", "latest", "expected", "expected_label")},
             "text": re.sub(r"\s*Next check [^.]*\.", "", s["text"]).strip()}
            for s in rep["sources"] if s["status"] in ("late", "error") and (feed is None or feed in s["feeds"])]


def _frozen_entry(today: date) -> dict:
    """The freezing job, in the same shape as a source: its last save stands
    in for the last check and the next issue (plus a few days' grace) for the
    next release. It runs on GitHub, not on this server."""
    from app.services.rainfall import frozen

    try:
        js = frozen.job_status(today)
    except Exception as exc:  # noqa: BLE001 - reported, never breaks the report
        js = {"status": "error", "text": f"Could not read the saved outlooks: {plain_error(str(exc))}.",
              "last": None, "next": None, "saved": 0, "missed": [], "deadline": None, "deadline_label": None}
    last, nxt = js["last"], js["next"]
    detail = [f"{js['saved']} saved"] if js["saved"] else []
    if js["missed"]:
        detail.append(f"missed: {', '.join(js['missed'])}")
    return {
        "key": "frozen_outlooks", "name": "Outlooks saved as issued",
        "provider": "This project's GitHub Action (Freeze rainfall outlooks), daily in January, May and September",
        "feeds": ["Track record"],
        "latest": f"{last['label']}" if last else "none yet", "latest_detail": "; ".join(detail) or None,
        "from_seed": False, "last_check": last["frozen_at"] if last else None, "next_check": None,
        "expected_what": f"The {nxt['season_label']} {nxt['year']} outlook" if nxt else None,
        "expected": js["deadline"], "expected_label": js["deadline_label"],
        "overdue": js["status"] == "late", "status": js["status"], "text": js["text"], "error": None,
        "next_label": f"{nxt['season_label'].split(' ')[0]} {nxt['year']}, from {nxt['issued_label']}" if nxt else None,
    }


def _record_status() -> dict:
    """The decision record's build: when the one served was built, and whether
    a newer one is being built or the last attempt failed."""
    from app.services import decision as dec

    with dec._lock:
        e = dec._state.get("entry")
        building = dec._state.get("building") is not None
        failed = bool(dec._state.get("failed"))
    return {
        "built_at": e["built_at"] if e else None,
        "built_for": e["today"].isoformat() if e else None,
        "build_seconds": e["seconds"] if e else None,
        "updating": building,
        "failed": failed and not building,
    }
