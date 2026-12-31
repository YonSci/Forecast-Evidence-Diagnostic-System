"""Decision record: what the climate evidence on the other tabs means for
preparedness in Ethiopia or one region, laid out for someone who has to act.

It answers five questions for one area and the current assessment:
where to pay attention (priority regions), what has been seen and what
may come (three timelines: already observed, the rest of this season, the
next season), what to consider doing and by when (an action register with
suggested leads, triggers and last useful dates), how far to trust it
(forecast usefulness, data status, evidence gaps) and what has changed
(the alerts feed).

Everything is built from numbers the dashboard already shows (bulletin,
season progress, track record, alerts); nothing here is a new forecast.
Two limits are kept visible rather than papered over:

* The concern level counts dry-stress signals, each with a stated rule.
  It is a way of sorting areas for attention, not a probability of harm.
* No population, cropland, livestock or facility data are loaded, so the
  record says so instead of ranking by people exposed. Missing data does
  not mean zero exposure.

The actions are a starting list of common preparedness measures with a
suggested lead institution. Their triggers and lead times are
assumptions to be agreed with the institutions that would carry them out;
a met trigger is not an action authorised or delivered.
"""
from __future__ import annotations

import calendar
import hashlib
import logging
import os
import pickle
import threading
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from app.config import OCEAN_DATA_DIR
from app.services import data_status
from app.services import exposure as expo
from app.services.rainfall import bulletin, drought, outlook, regions, track_record
from app.services.rainfall import dry_spells as spells_svc
from app.services.rainfall import onset as onset_svc
from app.services.rainfall import season_progress as sp

log = logging.getLogger(__name__)

SPI_DRY = -1.0  # area-average SPI at or below: moderately dry or worse
SPI_WET = 1.0
DROUGHT_AREA_PCT = 50  # % of the area at SPI-3 <= -1
SPELL_NOW_PCT = 33  # % of the started area in a dry spell right now
LATE_PCT = 20  # % of the onset area late or without onset
END_PROB = 50  # % chance of ending in one tercile
MIN_DEKADS = 3  # season-so-far signals only from the third dekad on
WEAK = bulletin.WEAK_SKILL
LIKELY_MIN = bulletin.LIKELY_MIN
CHIRPS_LATENCY_DAYS = 5  # a dekad's preliminary CHIRPS is out a few days after it ends
NMME_DAY = 12  # NMME's new run is usually out by about this day of the month

LEVELS = (  # (minimum dry-stress signals, key, label)
    (4, "high", "High concern"),
    (2, "elevated", "Elevated concern"),
    (1, "watch", "Watch"),
    (0, "none", "No dry-stress signal"),
)
SOURCE_TYPES = {
    "observed": "Observed (CHIRPS)",
    "model": "Platform model estimate",
    "relationship": "Historical ENSO / IOD relationship",
    "official": "Official agency",
}
RESOLUTION_NOTE = (
    "Rainfall is on a 0.25° grid (about 28 km). A small region covers only a few grid cells, and drawing a detailed "
    "boundary does not make the figures more precise."
)

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


class DecisionUnavailable(Exception):
    """No decision record for this place."""


# --------------------------------------------------------------------------
# Calendar


def _day(d: date) -> str:
    return f"{d.day} {_MONTHS[d.month - 1]} {d.year}"


def season_dates(season: str, year: int) -> tuple[date, date]:
    months = sp.SEASONS[season]
    last = months[-1]
    return date(year, months[0], 1), date(year, last, calendar.monthrange(year, last)[1])


def prev_season(season: str, year: int) -> tuple[str, int]:
    return {"belg": ("ond", year - 1), "kiremt": ("belg", year), "ond": ("kiremt", year)}[season]


def next_season(season: str, year: int) -> tuple[str, int]:
    return {"belg": ("kiremt", year), "kiremt": ("ond", year), "ond": ("belg", year + 1)}[season]


def _short(season: str) -> str:
    return sp.SEASON_LABELS[season].split(" ")[0]


# --------------------------------------------------------------------------
# Forecast usefulness


def usefulness(knowing: float | None, beforehand: float | None, archived: float | None = None) -> dict:
    """How much the ocean-based odds for a season have earned trust here.
    'knowing' scores the odds given the season's actual phase (hindsight);
    the advance tests score them as they could have been issued: 'beforehand'
    with the phase from the ONI a month before the season (1981 on, ENSO
    rows only), 'archived' with NMME's own archived runs at the issue month
    (2018 on). Only advance skill can let an outlook count towards an action:
    a known-phase score alone, or an advance test that is weak or missing,
    makes the odds a scenario for review."""
    if knowing is None:
        return {"key": "unknown", "label": "Skill not known", "counts": False}
    if knowing < WEAK:
        return {"key": "none", "label": "No demonstrated skill", "counts": False}
    advance = [v for v in (beforehand, archived) if v is not None]
    if not advance or min(advance) < WEAK:
        return {"key": "conditional", "label": "Scenario only: weak or missing advance skill", "counts": False}
    return {"key": "some", "label": "Some demonstrated skill", "counts": True}


def _drv(row: dict) -> str:
    """'ENSO' or 'IOD': the ocean an outlook row follows."""
    return outlook.DRIVER_NAMES[row.get("driver", "enso")]


def usefulness_message(row: dict, use: dict, name: str) -> str:
    """The plain-language advice that goes with an outlook's usefulness."""
    pname, p = bulletin.phase_lead(row)
    d = _drv(row)
    season = f"{_short(row['season'])} {row['year']}"
    if pname.startswith("neutral"):
        lead = f"Neutral {d} conditions are favoured for {season} ({bulletin.chance_text(p)})"
    else:
        how = "strongly indicated" if p >= 80 else "favoured" if p >= 50 else "possible"
        lead = f"{pname[0].upper() + pname[1:]} is {how} for {season} ({bulletin.chance_text(p)} in NMME)"
    if row.get("driver", "enso") != "enso":
        lead += f"; the {d} has the better record for the {_short(row['season'])}"
    where = "across Ethiopia as a whole" if name == "Ethiopia" else f"in {name}"
    if use["key"] == "none":
        return (
            f"{lead}, but the {d}-only method has not demonstrated reliable rainfall prediction for {_short(row['season'])} "
            f"{where}. Prepare using local conditions, sector vulnerability and the latest EMI and ICPAC outlooks, and revise "
            "priorities as new evidence becomes available."
        )
    if use["key"] == "conditional":
        return (
            f"{lead}. The {d}-only method has shown skill {where} when the {d} phase was known, but not, or not yet, when the "
            "forecast had to be made in advance. Treat the odds as a scenario for review: on their own they do not count towards "
            f"an action. Check them against the latest EMI and ICPAC outlooks, and firm up plans as the {d} forecast settles."
        )
    if use["key"] == "some":
        return (
            f"{lead}. The {d}-only method has shown some skill {where}"
            + (", issued a month before the season." if d == "ENSO" else " when the IOD phase was known.") + " Use the odds for "
            "preparedness and broad planning alongside the latest EMI and ICPAC outlooks, not for choosing a single date."
        )
    return f"{lead}. How well the method has done here is not known; rely on the latest EMI and ICPAC outlooks."


# --------------------------------------------------------------------------
# Signals


SHORT = {"prev_dry": "last season dry", "season_dry": "dry so far", "onset_late": "late onset", "dry_spells": "dry spells",
         "spi3": "SPI-3 drought", "spi12": "SPI-12 deficit", "end_dry": "likely to end dry", "end_wet": "likely to end wet",
         "wet_now": "wet now"}


def _pp(v: float) -> str:
    """An RPSS as a signed percentage with a real minus sign: '+22%', '−4%'."""
    return f"{v * 100:+.0f}%".replace("-", "−")


def _sig(key, group, kind, label, met, value, rule, source, link=None) -> dict:
    return {"key": key, "short": SHORT.get(key, label), "group": group, "kind": kind, "label": label, "met": met, "value": value, "rule": rule,
            "source_type": source, "source_label": SOURCE_TYPES[source], "link": link}


def _link(page: str, pcode: str, season: str | None = None, year: int | None = None) -> str:
    q = [f"season={season}"] if season else []
    if year:
        q.append(f"year={year}")
    if pcode != "ET":
        q.append(f"region={pcode}")
    return f"/dashboard/{page}" + (f"?{'&'.join(q)}" if q else "")


def _pct(v) -> str:
    return "—" if v is None else f"{v:.0f}%"


