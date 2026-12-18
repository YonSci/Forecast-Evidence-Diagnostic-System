"""Sector advisories: what the decision record means for one sector in
Ethiopia or a region, written for the agencies that act on it.

Four sectors: agriculture and extension, livestock and pastoral, water
supply, and health and WASH. Each advisory says what the signals met mean
for the sector, where (for Ethiopia, the regions ranked by the sector's
exposure, as numbers or shares), who and what is exposed, the likely
consequences, the actions to consider with their leads and last useful
dates, when to escalate or stand down, what to watch, opportunities, and
how far to trust it. Built from app.services.decision: the same signals,
actions, exposure and review dates, read through each sector's lens.
"""
from __future__ import annotations

from datetime import date

from app.services import decision as dec
from app.services import exposure as expo

STATUS = {
    "action": "Action advised",
    "watch": "Watch",
    "opportunity": "Opportunity",
    "none": "No sector signal",
}

# What a met signal means for each sector. Keys are signal keys; "next_dry"
# and "next_wet" stand for the next seasons' signals.
SECTORS = (
    {
        "key": "agriculture",
        "title": "Agriculture and extension",
        "audience": "Agriculture bureaus and extension services",
        "supports": "Where to deploy extension staff, target input support, prepare supplementary irrigation, or strengthen "
                    "drainage and storage.",
        "actions": ("crop_monitoring", "inputs", "harvest_water"),
        "unit": "cropland",
        "meaning": {
            "prev_dry": "The last main season ended dry: household seed and food stocks may be low going into the next planting.",
            "season_dry": "Rain so far is in the driest third: rain-fed crops at a sensitive stage may be under moisture stress.",
            "onset_late": "The rains started late in part of the area: a shorter growing period. Advise on planting dates and "
                          "early-maturing varieties, and find out where seed is needed for late planting or replanting.",
            "dry_spells": "More dry spells than usual: crops under moisture stress, most harmful at flowering and grain filling; "
                          "check for wilting, and for fields to replant where seedlings failed.",
            "spi3": "Three months of below-normal rain: soil moisture is likely low.",
            "end_dry": "The season is likely to end below normal: yields may fall short where crops are still in the field.",
            "next_dry": "The odds for the next season favour below normal: plan seed and input support early.",
            "wet_now": "Wetter than usual: watch for waterlogging, crop disease and losses at harvest and in storage.",
            "end_wet": "The season is likely to end above normal: good prospects for late crops where drainage allows; protect harvests.",
            "next_wet": "The odds for the next season favour above normal: prepare drainage and storage, and inputs for good conditions.",
        },
        "watch": (
            "Rainfall in the coming dekads against normal (Season so far tab)",
            "Crop condition and pest reports from woreda agriculture offices",
            "Planting and replanting where the rains started late",
            "Grain prices in local markets",
        ),
        "caveats": (
            "A rainfall deficit alone does not establish crop failure: crop stage, soils and the rain still to come decide the outcome.",
            "A seasonal rainfall category suits preparedness and broad strategy, not the choice of a sowing day: that needs "
            "weather, soil, crop and local agronomic information.",
            "Pest and disease advisories need surveillance of the organism, not rainfall alone.",
        ),
        "missing": ("Crop calendar and crop stage by zone", "Crop-condition and pest surveillance reports", "Irrigated area"),
    },
    {
        "key": "livestock",
        "title": "Livestock and pastoral",
        "audience": "Livestock and pastoral development agencies",
        "supports": "Fodder procurement, water-point maintenance, veterinary preparedness, and support to pastoral livelihoods.",
        "actions": ("water_points", "contingency", "harvest_water"),
        "unit": "people",
        "meaning": {
            "prev_dry": "The last season ended dry: pasture and water may not have recovered.",
            "season_dry": "Rain so far is in the driest third: pasture regrowth and surface water may fall short.",
            "onset_late": "The rains started late in part of the area: pasture and water recover later, and the dry period lasts "
                          "longer than herders planned for.",
            "dry_spells": "More dry spells than usual: pasture regrowth stalls and ponds refill less between rains.",
            "spi3": "Three months of below-normal rain: grazing and water may run short within weeks.",
            "spi12": "A year-long deficit: water sources and browse are likely depleted; herd movement and distress sales may rise.",
            "end_dry": "The season is likely to end below normal: dry-season grazing may run short earlier than usual.",
            "next_dry": "The odds for the next season favour below normal: plan fodder and water before the dry period.",
            "wet_now": "Wetter than usual: pasture and water recover; watch for vector-borne animal disease after heavy rain "
                       "(such as Rift Valley fever) and flooding near rivers.",
            "end_wet": "The season is likely to end above normal: an opportunity to conserve fodder and store water.",
            "next_wet": "The odds for the next season favour above normal: plan fodder conservation and animal-health watch.",
        },
        "watch": (
            "Pasture and browse condition, and herd movements, from pastoral offices",
            "Water-point functionality and queues",
            "Livestock body condition and market prices (terms of trade)",
            "Animal-disease surveillance reports",
        ),
        "caveats": (
            "Livestock numbers are not loaded: exposure here counts people, not herds, and misses mobile herds.",
            "Pasture depends on rain at the right time and place; area averages hide local failures.",
        ),
        "missing": ("Livestock numbers and pastoral livelihood zones", "Pasture and water-point status", "Livestock prices"),
    },
    {
        "key": "water",
        "title": "Water supply",
        "audience": "Water bureaus, utilities and water-scheme operators",
        "supports": "Maintenance priorities, alternative supplies, allocation scenarios and drought contingency planning.",
        "actions": ("water_points", "harvest_water"),
        "unit": "people",
        "meaning": {
            "prev_dry": "The last season ended dry: ponds, birkas and storage may not have refilled.",
            "season_dry": "Rain so far is in the driest third: less recharge of ponds and shallow wells; demand may concentrate on fewer points.",
            "onset_late": "The rains started late in part of the area: ponds, birkas and shallow wells refill later, and demand on "
                          "the water points still working stays high for longer.",
            "dry_spells": "More dry spells than usual: less recharge between rains; surface sources may drop again mid-season.",
            "spi3": "Three months of below-normal rain: surface and shallow sources may run low.",
            "spi12": "A year-long deficit: groundwater-fed and storage sources may be stressed; plan alternative supply.",
            "end_dry": "The season is likely to end below normal: sources may be low going into the dry period.",
            "next_dry": "The odds for the next season favour below normal: plan repairs and alternative supply early.",
            "wet_now": "Wetter than usual: harvest and store water; flooding can damage intakes and contaminate sources.",
            "end_wet": "The season is likely to end above normal: an opportunity to fill storage.",
            "next_wet": "The odds for the next season favour above normal: protect intakes and plan storage.",
        },
        "watch": (
            "Water-point functionality and yields",
            "Water prices and walking distances",
            "Water trucking requests",
            "Water quality after heavy rain",
        ),
        "caveats": (
            "Rainfall indices do not measure river flow, reservoir storage or groundwater: they indicate likely pressure, not supply.",
            "Above-normal seasonal rain is not a flood probability.",
        ),
        "missing": ("Water points and schemes, with functionality", "River flow, reservoir and groundwater levels", "Water demand"),
    },
    {
        "key": "health",
        "title": "Health and WASH",
        "audience": "Health bureaus, the Ethiopian Public Health Institute and WASH partners",
        "supports": "Surveillance intensity, staffing, supplies, water treatment and protection of essential services.",
        "actions": ("health", "water_points", "drainage"),
        "unit": "people",
        "meaning": {
            "season_dry": "Rain so far is in the driest third: less safe water; higher risk of water-borne disease and poor hygiene.",
            "onset_late": "The rains started late in part of the area: water scarcity lasts longer, and with it the risk of "
                          "water-borne disease; a shorter growing period can weaken food access later.",
            "spi3": "Three months of below-normal rain: water scarcity raises the risk of acute watery diarrhoea and cholera; "
                    "malnutrition risk rises where food access falls.",
            "spi12": "A year-long deficit: nutrition and water-borne disease risks persist.",
            "end_dry": "The season is likely to end below normal: water and nutrition pressure may continue into the dry period.",
            "wet_now": "Wetter than usual: contamination of water sources, more mosquito breeding (malaria) and possible cholera after floods.",
            "end_wet": "The season is likely to end above normal: malaria and water-borne disease risks stay elevated.",
            "next_wet": "The odds for the next season favour above normal: plan malaria and WASH preparedness.",
            "next_dry": "The odds for the next season favour below normal: plan safe-water and nutrition surveillance.",
        },
        "watch": (
            "Weekly surveillance of acute watery diarrhoea, cholera, malaria and measles",
            "Nutrition screening (MUAC) and admissions",
            "Water treatment supplies and chlorination at water points",
            "Health-facility water supply and access",
        ),
        "caveats": (
            "Climate is one input alongside surveillance, not a forecast of cases.",
            "Heat stress is not assessed here: no temperature data are used.",
        ),
        "missing": ("Disease surveillance data", "Health facilities and their water supply", "Nutrition data"),
    },
)
SECTOR_KEYS = tuple(s["key"] for s in SECTORS)


