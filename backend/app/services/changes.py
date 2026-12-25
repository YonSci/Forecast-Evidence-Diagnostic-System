"""What changed since the last update: the latest dekad against the one
before it, for Ethiopia and each region, plus the drought (latest month
against the month before) and ENSO news since the previous dekad was out.

  * rain so far this season: % of normal, and moving between terciles
    (driest third, near normal, wettest third of 1991-2020);
  * the rains starting: share of the onset area where they have started,
    as the data out then showed it and as it shows now (an onset is only
    confirmed by the rain of the dekads after it);
  * dry spells: share of the started area in a dry spell;
  * drought: share of the area at SPI-3 -1 or below;
  * ENSO: a new ONI season or NOAA alert since the previous dekad was out;
  * the Indian Ocean Dipole: a new month of the DMI, a positive or negative
    IOD beginning or ending (the alerts' rule), and NMME's IOD odds for a
    coming Ethiopian season moving by IOD_ODDS_STEP points or more from the
    run before (a run counts as out on the IOD_RUN_DAY of its month, when
    CPC has published it).

Nothing is stored: both sides are worked out from today's data, so a
dekad that was preliminary then and final now is compared at its final
value. Items are ranked worse first, then better, then news.
"""
from __future__ import annotations

import logging
import threading
import warnings
from datetime import date

import numpy as np

from app.services import alerts
from app.services.rainfall import drought, dry_spells, enso_rain, onset, regions
from app.services.rainfall import season_progress as sp

log = logging.getLogger(__name__)

MIN_DEKADS = alerts.MIN_DEKADS  # a tercile move is only listed from the season's 4th dekad (3 before it)
ONSET_STEP = 15  # percentage points of the onset area newly started
SPELL_STEP = 20  # points of the started area going into (or out of) a dry spell
DROUGHT_STEP = 20  # points of the area in drought
MAX_ITEMS = 12
IOD_ODDS_STEP = 15  # points of chance for a positive or negative IOD, run on run
IOD_RUN_DAY = 10  # CPC publishes the NMME run around the 8th-10th
_CAT = {-1: "the driest third", 0: "near normal", 1: "the wettest third"}
_RANK = {"worse": 0, "better": 1, "news": 2}


class ChangesUnavailable(Exception):
    """No comparison for this request."""


def _r(v, nd: int = 0):
    return None if v is None or not np.isfinite(v) else round(float(v), nd) if nd else int(round(float(v)))


def _item(topic: str, direction: str, size: float, title: str, text: str, link: str,
          pcode: str | None = None, area: str | None = None, **extra) -> dict:
    return {"topic": topic, "direction": direction, "size": round(float(size), 1), "title": title, "text": text,
            "link": link, "pcode": pcode, "area": area, **extra}


def _pair(now, before, nd: int = 0) -> dict:
    return {"now": _r(now, nd), "before": _r(before, nd)}


# --------------------------------------------------------------------------
# Rules (numbers in, items out): kept apart from the data so they can be tested


def rain_item(name: str, pcode: str, now_pct: float, before_pct: float, cat_now: int | None, cat_before: int | None,
              through: str, link: str) -> dict | None:
    """Rain so far moving into another tercile."""
    if cat_now is None or cat_before is None or cat_now == cat_before:
        return None
    worse = cat_now < cat_before
    if worse:
        verb = "fell into" if cat_now == -1 else "slipped back to"
    else:
        verb = "climbed into" if cat_now == 1 else "recovered to"
    return _item(
        "rain", "worse" if worse else "better", abs(now_pct - before_pct) + 50 * abs(cat_now - cat_before),
        f"Rain so far {verb} {_CAT[cat_now]} — {name}",
        f"{now_pct:.0f}% of normal by {through}, {'down' if worse else 'up'} from {_CAT[cat_before]} "
        f"({before_pct:.0f}%) a dekad earlier.",
        link, pcode, name, now=round(now_pct), before=round(before_pct),
        kind="rain_tercile", cat_now=cat_now, cat_before=cat_before, through=through,
    )