def _signals(b: dict, prev: dict | None, tr: dict, today: date) -> list[dict]:
    """Every signal for one area, met (True), not met (False) or not
    applicable / no data (None), with the rule it was judged by."""
    s, o, spl, d = b["season"], b["onset"], b["dry_spells"], b["drought"]
    pcode, season, year = b["pcode"], s["season"], s["year"]
    sl = f"{_short(season)} {year}"
    st = s["stats"]
    main = st is not None and not s["minor"]
    early = main and s["reached"] < MIN_DEKADS
    out: list[dict] = []

    # Already observed --------------------------------------------------------
    if prev is not None:
        pst, pseason, pyear = prev["stats"], prev["season"], prev["year"]
        pl = f"{_short(pseason)} {pyear}"
        applies = pst is not None and not prev["minor"] and pst["complete"]
        out.append(_sig(
            "prev_dry", "observed", "dry", f"{pl} ended in the driest third",
            (pst["category"] == -1) if applies else None,
            f"{pst['pct_of_normal']:.0f}% of normal, {bulletin.TERCILE.get(pst['category'], 'unclassified')}" if pst else "no rainy season here",
            f"Season total below the lower tercile of 1991–2020. A dry {pl} leaves recovery needs (stocks, pasture, water) into {sl}.",
            "observed", _link("season", pcode, pseason, pyear),
        ))
    out.append(_sig(
        "season_dry", "observed", "dry", f"{sl} rain so far in the driest third",
        None if not main or early else st["category"] == -1,
        (f"{st['pct_of_normal']:.0f}% of normal to {s['through']}" if st else "no rainy season here")
        + (" (minor season here)" if st and s["minor"] else "") + (" (too early to judge)" if early else ""),
        f"Rain since the start of {sl} below the lower tercile of 1991–2020 for the same dekads, from the third dekad on, "
        "in an area where this is a main season.",
        "observed", _link("season", pcode, season, year),
    ))
    if o is not None and main:
        sh = o["shares_pct"]
        late = (sh["late"] or 0) + (sh["late_waiting"] or 0) + (sh["failed"] or 0)
        met = late >= LATE_PCT or (o["half_anom"] is not None and o["half_anom"] >= 1)
        out.append(_sig(
            "onset_late", "observed", "dry", "Rains started late", met,
            f"late or no onset over {late:.0f}% of the onset area"
            + (f"; half of it started {abs(o['half_anom']):g} dekad{'s' if abs(o['half_anom']) != 1 else ''} "
               f"{'early' if o['half_anom'] < 0 else 'late'}" if o["half_anom"] else ""),
            f"Late or no onset over {LATE_PCT}% or more of the area where the rains usually start, or half of it starting a dekad "
            "or more after the usual date (FEWS NET start-of-season rule).",
            "observed", _link("onset", pcode, season, year),
        ))
    else:
        out.append(_sig("onset_late", "observed", "dry", "Rains started late", None, "not a main season here",
                        "Applies only where this is a main rainy season.", "observed", _link("onset", pcode, season, year)))
    if spl is not None and main and spl["spell_pct"] is not None and spl["started_pct"]:
        norm = spl["normal_spell_pct"] or 0
        met = spl["spell_pct"] >= max(2 * norm, norm + 10) or (spl["spell_now_pct"] or 0) >= SPELL_NOW_PCT
        out.append(_sig(
            "dry_spells", "observed", "dry", "More dry spells than usual", met,
            f"{spl['spell_pct']:.0f}% of the started area hit, against {norm:.0f}% usually by now; {spl['spell_now_pct'] or 0:.0f}% in one now",
            "Area hit by dry spells (two or more dekads under half their normal rain) at least twice the usual share and 10 points "
            f"above it, or {SPELL_NOW_PCT}% or more in a dry spell right now.",
            "observed", _link("dry-spells", pcode, season, year),
        ))
    else:
        out.append(_sig("dry_spells", "observed", "dry", "More dry spells than usual", None,
                        "not a main season here" if not main else "no data yet",
                        "Applies only where this is a main rainy season and the rains have started.", "observed",
                        _link("dry-spells", pcode, season, year)))
    spi3, spi12 = d["spi3"], d["spi12"]
    dm = bulletin._month(d["month"])
    out.append(_sig(
        "spi3", "observed", "dry", "Short-term drought (SPI-3)",
        None if spi3 is None else (spi3 <= SPI_DRY or (d["pct_in_drought"] or 0) >= DROUGHT_AREA_PCT),
        "—" if spi3 is None else f"SPI-3 {bulletin._signed(spi3)} to {dm} ({bulletin.spi_class(spi3)}); "
        f"{_pct(d['pct_in_drought'])} of the area at −1 or below",
        f"Area-average SPI-3 at or below −1 (moderately dry), or {DROUGHT_AREA_PCT}% or more of the area there.",
        "observed", "/dashboard/drought",
    ))
    out.append(_sig(
        "spi12", "observed", "dry", "Long-term deficit (SPI-12)",
        None if spi12 is None else spi12 <= SPI_DRY,
        "—" if spi12 is None else f"SPI-12 {bulletin._signed(spi12)} to {dm} ({bulletin.spi_class(spi12)})",
        "Area-average 12-month SPI at or below −1: a year of deficit that soil water, pasture, storage and household stocks "
        "carry forward.",
        "observed", "/dashboard/drought",
    ))

    # The rest of this season -------------------------------------------------
    e = s.get("end")
    done = st is not None and st["complete"]
    end_skill = None if not e else e.get("rpss")
    weak_end = end_skill is not None and end_skill < WEAK
    if e and main and not done:
        what = "" if not weak_end else " (the method has not beaten climatology at this point of the season here)"
        out.append(_sig(
            "end_dry", "current", "dry", f"{sl} likely to end below normal",
            e["probs"]["below"] >= END_PROB and not weak_end,
            f"{e['probs']['below']:.0f}% chance of ending below normal; most likely {e['median_pct']:.0f}% of normal{what}",
            f"A {END_PROB}% or higher chance of the season ending in the driest third, in scenarios built from the rest of past "
            "seasons weighted towards similar ENSO years, where that method has done better than climatology.",
            "model", _link("season", pcode, season, year),
        ))
        out.append(_sig(
            "end_wet", "current", "wet", f"{sl} likely to end above normal",
            e["probs"]["above"] >= END_PROB and not weak_end and st["category"] == 1,
            f"{e['probs']['above']:.0f}% chance of ending above normal; {st['pct_of_normal']:.0f}% of normal so far",
            f"Above normal so far and a {END_PROB}% or higher chance of ending in the wettest third. A wet season is not a flood "
            "forecast: use EMI's short-range forecasts and warnings for floods.",
            "model", _link("season", pcode, season, year),
        ))
    else:
        why = "season over" if done else "not a main season here" if st is None or s["minor"] else "no scenarios"
        out.append(_sig("end_dry", "current", "dry", f"{sl} likely to end below normal", None, why,
                        "Applies while a main season is under way.", "model", _link("season", pcode, season, year)))
        out.append(_sig("end_wet", "current", "wet", f"{sl} likely to end above normal", None, why,
                        "Applies while a main season is under way.", "model", _link("season", pcode, season, year)))
    out.append(_sig(
        "wet_now", "observed", "wet", "Wet conditions now",
        None if not main or early else (st["category"] == 1 and (spi3 is not None and spi3 >= SPI_WET or st["pct_of_normal"] >= 130)),
        f"{st['pct_of_normal']:.0f}% of normal so far; SPI-3 {bulletin._signed(spi3)}" if st and spi3 is not None else "—",
        "Rain so far in the wettest third and either SPI-3 at or above +1 or 130% of normal or more: soils are wet, so heavy "
        "rain runs off more readily. Not a flood forecast.",
        "observed", _link("season", pcode, season, year),
    ))

    # The next seasons --------------------------------------------------------
    for r in b["outlook"]:
        trk = tr.get(r["season"], {})
        use = _use(r, trk)
        lab = f"{_short(r['season'])} {r['year']}"
        rule = (f"{_drv(r)} odds (NMME) favour a tercile at {LIKELY_MIN}% or more, and the method has shown skill here both "
                f"knowing the {_drv(r)} phase and issued in advance (RPSS of 5% or more in every advance test there is). "
                "Odds that pass only with the phase known are a scenario for review and do not count.")
        val = (f"{r['probs']['below']:.0f}% below, {r['probs']['near']:.0f}% near, {r['probs']['above']:.0f}% above; {use['label'][0].lower() + use['label'][1:]}"
               + (" (minor season here)" if r["minor"] else ""))
        for kind, cat in (("dry", "below"), ("wet", "above")):
            out.append(_sig(
                f"next_{kind}_{r['season']}", "next", kind, f"{lab} odds favour {cat} normal",
                None if r["minor"] else (r["favoured"] == cat and use["counts"]),
                val, rule, "relationship",
                _link("enso-rainfall" if r.get("driver", "enso") == "enso" else "enso-outlook", pcode, r["season"]),
            ) | {"season": r["season"], "year": r["year"], "use": use["key"],
                 # favoured, but without advance skill: for scenario review, not counted
                 "scenario": bool(not r["minor"] and r["favoured"] == cat and use["key"] == "conditional")})
    return out


