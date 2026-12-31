"""Regional bulletin: one page on how the rains are going and what lies
ahead, for Ethiopia or one region, put together from the other services.

It brings together the season so far (season_progress), when the rains
started (onset), drought now (SPI-3 and SPI-12, drought), ENSO now (NOAA,
enso_events) and the ENSO-based odds for the coming seasons that NMME
covers (outlook / regions), with the key messages written out in plain
language. Every number here is the same as on the dashboard's tabs.
"""
from __future__ import annotations

import logging

from app.services.rainfall import drought, dry_spells, onset, outlook, regions
from app.services.rainfall import season_progress as sp

log = logging.getLogger(__name__)

LIKELY_MIN = 40  # % a category needs to be called favoured (as on the ENSO & Rainfall tab)
WEAK_SKILL = 0.05  # RPSS below this: close to climatology
THRESHOLD_NOTE = (
    "NMME's chances are threshold chances: that the season's mean Niño 3.4 is beyond ±0.5 °C (the Dipole Mode Index "
    "beyond ±0.4 °C), from its forecast and its usual error at that lead. NOAA's definition of an event also needs five "
    "overlapping seasons in a row, so the two are not the same thing."
)
SPI_CLASS = ((-2.0, "extremely dry"), (-1.5, "severely dry"), (-1.0, "moderately dry"), (1.0, "near normal"),
             (1.5, "moderately wet"), (2.0, "very wet"))
TERCILE = {-1: "below normal", 0: "near normal", 1: "above normal"}
_MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
           "November", "December")


class BulletinUnavailable(Exception):
    """No bulletin for this place."""


def _ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _month(m: str) -> str:
    y, mm = m.split("-")
    return f"{_MONTHS[int(mm) - 1]} {y}"


def spi_class(v: float | None) -> str | None:
    if v is None:
        return None
    for edge, name in SPI_CLASS:
        if v <= edge if edge < 0 else v < edge:
            return name
    return "extremely wet"


def _rank_text(st: dict) -> str | None:
    """'the 3rd-driest start since 1981' near either end of the record."""
    what = "season" if st["complete"] else "start"
    wet = st["of"] - st["rank_driest"] + 1
    if st["rank_driest"] <= 5:
        return f"the {'' if st['rank_driest'] == 1 else _ordinal(st['rank_driest']) + '-'}driest {what} in {st['of']} years"
    if wet <= 5:
        return f"the {'' if wet == 1 else _ordinal(wet) + '-'}wettest {what} in {st['of']} years"
    return None


def _favoured(t: dict) -> tuple[str | None, float, list[str] | None]:
    """The favoured category (its chance rounding to LIKELY_MIN or more), its
    chance, and the categories tied at the top if two are (then none is
    favoured, as on every page)."""
    k, v = max(t.items(), key=lambda kv: kv[1])
    if round(v) < LIKELY_MIN:
        return None, v, None
    tied = [c for c, x in t.items() if round(float(x), 1) == round(float(v), 1)]
    return (None, v, tied) if len(tied) > 1 else (k, v, None)


def chance_text(p: float) -> str:
    """A chance for people to read: '48%', but 'over 99%' rather than a
    rounded 100% (and 'under 1%' rather than 0%), which would read as certain."""
    if p > 99:
        return "over 99%"
    if p < 1:
        return "under 1%"
    return f"{p:.0f}%"


def a_or_an(text: str) -> str:
    """'a' or 'an' before a chance as said aloud: an 8%, an 11%, an 18%, an 80-89%, an over 99%."""
    lead = text.split("%")[0]
    return "an" if text[:1] in "8ou" or lead in ("11", "18") else "a"


def _signed(v: float) -> str:
    """'+1.2' / '−0.3' (a real minus sign)."""
    return f"{v:+.1f}".replace("-", "−")