def onset_item(name: str, pcode: str, now_pct: float, before_pct: float, link: str) -> dict | None:
    """The rains starting over a good part more of the onset area, or over half of it for the first time."""
    d = now_pct - before_pct
    crossed = before_pct < 50 <= now_pct
    if not crossed and d < ONSET_STEP:
        return None
    title = (f"Rains now started over half of {name}'s onset area" if crossed
             else f"Rains started over {d:.0f} points more of {name}'s onset area")
    return _item("onset", "better", d + (25 if crossed else 0), title,
                 f"{now_pct:.0f}% of the area where they usually start, against {before_pct:.0f}% a dekad earlier.",
                 link, pcode, name, now=round(now_pct), before=round(before_pct),
                 kind="onset_half" if crossed else "onset_step")


def spell_item(name: str, pcode: str, now_pct: float, before_pct: float, through: str, link: str) -> dict | None:
    """The started area in a dry spell crossing a third, or moving a lot."""
    edge = alerts.SPELL_SHARE * 100
    d = now_pct - before_pct
    up, down = before_pct < edge <= now_pct, now_pct < edge <= before_pct
    if not (up or down) and abs(d) < SPELL_STEP:
        return None
    worse = d > 0
    if up:
        title = f"A third or more of {name} now in a dry spell"
    elif down:
        title = f"Dry spell easing — {name}"
    else:
        title = f"Dry spell {'spreading' if worse else 'easing'} — {name}"
    return _item("dry_spell", "worse" if worse else "better", abs(d) + (25 if up or down else 0), title,
                 f"{now_pct:.0f}% of the part where the rains have started was in a dry spell as of {through}, "
                 f"against {before_pct:.0f}% a dekad earlier.",
                 link, pcode, name, now=round(now_pct), before=round(before_pct), through=through,
                 kind="spell_up" if up else "spell_down" if down else "spell_more" if worse else "spell_less")


def drought_item(name: str, pcode: str, now_pct: float, before_pct: float, month: str, prev_month: str,
                 link: str) -> dict | None:
    """Half or more of an area entering or leaving drought (SPI-3 ≤ −1), or a big move."""
    d = now_pct - before_pct
    up, down = before_pct < 50 <= now_pct, now_pct < 50 <= before_pct
    if not (up or down) and abs(d) < DROUGHT_STEP:
        return None
    worse = d > 0
    if up:
        title = f"{name} entering drought"
    elif down:
        title = f"{name} coming out of drought"
    else:
        title = f"Drought {'spreading' if worse else 'easing'} — {name}"
    return _item("drought", "worse" if worse else "better", abs(d) + (25 if up or down else 0), title,
                 f"{now_pct:.0f}% of the area at SPI-3 −1 or below in {month}, against {before_pct:.0f}% in {prev_month}.",
                 link, pcode, name, now=round(now_pct), before=round(before_pct), month=month, previous_month=prev_month,
                 kind="drought_enter" if up else "drought_leave" if down else "drought_more" if worse else "drought_less")


def rank(items: list[dict]) -> list[dict]:
    return sorted(items, key=lambda i: (_RANK[i["direction"]], -i["size"], i["area"] or "", i["topic"]))


# --------------------------------------------------------------------------
# From the data


def _tercile(col: np.ndarray, base: np.ndarray, v: float) -> int | None:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        t1, t2 = np.nanpercentile(col[base], [100 / 3, 200 / 3])
    return enso_rain._tercile(v, t1, t2)