def _level(signals: list[dict]) -> dict:
    n = sum(1 for x in signals if x["kind"] == "dry" and x["group"] in ("observed", "current") and x["met"])
    key, label = next((k, lab) for lo, k, lab in LEVELS if n >= lo)
    fwd = [x for x in signals if x["kind"] == "dry" and x["group"] == "next" and x["met"]]
    wet = [x for x in signals if x["kind"] == "wet" and x["group"] in ("observed", "current") and x["met"]]
    return {"key": key, "label": label, "dry_signals": n, "outlook_dry": len(fwd) > 0, "wet_watch": len(wet) > 0,
            "rule": "The number of dry-stress signals met, already observed or for the rest of this season: none, watch at 1, "
                    "elevated at 2–3, high at 4 or more. It sorts areas for attention; it is not a probability of harm."}


# --------------------------------------------------------------------------
# Actions


def _lead(pcode: str, name: str, region_body: str, national: str) -> str:
    return national if pcode == "ET" else f"{name} {region_body}, with {national}"


ACTIONS = (
    # key, sector, title, timing, lead weeks, owner (region body, national body), why, escalate, stand down
    {
        "key": "crop_monitoring", "sector": "Agriculture",
        "title": "Step up crop-condition monitoring and extension visits in the driest zones",
        "timing": "season", "lead_weeks": 0,
        "owner": ("agriculture bureau", "the Ministry of Agriculture"),
        "when": "the current main season is dry so far, started late or has more dry spells than usual",
        "escalate": "Another dekad under half of normal, or the chance of the season ending below normal passing 50%.",
        "stand_down": "Two dekads in a row at or above normal and the season so far back in the middle third.",
    },
    {
        "key": "inputs", "sector": "Agriculture",
        "title": "Prepare seed and input support (early-maturing, drought-tolerant varieties) for {next}",
        "timing": "next", "lead_weeks": 8,
        "owner": ("agriculture bureau", "the Ministry of Agriculture"),
        "when": "the odds for {next} favour below normal with demonstrated skill, or the last main season ended dry after a year of deficit",
        "escalate": "The next outlook still favours below normal, or the rains start late.",
        "stand_down": "Updated EMI and ICPAC outlooks no longer favour below normal and household stocks are not depleted.",
    },
    {
        "key": "water_points", "sector": "Water and livestock",
        "title": "Inspect and repair water points; prepare water-trucking and fodder contingencies",
        "timing": "next", "lead_weeks": 4,
        "owner": ("water and energy bureau", "the Ministry of Water and Energy"),
        "when": "a year-long deficit (SPI-12) or short-term drought on top of a dry season so far",
        "escalate": "Water points reported failing, livestock body condition falling or water prices rising.",
        "stand_down": "SPI-3 back above −1 and the next rains arriving on time.",
    },
    {
        "key": "contingency", "sector": "Disaster risk management",
        "title": "Update the drought contingency plan and check pre-positioned stocks",
        "timing": "next", "lead_weeks": 6,
        "owner": ("disaster risk management office", "the Ethiopian Disaster Risk Management Commission"),
        "when": "concern is elevated or high, or the odds for {next} favour below normal with demonstrated skill",
        "escalate": "Concern rising to high, or food-security assessments reporting deterioration.",
        "stand_down": "Concern back to watch or none at two assessments in a row.",
    },
    {
        "key": "health", "sector": "Health and WASH",
        "title": "Strengthen surveillance for climate-sensitive diseases and safe-water measures",
        "timing": "season", "lead_weeks": 0,
        "owner": ("health bureau", "the Ministry of Health and the Ethiopian Public Health Institute"),
        "when": "short-term drought (water scarcity) or wet conditions (water contamination, vector breeding) are present",
        "escalate": "Surveillance showing rising cases; climate is one input alongside surveillance, not a forecast of cases.",
        "stand_down": "Conditions back to normal and surveillance stable.",
    },
    {
        "key": "drainage", "sector": "Disaster risk management",
        "title": "Check drainage, flood-prone sites and access routes; follow EMI short-range warnings",
        "timing": "season", "lead_weeks": 0,
        "owner": ("disaster risk management office", "the Ethiopian Disaster Risk Management Commission"),
        "when": "conditions are wet now or the season is likely to end above normal",
        "escalate": "EMI heavy-rain or flood warnings for the area.",
        "stand_down": "The season ending, or rain back to normal.",
    },
    {
        "key": "outlooks", "sector": "Coordination",
        "title": "Plan for {next} with local conditions and the latest EMI and ICPAC outlooks",
        "timing": "next", "lead_weeks": 2,
        "owner": ("sector bureaus", "the Ethiopian Meteorology Institute"),
        "when": "an ENSO event is under way but the ocean-based odds for {next} have not shown advance skill here (a scenario for review)",
        "escalate": "EMI or ICPAC outlooks favouring below normal for {next}.",
        "stand_down": "None: this is a standing step at each new outlook.",
    },
    {
        "key": "harvest_water", "sector": "Opportunity",
        "title": "Harvest and store water, conserve fodder and plan for good pasture",
        "timing": "season", "lead_weeks": 0,
        "owner": ("agriculture and water bureaus", "the Ministry of Agriculture"),
        "when": "the season is wet now or likely to end above normal",
        "escalate": "—",
        "stand_down": "The benefit needs storage capacity and labour in place; it fades once the rains end.",
        "opportunity": True,
    },
)


# What each action is meant to reduce, and the main alternative to compare it
# with in a policy brief. Plausible consequences, not modelled impacts: their
# size depends on exposure and coping capacity, which no data here measure.
POLICY = {
    "crop_monitoring": {
        "harm": "Moisture stress at a sensitive crop stage can lower yields of rain-fed crops; how much depends on the crop "
                "stage, soils and the rain still to come.",
        "reduces": "late detection of crop stress, so advice and support can reach farmers while it still helps",
        "alt": ("Rely on routine reporting", "None", "Lower cost now",
                "Crop stress is seen later, when fewer responses remain open"),
    },
    "inputs": {
        "harm": "A poor {next} after a dry season can deplete household seed and food stocks and shrink the planted area.",
        "reduces": "planting failures and the use of unsuited seed in {next}",
        "alt": ("Cash or vouchers for inputs where markets work", "Shorter, if traders hold stock",
                "Lets households choose; supports local traders",
                "Depends on seed in local markets; prices may rise; remote households may be missed"),
    },
    "water_points": {
        "harm": "Falling water availability can concentrate people and livestock on fewer water points, raise water prices "
                "and walking distances, and weaken livestock.",
        "reduces": "failures of water points when demand peaks, and distress sales of livestock",
        "alt": ("Temporary water delivery (trucking) once points fail", "Days to weeks once contracted",
                "Reaches people quickly where supply has already failed",
                "High recurring cost per litre, no lasting asset, depends on road access"),
    },
    "contingency": {
        "harm": "Several dry signals together raise the chance that food-security needs grow in the coming months; how much "
                "depends on how well households can cope, which this record does not measure.",
        "reduces": "delays between a confirmed need and the first assistance",
        "alt": ("Anticipatory cash to the most exposed households", "Needs targeting lists and agreed triggers in place",
                "Support before losses are locked in",
                "Spent in vain if the season recovers; fairness depends on targeting"),
    },
    "health": {
        "harm": "Water scarcity raises the risk of water-borne disease and poor hygiene; wet conditions raise the risk of "
                "contamination and vector-borne disease such as malaria.",
        "reduces": "late detection of outbreaks",
        "alt": ("Respond only once surveillance shows rising cases", "None", "Lower cost now",
                "Outbreaks are larger by the time the response starts"),
    },
    "drainage": {
        "harm": "Above-normal rain can bring local flooding, damaged roads and cut access; a wet season total does not "
                "forecast individual floods.",
        "reduces": "blocked drainage and unprepared sites when heavy rain falls",
        "alt": ("Respond after flood reports", "None", "Lower cost now", "Higher losses and repair costs where floods occur"),
    },
    "outlooks": {
        "harm": "Planning on the ENSO signal alone could over- or under-prepare, since its odds for {next} have not shown "
                "skill here.",
        "reduces": "preparation sized to an unreliable signal",
        "alt": ("Plan on the ENSO signal alone", "None", "Quick to decide",
                "Over- or under-preparation, since the ENSO-only odds have not shown skill here"),
    },
    "harvest_water": {
        "harm": "Good rains can recharge water sources and pasture and allow extra production where storage and labour are ready.",
        "reduces": "missed water and fodder that could carry into the next dry season",
        "alt": ("Rely on existing storage", "None", "No cost now", "Water and fodder that could be stored is lost"),
    },
}


