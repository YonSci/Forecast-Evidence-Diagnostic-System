"""ENSO and rainfall alerts: an Atom feed (and the same list as JSON) with
an entry each time something worth acting on happens.

  * ENSO phase changes (NOAA's ONI rule: five overlapping 3-month seasons
    at or beyond ±0.5 °C): an El Niño or La Niña confirmed, reaching a
    new strength, or ending (enso_events);
  * NOAA's latest ENSO alert status (El Niño Watch, Advisory, ...);
  * a positive or negative Indian Ocean Dipole beginning or ending (the
    monthly DMI two months running beyond ±0.4 °C, starting May-November),
    with what such Begas brought, alone and together with El Niño / La Niña;
  * the newest NMME run giving a positive or negative IOD a 60 % or
    greater chance for a coming Ethiopian season (only the latest run);
  * a new NMME run, with the ENSO odds and the rainfall outlook it gives
    for the coming seasons (nmme_outlook, outlook via bulletin);
  * a season's rain so far falling into the driest third of 1991-2020 for
    Ethiopia or a region, and a season ending there (season_progress);
  * the rains starting late over Ethiopia or a region (onset);
  * a third or more of the area where the rains have started being in a
    dry spell at once (dry_spells).

Nothing is stored. Every entry is worked out again from the data, dated
when it could first have been known, so its id and date stay the same
from one rebuild to the next (an ephemeral disk loses nothing). The one
exception: NOAA's alert history is not kept, so only its latest issue is
listed.

When an entry could first have been known:
  * an ONI season is out once its last month has ended (the CPC table
    comes out a few days later): JAS is known on 1 October;
  * a dekad is out once it has ended (CHIRPS publishes a few days later);
  * a month's DMI is out once the month has ended: an IOD seen in July and
    August is known on 1 September.
"""
from __future__ import annotations

import logging
import math
import os
import threading
import warnings
from datetime import date, datetime, timedelta, timezone
from xml.etree import ElementTree as ET

import numpy as np

from app.services.rainfall import dry_spells, enso_rain, onset, regions, stats
from app.services.rainfall.bulletin import a_or_an, chance_text
from app.services.rainfall import season_progress as sp

log = logging.getLogger(__name__)

SITE_URL = os.environ.get("PUBLIC_SITE_URL", "https://forecast-evidence-diagnostic-system.vercel.app").rstrip("/")
TAG_AUTHORITY = "forecast-evidence-diagnostic-system.vercel.app,2026"  # RFC 4151 tag URIs
FEED_TITLE = "Ethiopia ENSO, IOD and rainfall alerts"

ENSO_YEARS = 4  # ENSO entries dated within this many years of the latest data
RAIN_YEARS = 1  # this season year and the one before (every season of both)
MIN_DEKADS = 3  # a season's first dekads say little: no driest-third entry before the third
MAX_ENTRIES = 100
STRENGTHS = ((1.0, "moderate"), (1.5, "strong"), (2.0, "very strong"))
IOD_THRESHOLD = 0.4  # °C on the monthly DMI (Bureau of Meteorology)
IOD_FORM_MONTHS = range(5, 12)  # IOD events form May-November; earlier/later DMI swings are not counted
IOD_OUTLOOK_MIN = 60  # % chance of a positive or negative IOD that makes an outlook alert
KINDS = {
    "enso_start": "ENSO phase",
    "enso_strength": "ENSO strength",
    "enso_end": "ENSO phase",
    "noaa_alert": "NOAA alert",
    "iod_start": "IOD phase",
    "iod_end": "IOD phase",
    "iod_outlook": "IOD outlook",
    "outlook": "New outlook",
    "season_dry": "Driest third",
    "season_ended_dry": "Driest third",
    "onset_late": "Late onset",
    "dry_spell": "Dry spell",
    "data_late": "Input late",
}
_ORDER = list(KINDS)
_PHASE_NAMES = {"el_nino": "El Niño", "neutral": "neutral", "la_nina": "La Niña"}
_MONTH_ABBR = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


class AlertsUnavailable(Exception):
    """No alerts for this request."""


# --------------------------------------------------------------------------
# Small helpers


def _signed(v: float) -> str:
    return f"{v:+.1f}".replace("-", "−")


def _dmi(v: float) -> str:
    return f"{v:+.2f}".replace("-", "−")


def _pct(v: float) -> str:
    return f"{v:+.0f}%".replace("-", "−")


def _ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _add_months(ym: str, n: int) -> tuple[int, int]:
    y, m = (int(x) for x in ym.split("-"))
    k = y * 12 + (m - 1) + n
    return k // 12, k % 12 + 1


def _season_known(centre: str) -> date:
    """An ONI season centred on `centre` ('YYYY-MM') is out once its last
    month has ended: the first day of the month after it."""
    y, m = _add_months(centre, 2)
    return date(y, m, 1)


def _season_code(centre: str) -> str:
    y, m = (int(x) for x in centre.split("-"))
    ini = "JFMAMJJASOND"
    code = ini[(m - 2) % 12] + ini[m - 1] + ini[m % 12]
    return f"{code} {y}"