def data_key() -> tuple:
    """Everything the bulletin depends on that changes: the dekad and monthly
    rainfall files, the ENSO list and the NMME run."""
    from app.services.ocean import enso_events, nmme_outlook

    return (
        sp._key(), drought._key(),
        (enso_events.load_events() or {}).get("latest_month"),
        (nmme_outlook.load_outlook() or {}).get("run"),
    )


_summary_cache: dict = {}


def _regions_summary(season: str) -> dict:
    key = (season, data_key())
    if key not in _summary_cache:
        if len(_summary_cache) > 6:
            _summary_cache.clear()
        _summary_cache[key] = regions.summary(season)
    return _summary_cache[key]


def _find(areas: list[dict], pcode: str) -> dict | None:
    return next((a for a in areas if a["pcode"] == pcode), None)


# --------------------------------------------------------------------------
# Sections


def _season_section(pcode: str) -> dict:
    ov = sp.overview()
    area = ov["ethiopia"] if pcode == "ET" else _find(ov["regions"], pcode)
    if area is None:
        raise BulletinUnavailable(f"Unknown region '{pcode}'.")
    st = area.get("stats")
    end = None
    if ov.get("end") and st:
        a = 0 if pcode == "ET" else 1 + ov["regions"].index(area)
        end = ov["end"]["areas"][a]
    out = None
    if st and not st["complete"] and pcode == "ET":
        out = ov.get("outcomes")
    elif st and not st["complete"]:
        out = sp.series(ov["season"], ov["year"], region=pcode).get("outcomes")
    return {
        "season": ov["season"], "season_label": ov["season_label"], "year": ov["year"],
        "first_dekad": ov["dekads"][0], "through": ov["through"], "reached": ov["reached"], "n_dekads": ov["n_dekads"],
        "prelim_from": ov["prelim_from"], "last_final_dekad": ov["last_final_dekad"], "last_dekad": ov["last_dekad"],
        "v3_from_dekad": ov.get("v3_from_dekad"),
        "enso": ov["enso"], "name": area["name"],
        "rainy_share_pct": area.get("rainy_share_pct"), "minor": area.get("minor", False),
        "stats": st, "outcomes": out, "end": end,
    }


def _onset_section(pcode: str, season: str, year: int) -> dict | None:
    try:
        ov = onset.overview(season, year)
    except Exception as exc:  # the rest of the bulletin still stands
        log.warning("Bulletin onset failed: %s", exc)
        return None
    area = ov["ethiopia"] if pcode == "ET" else _find(ov["regions"], pcode)
    return None if area is None or area["stats"] is None else {**area["stats"], "rule": ov["rule"]}



def _spell_section(pcode: str, season: str, year: int) -> dict | None:
    try:
        ov = dry_spells.overview(season, year)
    except Exception as exc:  # the rest of the bulletin still stands
        log.warning("Bulletin dry spells failed: %s", exc)
        return None
    area = ov["ethiopia"] if pcode == "ET" else _find(ov["regions"], pcode)
    return None if area is None or area["stats"] is None else {**area["stats"], "rule": ov["rule"]}


def _drought_section(pcode: str, season: str) -> dict:
    if pcode == "ET":
        s3, s12 = drought.spi_series(3), drought.spi_series(12)
        return {
            "month": s3["last_month"],
            "spi3": s3["mean"][-1], "spi12": s12["mean"][-1],
            "pct_in_drought": sp._r(s3["d1"][-1], 0), "pct_in_drought_12": sp._r(s12["d1"][-1], 0),
        }
    row = _find(_regions_summary(season)["regions"], pcode)
    d = row["drought"]
    return {"month": d["month"], "spi3": d["spi3"], "spi12": d["spi12"], "pct_in_drought": d["pct_in_drought"], "pct_in_drought_12": None}