def _triggers(sig: dict, lvl: dict, b: dict, nxt: tuple[str, int]) -> dict:
    """Whether each action's trigger is met, and why."""
    m = {k: bool(v["met"]) for k, v in sig.items()}
    nk = f"next_dry_{nxt[0]}"
    nxt_dry = m.get(nk, False)
    nxt_row = next((r for r in b["outlook"] if r["season"] == nxt[0]), None)
    nxt_main = nxt_row is not None and not nxt_row["minor"]
    enso_on = bool(b["enso"] and b["enso"]["phase"] in ("El Niño", "La Niña"))
    # The "outlooks" step: an ENSO event is under way but the odds for the next
    # season have no advance skill here, so they go to scenario review.
    nxt_weak = (nxt_row is not None and not nxt_row["minor"]
                and sig.get(nk, {}).get("use") in ("none", "conditional"))
    wet = m.get("wet_now") or m.get("end_wet")
    dry_season = [k for k in ("season_dry", "onset_late", "dry_spells") if m.get(k)]
    return {
        "crop_monitoring": (bool(dry_season), [sig[k]["label"] for k in dry_season]),
        "inputs": (nxt_main and (nxt_dry or (m.get("prev_dry") and m.get("spi12"))),
                   [sig[k]["label"] for k in (nk, "prev_dry", "spi12") if m.get(k)]),
        "water_points": (m.get("spi12") or (m.get("spi3") and m.get("season_dry")),
                         [sig[k]["label"] for k in ("spi12", "spi3", "season_dry") if m.get(k)]),
        "contingency": (lvl["key"] in ("elevated", "high") or nxt_dry,
                        ([lvl["label"]] if lvl["key"] in ("elevated", "high") else []) + ([sig[nk]["label"]] if nxt_dry else [])),
        "health": (m.get("spi3") or wet,
                   [sig[k]["label"] for k in ("spi3", "wet_now", "end_wet") if m.get(k)]),
        "drainage": (wet, [sig[k]["label"] for k in ("wet_now", "end_wet") if m.get(k)]),
        "outlooks": (enso_on and nxt_weak,
                     [f"{b['enso']['phase']} under way; {_short(nxt[0])} odds "
                      + ("a scenario for review (no advance skill shown)" if sig.get(nk, {}).get("use") == "conditional"
                         else "without demonstrated skill")
                      + ("; they favour below normal" if sig.get(nk, {}).get("scenario") else "")]
                     if enso_on and nxt_weak else []),
        "harvest_water": (wet, [sig[k]["label"] for k in ("wet_now", "end_wet") if m.get(k)]),
    }


def _actions(b: dict, sig: dict, lvl: dict, today: date) -> list[dict]:
    s = b["season"]
    season, year = s["season"], s["year"]
    _, end = season_dates(season, year)
    nxt = next_season(season, year)
    n_start, n_end = season_dates(*nxt)
    nl = f"{_short(nxt[0])} {nxt[1]}"
    sl = f"{_short(season)} {year}"
    done = s["stats"] is not None and s["stats"]["complete"]
    trig = _triggers(sig, lvl, b, nxt)
    out = []
    for a in ACTIONS:
        met, why = trig[a["key"]]
        if a["timing"] == "season":
            if done or end < today:
                met, why = False, []
            last = end
            window = f"Rest of {sl}, to {_day(end)}"
        else:
            last = n_start - timedelta(weeks=a["lead_weeks"])
            window = f"{nl}, {_day(n_start)} to {_day(n_end)}"
        days = (last - today).days
        out.append({
            "key": a["key"],
            "sector": a["sector"],
            "title": a["title"].format(next=nl),
            "lead": _lead(b["pcode"], b["name"], *a["owner"]),
            "trigger": a["when"].format(next=nl),
            "met": bool(met),
            "because": why,
            "impact_window": window,
            "last_useful": last.isoformat(),
            "last_useful_label": _day(last),
            "lead_weeks": a["lead_weeks"],
            "days_left": days,
            "timing": "past" if days < 0 else "soon" if days <= 21 else "open",
            "escalate": a["escalate"].format(next=nl),
            "stand_down": a["stand_down"].format(next=nl),
            "opportunity": a.get("opportunity", False),
            "consequence": POLICY[a["key"]]["harm"].format(next=nl),
            "reduces": POLICY[a["key"]]["reduces"].format(next=nl),
        })
    out.sort(key=lambda x: (not x["met"], x["opportunity"], x["days_left"]))
    return out


# --------------------------------------------------------------------------
# Building the record


def data_key() -> tuple:
    return bulletin.data_key()


def _prev_areas(season: str, year: int) -> dict[str, dict]:
    """The season before this one, for Ethiopia and every region."""
    ps, py = prev_season(season, year)
    try:
        ov = sp.overview(ps, py)
    except sp.ProgressUnavailable:
        return {}
    out = {"ET": ov["ethiopia"]}
    out.update({r["pcode"]: r for r in ov["regions"]})
    return {k: {"stats": v["stats"], "minor": v["minor"], "season": ps, "year": py} for k, v in out.items()}


def _track(pcode: str, rows: list[dict]) -> dict[str, dict]:
    """Each outlook row's tests: the long ENSO track record (ENSO rows only)
    and NMME's archived runs at the issue month (either ocean), the test that
    matches the forecast actually issued."""
    out: dict[str, dict] = {}
    for r in rows:
        s, drv = r["season"], r.get("driver", "enso")
        t: dict = {}
        if drv == "enso":
            try:
                a = next((x for x in track_record.overview(s)["areas"] if x["pcode"] == pcode), None)
            except Exception as exc:  # the record still stands without it
                log.warning("Decision track record failed for %s: %s", s, exc)
                a = None
            if a:
                t = {"beforehand": (a["beforehand"] or {}).get("rpss"), "knowing": (a["knowing"] or {}).get("rpss")}
        try:
            nr = track_record.nmme_record(s, pcode)
            sm = nr["summary"][f"{drv}_nmme"]
            enough = sm.get("n", 0) >= track_record.NMME_MIN_SEASONS and sm.get("rpss") is not None
            t["archived"] = {"rpss": sm.get("rpss") if enough else None, "n": sm.get("n", 0), "run_month": nr["run_month"],
                             "first_year": nr["first_year"], "last_year": nr["last_year"]}
        except Exception as exc:  # noqa: BLE001 - no archive: the test is missing, not passed
            log.warning("Decision NMME archive failed for %s: %s", s, exc)
        if t:
            out[s] = t
    return out


def _archived_text(a: dict | None, r: dict) -> str:
    """The test that matches the forecast actually issued: NMME's archived runs."""
    if not a:
        return ", no archived NMME runs to test the forecast as issued"
    if a.get("rpss") is None:
        return (f", too few archived NMME seasons to test the forecast as issued ({a.get('n', 0)} of the "
                f"{track_record.NMME_MIN_SEASONS} needed)")
    return (f", {_pp(a['rpss'])} with NMME's archived {a['run_month']} runs as issued "
            f"({a['n']} seasons, {a['first_year']}–{a['last_year']}; few, so read it as a check, not a verdict)")


def _use(r: dict, t: dict) -> dict:
    """The usefulness of one outlook row, from its known-phase skill and its advance tests."""
    return usefulness((r.get("skill") or {}).get("rpss"), t.get("beforehand"), (t.get("archived") or {}).get("rpss"))


def _area_record(pcode: str, prev: dict, today: date) -> dict:
    b = bulletin.bulletin(pcode)
    tr = _track(pcode, b["outlook"])
    signals = _signals(b, prev.get(pcode), tr, today)
    lvl = _level(signals)
    return {"bulletin": b, "signals": signals, "level": lvl, "track": tr}


def _compute(today: date) -> dict:
    season, year = sp.current()
    prev = _prev_areas(season, year)
    areas = {"ET": _area_record("ET", prev, today)}
    for r in regions._regions()["regions"]:
        try:
            areas[r["pcode"]] = _area_record(r["pcode"], prev, today)
        except Exception as exc:  # one region failing leaves the rest
            log.warning("Decision record failed for %s: %s", r["pcode"], exc)
    return {"areas": areas, "masks": _exposure_masks(season, year), "changes": _changes(list(areas)),
            "facts": _data_facts()}


def _changes(pcodes: list[str]) -> dict[str, list[dict]]:
    """The latest alerts for every area, taken with the record so serving it
    never waits on the alert feed and they describe the same data."""
    from app.services import alerts as alerts_service

    out: dict[str, list[dict]] = {}
    for pcode in pcodes:
        try:
            out[pcode] = alerts_service.alerts(None if pcode == "ET" else pcode, limit=6)["entries"]
        except Exception as exc:  # the record still stands without them
            log.warning("Decision changes failed for %s: %s", pcode, exc)
            out[pcode] = []
    return out


# --------------------------------------------------------------------------
# Serving the record without making visitors wait
#
# A full build reads every area's bulletin, season and drought figures: about
# 15 s of CPU here and several minutes on a small shared server. It is needed
# whenever the data key or the date changes (a new dekad, a new ENSO or NMME
# release, every midnight) and after a restart. So the last build is kept in
# memory and on disk, the API serves it straight away and marks it as being
# updated, and one background thread builds the new record. Only when there is
# no build at all does a request wait, and then only briefly.