def _short(label: str) -> str:
    return label.split(" ")[0]


def _dekad_known(i: int) -> date:
    """A dekad is out once it has ended: the first day of the next one."""
    return sp.dekad_start(i + 1)


def _entry(kind: str, key: str, when: date | datetime, title: str, summary: str, link: str,
           pcode: str | None = None, name: str | None = None, **extra) -> dict:
    stamp = when if isinstance(when, datetime) else datetime(when.year, when.month, when.day, tzinfo=timezone.utc)
    return {
        "id": f"{kind}/{key}",
        "kind": kind,
        "category": KINDS[kind],
        "date": stamp.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "title": title,
        "summary": summary,
        "link": link,
        "pcode": pcode,
        "area": name,
        **extra,
    }


# --------------------------------------------------------------------------
# ENSO


def _oni_lookup(ev: dict) -> dict[str, float]:
    s = ev.get("oni_series") or {}
    start, vals = s.get("start"), s.get("values") or []
    if not start:
        return {}
    out = {}
    for n, v in enumerate(vals):
        if v is None:
            continue
        y, m = _add_months(start, n)
        out[f"{y}-{m:02d}"] = float(v)
    return out


def enso_entries(ev: dict, since: date) -> list[dict]:
    """Episodes confirmed, strengthening and ending, dated when the ONI
    season that showed it was out."""
    oni = _oni_lookup(ev)
    n_min = int(ev.get("episode_min_seasons") or 5)
    thr = float(ev.get("threshold") or 0.5)
    link = "/dashboard/enso-outlook"
    out = []
    for e in ev.get("episodes", []):
        phase, sign = e["phase"], 1 if e["phase"] == "El Niño" else -1
        cy, cm = _add_months(e["start"], n_min - 1)
        confirm = f"{cy}-{cm:02d}"  # the season that made it an episode
        if confirm not in oni:
            continue
        known = _season_known(confirm)
        months = []
        y, m = (int(x) for x in e["start"].split("-"))
        while f"{y}-{m:02d}" <= e["end"]:
            months.append(f"{y}-{m:02d}")
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        peak_so_far = max(sign * oni[c] for c in months if c <= confirm and c in oni)
        reached = [name for edge, name in STRENGTHS if peak_so_far >= edge]
        cond = "≥ +0.5" if sign > 0 else "≤ −0.5"
        if known >= since:
            text = (
                f"{phase} conditions confirmed: the ONI has been {cond} °C for {n_min} overlapping seasons "
                f"({_season_code(e['start'])} to {_season_code(confirm)}), NOAA's rule for an episode. "
                f"ONI {_signed(oni[confirm])} °C in {_season_code(confirm)}"
            )
            text += f", already {reached[-1]}." if reached else "."
            out.append(_entry("enso_start", e["start"], known, f"{phase} has begun", text, link,
                              phase=phase, episode=e["name"]))
        for edge, name in STRENGTHS:
            if name in reached:
                continue
            hit = next((c for c in months if c > confirm and c in oni and sign * oni[c] >= edge), None)
            if hit is None:
                continue
            when = _season_known(hit)
            if when < since:
                continue
            text = (
                f"The {e['name']} {phase} has reached {name} strength: ONI {_signed(oni[hit])} °C in "
                f"{_season_code(hit)} ({'≥' if sign > 0 else '≤'} {_signed(sign * edge)} °C)."
            )
            out.append(_entry("enso_strength", f"{e['start']}/{name.replace(' ', '-')}", when,
                              f"{phase} now {name}", text, link, phase=phase, episode=e["name"]))
        if not e.get("ongoing"):
            ny, nm = _add_months(e["end"], 1)
            after = f"{ny}-{nm:02d}"
            if after not in oni:
                continue
            when = _season_known(after)
            if when < since:
                continue
            text = (
                f"The {e['name']} {phase} has ended: the ONI fell to {_signed(oni[after])} °C in "
                f"{_season_code(after)}, inside ±{thr:.1f} °C. It lasted {e['seasons']} seasons "
                f"({e['start_season']} to {e['end_season']}) and peaked at {_signed(e['peak'])} °C "
                f"in {e['peak_season']} ({e['strength']})."
            )
            out.append(_entry("enso_end", e["start"], when, f"{phase} has ended", text, link,
                              phase=phase, episode=e["name"]))
    return out


def noaa_entry(ev: dict) -> dict | None:
    a = ev.get("alert") or {}
    if not a.get("status") or not a.get("issued"):
        return None
    try:
        when = date.fromisoformat(a["issued"])
    except ValueError:
        return None
    text = f"NOAA's ENSO alert status: {a['status']}."
    if a.get("synopsis"):
        text += f" Synopsis: “{a['synopsis']}”"
    if a.get("next_update"):
        text += f" Next update {a['next_update']}."
    return _entry("noaa_alert", a["issued"], when, f"NOAA: {a['status']}", text,
                  a.get("url") or "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml",
                  status=a["status"])


# --------------------------------------------------------------------------
# Indian Ocean Dipole