def _rain(season: str, yi: int, K: int, year: int) -> tuple[dict, list[dict]]:
    """Rain so far (% of normal, tercile) after K and K−1 dekads, by area."""
    c = sp._cube(season)
    x, base = c["area"], c["base"]
    s0 = sp.season_start(season, year)
    through = sp.dekad_label(s0 + K - 1)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(x[base], axis=0)  # (L, area)
    by, items = {}, []
    for a, meta in enumerate(c["areas"]):
        share = c["wet_share"][a]
        if not np.isfinite(share) or share < regions.MINOR_SEASON_SHARE:
            continue
        row = {}
        for side, k in (("now", K - 1), ("before", K - 2)):
            v, n_ = x[yi, k, a], normal[k, a]
            if k < 0 or not (np.isfinite(v) and np.isfinite(n_) and n_ >= sp.MIN_TO_DATE_MM):
                row[side] = None
                continue
            row[side] = {"pct_of_normal": v / n_ * 100, "category": _tercile(x[:, k, a], base, v)}
        if row["now"] is None:
            continue
        b = row["before"]
        by[meta["pcode"]] = {
            "pct_of_normal": _pair(row["now"]["pct_of_normal"], b and b["pct_of_normal"]),
            "category": {"now": row["now"]["category"], "before": b and b["category"]},
        }
        if b is not None and K >= MIN_DEKADS + 1:
            it = rain_item(meta["name"], meta["pcode"], row["now"]["pct_of_normal"], b["pct_of_normal"],
                           row["now"]["category"], b["category"], through,
                           alerts._region_link("season", season, year, meta["pcode"]))
            if it:
                items.append(it)
    return by, items


def _onset(season: str, yi: int, K: int, year: int) -> tuple[dict, list[dict]]:
    """Share of the onset area started, as the data out after K dekads shows
    it and as the data out one dekad earlier showed it (confirmed starts)."""
    c = onset._cube(season)
    if K < 2:
        return {}, []
    # The data out after K season dekads holds K + 1 (index 0 is the dekad before the season).
    o_now, _ = onset.onset_positions(c["R"][yi], K + 1)
    o_before, _ = onset.onset_positions(c["R"][yi], K)
    el = c["eligible"]

    def started(o):
        m, _ = regions._means(np.where(el, np.isfinite(o).astype(float), np.nan), c["AW"])
        return m * 100

    now, before = started(o_now), started(o_before)
    by, items = {}, []
    for a, meta in enumerate(c["areas"]):
        share, elig = c["wet_share"][a], c["elig_share"][a]
        if not (np.isfinite(share) and share >= regions.MINOR_SEASON_SHARE and np.isfinite(elig)
                and elig >= regions.MINOR_SEASON_SHARE and np.isfinite(now[a]) and np.isfinite(before[a])):
            continue
        by[meta["pcode"]] = _pair(now[a], before[a])
        it = onset_item(meta["name"], meta["pcode"], float(now[a]), float(before[a]),
                        alerts._region_link("onset", season, year, meta["pcode"]))
        if it:
            items.append(it)
    return by, items


def _spells(season: str, yi: int, K: int, year: int) -> tuple[dict, list[dict]]:
    c = dry_spells._cube(season)
    if K < 2:
        return {}, []
    through = sp.dekad_label(sp.season_start(season, year) + K - 1)
    by, items = {}, []
    for a, meta in enumerate(c["areas"]):
        share, mon = c["wet_share"][a], c["monitored_share"][a]
        if not (np.isfinite(share) and share >= regions.MINOR_SEASON_SHARE and np.isfinite(mon)
                and mon >= regions.MINOR_SEASON_SHARE):
            continue
        st = c["started_share"][yi, K - 1, a]
        now, before = c["now_share"][yi, K - 1, a] * 100, c["now_share"][yi, K - 2, a] * 100
        if not (np.isfinite(st) and st >= alerts.SPELL_MIN_STARTED and np.isfinite(now) and np.isfinite(before)):
            continue
        by[meta["pcode"]] = _pair(now, before)
        it = spell_item(meta["name"], meta["pcode"], float(now), float(before), through,
                        alerts._region_link("dry-spells", season, year, meta["pcode"]))
        if it:
            items.append(it)
    return by, items