SNAPSHOT_PATH = Path(os.environ.get("DECISION_CACHE_DIR", str(OCEAN_DATA_DIR.parent / "decision"))) / "record.pkl"
WAIT_SECONDS = 20.0         # how long a request waits for a first build
RETRY_FAILED_SECONDS = 600  # after a failed build, wait this long before trying again

_lock = threading.Lock()        # guards _state
_build_lock = threading.Lock()  # one build at a time
_state: dict = {"entry": None, "loaded": False, "building": None, "failed": {}}


class DecisionPreparing(Exception):
    """No record has been built yet; one is being built."""


def _code_version() -> str:
    """Changes whenever the code that shapes the record changes, so a saved
    record from older code is never served."""
    h = hashlib.sha256()
    root = Path(__file__).resolve().parent
    for f in sorted(root.rglob("*.py")):
        h.update(f.relative_to(root).as_posix().encode())
        h.update(f.read_bytes())
    return h.hexdigest()[:16]


CODE_VERSION = _code_version()


def _save(entry: dict) -> None:
    try:
        SNAPSHOT_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = SNAPSHOT_PATH.with_suffix(".part")
        with open(tmp, "wb") as fh:
            pickle.dump({**entry, "code": CODE_VERSION}, fh, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, SNAPSHOT_PATH)
    except Exception as exc:  # the record is still served from memory
        log.warning("Decision record not saved: %s", exc)


def _load() -> dict | None:
    """The record saved by an earlier run of this code, or None. The file is
    written only by this module, in the app's own runtime-data folder."""
    try:
        with open(SNAPSHOT_PATH, "rb") as fh:
            entry = pickle.load(fh)  # noqa: S301 - our own file
    except FileNotFoundError:
        return None
    except Exception as exc:
        log.warning("Saved decision record not readable: %s", exc)
        return None
    if not isinstance(entry, dict) or entry.get("code") != CODE_VERSION or "value" not in entry:
        return None
    return entry


def _run_build(key: tuple, today: date) -> dict | None:
    """Build the record for `key`, store and save it. One at a time; a build
    already finished for the same key is not repeated."""
    with _build_lock:
        with _lock:
            cur = _state["entry"]
            if cur and cur["key"] == key:
                if _state["building"] == key:
                    _state["building"] = None
                return cur
            _state["building"] = key
        started = time.monotonic()
        try:
            value = _compute(today)
        except Exception as exc:
            log.warning("Decision record build failed: %s", exc)
            with _lock:
                _state["failed"][key] = time.monotonic()
                _state["building"] = None
            return None
        entry = {
            "key": key, "today": today, "value": value,
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "seconds": round(time.monotonic() - started, 1),
        }
        with _lock:
            _state["entry"] = entry
            _state["building"] = None
            _state["failed"].pop(key, None)
        log.info("Decision record built in %.1f s", entry["seconds"])
        _save(entry)
        from app.services import memory

        memory.trim()  # the build's temporary arrays
        return entry


def _start_rebuild(key: tuple, today: date) -> None:
    with _lock:
        if _state["building"] == key:
            return
        failed = _state["failed"].get(key)
        if failed is not None and time.monotonic() - failed < RETRY_FAILED_SECONDS:
            return
        _state["building"] = key  # claimed here so concurrent requests start one thread
    threading.Thread(target=_run_build, args=(key, today), name="decision-build", daemon=True).start()


def _entry(today: date, stale_ok: bool) -> tuple[dict, bool]:
    """(entry, updating). With stale_ok, the last build is returned at once
    while a newer one is built in the background; without, this waits for a
    build of exactly this data and date (tests, prewarm)."""
    key = (data_key(), today)
    with _lock:
        if not _state["loaded"]:
            _state["loaded"] = True
            if _state["entry"] is None:
                _state["entry"] = _load()
        cur = _state["entry"]
    if cur and cur["key"] == key:
        return cur, False
    if not stale_ok:
        entry = _run_build(key, today)
        if entry is None:
            raise DecisionUnavailable("The decision record could not be built; see the server log.")
        return entry, False
    _start_rebuild(key, today)
    if cur:
        return cur, True
    # Nothing to serve yet: wait a little for the build, then ask the caller to retry.
    deadline = time.monotonic() + WAIT_SECONDS
    while time.monotonic() < deadline:
        time.sleep(0.5)
        with _lock:
            cur = _state["entry"]
            building = _state["building"]
        if cur:
            return cur, cur["key"] != key
        if building is None:  # the build failed
            raise DecisionUnavailable("The decision record could not be built; see the server log.")
    raise DecisionPreparing("The decision record is being prepared; try again in a minute.")


def _build(today: date, stale_ok: bool = False) -> dict:
    return _entry(today, stale_ok)[0]["value"]


def cache_token(today: date) -> tuple:
    """Identifies the record the API is serving now: changes when a rebuild
    starts or finishes, so response caches keyed on it never outlive it."""
    entry, updating = _entry(today, True)
    return entry["key"], entry["built_at"], updating


def _exposure_masks(season: str, year: int) -> dict | None:
    """Cell masks of the conditions exposure is counted under, or None
    without exposure layers."""
    if not expo.available():
        return None
    try:
        cat = sp.overview(season, year)["category"]
    except Exception as exc:  # the drought conditions still count
        log.warning("Exposure: no season-so-far grid: %s", exc)
        cat = None
    latest = []
    for k in (3, 12):
        try:
            latest.append(drought.spi(k)[1][-1])
        except Exception as exc:
            log.warning("Exposure: no SPI-%d grid: %s", k, exc)
            latest.append(None)
    grids = []
    for name, fn, key in (("onset", onset_svc.overview, "status"), ("dry-spell", spells_svc.overview, "longest")):
        try:
            grids.append(fn(season, year)[key])
        except Exception as exc:  # the other conditions still count
            log.warning("Exposure: no %s grid: %s", name, exc)
            grids.append(None)
    return expo.condition_masks(cat, *latest, *grids)


def _dry_exposure(pcode: str, masks: dict | None) -> dict | None:
    if not masks:
        return None
    try:
        return next((r for r in expo.area(pcode, masks)["rows"] if r["key"] == "dry_now"), None)
    except expo.ExposureUnavailable:
        return None


def _priorities(areas: dict, masks: dict | None = None) -> list[dict]:
    meta = {r["pcode"]: r for r in regions._regions()["regions"]}
    rows = []
    for pcode, a in areas.items():
        if pcode == "ET":
            continue
        b, lvl = a["bulletin"], a["level"]
        met = [x for x in a["signals"] if x["met"] and x["group"] in ("observed", "current") and x["kind"] == "dry"]
        dry = _dry_exposure(pcode, masks)
        rows.append({
            "pcode": pcode,
            "name": b["name"],
            "small": meta.get(pcode, {}).get("cell_equivalents", 99) < regions.SMALL_CELLS,
            "level": lvl["key"],
            "level_label": lvl["label"],
            "dry_signals": lvl["dry_signals"],
            "outlook_dry": lvl["outlook_dry"],
            "wet_watch": lvl["wet_watch"],
            "main_season": b["season"]["stats"] is not None and not b["season"]["minor"],
            "reasons": [x["label"] for x in met],
            "short": [x["short"] for x in met],
            "spi3": b["drought"]["spi3"],
            "pct_of_normal": (b["season"]["stats"] or {}).get("pct_of_normal"),
            "people_dry": dry["people"] if dry else None,
            "people_dry_pct": dry["people_pct"] if dry else None,
            "cropland_dry_km2": dry["cropland_km2"] if dry else None,
        })
    # Most dry signals first; among equals, a dry outlook, then more people where it is dry now.
    rows.sort(key=lambda r: (-r["dry_signals"], not r["outlook_dry"], -(r["people_dry"] or 0),
                             r["spi3"] if r["spi3"] is not None else 9))
    for i, r in enumerate(rows):
        r["rank"] = i + 1
    return rows


def _data_facts() -> dict:
    """The latest dekad and NMME run, taken with the record so a record served
    while a newer one is built states the data it was built from."""
    from app.services.ocean import nmme_outlook

    d = sp._data()
    return {"last_dekad": int(d["dek"][-1]), "preliminary": d["prelim_from"] is not None,
            "v3_from": d.get("v3_from"), "nmme_run": (nmme_outlook.load_outlook() or {}).get("run")}