def _enso_section() -> dict | None:
    from app.services.ocean import enso_events

    ev = enso_events.load_events()
    if not ev:
        return None
    st = ev.get("stage") or {}
    roni = None
    try:  # NOAA's official ENSO index since February 2026; the ONI is kept for the record
        from app.services.ocean import enso_diagnostics

        r = (enso_diagnostics.load_diagnostics() or {}).get("roni") or {}
        if r.get("latest") is not None:
            roni = {"value": r["latest"], "season": r.get("latest_season")}
    except Exception as exc:  # noqa: BLE001 - the bulletin stands without it
        log.warning("Bulletin RONI failed: %s", exc)
    return {
        "phase": st.get("phase"),
        "strength": st.get("strength"),
        "oni": st.get("oni"),
        "roni": roni,
        "monthly": st.get("monthly"),
        "weekly": st.get("weekly"),
        "alert": ev.get("alert"),
    }


_outlook_cache: dict = {}


def _eth_outlook(season: str, driver: str = "enso") -> tuple[dict, dict, dict | None]:
    """Ethiopia's chances of each tercile given each phase of the driver (ENSO
    or the IOD) for the national (area-mean) rainfall, the expected share of
    the rainy area in each, and the skill (scored on the national rainfall)."""
    key = (season, driver, outlook.latest_months())
    if key not in _outlook_cache:
        b = outlook.build(season, driver)
        if len(_outlook_cache) > 6:
            _outlook_cache.clear()
        _outlook_cache[key] = ({k: v["ethiopia"] for k, v in b["conditional"].items()},
                               {k: v["area_share"] for k, v in b["conditional"].items()}, b["skill"]["ethiopia"])
    return _outlook_cache[key]


def _outlook_section(pcode: str) -> list[dict]:
    rows = []
    for season in sp.SEASONS:
        # Each season follows the ocean with the better record (outlook.season_driver).
        driver = outlook.season_driver(season)
        nmme = outlook.nmme_phase_probs(season, driver)
        if not nmme:
            continue
        w = {k: nmme[k] for k in outlook.DRIVERS[driver]["keys"].values()}
        share = None
        if pcode == "ET":
            cond, share_c, skill = _eth_outlook(season, driver)
            # The chance for the national (area-mean) rainfall; the expected
            # share of the rainy area goes alongside, labelled as such.
            probs = {c: round(sum(w[p] / 100 * cond[p][c] for p in w), 1) for c in ("below", "near", "above")}
            share = {c: round(sum(w[p] / 100 * share_c[p][c] for p in w), 1) for c in ("below", "near", "above")}
            minor = False
        else:
            row = _find(_regions_summary(season)["regions"], pcode)
            dv = row["season"]["driven"]
            probs, skill, minor = dv["outlook"], dv["skill"], row["season"]["minor"]
        if not probs:
            continue
        fav, p, tied = _favoured(probs)
        rows.append({
            "season": season, "season_label": sp.SEASON_LABELS[season], "year": nmme["year"],
            "run": nmme["run"], "partial": nmme["partial"], "covered": nmme["covered"],
            "driver": driver, "phase_probs": w, "probs": probs, "favoured": fav, "favoured_pct": round(p),
            "favoured_tie": tied, "area_share": share,
            "skill": skill, "minor": minor,
        })
    rows.sort(key=lambda r: (r["year"], list(sp.SEASONS).index(r["season"])))
    return rows


# --------------------------------------------------------------------------
# Messages


def _short(label: str) -> str:
    return label.split(" ")[0]