def _month_name(ym: str) -> str:
    y, m = (int(x) for x in ym.split("-"))
    return f"{_MONTH_ABBR[m - 1]} {y}"


def iod_episodes(months: list[str], dmi: list[float | None], threshold: float = IOD_THRESHOLD) -> list[dict]:
    """Positive / negative IOD events in the monthly DMI: at least two months
    running beyond ±threshold, the first in May-November; each lasts until a
    month falls back inside (or the data end: ongoing)."""
    vals = [(m, v) for m, v in zip(months, dmi)]
    out = []
    i = 0
    while i < len(vals) - 1:
        m, v = vals[i]
        nm_, nv = vals[i + 1]
        consecutive = _add_months(m, 1) == tuple(int(x) for x in nm_.split("-"))
        sign = 1 if v is not None and v >= threshold else -1 if v is not None and v <= -threshold else 0
        if (
            sign == 0
            or not consecutive
            or int(m[5:7]) not in IOD_FORM_MONTHS
            or nv is None
            or sign * nv < threshold
        ):
            i += 1
            continue
        j = i
        while j + 1 < len(vals) and vals[j + 1][1] is not None and sign * vals[j + 1][1] >= threshold and \
                _add_months(vals[j][0], 1) == tuple(int(x) for x in vals[j + 1][0].split("-")):
            j += 1
        run = vals[i : j + 1]
        peak_m, peak_v = max(run, key=lambda x: sign * x[1])
        after = vals[j + 1] if j + 1 < len(vals) else None
        out.append({
            "phase": "Positive" if sign > 0 else "Negative",
            "start": run[0][0],
            "end": run[-1][0],
            "months": len(run),
            "peak": round(float(peak_v), 2),
            "peak_month": peak_m,
            "ongoing": after is None or after[1] is None,
            "after": None if after is None or after[1] is None else {"month": after[0], "dmi": round(float(after[1]), 2)},
        })
        i = j + 1
    return out


def _month_known(ym: str) -> date:
    """A month's index is out once the month has ended."""
    y, m = _add_months(ym, 1)
    return date(y, m, 1)


def _enso_at(ev: dict, ym: str) -> str | None:
    """'El Niño' / 'La Niña' if an ONI episode covers month `ym`."""
    for e in ev.get("episodes", []):
        if e["start"] <= ym and (e.get("ongoing") or e["end"] >= ym):
            return e["phase"]
    return None


def _bega_context(phase: str, enso: str | None) -> str:
    """What past Bega seasons of this IOD phase (and with this ENSO phase)
    brought, from the CHIRPS record; empty if it can't be worked out."""
    try:
        rows = {(r["enso"], r["iod"]): r for r in enso_rain.joint("ond")["rows"]}
    except Exception as exc:  # rainfall unavailable: the alert still stands
        log.warning("Alerts: ENSO x IOD rainfall failed: %s", exc)
        return ""

    def said(r: dict) -> str:
        return f"Ethiopia's rainfall averaged {_pct(r['anom_pct'])} of normal ({r['above']} of {r['n']} above normal, {r['below']} below)"

    alone = rows.get(("any", phase))
    word = "positive" if phase == "Positive" else "negative"
    text = ""
    if alone and alone["n"]:
        text = f" In the {alone['n']} past {word}-IOD Bega (October–December) seasons since 1982, {said(alone)}."
    both = rows.get((enso, phase)) if enso else None
    if both is not None:
        if not both["n"]:
            text += f" {enso} is under way too, a combination not seen in a Bega since 1982."
        elif alone and both["n"] == alone["n"]:
            text += f" {enso} is under way too, as in all {both['n']} of those seasons."
        else:
            text += f" {enso} is under way too: in the {both['n']} past Begas with both, {said(both)}."
        other = rows.get((enso, "Neutral"))
        if other and other["n"]:
            text += f" {enso} Begas with a neutral IOD averaged {_pct(other['anom_pct'])} ({other['n']} seasons)."
    return text


def iod_entries(months: list[str], dmi: list[float | None], ev: dict, since: date) -> list[dict]:
    """Positive / negative IOD events beginning and ending, dated when the
    month that showed it was out."""
    link = "/dashboard/enso-outlook?driver=iod&season=ond"
    out = []
    for e in iod_episodes(months, dmi):
        phase, sign = e["phase"], 1 if e["phase"] == "Positive" else -1
        y, m = _add_months(e["start"], 1)
        confirm = f"{y}-{m:02d}"
        known = _month_known(confirm)
        name = f"{phase.lower()} IOD"
        if known >= since:
            cond = f"≥ +{IOD_THRESHOLD:.1f}" if sign > 0 else f"≤ −{IOD_THRESHOLD:.1f}"
            vals = dict(zip(months, dmi))
            text = (
                f"A {name} has begun: the Dipole Mode Index has been {cond} °C for two months running "
                f"({_month_name(e['start'])} {_dmi(vals[e['start']])} °C, {_month_name(confirm)} {_dmi(vals[confirm])} °C)."
            )
            if int(confirm[5:7]) <= 11:
                text += _bega_context(phase, _enso_at(ev, confirm))
            out.append(_entry("iod_start", e["start"], known, f"{phase} IOD has begun", text, link, phase=phase))
        if e["after"] is not None:
            when = _month_known(e["after"]["month"])
            if when < since:
                continue
            text = (
                f"The {name} has ended: the DMI fell to {_dmi(e['after']['dmi'])} °C in {_month_name(e['after']['month'])}, "
                f"inside ±{IOD_THRESHOLD:.1f} °C. It lasted {e['months']} months ({_month_name(e['start'])} to "
                f"{_month_name(e['end'])}) and peaked at {_dmi(e['peak'])} °C in {_month_name(e['peak_month'])}."
            )
            out.append(_entry("iod_end", e["start"], when, f"{phase} IOD has ended", text, link, phase=phase))
    return out