def _assessment(b: dict, today: date, facts: dict | None = None) -> dict:
    """The dates a reader needs to judge how current the record is."""
    s = b["season"]
    facts = facts or _data_facts()
    last = facts["last_dekad"]
    next_dekad = last + 1
    dek_end = (sp.dekad_start(next_dekad + 1) - timedelta(days=1))
    run = facts["nmme_run"]
    alert = (b["enso"] or {}).get("alert") or {}
    updates = [{"what": f"Rainfall for {sp.dekad_label(next_dekad)}", "date": (dek_end + timedelta(days=CHIRPS_LATENCY_DAYS)).isoformat()}]
    if run:
        ry, rm = map(int, run.split("-"))
        ny, nm = (ry + rm // 12, rm % 12 + 1)
        updates.append({"what": f"NMME run {ny}-{nm:02d}", "date": date(ny, nm, NMME_DAY).isoformat()})
    if alert.get("next_update"):
        updates.append({"what": "NOAA ENSO discussion", "date": alert["next_update"]})
    updates = sorted(updates, key=lambda u: u["date"])
    for u in updates:
        u["label"] = _day(date.fromisoformat(u["date"]))
        u["overdue"] = u["date"] < today.isoformat()
    nxt = _next_review(updates, today)
    return {
        "generated": today.isoformat(),
        "generated_label": _day(today),
        "season": s["season"], "season_label": s["season_label"], "year": s["year"],
        "observed_through": s["last_dekad"],
        "observed_through_label": sp.dekad_label(last),
        "final_through_label": sp.dekad_label(sp.dekad_index(*map(int, s["last_final_dekad"].split("-")))),
        "preliminary": facts["preliminary"],
        # The first dekad taken from CHIRPS v3.0 (v2.0 ends after Dec 2026), if any.
        "chirps_v3_from_label": sp.dekad_label(facts["v3_from"]) if facts.get("v3_from") else None,
        "drought_month": b["drought"]["month"],
        "drought_month_label": bulletin._month(b["drought"]["month"]),
        "oni": (b["enso"] or {}).get("oni"),
        "noaa_issued": alert.get("issued"),
        "noaa_status": alert.get("status"),
        "nmme_run": run,
        "updates": updates,
        "next_review": nxt,
    }


def _next_review(updates: list[dict], today: date) -> dict:
    """The next update to review the record at. An update whose expected date
    has passed without it arriving (data not yet in here) makes the record due
    for review now: never skip it for a later one, which would overstate how
    long the record holds."""
    late = [u for u in updates if u["overdue"]]
    if late:
        u = late[0]
        what = u["what"][0].lower() + u["what"][1:]
        return {**u, "date": today.isoformat(), "label": "Overdue",
                "when": f"as soon as the {what} is in (expected {u['label']}, not yet received)",
                "expected": u["date"], "expected_label": u["label"]}
    u = updates[0]  # sorted, and none overdue: the earliest is the next
    return {**u, "when": f"on {u['label']}"}


def _confidence(b: dict, signals: list[dict], tr: dict, asm: dict, exposed: bool = False) -> list[dict]:
    s, e = b["season"], b["season"].get("end")
    noaa = f" ({asm['noaa_status']}, issued {asm['noaa_issued']})" if asm.get("noaa_status") else ""
    rows = [{
        "what": "Rain so far",
        "status": "preliminary" if asm["preliminary"] else "final",
        "label": "Preliminary" if asm["preliminary"] else "Final",
        "text": f"CHIRPS final through {asm['final_through_label']}, preliminary after that, to {asm['observed_through_label']}. "
                "Preliminary dekads are revised when the final data come out."
                + (f" From {asm['chirps_v3_from_label']} the dekads are CHIRPS v3.0, as v2.0 has stopped: "
                   f"{sp.V3_CAUTION}."
                   if asm.get("chirps_v3_from_label") else "")
                + (f" The {asm['next_review']['what'][0].lower() + asm['next_review']['what'][1:]} was expected by "
                   f"{asm['next_review']['expected_label']} and is not yet in, so this record may be out of date."
                   if asm["next_review"]["overdue"] else ""),
    }, {
        "what": "Drought index",
        "status": "final",
        "label": "Final, a month behind",
        "text": f"SPI from monthly CHIRPS, latest month {asm['drought_month_label']}.",
    }]
    if e and s["stats"] and not s["stats"]["complete"]:
        good = e.get("rpss") is not None and e["rpss"] >= WEAK
        rows.append({
            "what": "How this season may end",
            "status": "supported" if good else "weak",
            "label": "Well supported" if good else "Weak at this point",
            "text": (f"Scenario method's skill at this point of the season: RPSS {_pp(e['rpss'])} against climatology."
                     if e.get("rpss") is not None else "Skill not known.") + " Most of the season is already observed, so this firms up as it goes.",
        })
    for r in b["outlook"]:
        t = tr.get(r["season"], {})
        use = _use(r, t)
        k = t.get("knowing")
        bf = t.get("beforehand")
        rows.append({
            "what": f"{_short(r['season'])} {r['year']} odds",
            "status": {"some": "supported", "conditional": "weak", "none": "weak", "unknown": "missing"}[use["key"]],
            "label": use["label"],
            "text": (f"Track record, RPSS against climatology: {_pp(k)} knowing the ENSO phase" if k is not None
                     else f"Past skill, RPSS against climatology: {_pp(r['skill']['rpss'])} knowing the {_drv(r)} phase"
                     " (no record yet with the IOD forecast beforehand)" if r.get("skill") and r.get("driver") == "iod"
                     else "No track record")
                    + (f", {_pp(bf)} with ENSO forecast a month before the season" if bf is not None else "")
                    + _archived_text(t.get("archived"), r)
                    + (f". NMME covers {r['covered']} only." if r["partial"] else ".")
                    + f" These are {_drv(r)}-based odds, not EMI's official outlook.",
        })
    rows += [{
        "what": "People and assets exposed",
        "status": "preliminary",
        "label": "Population and cropland only",
        "text": "Population is WorldPop's 2026 projection (a modelled estimate; it may differ from Ethiopian Statistics "
                "Service figures, most for small regions); cropland is ESA WorldCover 2021 from satellite (it includes "
                "fallow land). Livestock, water points, health facilities and vulnerability are not loaded.",
    } if exposed else {
        "what": "People and assets exposed",
        "status": "missing",
        "label": "Missing",
        "text": "No population, cropland, livestock or facility data are loaded. Missing data does not mean zero exposure.",
    }, {
        "what": "Impacts on the ground",
        "status": "missing",
        "label": "Not collected",
        "text": "No reported impacts (crop condition, water points, prices, health) are collected here, and no impact model is "
                "used. A rainfall deficit alone does not establish crop failure.",
    }, {
        "what": "Official outlooks",
        "status": "missing",
        "label": "Check separately",
        "text": "EMI's and ICPAC's seasonal outlooks are not read in; compare with them before acting. NOAA's ENSO status is "
                f"official{noaa}.",
    }]
    return rows


EXPOSURE_LOADED = ("Population", "Cropland")
EXPOSURE_NEEDED = (
    {"layer": "Population", "use": "people in each priority area, as numbers and shares",
     "candidates": "Central Statistics Service projections by woreda; WorldPop gridded population"},
    {"layer": "Cropland and crop calendar", "use": "hectares of rain-fed crops at a sensitive growth stage",
     "candidates": "Ministry of Agriculture crop calendars; ESA WorldCover cropland"},
    {"layer": "Livestock and livelihood zones", "use": "herds and pastoral livelihoods depending on pasture and water",
     "candidates": "FEWS NET livelihood zones; FAO Gridded Livestock of the World"},
    {"layer": "Water points, health facilities, roads", "use": "assets and services at risk, and access constraints",
     "candidates": "regional water and health bureaus; Humanitarian Data Exchange (HDX)"},
    {"layer": "Vulnerability and coping capacity", "use": "who is least able to cope: food insecurity, poverty, displacement",
     "candidates": "IPC analyses; FEWS NET; Ethiopian Statistics Service household surveys"},
)
EXPOSURE_CAVEAT = (
    "These count where people live and crops grow under each condition, not people affected or crops lost. Population "
    "is a modelled estimate and may differ from Ethiopian Statistics Service figures, most for small regions; cropland "
    "from satellite includes fallow land. Each 0.25-degree cell (about 28 km) counts whole, by its own value."
)


def _exposure(pcode: str, name: str, masks: dict | None) -> dict:
    """People and cropland in the area, and under each condition now."""
    if masks is None:
        return {
            "status": "missing",
            "text": "No exposure layers are loaded yet, so this record cannot say how many people, hectares, animals or "
                    "facilities are in the priority areas, and regions are ranked by signals, not by people exposed. "
                    "People living in a priority area are not all affected, and missing data does not mean zero exposure.",
            "needed": list(EXPOSURE_NEEDED),
            "rows": [],
        }
    a = expo.area(pcode, masks)
    m = expo.meta()
    dry = next((r for r in a["rows"] if r["key"] == "dry_now"), None)
    text = (f"About {expo.people_text(a['population'])} people live in {name} ({m['population_year']} projection), and "
            f"about {expo.area_text(a['cropland_km2'])} is cropland.")
    if dry and not dry["people"] and not dry["cropland_km2"]:
        text += " None of them are where rain so far is in the driest third or SPI-3 is at or below −1."
    elif dry:
        text += (f" {expo.people_text(dry['people']).capitalize()} of them ({dry['people_pct']}%) and {expo.area_text(dry['cropland_km2'])} "
                 f"of cropland ({dry['cropland_pct']}%) are where rain so far is in the driest third or SPI-3 is at or below −1.")
    return {
        "status": "partial",
        "population": a["population"],
        "cropland_km2": a["cropland_km2"],
        "population_year": m["population_year"],
        "rows": a["rows"],
        "text": text,
        "caveat": EXPOSURE_CAVEAT,
        "sources": [m["sources"]["population"], m["sources"]["cropland"]],
        "needed": [x for x in EXPOSURE_NEEDED if not x["layer"].startswith(EXPOSURE_LOADED)],
    }


def _brief(name: str, asm: dict, lvl: dict, signals: list[dict], requests: list[dict], useful: list[str], rank: str | None,
           exposure: dict | None = None) -> str:
    """Short plain text for an email or message."""
    met = [x for x in signals if x["met"] and x["group"] in ("observed", "current")]
    lines = [
        f"{name} — decision record, {asm['generated_label']}",
        f"{lvl['label']}" + (f" ({rank})" if rank else "") + f". Rainfall to {asm['observed_through_label']}"
        + (" (latest dekads preliminary)" if asm["preliminary"] else "") + ".",
    ]
    if met:
        lines.append("Signals: " + "; ".join(f"{x['label']} ({x['value']})" for x in met) + ".")
    lines += useful
    if requests:
        lines.append("Decisions requested:")
        lines += [f"- {r['text']}" for r in requests]
    if exposure and exposure["status"] == "partial":
        lines.append(f"Exposure: {exposure['text']} These are people living there, not people affected.")
        lines.append("Not included: livestock, facilities and vulnerability; reported impacts. Concern level counts rainfall "
                     "signals; it is not a probability of harm.")
    else:
        lines.append("Not included: population, cropland and livestock exposure; reported impacts. Concern level counts rainfall "
                     "signals; it is not a probability of harm.")
    nr = asm["next_review"]
    lines.append(f"Next review: {nr['when']}." if nr["overdue"] else f"Next review: {nr['label']} ({nr['what']}).")
    return "\n".join(lines)


MAX_REQUESTS = 3


def _where(name: str, a: dict) -> str:
    regs = a.get("regions_met") or []
    if not regs:
        return name
    n = len(regs)
    listed = ", ".join(regs[:5]) + (" and others" if n > 5 else "")
    return f"the {n} region{'s' if n > 1 else ''} where the trigger is met: {listed}"


WET_ACTIONS = ("drainage", "harvest_water")


def _scale(key: str, exposure: dict | None) -> str | None:
    """How many people and how much cropland are where the action's condition holds."""
    rows = {r["key"]: r for r in (exposure or {}).get("rows", [])}
    if key == "outlooks":
        return None
    # Health responds to both dry and wet conditions; the others to one.
    keys = ("dry_now", "season_wet") if key == "health" else ("season_wet",) if key in WET_ACTIONS else ("dry_now",)
    parts = []
    for k in keys:
        r = rows.get(k)
        if not r or (len(keys) > 1 and not r["people"]):
            continue
        where = ("rain so far is in the wettest third" if r["kind"] == "wet"
                 else "it is dry now (rain so far in the driest third or SPI-3 at or below −1)")
        parts.append(f"about {expo.people_text(r['people'])} people ({r['people_pct']}%) and "
                     f"{expo.area_text(r['cropland_km2'])} of cropland ({r['cropland_pct']}%) are where {where}")
    if not parts:
        return None
    text = "; ".join(parts) + "."
    return text[0].upper() + text[1:]


def _policy(b: dict, asm: dict, actions: list[dict], exposure: dict | None = None) -> dict:
    """The decision-facing parts of a policy brief, built from the record."""
    name = b["name"]
    review = asm["next_review"]
    rev_day = date.fromisoformat(review["date"])
    review_what = review["what"][0].lower() + review["what"][1:]
    asked = [a for a in actions if not a["opportunity"] and (a["met"] or a.get("regions_met"))]
    asked.sort(key=lambda a: (a["timing"] == "past", a["days_left"]))
    top, rest = asked[:MAX_REQUESTS], asked[MAX_REQUESTS:]

    requests, options = [], []
    for a in top:
        last = date.fromisoformat(a["last_useful"])
        season_long = a["lead_weeks"] == 0
        if a["timing"] == "past":
            by = f"now (the assumed lead time ended on {a['last_useful_label']}: is a shortened version still worth doing?)"
        elif season_long:
            by = f"as soon as possible (useful until {a['last_useful_label']})"
        else:
            by = f"by {a['last_useful_label']}"
        where = _where(name, a)
        requests.append({
            "key": a["key"], "sector": a["sector"], "title": a["title"], "where": where, "lead": a["lead"],
            "by": by, "timing": a["timing"], "days_left": a["days_left"],
            "because": a["because"] or [f"met in {len(a['regions_met'])} regions"],
            "text": f"Decide {by} whether to approve: {a['title']} ({where}; suggested lead: {a['lead']}).",
        })
        alt = POLICY[a["key"]]["alt"]
        if a["timing"] == "past":
            wait = "The last useful date has already passed."
        elif review["overdue"]:
            n = a["days_left"]
            wait = (f"The data are overdue, so how long waiting takes is not known; {n} day"
                    f"{' remains' if n == 1 else 's remain'} to the last useful date.")
        elif rev_day <= last:
            gap = (last - rev_day).days
            wait = f"Leaves {gap} day{'s' if gap != 1 else ''} after the review before the last useful date."
        else:
            wait = "The review falls after the last useful date: waiting means the measure is not ready in time."
        rows = [
            {"option": a["title"], "kind": "act",
             "lead_time": f"Ready {a['lead_weeks']} weeks before the season (assumed)" if a["lead_weeks"] else "Within the season",
             "benefit": f"Reduces {a['reduces']}",
             "tradeoffs": "Partly spent in vain if conditions recover; stand down if: " + a["stand_down"][0].lower() + a["stand_down"][1:]},
            {"option": alt[0], "kind": "alternative", "lead_time": alt[1], "benefit": alt[2], "tradeoffs": alt[3]},
            {"option": "Prepare, and decide " + (f"when the {review_what} is in" if review["overdue"]
                                                 else f"at the next review ({review['label']})"), "kind": "wait",
             "lead_time": "Keeps the option open", "benefit": f"Uses the {review_what} before committing funds",
             "tradeoffs": wait},
        ]
        if alt[1] != "None":
            rows.append({"option": "No action now", "kind": "none", "lead_time": "None", "benefit": "No cost now",
                         "tradeoffs": f"Does not reduce {a['reduces']} if the signals hold"})
        options.append({"key": a["key"], "title": a["title"], "rows": rows})

    conditional = [{"kind": "escalate", "if": a["escalate"], "then": a["title"]} for a in top]
    conditional += [{"kind": "trigger", "if": a["trigger"], "then": a["title"]}
                    for a in actions if not a["opportunity"] and a not in asked]
    return {
        "requests": requests,
        "no_request": None if requests else (
            f"No decision is requested for {name} at this assessment: no action trigger is met. Keep monitoring and review "
            + (f"{review['when']}." if review["overdue"] else f"on {review['label']} ({review['what']}).")),
        "consequences": [{"key": a["key"], "sector": a["sector"], "text": a["consequence"], "window": a["impact_window"],
                          "scale": _scale(a["key"], exposure)} for a in top],
        "options": options,
        "package": {
            "now": [{"key": r["key"], "title": r["title"], "lead": r["lead"], "by": r["by"], "late": r["timing"] == "past"}
                    for r in requests],
            "also_met": [{"key": a["key"], "title": a["title"], "lead": a["lead"], "late": a["timing"] == "past",
                          "last_useful_label": a["last_useful_label"]} for a in rest],
            "conditional": conditional,
            "opportunities": [{"key": a["key"], "title": a["title"], "because": a["because"]}
                              for a in actions if a["opportunity"] and (a["met"] or a.get("regions_met"))],
        },
        "validity": {
            "until": review["date"], "label": review["label"], "overdue": review["overdue"],
            "text": (f"Due for review now: the {review_what} was expected by {review['expected_label']} and is not yet "
                     "in, so the record may be out of date. Review as soon as it arrives." if review["overdue"] else
                     f"Valid until {review['label']}, when the {review_what} is due, or sooner if a new signal is met."),
        },
        "assumptions": [
            "Concern levels count dry-stress signals against fixed thresholds (SPI at or below −1, rain so far in the driest "
            f"third, at least {LATE_PCT}% of the onset area late, at least {SPELL_NOW_PCT}% of the started area in a dry "
            "spell); they sort areas for attention and are not probabilities of harm.",
            "Lead times (2 to 8 weeks before the next season) and the suggested leads are assumptions to agree with the "
            "implementing institutions.",
            "Consequences are plausible, not modelled: no impact, vulnerability or cost data are used. Exposure figures "
            "(WorldPop 2026 population, ESA WorldCover cropland) count where people live and crops grow, not harm."
            if exposure and exposure["status"] == "partial" else
            "Consequences are plausible, not modelled: no exposure, impact, vulnerability or cost data are used.",
            ("Next-season odds follow ENSO or the IOD, whichever has the better record for the season (NMME's forecast of "
             "it and past rainfall by its phase), not EMI's official outlook."
             if any(r.get("driver") == "iod" for r in b.get("outlook", [])) else
             "Next-season odds are ENSO-based (NMME's ENSO forecast and past rainfall by ENSO phase), not EMI's official outlook."),
        ],
        "sources": b.get("sources", []),
    }


def decision(pcode: str = "ET", today: date | None = None, stale_ok: bool = False,
             served: tuple[dict, bool] | None = None) -> dict:
    """The decision record for Ethiopia ('ET') or a region. With stale_ok
    (the API), the last record is served while a newer one is built;
    `served` is an (entry, updating) pair already taken from _entry."""
    today = today or date.today()
    if pcode != "ET" and not any(r["pcode"] == pcode for r in regions._regions()["regions"]):
        raise DecisionUnavailable(f"Unknown region '{pcode}'.")
    entry, updating = served or _entry(today, stale_ok)
    built = entry["value"]
    a = built["areas"].get(pcode)
    if a is None:
        raise DecisionUnavailable(f"No decision record for '{pcode}'.")
    b, signals, lvl, tr = a["bulletin"], a["signals"], a["level"], a["track"]
    sig = {x["key"]: x for x in signals}
    asm = _assessment(b, today, built.get("facts"))
    actions = _actions(b, sig, lvl, today)
    if pcode == "ET":  # where else each action's trigger is met, in priority order
        met_in: dict[str, list[str]] = {}
        for r in _priorities(built["areas"], built.get("masks")):
            ra = built["areas"][r["pcode"]]
            for x in _actions(ra["bulletin"], {y["key"]: y for y in ra["signals"]}, ra["level"], today):
                if x["met"]:
                    met_in.setdefault(x["key"], []).append(r["name"])
        for x in actions:
            x["regions_met"] = met_in.get(x["key"], [])
    exposure = _exposure(pcode, b["name"], built.get("masks"))
    policy = _policy(b, asm, actions, exposure)
    pri = _priorities(built["areas"], built.get("masks"))
    mine = next((r for r in pri if r["pcode"] == pcode), None)
    rank = f"{bulletin._ordinal(mine['rank'])} of {len(pri)} regions by dry-stress signals" if mine else None
    counts = {k: sum(r["level"] == k for r in pri) for _, k, _ in LEVELS}
    if pcode == "ET":
        rank = ", ".join(f"{n} {lab.lower() if k != 'none' else 'without a dry-stress signal'}"
                         for _, k, lab in LEVELS if (n := counts[k])) + f" among the {len(pri)} regions"

    outlooks = []
    for r in b["outlook"]:
        t = tr.get(r["season"], {})
        use = _use(r, t)
        outlooks.append({
            **r, "usefulness": use, "track": t,
            "message": usefulness_message(r, use, b["name"]),
        })

    changes = built.get("changes", {}).get(pcode, [])

    s = b["season"]
    st = s["stats"]
    prev_sig = sig.get("prev_dry")
    timelines = [
        {"key": "observed", "title": "Already observed",
         "sub": f"{prev_sig['label'].split(' ended')[0] + ' and ' if prev_sig else ''}{_short(s['season'])} {s['year']} so far, "
                f"drought to {asm['drought_month_label']}"},
        {"key": "current", "title": f"Rest of {_short(s['season'])} {s['year']}",
         "sub": "season over" if st and st["complete"] else f"to {_day(season_dates(s['season'], s['year'])[1])}"},
        {"key": "next", "title": "Next seasons",
         "sub": ", ".join(f"{_short(r['season'])} {r['year']}" for r in b["outlook"]) or "no NMME outlook"},
    ]
    meta = next((r for r in regions._regions()["regions"] if r["pcode"] == pcode), None)
    small = bool(meta and meta.get("cell_equivalents", 99) < regions.SMALL_CELLS)

    return {
        "pcode": pcode,
        "name": b["name"],
        "small": small,
        "assessment": asm,
        "level": lvl,
        "rank": rank,
        "level_counts": counts,
        "headline": _headline(b["name"], lvl, signals),
        "timelines": timelines,
        "signals": signals,
        "outlooks": outlooks,
        # Outlooks that favour a category without advance skill: shown for
        # review, never counted towards an action on their own.
        "scenario_review": [
            {"season": x["season"], "year": x["year"], "kind": x["kind"], "label": x["label"], "value": x["value"],
             "message": next((o["message"] for o in outlooks if o["season"] == x["season"]), None)}
            for x in signals if x.get("scenario")
        ],
        # Late or failed inputs right now: the record is held for review until they are in.
        "stale_inputs": data_status.stale("Decisions", today),
        "actions": actions,
        "priorities": pri,
        "exposure": exposure,
        "confidence": _confidence(b, signals, tr, asm, exposure["status"] == "partial"),
        "changes": changes,
        "policy": policy,
        "brief": _brief(b["name"], asm, lvl, signals, policy["requests"], [o["message"] for o in outlooks[:1]], rank,
                        exposure),
        "resolution_note": RESOLUTION_NOTE,
        "source_types": SOURCE_TYPES,
        "regions": b["regions"],
        "enso": b["enso"],
        "freshness": {
            "updating": updating,
            "built_at": entry["built_at"],
            "built_for": entry["today"].isoformat(),
            "build_seconds": entry.get("seconds"),
        },
    }


def exposure_map(pcode: str = "ET", today: date | None = None, stale_ok: bool = False) -> dict:
    """The people and cropland in each 0.25-degree cell of Ethiopia or a
    region, and which rainfall conditions hold there now: the cells behind
    the record's exposure counts, from the same build."""
    today = today or date.today()
    meta_regions = regions._regions()["regions"]
    if pcode != "ET" and not any(r["pcode"] == pcode for r in meta_regions):
        raise DecisionUnavailable(f"Unknown region '{pcode}'.")
    entry, updating = _entry(today, stale_ok)
    built = entry["value"]
    masks = built.get("masks")
    if not masks:
        raise DecisionUnavailable("No exposure layers are loaded.")
    try:
        c = expo.cells(pcode, masks)
        a = expo.area(pcode, masks)
    except expo.ExposureUnavailable as exc:
        raise DecisionUnavailable(str(exc)) from exc
    names = {r["pcode"]: r["name"] for r in meta_regions}
    m = expo.meta()
    b = built["areas"]["ET"]["bulletin"]
    facts = built.get("facts") or {}
    s = b["season"]
    labels = {k: (lab, kind) for k, lab, kind in expo.CONDITIONS}
    return {
        "pcode": pcode,
        "name": "Ethiopia" if pcode == "ET" else names.get(pcode, pcode),
        "grid": c["grid"],
        "conditions": [{"key": r["key"], "label": labels[r["key"]][0], "kind": r["kind"], "people": r["people"],
                        "people_pct": r["people_pct"], "cropland_km2": r["cropland_km2"], "cropland_pct": r["cropland_pct"]}
                       for r in a["rows"] if r["key"] in c["keys"]],
        "keys": c["keys"],
        "regions": [{"pcode": k, "name": names.get(k, k)} for k in c["region_codes"]],
        "cells": c["cells"],
        "population": a["population"],
        "cropland_km2": a["cropland_km2"],
        "as_of": {
            "season_label": f"{s['season_label']} {s['year']}",
            "rain_to": sp.dekad_label(facts["last_dekad"]) if facts.get("last_dekad") is not None else None,
            "spi_month": bulletin._month(b["drought"]["month"]) if b.get("drought") else None,
        },
        "population_year": m["population_year"],
        "sources": [m["sources"]["population"], m["sources"]["cropland"]],
        "caveat": EXPOSURE_CAVEAT,
        "resolution_note": RESOLUTION_NOTE,
        "freshness": {"updating": updating, "built_at": entry["built_at"], "built_for": entry["today"].isoformat(),
                      "build_seconds": entry.get("seconds")},
    }


def _headline(name: str, lvl: dict, signals: list[dict]) -> str:
    met = [x["label"] for x in signals if x["met"] and x["kind"] == "dry" and x["group"] in ("observed", "current")]
    wet = [x["label"] for x in signals if x["met"] and x["kind"] == "wet" and x["group"] in ("observed", "current")]
    if met:
        head = f"{name}: {lvl['label'].lower()} — {'; '.join(met)}"
    else:
        head = f"{name}: no dry-stress signal"
    if wet:
        head += f"{'; ' if met else ' — '}wet watch: {'; '.join(wet)}"
    return head[0].upper() + head[1:]


def prewarm() -> None:
    """Serve the saved record (if any) and build the current one. Never raises."""
    try:
        _build(date.today())
    except Exception as exc:  # pragma: no cover - logged, computed on demand
        log.warning("Decision prewarm failed: %s", exc)