def _season_message(s: dict) -> str:
    name, season = s["name"], f"{_short(s['season_label'])} {s['year']}"
    st = s["stats"]
    if st is None:
        return f"{_short(s['season_label'])} is not a rainy season in {name}, so there is no season-so-far figure."
    period = f"{s['first_dekad'].split('–')[0]} {s['first_dekad'].split(' ')[1]} to {s['through'].split('–')[1]}"
    rank = _rank_text(st)
    text = (
        f"{season} {'ended' if st['complete'] else 'so far'} ({period}): {st['mm']:.0f} mm, "
        f"{st['pct_of_normal']:.0f}% of the normal {st['normal_mm']:.0f} mm, {TERCILE.get(st['category'], 'unclassified')}"
        f"{f', {rank}' if rank else ''}."
    )
    if not st["complete"] and st.get("projected_pct_of_normal") is not None:
        text += f" If the rest of the season brings its normal rain, it ends at about {st['projected_pct_of_normal']:.0f}% of normal"
        need = st.get("needed_for_normal_mm")
        text += f"; a normal season needs {need:.0f} mm more." if need else "."
    if s["minor"]:
        text += f" {_short(s['season_label'])} is a minor season here ({s['rainy_share_pct']:.0f}% of the area gets its rains)."
    if s.get("v3_from_dekad"):
        y, m, k = map(int, s["v3_from_dekad"].split("-"))
        text += (f" From {sp.dekad_label(sp.dekad_index(y, m, k))} the rainfall is CHIRPS v3.0, as v2.0 has stopped: "
                 f"{sp.V3_CAUTION}.")
    return text


def _outcome_message(s: dict) -> str | None:
    o = s.get("outcomes")
    if not o or not o["n"]:
        return None
    e = o["ended"]
    top = max(e, key=e.get)
    return (
        f"Of the {o['n']} past {_short(s['season_label'])} seasons that were {TERCILE[o['category_now']]} at this point, "
        f"{e[top]} ended {top} normal ({e['below']} below, {e['near']} near, {e['above']} above)."
    )


def end_odds(probs: dict) -> str:
    """"a 45% chance of ending above normal", or on a tie for the top
    "a 40% chance each of ending near or above normal"."""
    top = max(probs.values())
    tied = [c for c in ("below", "near", "above") if round(float(probs[c])) == round(float(top))]
    c = chance_text(float(top))
    if len(tied) > 1:
        return f"{a_or_an(c)} {c} chance each of ending {' or '.join(tied)} normal"
    return f"{a_or_an(c)} {c} chance of ending {tied[0]} normal"


def _end_message(s: dict) -> str | None:
    e = s.get("end")
    if not e:
        return None
    text = (
        f"How the season may end: {end_odds(e['probs'])}, most likely at "
        f"{e['median_pct']:.0f}% of normal ({e['p10_pct']:.0f}–{e['p90_pct']:.0f}% in 8 of 10 scenarios built from the rest of past "
        f"seasons, weighted towards {s['enso'] or 'similar'} years)."
    )
    if e.get("rpss") is not None and e["rpss"] < WEAK_SKILL:
        text += " At this point of the season the method has done no better than climatology here."
    return text


def _onset_message(o: dict | None, s: dict) -> str | None:
    if not o:
        return None
    sh = o["shares_pct"]
    late = (sh["late"] or 0) + (sh["late_waiting"] or 0) + (sh["failed"] or 0)
    started = "started" if o["complete"] else "have started"
    text = f"The rains {started} over {o['started_pct']:.0f}% of the area with a regular onset"
    if o["half_label"]:
        text += f", reaching half of it by {o['half_label']}"
        if o["usual_half_label"]:
            a = o["half_anom"] or 0
            when = "about on time" if abs(a) < 1 else f"{abs(a):g} dekad{'s' if abs(a) != 1 else ''} {'early' if a < 0 else 'late'}"
            text += f" ({when}; usually {o['usual_half_label']})"
    elif o["usual_half_label"]:
        text += f"; usually half of it has started by {o['usual_half_label']}"
    text += "."
    if late >= 20:
        text += f" Late{' or no onset' if sh['failed'] else ''} over {late:.0f}% of it."
    elif (sh["early"] or 0) >= 20:
        text += f" Early over {sh['early']:.0f}% of it."
    return text