def iod_outlook_entries(nm: dict) -> list[dict]:
    """The newest NMME run's call for a positive or negative IOD (≥ 60 %)
    during a coming Ethiopian season, with what such seasons brought and
    whether the IOD alone has helped forecast that season."""
    from app.services.rainfall import outlook as rain_outlook

    run = nm.get("run")
    if not run:
        return []
    try:
        when = datetime.fromisoformat(nm["generated_at"].replace("Z", "+00:00"))
    except (KeyError, TypeError, ValueError):
        y, m = (int(x) for x in run.split("-"))
        when = date(y, m, 1)
    out = []
    for s in nm.get("ethiopia_seasons", []):
        p = s.get("iod_probs") or {}
        k = max(("positive", "negative"), key=lambda x: p.get(x, 0))
        if p.get(k, 0) < IOD_OUTLOOK_MIN:
            continue
        phase = k.capitalize()
        label = f"{s['label']} {s['year']}"
        text = (
            f"The NMME run of {_month_name(run)} gives a {k} Indian Ocean Dipole {a_or_an(chance_text(float(p[k])))} "
            f"{chance_text(float(p[k]))} chance during {label} "
            f"({s['months_label']}; NMME-mean DMI {_dmi(s['dmi'] or 0)} °C, {s['lead']:.0f} months ahead)."
        )
        try:
            comp = enso_rain.composite(s["season"], enso_rain.select_years(s["season"], "any", "weak", phase))
            past = comp["ethiopia"]
            text += (
                f" In the {comp['n']} past {k}-IOD {s['label']} seasons since 1982, Ethiopia's rainfall averaged "
                f"{_pct(past['anom_pct'])} of normal ({past['above']} above normal, {past['below']} below)."
            )
            sk = rain_outlook.build(s["season"], "iod")["skill"]
            if sk["ethiopia"] is not None:
                text += (
                    f" On its own the IOD has helped forecast the {s['label']}: it beat climatology over {sk['area_positive_pct']:.0f}% of the rainy area."
                    if sk["ethiopia"]["rpss"] >= 0.05 or sk["area_positive_pct"] >= 50
                    else f" On its own the IOD has not helped forecast the {s['label']} across Ethiopia (it beat climatology over only {sk['area_positive_pct']:.0f}% of the rainy area)."
                )
        except Exception as exc:  # the odds alone still make an entry
            log.warning("Alerts: IOD outlook rainfall failed: %s", exc)
        if nm.get("iod_spring_run"):
            text += " IOD forecasts from runs started February–May have been the least accurate."
        out.append(_entry("iod_outlook", f"{run}/{s['season']}-{s['year']}", when, f"NMME: {k} IOD likely for {label}",
                          text, f"/dashboard/enso-outlook?driver=iod&season={s['season']}", run=run, phase=phase,
                          season=s["season"], year=s["year"]))
    return out


def outlook_entry(nm: dict, pcode: str) -> dict | None:
    """The newest NMME run, dated when this dashboard picked it up, with
    the ENSO odds and the rainfall outlook for Ethiopia or the region."""
    from app.services.rainfall import bulletin

    run = nm.get("run")
    if not run:
        return None
    try:
        when = datetime.fromisoformat(nm["generated_at"].replace("Z", "+00:00"))
    except (KeyError, TypeError, ValueError):
        y, m = (int(x) for x in run.split("-"))
        when = date(y, m, 1)
    name = "Ethiopia"
    try:
        rows = bulletin._outlook_section(pcode)
        if pcode != "ET":
            name = next(a["name"] for a in sp._cube(sp.current()[0])["areas"] if a["pcode"] == pcode)
        lines = [bulletin._outlook_message(r, name) for r in rows]
    except Exception as exc:  # the ENSO odds alone still make an entry
        log.warning("Alerts: rainfall outlook failed: %s", exc)
        lines = []
    if not lines:
        for s in nm.get("ethiopia_seasons", []):
            p = s.get("probs") or {}
            w = {k: p.get(k, 0) for k in ("el_nino", "neutral", "la_nina")}
            k = max(w, key=w.get)
            c = chance_text(float(w[k]))
            lines.append(f"{s['label']} {s['year']}: NMME gives {_PHASE_NAMES[k]} {a_or_an(c)} {c} chance.")
    y, m = (int(x) for x in run.split("-"))
    title = f"New NMME outlook: {_MONTH_ABBR[m - 1]} {y} run"
    if pcode != "ET":
        title += f" — {name}"
    return _entry("outlook", run if pcode == "ET" else f"{run}/{pcode}", when, title, " ".join(lines),
                  "/dashboard/enso-rainfall", pcode=None if pcode == "ET" else pcode, name=name, run=run)