def _drought(areas: list[dict]) -> tuple[dict, dict, list[dict]]:
    """Share of each area in drought (SPI-3 ≤ −1): latest month and the one before."""
    dd, z3 = drought.spi(3)
    if z3.shape[0] < 2:
        return {}, {}, []
    reg = regions._regions()
    W = np.concatenate([dd["w"][None], reg["W"]], axis=0)

    def pct(z):
        m, _ = regions._means(np.where(np.isfinite(z), (z <= -1).astype(float), np.nan), W)
        return m * 100

    now, before = pct(z3[-1]), pct(z3[-2])
    month, prev = (drought.month_str(int(m)) for m in (dd["months"][-1], dd["months"][-2]))
    label = {"month": month, "previous_month": prev,
             "month_label": _month_label(month), "previous_label": _month_label(prev)}
    by, items = {}, []
    for a, meta in enumerate(areas):
        if not (np.isfinite(now[a]) and np.isfinite(before[a])):
            continue
        by[meta["pcode"]] = _pair(now[a], before[a])
        link = "/dashboard/drought" if a == 0 else f"/dashboard/regions?layer=drought&region={meta['pcode']}"
        it = drought_item(meta["name"], meta["pcode"], float(now[a]), float(before[a]),
                          label["month_label"], label["previous_label"], link)
        if it:
            items.append(it)
    return label, by, items


def _month_label(ym: str) -> str:
    y, m = (int(x) for x in ym.split("-"))
    return f"{alerts._MONTH_ABBR[m - 1]} {y}"


def _short_month(ym: str) -> str:
    return alerts._MONTH_ABBR[int(ym.split("-")[1]) - 1]


def _last_two(oni: dict[str, float]) -> tuple[tuple[str, float] | None, tuple[str, float] | None]:
    keys = sorted(oni)
    now = (keys[-1], oni[keys[-1]]) if keys else None
    before = (keys[-2], oni[keys[-2]]) if len(keys) > 1 else None
    return now, before


def enso_part(ev: dict, since: date) -> tuple[dict, list[dict]]:
    """The ENSO stage and ONI, the NOAA status, and news out since `since`."""
    oni = alerts._oni_lookup(ev)
    now, before = _last_two(oni)
    stage = ev.get("stage") or {}
    a = ev.get("alert") or {}
    out = {
        "stage": stage.get("stage"),
        "stage_label": stage.get("stage_label"),
        "phase": stage.get("phase"),
        "strength": stage.get("strength"),
        "oni": {"season": alerts._season_code(now[0]), "value": round(now[1], 2)} if now else None,
        "oni_before": {"season": alerts._season_code(before[0]), "value": round(before[1], 2)} if before else None,
        "oni_new": bool(now and alerts._season_known(now[0]) >= since),
        "noaa_status": a.get("status"),
        "noaa_issued": a.get("issued"),
        "noaa_new": False,
    }
    items = []
    link = "/dashboard/enso-outlook"
    if out["oni_new"] and before:
        d = now[1] - before[1]
        trend = "up" if d >= 0.05 else "down" if d <= -0.05 else "unchanged"
        text = (f"ONI {alerts._signed(now[1])} °C in {out['oni']['season']}, "
                f"{trend + ' from' if trend != 'unchanged' else 'about the same as'} {alerts._signed(before[1])} °C in "
                f"{out['oni_before']['season']}.")
        if out["stage_label"]:
            text += f" Stage: {out['stage_label']}."
        items.append(_item("enso", "news", abs(d), f"New ONI season: {out['oni']['season']}", text, link,
                           now=round(now[1], 2), before=round(before[1], 2), kind="oni",
                           season=out["oni"]["season"], previous_season=out["oni_before"]["season"],
                           stage_label=out["stage_label"]))
    try:
        issued = date.fromisoformat(a["issued"]) if a.get("issued") else None
    except ValueError:
        issued = None
    if a.get("status") and issued and issued >= since:
        out["noaa_new"] = True
        items.append(_item("noaa", "news", 0, f"NOAA: {a['status']}",
                           f"NOAA's ENSO alert status, issued {issued.day} {alerts._MONTH_ABBR[issued.month - 1]} {issued.year}.",
                           a.get("url") or "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/enso_advisory/ensodisc.shtml",
                           kind="noaa", status=a["status"], issued=a["issued"]))
    return out, items