class AdvisoryUnavailable(Exception):
    """No advisory for this request."""


def _meaning_key(sig_key: str) -> str:
    return "next_dry" if sig_key.startswith("next_dry_") else "next_wet" if sig_key.startswith("next_wet_") else sig_key


def _status(sector: dict, signals: list[dict], actions: list[dict]) -> str:
    acts = {a["key"]: a for a in actions}
    if any(acts[k]["met"] and not acts[k]["opportunity"] for k in sector["actions"] if k in acts):
        return "action"
    if any(x["met"] and _meaning_key(x["key"]) in sector["meaning"] for x in signals):
        return "watch"
    return "none"


def _exposure_value(sector: dict, row: dict | None) -> tuple[float | None, float | None]:
    if not row:
        return None, None
    if sector["unit"] == "cropland":
        return row["cropland_km2"], row["cropland_pct"]
    return row["people"], row["people_pct"]


def _where(sector: dict, built: dict, today: date) -> list[dict]:
    """Every region's sector status and exposure where it is dry now."""
    masks = built.get("masks")
    rows = []
    for r in dec._priorities(built["areas"], masks):
        a = built["areas"][r["pcode"]]
        sig = {x["key"]: x for x in a["signals"]}
        acts = dec._actions(a["bulletin"], sig, a["level"], today)
        st = _status(sector, a["signals"], acts)
        met = [x for x in a["signals"] if x["met"] and _meaning_key(x["key"]) in sector["meaning"]
               and x["group"] in ("observed", "current")]
        ex = None
        if masks:
            ex = next((x for x in expo.area(r["pcode"], masks)["rows"] if x["key"] == "dry_now"), None)
        value, pct = _exposure_value(sector, ex)
        rows.append({
            "pcode": r["pcode"], "name": r["name"], "small": r["small"], "status": st, "status_label": STATUS[st],
            "level": r["level"], "level_label": r["level_label"],
            "signals": [x["short"] for x in met],
            "actions": [x["title"] for x in acts if x["met"] and x["key"] in sector["actions"] and not x["opportunity"]],
            "value": value, "pct": pct,
        })
    order = {"action": 0, "watch": 1, "opportunity": 2, "none": 3}
    rows.sort(key=lambda x: (order[x["status"]], -(x["value"] or 0)))
    return rows