# --------------------------------------------------------------------------
# Rainfall


def _rain_years(c: dict, last_year: int) -> list[int]:
    return [int(y) for y in c["years"] if int(y) >= last_year - RAIN_YEARS]


def _region_link(page: str, season: str, year: int, pcode: str = "ET") -> str:
    """The dashboard tab, opened on that season, year and region."""
    return f"/dashboard/{page}?season={season}&year={year}" + ("" if pcode == "ET" else f"&region={pcode}")


def dry_entries(season: str, last_year: int, prelim_from: int | None) -> list[dict]:
    """Each time a season's rain so far fell into the driest third (after
    at least MIN_DEKADS dekads), and each season that ended there, for
    Ethiopia and each region where it is not a minor season."""
    c = sp._cube(season)
    x, base, L = c["area"], c["base"], sp.season_len(season)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(x[base], axis=0)  # (L, area)
        t1 = stats.nanpercentile(x[base], 100 / 3, axis=0)
    label = sp.SEASON_LABELS[season]
    out = []
    for y in _rain_years(c, last_year):
        yi = int(np.flatnonzero(c["years"] == y)[0])
        K = int(c["reached"][yi])
        s0 = sp.season_start(season, y)
        for a, meta in enumerate(c["areas"]):
            share = c["wet_share"][a]
            if not np.isfinite(share) or share < regions.MINOR_SEASON_SHARE:
                continue
            pcode, name = meta["pcode"], meta["name"]
            was_dry = False
            for k in range(MIN_DEKADS - 1, K):
                v, n_, t = x[yi, k, a], normal[k, a], t1[k, a]
                if not (np.isfinite(v) and np.isfinite(n_) and n_ >= sp.MIN_TO_DATE_MM):
                    was_dry = False
                    continue
                dry = bool(v < t)
                if dry and not was_dry:
                    col = x[:, k, a]
                    ok = np.isfinite(col)
                    rank = int((col[ok] < v).sum()) + 1
                    prelim = prelim_from is not None and s0 + k >= prelim_from
                    text = (
                        f"{label} {y} rain in {name} has fallen into the driest third of 1991–2020: "
                        f"{v:.0f} mm by {sp.dekad_label(s0 + k)}, {v / n_ * 100:.0f}% of the normal {n_:.0f} mm"
                    )
                    text += f", the {'' if rank == 1 else _ordinal(rank) + '-'}driest start in {int(ok.sum())} years" if rank <= 10 else ""
                    text += " (preliminary CHIRPS)." if prelim else "."
                    out.append(_entry(
                        "season_dry", f"{season}-{y}/{pcode}/{sp.dekad_str(s0 + k)}", _dekad_known(s0 + k),
                        f"{_short(label)} {y} in the driest third — {name}", text, _region_link("season", season, y, pcode),
                        pcode=pcode, name=name, season=season, year=y, preliminary=prelim,
                        pct_of_normal=round(float(v / n_ * 100)),
                    ))
                was_dry = dry
            if K == L:
                v, n_ = x[yi, L - 1, a], normal[L - 1, a]
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", RuntimeWarning)
                    e1 = np.nanpercentile(x[base, L - 1, a], 100 / 3)
                if np.isfinite(v) and np.isfinite(n_) and n_ > 0 and v < e1:
                    col = x[:, L - 1, a]
                    ok = np.isfinite(col)
                    rank = int((col[ok] < v).sum()) + 1
                    prelim = prelim_from is not None and s0 + L - 1 >= prelim_from
                    text = (
                        f"{label} {y} in {name} ended in the driest third of 1991–2020: {v:.0f} mm, "
                        f"{v / n_ * 100:.0f}% of the normal {n_:.0f} mm"
                    )
                    text += f", the {'' if rank == 1 else _ordinal(rank) + '-'}driest season in {int(ok.sum())} years" if rank <= 10 else ""
                    text += " (preliminary CHIRPS)." if prelim else "."
                    out.append(_entry(
                        "season_ended_dry", f"{season}-{y}/{pcode}", _dekad_known(s0 + L - 1),
                        f"{_short(label)} {y} ended dry — {name}", text, _region_link("season", season, y, pcode),
                        pcode=pcode, name=name, season=season, year=y, preliminary=prelim,
                        pct_of_normal=round(float(v / n_ * 100)),
                    ))
    return out