def _iod_phase(v: float) -> str:
    t = alerts.IOD_THRESHOLD
    return "positive" if v >= t else "negative" if v <= -t else "neutral"


def _season_dmi(run: str, dmi: list[float | None], season: str, year: int) -> tuple[float, float] | None:
    """A run's mean DMI over an Ethiopian season and its mean lead, if at
    least 3 of the season's months (all, if fewer) are in its range, as in
    the live outlook."""
    from app.services.ocean.enso_events import SEASONS

    ry, rm = (int(x) for x in run.split("-"))
    r0 = ry * 12 + rm - 1
    f = {r0 + k: v for k, v in enumerate(dmi) if v is not None}
    wanted = [year * 12 + m - 1 for m in SEASONS[season]["months"]]
    have = [m for m in wanted if m in f]
    if len(have) < min(3, len(wanted)) or wanted[0] < r0:
        return None
    return float(np.mean([f[m] for m in have])), float(np.mean([m - r0 for m in have]))


def iod_odds_items(nm: dict, prev_run: str | None, prev_dmi: list[float | None] | None, since: date) -> list[dict]:
    """NMME's chance of a positive or negative IOD for a coming Ethiopian
    season moving by IOD_ODDS_STEP points or more since the run before, once
    the new run is out (its IOD_RUN_DAY) on or after `since`."""
    from app.services.ocean import nmme_outlook as no

    run = nm.get("run")
    if not run or not prev_run or not prev_dmi:
        return []
    y, m = (int(x) for x in run.split("-"))
    if date(y, m, IOD_RUN_DAY) < since:
        return []
    items = []
    for e in nm.get("ethiopia_seasons") or []:
        now = e.get("iod_probs")
        old = _season_dmi(prev_run, prev_dmi, e["season"], e["year"])
        if not now or old is None:
            continue
        before = no.iod_category_probs(old[0], no._iod_error_sd(old[1], prev_run, old[0]))
        moves = {k: now[k] - before[k] for k in ("positive", "negative")}
        k = max(moves, key=lambda c: abs(moves[c]))
        if abs(moves[k]) < IOD_ODDS_STEP:
            continue
        name = f"{e['label']} {e['year']}"
        up = moves[k] > 0
        others = ", ".join(f"{c} {now[c]}%" for c in ("positive", "neutral", "negative") if c != k)
        items.append(_item(
            "iod", "news", abs(moves[k]),
            f"NMME: chance of a {k} IOD for {name} {'up' if up else 'down'} to {now[k]}%",
            f"From {before[k]}% in the {_month_label(prev_run)} run; now {others}. NMME-mean DMI "
            f"{alerts._dmi(e['dmi'])} °C, against {alerts._dmi(old[0])} °C a run earlier.",
            "/dashboard/enso-outlook#outlook-iod",
            kind="iod_odds", phase=k, season=e["season"], season_name=name, now=now[k], before=before[k],
            run=run, previous_run=prev_run, dmi=e["dmi"], dmi_before=round(old[0], 2),
        ))
    return items