def _regions_met(sector: dict, built: dict) -> dict[str, list[str]]:
    """For each of the sector's observed signals, the regions where it is met, in priority order."""
    out: dict[str, list[str]] = {}
    for r in dec._priorities(built["areas"]):
        for x in built["areas"][r["pcode"]]["signals"]:
            if x["met"] and x["group"] in ("observed", "current") and x["key"] in sector["meaning"]:
                out.setdefault(x["key"], []).append(r["name"])
    return out


def _meaning(sector: dict, signals: list[dict], by_region: dict[str, list[str]] | None, n_regions: int) -> list[dict]:
    """What each met signal means for the sector. For Ethiopia, each also
    names the regions where it is met, and a signal met in some regions but
    not over Ethiopia as a whole is listed as regional."""
    out = []
    for x in signals:
        k = _meaning_key(x["key"])
        if k not in sector["meaning"]:
            continue
        where = (by_region or {}).get(x["key"], [])
        if not x["met"] and not where:
            continue
        out.append({
            "key": x["key"], "label": x["label"], "kind": x["kind"], "group": x["group"],
            "value": x["value"] if x["met"] else f"met in {len(where)} of {n_regions} regions",
            "source_label": x["source_label"], "text": sector["meaning"][k],
            "regions": where, "regional": not x["met"],
        })
    return out


def _headline(name: str, sector: dict, status: str, meaning: list[dict]) -> str:
    if status == "none":
        return f"{sector['title']}, {name}: no rainfall signal for the sector at this assessment"
    # Lead with what is seen now or expected this season, dry before wet, nationwide before
    # regional; the next seasons last.
    now = sorted((m for m in meaning if m["group"] != "next"), key=lambda m: m.get("regional", False))
    first = next((m for m in now if m["kind"] == "dry"), None) or (now[0] if now else meaning[0] if meaning else None)
    tail = f" — {first['label']}" + (" in some regions" if first.get("regional") else "") if first else ""
    return f"{sector['title']}, {name}: {STATUS[status].lower()}{tail}"