def late_entries(season: str, last_year: int) -> list[dict]:
    """When the rains were late to start over Ethiopia or a region: the
    first dekad by which they usually cover half of the area where this
    season's rains start (1991-2020 median, plus onset.TOLERANCE) passed
    with less than half covered, counting the starts the data out then
    could not yet confirm."""
    c = onset._cube(season)
    S, L, base = c["S"], c["L"], c["base"]
    label = sp.SEASON_LABELS[season]
    half = {a: onset._half_dates(c["started_share"][:, :, a], S) for a in range(len(c["areas"]))}
    out = []
    for y in _rain_years(c, last_year):
        yi = int(np.flatnonzero(c["years"] == y)[0])
        K = int(c["reached"][yi])
        s0 = sp.season_start(season, y)
        seen: dict[int, tuple[np.ndarray, np.ndarray]] = {}
        for a, meta in enumerate(c["areas"]):
            share, elig = c["wet_share"][a], c["elig_share"][a]
            if not (np.isfinite(share) and share >= regions.MINOR_SEASON_SHARE and np.isfinite(elig)
                    and elig >= regions.MINOR_SEASON_SHARE):
                continue
            usual = onset._usual(half[a], base, S)
            if not np.isfinite(usual):
                continue
            q = int(math.floor(usual + onset.TOLERANCE))  # the last position still "about usual"
            if q > S - 1 or q + 1 > K:  # past the search window, or not out yet
                continue
            if q not in seen:  # onset as the data out at the end of position q showed it
                seen[q] = onset.onset_positions(c["R"][yi], q + 2)
            o, pd_ = seen[q]
            with np.errstate(invalid="ignore"):
                begun = (np.nan_to_num(o, nan=1e9) <= q) | (np.nan_to_num(pd_, nan=1e9) <= q)
            W = c["AW"][a : a + 1]
            m, _ = regions._means(np.where(c["eligible"], begun.astype(float), np.nan), W)
            pct = float(m[0]) * 100
            if not np.isfinite(pct) or pct >= 50:
                continue
            pcode, name = meta["pcode"], meta["name"]
            text = (
                f"{label} {y} rains are late in {name}: by {sp.dekad_label(s0 + q)} they had started over "
                f"only {pct:.0f}% of the area where they usually start; in 1991–2020 they usually covered half "
                f"of it by {onset._pos_label(season, y, usual)}. Onset rule: {onset.RULE[0].lower() + onset.RULE[1:]}."
            )
            out.append(_entry(
                "onset_late", f"{season}-{y}/{pcode}", _dekad_known(s0 + q),
                f"{_short(label)} {y} rains late — {name}", text, _region_link("onset", season, y, pcode),
                pcode=pcode, name=name, season=season, year=y, started_pct=round(pct),
            ))
    return out



_NUM = {2: "two", 3: "three"}
SPELL_SHARE = 1 / 3  # share of the started area in a dry spell at once
SPELL_MIN_STARTED = 0.5  # and the rains under way over at least half the onset area


def spell_entries(season: str, last_year: int) -> list[dict]:
    """Each time a third or more of the area where the rains had started
    (with them under way over at least half of the area where they start)
    went into a dry spell at the same time: two or more dekads in a row
    under half their normal rain (dry_spells.py)."""
    c = dry_spells._cube(season)
    label = sp.SEASON_LABELS[season]
    b = c["base"]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(c["now_share"][b], axis=0)  # (L, area)
    out = []
    for y in _rain_years(c, last_year):
        yi = int(np.flatnonzero(c["years"] == y)[0])
        K = int(c["reached"][yi])
        s0 = sp.season_start(season, y)
        for a, meta in enumerate(c["areas"]):
            share, mon = c["wet_share"][a], c["monitored_share"][a]
            if not (np.isfinite(share) and share >= regions.MINOR_SEASON_SHARE and np.isfinite(mon)
                    and mon >= regions.MINOR_SEASON_SHARE):
                continue
            pcode, name = meta["pcode"], meta["name"]
            was = False
            for k in range(K):
                v = c["now_share"][yi, k, a]
                hit = bool(np.isfinite(v) and c["started_share"][yi, k, a] >= SPELL_MIN_STARTED and v >= SPELL_SHARE)
                if hit and not was:
                    pct = round(float(v) * 100)
                    text = (
                        f"{label} {y}: as of {sp.dekad_label(s0 + k)}, {pct}% of the part of {name} where the rains "
                        f"had started was in a dry spell, {_NUM.get(dry_spells.SPELL, dry_spells.SPELL)} or more dekads "
                        f"in a row with under half their normal rain. In 1991–2020, {normal[k, a] * 100:.0f}% on "
                        f"average at this point."
                    )
                    out.append(_entry(
                        "dry_spell", f"{season}-{y}/{pcode}/{sp.dekad_str(s0 + k)}", _dekad_known(s0 + k),
                        f"{_short(label)} {y} dry spell — {name}", text, _region_link("dry-spells", season, y, pcode),
                        pcode=pcode, name=name, season=season, year=y, spell_pct=pct,
                    ))
                was = hit
    return out


# --------------------------------------------------------------------------
# All together


_lock = threading.Lock()
_cache: dict = {}