def iod_part(months: list[str], dmi: list[float | None], since: date, nm: dict | None = None,
             prev_run: str | None = None, prev_dmi: list[float | None] | None = None) -> tuple[dict, list[dict]]:
    """The latest monthly DMI and the month before, the IOD event under way,
    and news out since `since`: a new DMI month, an IOD beginning or ending,
    NMME's IOD odds moving."""
    vals = [(mo, v) for mo, v in zip(months, dmi) if v is not None]
    if not vals:
        raise ValueError("no DMI months")
    (m_now, v_now) = vals[-1]
    before = vals[-2] if len(vals) > 1 else None
    eps = alerts.iod_episodes(months, dmi)
    ongoing = next((e for e in reversed(eps) if e["ongoing"]), None)
    out = {
        "dmi": {"month": m_now, "value": round(v_now, 2)},
        "dmi_before": {"month": before[0], "value": round(before[1], 2)} if before else None,
        "dmi_new": alerts._month_known(m_now) >= since,
        "phase": _iod_phase(v_now),
        "event": None if ongoing is None else {
            "phase": ongoing["phase"].lower(), "start": ongoing["start"], "months": ongoing["months"],
            "peak": ongoing["peak"], "peak_month": ongoing["peak_month"],
        },
        "threshold": alerts.IOD_THRESHOLD,
    }
    link = "/dashboard/enso-outlook#outlook-iod"
    items = []
    if out["dmi_new"] and before:
        d = v_now - before[1]
        trend = "up" if d >= 0.05 else "down" if d <= -0.05 else "unchanged"
        text = (f"DMI {alerts._dmi(v_now)} °C in {_month_label(m_now)}, "
                f"{trend + ' from' if trend != 'unchanged' else 'about the same as'} {alerts._dmi(before[1])} °C in "
                f"{_month_label(before[0])}.")
        if ongoing:
            text += f" A {ongoing['phase'].lower()} IOD has been under way since {_month_label(ongoing['start'])}."
        items.append(_item("iod", "news", abs(d), f"New DMI month: {_month_label(m_now)}", text, link,
                           kind="dmi", month=m_now, previous_month=before[0], now=round(v_now, 2),
                           before=round(before[1], 2), event=out["event"]))
    for e in eps:
        y, mo = alerts._add_months(e["start"], 1)
        confirm = f"{y}-{mo:02d}"
        if alerts._month_known(confirm) >= since:
            word = e["phase"].lower()
            items.append(_item(
                "iod", "news", 1.0, f"{e['phase']} IOD has begun",
                f"The DMI has been {'at or above +' if word == 'positive' else 'at or below −'}{alerts.IOD_THRESHOLD:g} °C "
                f"for two months running, from {_month_label(e['start'])}.",
                link, kind="iod_start", phase=word, month=e["start"]))
        if e["after"] and alerts._month_known(e["after"]["month"]) >= since:
            word = e["phase"].lower()
            items.append(_item(
                "iod", "news", 1.0, f"{e['phase']} IOD has ended",
                f"The DMI fell back inside ±{alerts.IOD_THRESHOLD:g} °C in {_month_label(e['after']['month'])} "
                f"({alerts._dmi(e['after']['dmi'])} °C) after {e['months']} months, peaking at {alerts._dmi(e['peak'])} °C "
                f"in {_month_label(e['peak_month'])}.",
                link, kind="iod_end", phase=word, month=e["after"]["month"], peak=e["peak"], peak_month=e["peak_month"]))
    if nm:
        items += iod_odds_items(nm, prev_run, prev_dmi, since)
    return out, items


def _previous_run(nm: dict | None) -> tuple[str | None, list | None]:
    """The NMME run before the current one, from the archive."""
    from app.services.ocean import nmme_record

    if not nm or not nm.get("run"):
        return None, None
    y, m = (int(x) for x in nm["run"].split("-"))
    prev = f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"
    v = nmme_record.archive().get(prev)
    return (prev, v["dmi"]) if v else (None, None)


_lock = threading.Lock()
_cache: dict = {}


def changes(limit: int = MAX_ITEMS) -> dict:
    """Ethiopia's numbers now and a dekad earlier, and the ranked list of
    what moved, for Ethiopia and every region."""
    from app.services.ocean import nmme_outlook

    key = (*alerts.data_key(), (nmme_outlook.load_outlook() or {}).get("run"))
    with _lock:
        v = _cache.get("value") if _cache.get("key") == key else None
    if v is None:
        v = _build()
        with _lock:
            _cache.clear()
            _cache.update(key=key, value=v)
    out = {k: x for k, x in v.items() if k != "all_items"}
    return {**out, "items": v["all_items"][:limit], "more": max(len(v["all_items"]) - limit, 0)}