def advisory(pcode: str = "ET", today: date | None = None, stale_ok: bool = False) -> dict:
    """Every sector's advisory for Ethiopia ('ET') or a region. With stale_ok
    (the API), built from the last decision record while a newer one is built."""
    today = today or date.today()
    served = dec._entry(today, stale_ok)
    rec = dec.decision(pcode, today, served=served)
    built = served[0]["value"]
    asm = rec["assessment"]
    ex = rec["exposure"]
    ex_rows = {r["key"]: r for r in ex.get("rows", [])}
    acts = {a["key"]: a for a in rec["actions"]}
    conf = {c["what"]: c for c in rec["confidence"]}
    n_regions = sum(1 for k in built["areas"] if k != "ET")
    out = []
    for s in SECTORS:
        by_region = _regions_met(s, built) if pcode == "ET" else None
        meaning = _meaning(s, rec["signals"], by_region, n_regions)
        status = _status(s, rec["signals"], rec["actions"])
        if status == "none" and any(m["regional"] and m["kind"] == "dry" for m in meaning):
            status = "watch"  # a dry signal met in some regions
        actions = [acts[k] for k in s["actions"] if k in acts]
        regions_met = {k: acts[k].get("regions_met") or [] for k in s["actions"] if k in acts}
        if pcode == "ET" and status != "action" and any(regions_met[k] for k in s["actions"]
                                                         if k in acts and not acts[k]["opportunity"]):
            status = "action"  # met in some regions
        if status == "watch" and not any(m["kind"] == "dry" and m["group"] != "next" for m in meaning) and any(
                acts[k]["met"] for k in s["actions"] if k in acts and acts[k]["opportunity"]):
            status = "opportunity"  # only wet signals now, and the opportunity is open
        unit = "km² of cropland" if s["unit"] == "cropland" else "people"
        exposure_rows = []
        for key in ("dry_now", "season_dry", "spi3", "spi12", "onset_late", "dry_spell", "season_wet"):
            r = ex_rows.get(key)
            if r:
                v, p = _exposure_value(s, r)
                exposure_rows.append({"key": key, "label": r["label"], "kind": r["kind"], "value": v, "pct": p})
        out.append({
            "key": s["key"], "title": s["title"], "audience": s["audience"], "supports": s["supports"],
            "status": status, "status_label": STATUS[status],
            "headline": _headline(rec["name"], s, status, meaning),
            "meaning": meaning,
            "unit": s["unit"], "unit_label": unit,
            "exposure": {
                "rows": exposure_rows,
                "total": (ex.get("cropland_km2") if s["unit"] == "cropland" else ex.get("population")),
                "source": next((x for x in ex.get("sources", []) if ("WorldCover" in x) == (s["unit"] == "cropland")), None),
                "year": 2021 if s["unit"] == "cropland" else ex.get("population_year"),
                "note": ex.get("caveat"),
                "available": ex["status"] == "partial",
            },
            "where": _where(s, built, today) if pcode == "ET" else [],
            "consequences": [{"key": a["key"], "title": a["title"], "text": a["consequence"], "window": a["impact_window"]}
                             for a in actions if a["met"] or a.get("regions_met")],
            "actions": [{**a, "regions_met": a.get("regions_met", [])} for a in actions if not a["opportunity"]],
            "opportunities": [{"title": a["title"], "met": a["met"] or bool(a.get("regions_met")), "because": a["because"],
                               "condition": a["stand_down"]} for a in actions if a["opportunity"]],
            "watch": list(s["watch"]),
            "caveats": list(s["caveats"]) + [
                "Low confidence does not mean low risk, and missing data does not mean zero exposure.",
                "People living where a condition holds are not all affected.",
            ],
            "missing": list(s["missing"]),
            "confidence": [conf[w] for w in ("Rain so far", "Drought index", "How this season may end", "People and assets exposed")
                           if w in conf],
        })
    return {
        "pcode": rec["pcode"], "name": rec["name"], "small": rec["small"],
        "assessment": asm,
        "level": rec["level"],
        "validity": rec["policy"]["validity"],
        "outlook_message": rec["outlooks"][0]["message"] if rec["outlooks"] else None,
        "sectors": out,
        "regions": rec["regions"],
        "resolution_note": rec["resolution_note"],
        "sources": rec["policy"]["sources"] + (ex.get("sources") or []),
        "freshness": rec["freshness"],
    }