def _spell_message(sp_: dict | None, s: dict) -> str | None:
    """'Dry spells (2+ dekads under half of normal): 18% of the started area, against 6% usually (16% in El Niño seasons).'"""
    if not sp_ or sp_["spell_pct"] is None or not sp_["started_pct"]:
        return None
    done = sp_["complete"]
    text = f"Dry spells (two or more dekads under half their normal rain) {'hit' if done else 'have hit'} {sp_['spell_pct']:.0f}% of the area where the rains started"
    if sp_["normal_spell_pct"] is not None:
        text += f", against {sp_['normal_spell_pct']:.0f}% {'usually' if done else 'usually by now'}"
        en = (sp_.get("spell_pct_by_enso") or {}).get("El Niño")
        if en is not None and s.get("enso") == "El Niño":
            text += f" ({en:.0f}% in El Niño seasons)"
    text += "."
    if not done and (sp_["spell_now_pct"] or 0) >= 1:
        text += f" {sp_['spell_now_pct']:.0f}% is in one now."
    return text


def _drought_message(d: dict) -> str:
    m = _month(d["month"])
    c3, c12 = spi_class(d["spi3"]), spi_class(d["spi12"])
    text = f"Drought index for the 3 months to {m}: area-average SPI-3 {_signed(d['spi3'])} ({c3})"
    if d["pct_in_drought"] is not None:
        text += f", with {d['pct_in_drought']:.0f}% of the area moderately dry or worse (SPI-3 at or below −1)"
    text += f". Over 12 months: SPI-12 {_signed(d['spi12'])} ({c12})."
    return text


def _enso_message(e: dict | None) -> str | None:
    if not e or not e["phase"]:
        return None
    if e["phase"] == "Neutral":
        text = "ENSO is neutral"
    else:
        text = f"A {e['strength']} {e['phase']} is under way" if e.get("strength") else f"{e['phase']} conditions"
    if e.get("roni") and e.get("oni"):
        text += (f" (RONI {_signed(e['roni']['value'])} °C in {e['roni']['season']}, NOAA's official index since February 2026; "
                 f"traditional ONI {_signed(e['oni']['value'])} °C in {e['oni']['season']}, which the past seasons here are classed by)")
    elif e.get("oni"):
        text += f" (ONI {_signed(e['oni']['value'])} °C in {e['oni']['season']})"
    text += "."
    alert = e.get("alert") or {}
    if alert.get("status"):
        text += f" NOAA: {alert['status']}."
        if alert.get("synopsis"):
            text += f" “{alert['synopsis']}”"
    return text


def phase_lead(r: dict) -> tuple[str, float]:
    """The most likely phase of an outlook row's driver, named ('El Niño',
    'neutral ENSO', 'a positive IOD'), and its chance."""
    w = r["phase_probs"]
    phase = max(w, key=w.get)
    name = f"neutral {outlook.DRIVER_NAMES[r['driver']]}" if phase == "neutral" else outlook.PHASE_NAMES[phase]
    return name, w[phase]


def _outlook_message(r: dict, name: str) -> str:
    pname, pct = phase_lead(r)
    season = f"{_short(r['season_label'])} {r['year']}"
    c = chance_text(pct)
    text = f"{season}: NMME gives {pname} {a_or_an(c)} {c} chance"
    if r["partial"]:
        text += f" (forecast covers {r['covered']} only)"
    if r["favoured"]:
        text += f"; past seasons with those odds favour {r['favoured']} normal rain in {name} ({r['favoured_pct']}%)"
    elif r.get("favoured_tie"):
        text += (f"; past seasons with those odds give {' and '.join(r['favoured_tie'])} normal rain in {name} the same "
                 f"chance ({r['favoured_pct']}% each), so no single category is favoured")
    else:
        text += f"; past seasons with those odds favour no category in {name}"
    sk = r.get("skill") or {}
    if sk.get("rpss") is not None and sk["rpss"] < WEAK_SKILL:
        text += " — a weak signal: this method has done little better than climatology here"
    text += "."
    if r.get("area_share"):  # Ethiopia: the chance above is for its average rainfall; this is a different measure
        a = {k: int(v + 0.5) for k, v in r["area_share"].items()}  # halves up, as the page rounds them
        text += (f" That is for {name}'s average rainfall; locally, about {a['below']}% of the rainy area is expected "
                 f"to be below normal, {a['near']}% near and {a['above']}% above.")
    if r["driver"] != "enso":
        text += f" ({outlook.DRIVER_NAMES[r['driver']]}-based: of the two oceans it has the better record for the {_short(r['season_label'])}.)"
    if r["minor"]:
        text += f" ({_short(r['season_label'])} is a minor season here.)"
    return text