def data_entries(today: date | None = None) -> list[dict]:
    """A late or failed input that the alerts, decisions and bulletins rely
    on, or a frozen outlook that was not saved: one entry each, dated when it
    fell due, so whoever follows the feed knows to hold and check."""
    from app.services import data_status

    out = []
    for s in data_status.stale(None, today):
        if not ({"Alerts", "Decisions", "Bulletin"} & set(s["feeds"]) or s["key"] in ("frozen_outlooks", "data_status")):
            continue
        when = date.fromisoformat(s["expected"]) + timedelta(days=1) if s.get("expected") else (today or date.today())
        title = (f"{s['name']}: late" if s["status"] == "late" else f"{s['name']}: update failed")
        uses = ", ".join(f for f in s["feeds"] if f != "Alerts")
        out.append(_entry(
            "data_late", f"{s['key']}/{s.get('expected') or when.isoformat()}", when, title,
            s["text"] + (f" Hold and check what uses it ({uses}) until it is in." if uses else ""),
            "/dashboard/methodology#data-status", source=s["key"], status=s["status"],
        ))
    return out


def data_key() -> tuple:
    """The bulletin's data, plus the DMI's latest month (the IOD entries)."""
    from app.services.ocean import updater
    from app.services.rainfall import bulletin

    months = ((updater.load_indices() or {}).get("monthly") or {}).get("months") or [None]
    return (*bulletin.data_key(), months[-1])


def _build() -> dict:
    """Every entry but the outlook (which depends on the area asked for)."""
    from app.services.ocean import enso_events

    key = data_key()
    with _lock:
        if _cache.get("key") == key:
            return _cache["value"]
    entries: list[dict] = []
    problems: list[str] = []
    ev = enso_events.load_events() or {}
    try:
        d = sp._data()
        last = int(d["dek"][-1])
        last_year = sp.dekad_parts(last)[0]
        latest = _dekad_known(last)
    except Exception as exc:
        log.warning("Alerts: no dekad rainfall: %s", exc)
        d, last_year, latest = None, date.today().year, date.today()
    since = date(latest.year - ENSO_YEARS, latest.month, 1)
    try:
        entries += enso_entries(ev, since)
    except Exception as exc:
        log.warning("Alerts: ENSO entries failed: %s", exc)
        problems.append("ENSO episodes")
    if (n := noaa_entry(ev)) is not None:
        entries.append(n)
    try:
        from app.services.ocean import updater

        mo = (updater.load_indices() or {}).get("monthly") or {}
        entries += iod_entries(mo.get("months") or [], (mo.get("anom") or {}).get("dmi") or [], ev, since)
    except Exception as exc:
        log.warning("Alerts: IOD entries failed: %s", exc)
        problems.append("Indian Ocean Dipole")
    if d is not None:
        for season in sp.SEASONS:
            try:
                entries += dry_entries(season, last_year, d["prelim_from"])
            except Exception as exc:
                log.warning("Alerts: %s driest-third entries failed: %s", season, exc)
                problems.append(f"{sp.SEASON_LABELS[season]} rainfall")
            try:
                entries += late_entries(season, last_year)
            except Exception as exc:
                log.warning("Alerts: %s onset entries failed: %s", season, exc)
                problems.append(f"{sp.SEASON_LABELS[season]} onset")
            try:
                entries += spell_entries(season, last_year)
            except Exception as exc:
                log.warning("Alerts: %s dry-spell entries failed: %s", season, exc)
                problems.append(f"{sp.SEASON_LABELS[season]} dry spells")
    value = {"entries": entries, "problems": problems, "last_dekad": sp.dekad_str(last) if d is not None else None}
    with _lock:
        _cache.clear()
        _cache.update(key=key, value=value)
    return value


def _areas() -> list[dict]:
    c = sp._cube(sp.current()[0])
    return [{"pcode": a["pcode"], "name": a["name"]} for a in c["areas"]]


_PAGE = {"onset_late": "onset", "dry_spell": "dry-spells"}
_GROUP_TITLE = {
    "season_dry": "{s} {y} in the driest third — {who}",
    "season_ended_dry": "{s} {y} ended dry — {who}",
    "onset_late": "{s} {y} rains late — {who}",
    "dry_spell": "{s} {y} dry spell — {who}",
}


def _group(entries: list[dict]) -> list[dict]:
    """For the all-Ethiopia list: one entry for all the areas that had the
    same kind of alert for the same season on the same day."""
    groups: dict[tuple, list[dict]] = {}
    out = []
    for e in entries:
        if e["kind"] in _GROUP_TITLE:
            groups.setdefault((e["kind"], e["season"], e["year"], e["date"]), []).append(e)
        else:
            out.append(e)
    for (kind, season, year, when), es in groups.items():
        if len(es) == 1:
            out.append(es[0])
            continue
        nat = next((e for e in es if e["pcode"] == "ET"), None)
        reg = sorted((e for e in es if e["pcode"] != "ET"), key=lambda e: e["area"])
        n = len(reg)
        if n <= 2:
            names = " and ".join(e["area"] for e in reg)
            who = f"Ethiopia and {names}" if nat else names
        else:
            who = f"Ethiopia and {n} regions" if nat else f"{n} regions"
        if kind == "onset_late":
            parts = [f"{e['area']} ({e['started_pct']}% started)" for e in reg]
        elif kind == "dry_spell":
            parts = [f"{e['area']} ({e['spell_pct']}% in a dry spell)" for e in reg]
        else:
            parts = [f"{e['area']} ({e['pct_of_normal']}% of normal)" for e in reg]
        lead = nat["summary"] + " " if nat else ""
        summary = lead + ("Also " if nat else "In ") + ", ".join(parts) + "."
        label = _short(sp.SEASON_LABELS[season])
        out.append({
            **es[0],
            "id": f"{kind}/{season}-{year}/{when[:10]}",
            "title": _GROUP_TITLE[kind].format(s=label, y=year, who=who),
            "summary": summary,
            "link": _region_link(_PAGE.get(kind, "season"), season, year),
            "pcode": None if not nat else "ET",
            "area": who,
            "areas": [e["pcode"] for e in es],
            "preliminary": any(e.get("preliminary") for e in es),
        })
    return out