def _build() -> dict:
    from app.services.ocean import enso_events

    try:
        d = sp._data()
    except Exception as exc:
        raise ChangesUnavailable(f"No dekad rainfall: {exc}") from exc
    last = int(d["dek"][-1])
    season, year = sp.current()
    _, _, _, yi, K = sp._resolve(season, year)
    s0 = sp.season_start(season, year)
    in_season = s0 + K - 1 == last  # in January the Bega has ended and the latest dekad is in no season
    since = sp.dekad_start(last)  # the previous dekad was out from here
    pf = d["prelim_from"]
    c = sp._cube(season)
    areas = [{"pcode": a["pcode"], "name": a["name"]} for a in c["areas"]]

    problems: list[str] = []
    parts = {"rain": ({}, []), "onset": ({}, []), "dry_spells": ({}, [])}
    if in_season and K >= 2:
        for name, fn in (("rain", _rain), ("onset", _onset), ("dry_spells", _spells)):
            try:
                parts[name] = fn(season, yi, K, year)
            except Exception as exc:
                log.warning("Changes: %s failed: %s", name, exc)
                problems.append(name)
    try:
        dlabel, dby, ditems = _drought(areas)
    except Exception as exc:
        log.warning("Changes: drought failed: %s", exc)
        problems.append("drought")
        dlabel, dby, ditems = {}, {}, []
    try:
        enso, eitems = enso_part(enso_events.load_events() or {}, since)
    except Exception as exc:
        log.warning("Changes: ENSO failed: %s", exc)
        problems.append("enso")
        enso, eitems = None, []
    try:
        from app.services.ocean import nmme_outlook, updater

        mo = (updater.load_indices() or {})["monthly"]
        nm = nmme_outlook.load_outlook()
        prev_run, prev_dmi = _previous_run(nm)
        iod, iitems = iod_part(mo["months"], mo["anom"]["dmi"], since, nm, prev_run, prev_dmi)
    except Exception as exc:
        log.warning("Changes: IOD failed: %s", exc)
        problems.append("iod")
        iod, iitems = None, []

    def area_row(pcode: str) -> dict:
        return {
            "rain": parts["rain"][0].get(pcode),
            "onset_started_pct": parts["onset"][0].get(pcode),
            "dry_spell_pct": parts["dry_spells"][0].get(pcode),
            "drought_pct": dby.get(pcode),
        }

    dek = f"{sp.dekad_label(last, year=False)} vs {sp.dekad_label(last - 1, year=False)}"
    for it in parts["rain"][1] + parts["onset"][1] + parts["dry_spells"][1]:
        it["period"] = dek
    for it in ditems:
        it["period"] = f"{_short_month(dlabel['month'])} vs {_short_month(dlabel['previous_month'])}"
    for it in eitems + iitems:
        it["period"] = "New"
    items = rank(parts["rain"][1] + parts["onset"][1] + parts["dry_spells"][1] + ditems + eitems + iitems)
    return {
        "season": season,
        "season_label": sp.SEASON_LABELS[season],
        "year": year,
        "in_season": in_season,
        "dekad": sp.dekad_str(last),
        "dekad_label": sp.dekad_label(last),
        "previous_dekad": sp.dekad_str(last - 1),
        "previous_label": sp.dekad_label(last - 1),
        "preliminary": pf is not None and last >= pf,
        "season_dekads": K if in_season else None,
        "drought": dlabel,
        "enso": enso,
        "iod": iod,
        "ethiopia": area_row("ET"),
        "regions": [{**a, **area_row(a["pcode"])} for a in areas[1:]],
        "all_items": items,
        "problems": problems,
        "rules": {
            "onset_step": ONSET_STEP, "spell_step": SPELL_STEP, "drought_step": DROUGHT_STEP,
            "spell_share_pct": round(alerts.SPELL_SHARE * 100), "min_dekads": MIN_DEKADS + 1,
            "iod_odds_step": IOD_ODDS_STEP,
        },
    }


def prewarm() -> None:
    """Build once so the first reader does not wait. Never raises."""
    try:
        changes()
    except Exception as exc:  # pragma: no cover - logged, computed on demand
        log.warning("Changes prewarm failed: %s", exc)