def _headline(s: dict, o: dict | None) -> str:
    season = f"{_short(s['season_label'])} {s['year']}"
    st = s["stats"]
    if st is None:
        return f"{s['name']}: no {_short(s['season_label'])} rains to report"
    cat = TERCILE.get(st["category"], "unclassified")
    head = f"{season} {'ended' if st['complete'] else 'so far'}: {cat} ({st['pct_of_normal']:.0f}% of normal)"
    if o and o.get("half_anom") is not None and abs(o["half_anom"]) >= 1:
        head += f", rains started {'early' if o['half_anom'] < 0 else 'late'}"
    return head


def bulletin(pcode: str = "ET") -> dict:
    """Everything on the bulletin page for Ethiopia ('ET') or a region (pcode)."""
    if pcode != "ET" and _find(regions._regions()["regions"], pcode) is None:
        raise BulletinUnavailable(f"Unknown region '{pcode}'.")
    s = _season_section(pcode)
    o = _onset_section(pcode, s["season"], s["year"])
    spl = _spell_section(pcode, s["season"], s["year"])
    d = _drought_section(pcode, s["season"])
    e = _enso_section()
    outl = _outlook_section(pcode)
    messages = [m for m in (
        _season_message(s), _end_message(s), _outcome_message(s), _onset_message(o, s), _spell_message(spl, s), _drought_message(d), _enso_message(e),
        *(_outlook_message(r, s["name"]) for r in outl),
        THRESHOLD_NOTE if outl else None,
    ) if m]
    # Late or failed inputs come first, so no one acts on the rest unawares.
    from app.services import data_status

    stale = data_status.stale("Bulletin")
    messages = [f"Data check: {x['name']}: {x['text']} Review the figures that use it before acting." for x in stale] + messages
    return {
        "pcode": pcode,
        "name": s["name"],
        "headline": _headline(s, o),
        "messages": messages,
        "stale_inputs": stale,
        "season": s,
        "onset": o,
        "dry_spells": spl,
        "drought": d,
        "enso": e,
        "outlook": outl,
        "regions": [{"pcode": "ET", "name": "Ethiopia"}] + [
            {"pcode": r["pcode"], "name": r["name"]} for r in regions._regions()["regions"]
        ],
        "sources": [
            "CHIRPS v2.0 dekadal and monthly rainfall (UCSB Climate Hazards Center), 0.25°, against 1991–2020"
            + ("; CHIRPS v3.0 preliminary dekads where v2.0 has none" if s.get("v3_from_dekad") else ""),
            "NOAA CPC Oceanic Niño Index and ENSO discussion",
            "NMME ENSO forecasts",
            *(["NOAA PSL Dipole Mode Index (ERSSTv5) and NMME IOD forecasts"] if any(r["driver"] == "iod" for r in outl) else []),
        ],
    }


def prewarm() -> None:
    """Build Ethiopia's bulletin once (the NMME-weighted outlooks are the slow part). Never raises."""
    try:
        bulletin("ET")
    except Exception as exc:  # pragma: no cover - logged, the page computes on demand
        log.warning("Bulletin prewarm failed: %s", exc)