def alerts(region: str | None = None, kinds: list[str] | None = None, limit: int = MAX_ENTRIES) -> dict:
    """Entries newest first. With a region (pcode), only that region's
    rainfall entries (and its outlook); without, Ethiopia's and every
    region's. ENSO and IOD entries are in every list."""
    from app.services.ocean import nmme_outlook

    areas = _areas()
    if region and region != "ET" and region not in {a["pcode"] for a in areas}:
        raise AlertsUnavailable(f"Unknown region '{region}'.")
    if kinds:
        bad = [k for k in kinds if k not in KINDS]
        if bad:
            raise AlertsUnavailable(f"Unknown alert kind '{bad[0]}'.")
    b = _build()
    if region:
        entries = [e for e in b["entries"] if e["pcode"] is None or e["pcode"] == region]
    else:
        entries = _group(b["entries"])
    nm = nmme_outlook.load_outlook() or {}
    o = outlook_entry(nm, region or "ET")
    if o is not None:
        entries.append(o)
    try:
        entries += iod_outlook_entries(nm)
    except Exception as exc:
        log.warning("Alerts: IOD outlook entries failed: %s", exc)
    entries += data_entries()
    if kinds:
        entries = [e for e in entries if e["kind"] in kinds]
    entries.sort(key=lambda e: (e["date"], -_ORDER.index(e["kind"]), e["id"]), reverse=True)
    entries = entries[:limit]
    name = "Ethiopia" if not region or region == "ET" else next(a["name"] for a in areas if a["pcode"] == region)
    return {
        "title": FEED_TITLE if not region or region == "ET" else f"{FEED_TITLE} — {name}",
        "region": region or None,
        "name": name,
        "updated": max((e["date"] for e in entries), default=None),
        "last_dekad": b["last_dekad"],
        "problems": b["problems"],
        "kinds": KINDS,
        "areas": areas,
        "entries": entries,
        "site": SITE_URL,
    }


def prewarm() -> None:
    """Build the entries once so the first reader does not wait. Never raises."""
    try:
        _build()
    except Exception as exc:  # pragma: no cover - logged, computed on demand
        log.warning("Alerts prewarm failed: %s", exc)


# --------------------------------------------------------------------------
# Atom


ATOM_NS = "http://www.w3.org/2005/Atom"


def _tag(path: str) -> str:
    return f"tag:{TAG_AUTHORITY}:alerts/{path}"


def atom(feed: dict, self_url: str) -> bytes:
    """The alerts as an Atom 1.0 feed (RFC 4287)."""
    ET.register_namespace("", ATOM_NS)

    def el(parent, name, text=None, **attrs):
        node = ET.SubElement(parent, f"{{{ATOM_NS}}}{name}", attrs)
        if text is not None:
            node.text = text
        return node

    root = ET.Element(f"{{{ATOM_NS}}}feed")
    el(root, "id", _tag(f"feed/{feed['region'] or 'ET'}"))
    el(root, "title", feed["title"])
    el(root, "subtitle", "ENSO phase changes, NOAA alerts, Indian Ocean Dipole events and outlooks, new NMME outlooks, seasons in the driest third, "
                         "late rains and dry spells for Ethiopia, from NOAA CPC, NMME and CHIRPS.")
    el(root, "updated", feed["updated"] or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    el(root, "link", rel="self", type="application/atom+xml", href=self_url)
    alt = f"{SITE_URL}/dashboard/alerts" + (f"?region={feed['region']}" if feed["region"] else "")
    el(root, "link", rel="alternate", type="text/html", href=alt)
    author = el(root, "author")
    el(author, "name", "Oceanic Forecast Evidence and Diagnostic System")
    el(root, "generator", "forecast-evidence-dashboard")
    for e in feed["entries"]:
        entry = el(root, "entry")
        el(entry, "id", _tag(e["id"]))
        el(entry, "title", e["title"])
        el(entry, "updated", e["date"])
        el(entry, "published", e["date"])
        href = e["link"] if e["link"].startswith("http") else SITE_URL + e["link"]
        el(entry, "link", rel="alternate", type="text/html", href=href)
        el(entry, "category", term=e["kind"], label=e["category"])
        el(entry, "summary", e["summary"], type="text")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)
