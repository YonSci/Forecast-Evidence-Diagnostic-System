"""CSV downloads of the dashboard's main tables: GET /api/downloads lists
them, GET /api/downloads/<name>.csv serves one.

Each is built from the very endpoint the page reads (same caches, same
validation), so a file holds what the page showed at that moment. See
app/services/csvout.py for the file layout.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response

from app.routers import alerts as alert_routes
from app.routers import rainfall as rain_routes
from app.routers.rainfall import Season
from app.services import csvout
from app.services.alerts import SITE_URL
from app.services.ocean import nmme_record, updater

router = APIRouter(prefix="/api/downloads", tags=["downloads (CSV)"])

DATASETS = [
    {
        "name": "ocean-indices",
        "title": "ENSO and IOD indices, monthly",
        "description": "Niño 1+2, 3, 3.4, 4, IOD West, IOD East and the DMI every month since 1982, as anomalies "
                       "against 1991–2020 and as SST, plus this month's provisional OISST value.",
        "page": "/dashboard/drivers",
        "params": {},
    },
    {
        "name": "spi",
        "title": "Drought index (SPI) for Ethiopia, monthly",
        "description": "Every month since 1981: the area-mean SPI and the share of Ethiopia's rainy-season area in "
                       "each SPI class, with the ENSO phase.",
        "page": "/dashboard/drought",
        "params": {"scale": "SPI timescale in months: 1, 3, 4, 6 or 12 (default 3)"},
    },
    {
        "name": "regions",
        "title": "Regions: drought now, ENSO record and outlook",
        "description": "Each region: SPI-3 and SPI-12 now, the season's normal rainfall, how it fared in past El Niño, "
                       "neutral and La Niña seasons, the outlook for the next one and its past skill, and the latest "
                       "season's onset and dry spells.",
        "page": "/dashboard/regions",
        "params": {"season": "belg, kiremt (default) or ond"},
    },
    {
        "name": "season-so-far",
        "title": "Season so far, dekad by dekad",
        "description": "Running rainfall totals for the season, dekad by dekad, for Ethiopia, a region or a point: "
                       "this year, the 1991–2020 normal, the near-normal band, the record low and high, and the "
                       "closest past seasons.",
        "page": "/dashboard/season",
        "params": {
            "season": "belg, kiremt or ond (default: the season holding the latest dekad)",
            "year": "default: the latest",
            "region": "region pcode, or ET for Ethiopia (default)",
            "lat, lon": "a point instead of a region",
        },
    },
    {
        "name": "season-regions",
        "title": "Season so far by region",
        "description": "Each region and Ethiopia at the latest dekad: rain so far, the normal to date, % of normal, "
                       "tercile and rank, and the projected season.",
        "page": "/dashboard/season",
        "params": {"season": "as for season-so-far", "year": "as for season-so-far"},
    },
    {
        "name": "onset-dekads",
        "title": "Season onset, dekad by dekad",
        "description": "For Ethiopia or a region: the share of the onset area where the rains had started by each dekad, "
                       "this year against 1991–2020 and the earliest and latest since 1981. For a point: each dekad's rain "
                       "against normal, with the onset, false starts and dry dekads marked.",
        "page": "/dashboard/onset",
        "params": {
            "season": "belg, kiremt or ond (default: the season holding the latest dekad)",
            "year": "default: the latest",
            "region": "region pcode, or ET for Ethiopia (default)",
            "lat, lon": "a point instead of a region",
        },
    },
    {
        "name": "onset-years",
        "title": "Season onset in every year",
        "description": "Every season since 1981 for Ethiopia, a region or a point: when the rains started (for an area, "
                       "the dekad by which half of it had started), against the usual date, with the ENSO phase.",
        "page": "/dashboard/onset",
        "params": {"season": "as for onset-dekads", "year": "the season whose usual date is used (as for onset-dekads)",
                    "region": "as for onset-dekads", "lat, lon": "as for onset-dekads"},
    },
    {
        "name": "onset-regions",
        "title": "Season onset by region",
        "description": "Ethiopia and each region: the share of the onset area where the rains came early, on time or late, "
                       "have not come yet or never came, and the dekad by which half of it had started against the usual one.",
        "page": "/dashboard/onset",
        "params": {"season": "as for onset-dekads", "year": "as for onset-dekads"},
    },
    {
        "name": "dry-spells-dekads",
        "title": "Dry spells, dekad by dekad",
        "description": "For Ethiopia or a region: the share of the started area in a dry spell at each dekad and the share "
                       "that has had one so far, against 1991–2020 and past El Niño and La Niña seasons. For a point: each "
                       "dekad's rain against normal, the dry dekads and the length of the dry run.",
        "page": "/dashboard/dry-spells",
        "params": {
            "season": "belg, kiremt or ond (default: the season holding the latest dekad)",
            "year": "default: the latest",
            "region": "region pcode, or ET for Ethiopia (default)",
            "lat, lon": "a point instead of a region",
        },
    },
    {
        "name": "dry-spells-years",
        "title": "Dry spells in every year",
        "description": "Every season since 1981 for Ethiopia, a region or a point: the share of the started area that had a "
                       "dry spell (for a point, its longest dry run), with the ENSO phase.",
        "page": "/dashboard/dry-spells",
        "params": {"season": "as for dry-spells-dekads", "year": "as for dry-spells-dekads",
                    "region": "as for dry-spells-dekads", "lat, lon": "as for dry-spells-dekads"},
    },
    {
        "name": "dry-spells-regions",
        "title": "Dry spells by region",
        "description": "Ethiopia and each region: the share of the started area that has had a dry spell, is in one now or "
                       "had a dry latest dekad, against an average season and past El Niño, neutral and La Niña seasons.",
        "page": "/dashboard/dry-spells",
        "params": {"season": "as for dry-spells-dekads", "year": "as for dry-spells-dekads"},
    },
    {
        "name": "track-record",
        "title": "Outlook track record, season by season",
        "description": "Every past season since 1981 for Ethiopia or a region: the ENSO odds a month before, the "
                       "outlook's chances of each category (both versions), the favoured category and what fell; from "
                       "2018, also NMME's ENSO and IOD odds a month before and the outlook's chances with each.",
        "page": "/dashboard/track-record",
        "params": {"season": "belg, kiremt (default) or ond", "region": "region pcode, or ET (default)"},
    },
    {
        "name": "track-record-reliability",
        "title": "Outlook track record: are the chances honest?",
        "description": "Every chance the rainfall outlook gave since 1981 (each category, Ethiopia and every "
                       "region; the ENSO outlook both ways and knowing the IOD phase), grouped by size: how many, from how many seasons, the average chance "
                       "given and how often that category came, with a 90% range from resampling seasons.",
        "page": "/dashboard/track-record",
        "params": {"season": "belg, kiremt (default) or ond"},
    },
    {
        "name": "season-end-reliability",
        "title": "End-of-season outlook: are the chances honest?",
        "description": "Every chance the end-of-season outlook gave in past seasons (each category, Ethiopia and "
                       "every region, each season left out of its own odds), grouped by size for the early, middle "
                       "and late thirds of the season: how many, from how many seasons, the average chance given and "
                       "how often that category came, with a 90% range from resampling seasons.",
        "page": "/dashboard/season",
        "params": {"season": "belg, kiremt (default) or ond"},
    },
    {
        "name": "frozen-outlooks",
        "title": "Rainfall outlooks as issued, scored afterwards",
        "description": "Every rainfall outlook saved as it was issued (committed to the repository, never changed): "
                       "the ocean it followed, NMME's odds, Ethiopia's and each region's chances, and once the "
                       "season is in, what came, whether the favoured category came and the skill.",
        "page": "/dashboard/track-record",
        "params": {},
    },
    {
        "name": "nmme-record",
        "title": "NMME ocean forecast record",
        "description": "Every NMME multi-model-mean 3-month forecast of the IOD (DMI) or Niño 3.4 since April 2018, "
                       "leads 1-7: the forecast value, the chances of each phase it gave and what was observed.",
        "page": "/dashboard/track-record?of=ocean",
        "params": {"index": "dmi (default) or nino34"},
    },
    {
        "name": "alerts",
        "title": "Alerts",
        "description": "Every alert, newest first: ENSO changes, NOAA's ENSO status, new NMME outlooks, seasons in "
                       "the driest third, late onsets and dry spells.",
        "page": "/dashboard/alerts",
        "params": {"region": "region pcode for that region's alerts (default: all)",
                   "kinds": "comma-separated alert kinds (default: all)"},
    },
]
_BY_NAME = {d["name"]: d for d in DATASETS}


@router.get("")
def list_downloads() -> dict:
    """The CSV files on offer, with their parameters and URLs."""
    return {
        "datasets": [{**d, "path": f"/api/downloads/{d['name']}.csv"} for d in DATASETS],
        "format": "UTF-8 CSV; note lines starting with '#' come first (pandas: read_csv(url, comment='#')).",
    }


def _notes(name: str, *lines: str | None, blank: str = "Blank cells: no value.", page_query: str = "") -> list[str]:
    d = _BY_NAME[name]
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return [
        d["title"],
        *[x for x in lines if x],
        blank,
        f"From the Oceanic Forecast Evidence and Diagnostic System, {SITE_URL}{d['page']}{page_query}",
        f"Downloaded {now}; values as the dashboard showed them then.",
    ]


def _get(obj: dict | None, *path):
    for key in path:
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj


# --- Ocean indices -------------------------------------------------------------


@router.get("/ocean-indices.csv", response_class=Response)
def ocean_indices_csv() -> Response:
    """Monthly ENSO / IOD index anomalies and SSTs since 1982, and the provisional month."""
    data = updater.load_indices()
    if data is None:
        raise HTTPException(status_code=404, detail="Observed ocean indices have not been fetched yet.")
    keys = [i["key"] for i in data["indices"]]
    monthly = data["monthly"]
    sst_keys = [k for k in keys if k in monthly["sst"]]
    cols = ["month", "kind", *[f"{k}_anom" for k in keys], *[f"{k}_sst" for k in sst_keys]]
    rows = [
        [m, "final", *[monthly["anom"][k][t] for k in keys], *[monthly["sst"][k][t] for k in sst_keys]]
        for t, m in enumerate(monthly["months"])
    ]
    prov = data.get("provisional")
    if prov:
        rows.append([prov["month"], f"provisional ({prov['days']} of {prov['days_in_month']} days)",
                     *[prov["anom"].get(k) for k in keys], *[None] * len(sst_keys)])
    boxes = "; ".join(f"{i['name']} ({i['key']}): {i['region']}" for i in data["indices"] if i.get("region"))
    enso, iod = _get(data, "state", "enso"), _get(data, "state", "iod")
    notes = _notes(
        "ocean-indices",
        f"Anomalies in {data['units']} against {data['baseline']}; SST in {data['units']}. dmi_anom = iod_west_anom - iod_east_anom.",
        "Sources: " + "; ".join(sorted({i["source"] for i in data["indices"]})) + ".",
        f"Boxes: {boxes}." if boxes else None,
        f"Provisional row: {prov['source']}, {prov['first_day']} to {prov['through']}; it changes daily until NOAA's monthly value." if prov else None,
        f"State now: {enso['phase']} ({enso['metric']} {enso['value']} in {enso['period']}); {iod['phase']} (DMI {iod['value']} in {iod['period']})." if enso and iod else None,
        blank="Blank cells: no SST for the provisional month.",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"ocean-indices-{data['latest_month']}.csv")


# --- Drought index -----------------------------------------------------------------


@router.get("/spi.csv", response_class=Response)
def spi_csv(scale: int = Query(3, description="SPI timescale in months: 1, 3, 4, 6 or 12")) -> Response:
    """Ethiopia's area-mean SPI and the share of the assessed area in each class, every month."""
    s = rain_routes.spi_series(scale=scale)
    cols = ["month", "enso_phase", "spi_area_mean", "pct_area_assessed",
            "pct_spi_le_-1.0", "pct_spi_le_-1.5", "pct_spi_le_-2.0", "pct_spi_ge_1.0", "pct_spi_ge_1.5", "pct_spi_ge_2.0"]
    keys = ["mean", "assessed", "d1", "d15", "d2", "w1", "w15", "w2"]
    rows = [[m, s["enso"][t], *[s[k][t] for k in keys]] for t, m in enumerate(s["months"])]
    notes = _notes(
        "spi",
        f"SPI-{scale}: {scale}-month rainfall as a standardized index; -1 is about a 1-in-6 dry spell for that place and time of year, -2 about 1-in-40.",
        "pct_area_assessed: share of Ethiopia in its rainy season that month (the SPI is blank elsewhere); "
        "the pct_spi columns are shares of that assessed area.",
        f"Months with under {s['min_assessed_pct']:g}% of Ethiopia assessed are left blank.",
        f"Source: {s['source']}.",
        blank="Blank cells: too little of Ethiopia in its rainy season that month.",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"spi{scale}-ethiopia-{s['last_month']}.csv")


# --- Regions -----------------------------------------------------------------------

_PHASES = ("el_nino", "neutral", "la_nina")
_IOD_PHASES = ("positive", "neutral", "negative")


def _season_now(season: str) -> tuple[dict | None, dict | None]:
    """The latest onset and dry-spell overviews for a season, None where the dekads are unavailable."""
    out: list[dict | None] = []
    for fn in (rain_routes.onset_overview, rain_routes.dry_spells_overview):
        try:
            out.append(fn(season=season, year=None))
        except HTTPException:
            out.append(None)
    return out[0], out[1]


def _season_now_note(onset: dict | None, spells: dict | None) -> str | None:
    if not onset and not spells:
        return None
    o = onset or spells
    done = "complete" if o.get("reached") == o.get("n_dekads") else f"through {o['through']}"
    return (
        f"onset_* and dry_spell_*: {o['season_label']} {o['year']} ({done}) from CHIRPS dekads, as on the Season onset "
        "and Dry spells tabs. onset_half_started_by: the dekad by which the rains had started over half the region's "
        "onset area; onset_dekads_late: how far that is from the usual date (negative = early). dry_spell_pct: the "
        "share of the area where the rains started that has had two or more dry dekads in a row; "
        "dry_spell_average_pct: the same in an average 1991-2020 season by this point."
    )


@router.get("/regions.csv", response_class=Response)
def regions_csv(season: Season = Query("kiremt")) -> Response:
    """Each region: drought now, its record by ENSO phase, the outlook and its skill."""
    s = rain_routes.regions_summary(season=season)
    cols = [
        "pcode", "region", "area_km2", "drought_month", "spi3", "spi12", "pct_in_drought", "pct_assessed",
        "season", "normal_mm", "pct_area_with_season", "minor_season",
        *[f"anom_pct_{p}" for p in _PHASES],
        *[f"{p}_{c}" for p in _PHASES for c in ("seasons", "below", "near", "above")],
        *[f"anom_pct_iod_{p}" for p in _IOD_PHASES],
        *[f"iod_{p}_{c}" for p in _IOD_PHASES for c in ("seasons", "below", "near", "above")],
        "outlook_pct_below", "outlook_pct_near", "outlook_pct_above",
        "skill_rpss", "skill_hit_pct", "skill_seasons",
        "outlook_ocean", "ocean_outlook_pct_below", "ocean_outlook_pct_near", "ocean_outlook_pct_above", "ocean_skill_rpss",
        "favoured_now", "past_calls", "past_calls_came", "past_calls_came_pct", "past_calls_lo90_pct", "past_calls_hi90_pct",
        "past_calls_verdict",
        "here_enso_rpss", "here_iod_rpss", "here_seasons", "here_leader",
        "latest_year", "latest_anom_pct", "latest_category", "latest_enso_phase",
        "onset_year", "onset_started_pct", "onset_half_started_by", "onset_usually_half_by", "onset_dekads_late",
        "dry_spell_pct", "dry_spell_average_pct",
    ]
    onset, spells = _season_now(season)
    on_by = {x["pcode"]: x.get("stats") or {} for x in (onset or {}).get("regions", [])}
    ds_by = {x["pcode"]: x.get("stats") or {} for x in (spells or {}).get("regions", [])}
    rows = []
    for r in s["regions"]:
        se = r.get("season") or {}
        on, ds = on_by.get(r["pcode"], {}), ds_by.get(r["pcode"], {})
        rows.append([
            r["pcode"], r["name"], r.get("area_km2"),
            _get(r, "drought", "month"), _get(r, "drought", "spi3"), _get(r, "drought", "spi12"),
            _get(r, "drought", "pct_in_drought"), _get(r, "drought", "assessed_pct"),
            s["season_label"], se.get("normal_mm"), se.get("rainy_share_pct"), se.get("minor"),
            *[_get(se, "anom_pct", p) for p in _PHASES],
            *[_get(se, "by_phase", p, c) for p in _PHASES for c in ("n", "below", "near", "above")],
            *[_get(se, "iod", "anom_pct", p) for p in _IOD_PHASES],
            *[_get(se, "iod", "by_phase", p, c) for p in _IOD_PHASES for c in ("n", "below", "near", "above")],
            _get(se, "outlook", "below"), _get(se, "outlook", "near"), _get(se, "outlook", "above"),
            _get(se, "skill", "rpss"), _get(se, "skill", "hit_pct"), _get(se, "skill", "n"),
            _get(se, "driven", "driver"), _get(se, "driven", "outlook", "below"), _get(se, "driven", "outlook", "near"),
            _get(se, "driven", "outlook", "above"), _get(se, "driven", "skill", "rpss"),
            "tie" if _get(se, "driven", "favoured_tie") else csvout.category(_get(se, "driven", "favoured")),
            *[_get(se, "driven", "calls", "now", k) for k in ("calls", "hits", "pct", "lo90", "hi90", "verdict")],
            _get(se, "oceans", "enso"), _get(se, "oceans", "iod"), _get(se, "oceans", "n"), _get(se, "oceans", "leader"),
            _get(se, "latest", "year"), _get(se, "latest", "anom_pct"),
            csvout.category(_get(se, "latest", "category")), _get(se, "latest", "enso"),
            onset["year"] if onset and on else None, on.get("started_pct"), on.get("half_label"),
            on.get("usual_half_label"), on.get("half_anom"),
            ds.get("spell_pct"), ds.get("normal_spell_pct"),
        ])
    nm = s.get("nmme") or {}
    notes = _notes(
        "regions",
        f"Season: {s['season_label']}. Drought: SPI-3 and SPI-12 for {s['drought_month']}; pct_in_drought is the share "
        "of the region's assessed area with SPI-3 at or below -1.",
        f"Normals and terciles: {s['base']}. anom_pct_*: mean rainfall anomaly (% of normal) in past seasons of each "
        "ENSO phase; *_seasons and *_below/near/above: how many such seasons and how they fell. The iod_* and "
        "anom_pct_iod_* columns give the same by IOD phase (season-mean DMI at or beyond ±0.4 °C, 1982 on).",
        f"Outlook: the NMME {nm['run']} run gives El Niño {nm['el_nino']}%, neutral {nm['neutral']}%, La Niña "
        f"{nm['la_nina']}% for {s['season_label']} {nm['year']}" + (f" (covering {nm['covered']} only)" if nm.get("partial") else "")
        + "; outlook_pct_* are the chances of each category from past seasons with those odds." if nm.get("run") else None,
        "skill_rpss: the outlook's ranked probability skill score in past seasons (0 = no better than climatology).",
        f"outlook_ocean: the ocean the platform's outlook follows for this season ({s.get('driver', 'enso')}, the one with the "
        "better national record); ocean_outlook_pct_* and ocean_skill_rpss are that outlook and its skill (the same as "
        "outlook_pct_* and skill_rpss when it is ENSO).",
        "favoured_now: the category the outlook (outlook_ocean's) favours, its chance rounding to 40% or more (tie: the "
        "top two tie, no call). past_calls*: how often the region's past calls of that category came, every season "
        + (f"since {cb['first_year']} " if (cb := s.get("calls_basis")) and cb.get("first_year") else "")
        + ("scored leave-one-out with the ENSO odds a month before" if (s.get("calls_basis") or {}).get("version") == "beforehand"
           else "scored leave-one-out knowing the IOD phase (a best case)")
        + ", with a Wilson 90% range; past_calls_verdict: more / less (the whole range above / below a third), chance, "
        f"or few (under {(s.get('calls_basis') or {}).get('min_calls', 5)} calls)." if s.get("calls_basis") else None,
        "here_*: the region's own leave-one-out RPSS for ENSO alone and the IOD alone, on the here_seasons with both phases "
        "known, and here_leader: enso, iod, close (within 0.02) or neither (both under 0.05). Shown only: the region's "
        "outlook does not switch on it"
        + (f", as the preferred ocean held up in only {st['agree']} of {st['n']} regions between the two halves of the record."
           if (st := s.get("ocean_stability")) and st.get("n") else "."),
        _season_now_note(onset, spells),
        f"Source: {s['source']}. Boundaries: {s['boundaries']}.",
        blank="Blank cells: no value (the season brings the region too little rain to score, or no drought index that month).",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"regions-{season}.csv")


# --- Season so far -------------------------------------------------------------------


@router.get("/season-so-far.csv", response_class=Response)
def season_so_far_csv(
    season: Season | None = Query(None),
    year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
) -> Response:
    """Running season totals dekad by dekad for Ethiopia, a region or a point."""
    s = rain_routes.season_progress_series(season=season, year=year, region=region, lat=lat, lon=lon)
    analogs = s.get("analogs") or []
    cols = ["dekad", "year", "kind", "rain_so_far_mm", "normal_mm", "near_normal_low_mm", "near_normal_high_mm",
            "record_low_mm", "record_high_mm", *[f"past_{a['year']}_mm" for a in analogs]]
    this = s["this_year"]
    prelim = s.get("prelim_from")
    rows = []
    for t, label in enumerate(s["dekads"]):
        kind = "to come" if t >= len(this) else ("preliminary" if prelim is not None and t >= prelim else "final")
        rows.append([label, s["year"], kind, this[t] if t < len(this) else None, s["normal"][t], s["t1"][t], s["t2"][t],
                     s["min"][t], s["max"][t], *[a["values"][t] for a in analogs]])
    place, st = s["place"], s.get("stats") or {}
    where = place.get("name") or (f"{lat}, {lon}" if lat is not None else "Ethiopia")
    notes = _notes(
        "season-so-far",
        f"{where}, {s['season_label']} {s['year']}, through {s['through']}.",
        f"So far: {st.get('mm'):g} mm, {st.get('pct_of_normal'):g}% of normal ({csvout.category(st.get('category'))}), "
        f"{st.get('rank_driest')} driest of {st.get('of')}." if st.get("mm") is not None else None,
        "Totals are running sums since the season began. Near-normal band: the middle third of 1991–2020 seasons; "
        "record low and high: driest and wettest since 1981 at each dekad; past_* columns: the closest past seasons.",
        "kind: final (CHIRPS final), preliminary (CHIRPS preliminary, revised when the final data come out), or to come.",
        "Source: CHIRPS v3.0 dekadal rainfall (UCSB Climate Hazards Center), 0.25° area means.",
        blank="Blank cells: dekads still to come.",
    )
    code = "point" if lat is not None else (region or "ET")
    return csvout.response(csvout.to_csv(notes, cols, rows), f"season-so-far-{s['season']}-{s['year']}-{code}.csv")


@router.get("/season-regions.csv", response_class=Response)
def season_regions_csv(season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100)) -> Response:
    """Ethiopia and each region at the latest dekad of the season."""
    o = rain_routes.season_progress_overview(season=season, year=year)
    cols = ["pcode", "area", "rain_so_far_mm", "normal_to_date_mm", "pct_of_normal", "anom_pct", "category",
            "rank_driest", "of_seasons", "season_normal_mm", "season_complete", "projected_pct_of_normal",
            "projected_category", "needed_for_normal_mm", "pct_area_with_season", "minor_season"]
    rows = []
    for r in [o["ethiopia"], *o["regions"]]:
        st = r.get("stats") or {}
        rows.append([r["pcode"], r["name"], st.get("mm"), st.get("normal_mm"), st.get("pct_of_normal"), st.get("anom_pct"),
                     csvout.category(st.get("category")), st.get("rank_driest"), st.get("of"), st.get("season_normal_mm"),
                     st.get("complete"), st.get("projected_pct_of_normal"), csvout.category(st.get("projected_category")),
                     st.get("needed_for_normal_mm"), r.get("rainy_share_pct"), r.get("minor")])
    notes = _notes(
        "season-regions",
        f"{o['season_label']} {o['year']}, through {o['through']}. Normal and terciles: {o['base']}.",
        "category: the tercile of rain so far among past seasons at the same point; projected: with normal rain for the "
        "rest of the season. minor_season: the season brings little of the region's rain.",
        f"Source: {o['source']}.",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"season-regions-{o['season']}-{o['year']}.csv")


# --- Onset and dry spells ---------------------------------------------------------------

def _place_code(region: str | None, lat: float | None) -> str:
    return "point" if lat is not None else (region or "ET")


def _page_query(o: dict, region: str | None, lat: float | None, lon: float | None) -> str:
    q = f"?season={o['season']}&year={o['year']}"
    if lat is not None and lon is not None:
        return q + f"&lat={lat:.3f}&lon={lon:.3f}"
    return q + (f"&region={region}" if region and region != "ET" else "")


def _dekad_kind(k: int, reached: int, prelim_from: int | None) -> str:
    """A season dekad (0 = the first) as final, preliminary or still to come."""
    if k >= reached:
        return "to come"
    return "preliminary" if prelim_from is not None and k >= prelim_from else "final"


def _pos_label(o: dict, pos: float | None) -> str | None:
    """Season position (-1 = the dekad before the season) -> its dekad label."""
    if pos is None:
        return None
    k = int(pos)
    return o["pre_dekad"] if k < 0 else (o["dekads"][k] if k < len(o["dekads"]) else None)


def _ordinal(n: int | None) -> str:
    if n is None:
        return "—"
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _num(x) -> str:
    return "—" if x is None else f"{x:g}"


def _where(o: dict) -> str:
    p = o["place"]
    return p["name"] if p["kind"] != "point" else f"the 0.25° cell at {p['name']}"


_ONSET_STATUS = {
    "early": "early, by more than a dekad", "normal": "about on time, within a dekad", "late": "late, by more than a dekad",
    "late_waiting": "not started yet, already late", "failed": "no onset this season",
    "pending": "possible start, not yet confirmed", "waiting": "not started yet, not due",
}


@router.get("/onset-dekads.csv", response_class=Response)
def onset_dekads_csv(
    season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180),
) -> Response:
    """Onset dekad by dekad: the share of an area started, or a point's rain with its onset marked."""
    o = rain_routes.onset_series(season=season, year=year, region=region, lat=lat, lon=lon)
    reached, prelim = o["reached"], o.get("prelim_from")
    if o["place"]["kind"] == "point":
        p = o["place"]
        rain = [o.get("pre_rain"), *o["rain"]]
        normal = [None, *o["normal_rain"]]
        events = {o.get("onset_pos"): "onset", o.get("pending_pos"): "possible onset, not yet confirmed",
                  **{k: "false start" for k in o["false_starts"]}, **{k: "dry dekad" for k in o["dry"]}}
        events.pop(None, None)
        if p.get("continuing"):
            events = {-1: "rains already under way"}
        cols = ["dekad", "position", "kind", "rain_mm", "normal_mm", "event"]
        rows = []
        for t, label in enumerate([o["pre_dekad"], *o["dekads"]]):
            k = t - 1
            rows.append([label, k, "before the season" if k < 0 else _dekad_kind(k, reached, prelim),
                         rain[t] if t < len(rain) else None, normal[t], events.get(k)])
        status = _ONSET_STATUS.get(o.get("status") or "", o.get("status"))
        lines = [
            f"{_where(o)}, {o['season_label']} {o['year']}, through {o['through']}.",
            "Here the rains are usually already under way when the season starts, so there is no onset to date."
            if p.get("continuing") else
            (f"Onset: {o.get('onset_label') or 'none yet'} ({status}); usually {o.get('usual_label') or 'no usual date'}."),
            f"Onset rule: {o['rule']}. A false start is a dekad of at least {o['onset_mm']:g} mm that the next two did not "
            f"confirm; a dry dekad brings under {o['dry_mm']:g} mm after the onset (an average season has "
            f"{o.get('dry_normal') if o.get('dry_normal') is not None else 'no'} such dekads by now).",
        ]
    else:
        st = o.get("stats") or {}
        this = o["this_year"]
        prov = o.get("provisional_from")
        cols = ["dekad", "position", "kind", "pct_started", "pct_started_normal", "pct_started_earliest_year",
                "pct_started_latest_year"]
        rows = []
        for t, label in enumerate([o["pre_dekad"], *o["dekads"][: len(o["normal"]) - 1]]):
            k = t - 1
            if t >= len(this):
                kind = "to come"
            elif prov is not None and t >= prov:
                kind = "can still rise"
            else:
                kind = "before the season" if k < 0 else _dekad_kind(k, reached, prelim)
            rows.append([label, k, kind, this[t] if t < len(this) else None, o["normal"][t], o["max"][t], o["min"][t]])
        lines = [
            f"{_where(o)}, {o['season_label']} {o['year']}, through {o['through']}.",
            f"pct_started: share of the onset area (where the season has a start to track, {_num(st.get('onset_area_pct'))}% of "
            f"the rainy area) where the rains had started by the end of each dekad. Half had started by "
            f"{st.get('half_label') or 'not yet'}; usually by {st.get('usual_half_label')}." if st else None,
            f"pct_started_normal: the 1991–2020 average; earliest_year and latest_year: the highest and lowest share at "
            f"each dekad in any complete season since 1981. 'can still rise': an onset needs the next two dekads to confirm it.",
            f"Onset rule: {o['rule']}.",
        ]
    notes = _notes("onset-dekads", *lines, f"Source: {o['source']}.", blank="Blank cells: dekads still to come.",
                   page_query=_page_query(o, region, lat, lon))
    return csvout.response(csvout.to_csv(notes, cols, rows),
                           f"onset-dekads-{o['season']}-{o['year']}-{_place_code(region, lat)}.csv")


@router.get("/onset-years.csv", response_class=Response)
def onset_years_csv(
    season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180),
) -> Response:
    """The onset in every season since 1981, against the usual date."""
    o = rain_routes.onset_series(season=season, year=year, region=region, lat=lat, lon=lon)
    point = o["place"]["kind"] == "point"
    usual = o.get("usual_pos") if point else _get(o, "stats", "usual_half_pos")
    cols = ["year", "enso_phase", "onset_dekad" if point else "half_started_by", "position", "dekads_from_usual", "outcome"]
    rows = []
    for h in o["history"]:
        pos = h.get("pos")
        if pos is not None:
            outcome = "started" if point else "half started"
        else:
            outcome = ("no onset" if point else "half never started") if h["done"] else "not yet"
        rows.append([h["year"], h.get("enso"), _pos_label(o, pos), pos,
                     round(pos - usual, 1) if pos is not None and usual is not None else None, outcome])
    counts = "; ".join(
        f"{b['enso']}: {b['n']} seasons, median {b.get('median_label') or '—'}, {b.get('early', 0)} early, "
        f"{b.get('normal', 0)} on time, {b.get('late', 0)} late, {b.get('none', 0)} none"
        for b in o.get("by_enso") or [])
    what = ("the dekad the rains started (position -1: by the start of the season)" if point
            else "the dekad by which the rains had started over half the onset area")
    notes = _notes(
        "onset-years",
        f"{_where(o)}, {o['season_label']}, every season since {o['years'][0]}: {what}.",
        f"dekads_from_usual: positive = later than the usual ({o['base']} median"
        + (f", {o.get('usual_label')})." if point else f", {_get(o, 'stats', 'usual_half_label')}).")
        + " Within a dekad counts as on time.",
        f"By ENSO phase: {counts}." if counts else None,
        f"Onset rule: {o['rule']}.",
        f"Source: {o['source']}.",
        blank="Blank cells: no onset (or not yet).",
        page_query=_page_query(o, region, lat, lon),
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"onset-years-{o['season']}-{_place_code(region, lat)}.csv")


@router.get("/onset-regions.csv", response_class=Response)
def onset_regions_csv(season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100)) -> Response:
    """Ethiopia and each region: how much of the onset area started early, on time or late."""
    o = rain_routes.onset_overview(season=season, year=year)
    keys = ["early", "normal", "late", "late_waiting", "failed", "pending", "waiting"]
    cols = ["pcode", "area", "small_region", "onset_area_pct", "continuing_pct", "started_pct",
            *[f"pct_{'on_time' if k == 'normal' else k}" for k in keys],
            "half_started_by", "usually_half_by", "dekads_late", "season_complete"]
    rows = []
    for r in [o["ethiopia"], *o["regions"]]:
        st = r.get("stats") or {}
        rows.append([r["pcode"], r["name"], r.get("small"), st.get("onset_area_pct"), st.get("continuing_pct"),
                     st.get("started_pct"), *[_get(st, "shares_pct", k) for k in keys],
                     st.get("half_label"), st.get("usual_half_label"), st.get("half_anom"), st.get("complete")])
    notes = _notes(
        "onset-regions",
        f"{o['season_label']} {o['year']}, through {o['through']}.",
        "onset_area_pct: share of the area's rainy-season land where the season has a start to track; continuing_pct: "
        "where the rains are usually already under way when the season starts. The pct_ columns are shares of the onset "
        "area: " + "; ".join(f"{'on_time' if k == 'normal' else k} = {_ONSET_STATUS[k]}" for k in keys) + ".",
        "half_started_by: the dekad by which the rains had started over half the onset area; dekads_late: against the "
        f"usual one ({o['base']}), negative = early.",
        f"Onset rule: {o['rule']}.",
        f"Source: {o['source']}.",
        blank="Blank cells: no onset area to track, or half not started yet.",
        page_query=f"?season={o['season']}&year={o['year']}",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"onset-regions-{o['season']}-{o['year']}.csv")


@router.get("/dry-spells-dekads.csv", response_class=Response)
def dry_spells_dekads_csv(
    season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180),
) -> Response:
    """Dry spells dekad by dekad for an area (shares) or a point (rain, dry dekads, run length)."""
    o = rain_routes.dry_spells_series(season=season, year=year, region=region, lat=lat, lon=lon)
    reached, prelim = o["reached"], o.get("prelim_from")
    if o["place"]["kind"] == "point":
        dry = set(o["dry"])
        cols = ["dekad", "position", "kind", "rain_mm", "normal_mm", "dekad_counts", "dry_dekad", "dry_run_dekads"]
        rows = [[label, k, _dekad_kind(k, reached, prelim),
                 o["rain"][k] if k < len(o["rain"]) else None, o["normal_rain"][k], o["counts"][k],
                 (k in dry) if k < len(o["rain"]) else None, o["run"][k] if k < len(o["run"]) else None]
                for k, label in enumerate(o["dekads"])]
        lines = [
            f"{_where(o)}, {o['season_label']} {o['year']}, through {o['through']}.",
            f"Rains started: {'yes' if o.get('started') else 'not yet'}. Longest dry run so far {o.get('longest')} dekads "
            f"(an average 1991–2020 season: {_num(o.get('normal_longest'))}); dry run now {o.get('now')} dekads"
            + (f"; {_num(o['rarity_pct'])}% of 1991–2020 seasons had one as long by this point." if o.get("rarity_pct") is not None else "."),
            f"dekad_counts: the dekad normally brings at least {o['wet_normal_mm']:g} mm, so it can count as dry. "
            "dry_run_dekads: dry dekads in a row up to that dekad.",
        ]
    else:
        cols = ["dekad", "position", "kind", "pct_in_dry_spell", "pct_in_dry_spell_normal", "pct_in_dry_spell_el_nino",
                "pct_in_dry_spell_la_nina", "pct_had_dry_spell", "pct_had_dry_spell_normal"]
        at = lambda xs, k: xs[k] if k < len(xs) else None  # noqa: E731
        rows = [[label, k, _dekad_kind(k, reached, prelim), at(o["now"], k), at(o["now_normal"], k),
                 at(o["now_el_nino"], k), at(o["now_la_nina"], k), at(o["spell"], k), at(o["spell_normal"], k)]
                for k, label in enumerate(o["dekads"])]
        st = o.get("stats") or {}
        lines = [
            f"{_where(o)}, {o['season_label']} {o['year']}, through {o['through']}.",
            "Shares of the area where the rains had started: pct_in_dry_spell, in a dry spell at that dekad; "
            "pct_had_dry_spell, had one at any point so far. _normal: the 1991–2020 average; _el_nino and _la_nina: the "
            "average in past seasons of that phase.",
            f"So far {_num(st.get('spell_pct'))}% has had a dry spell ({_num(st.get('normal_spell_pct'))}% in an average "
            f"season), the {_ordinal(st.get('rank_widest'))} widest of {st.get('of')} seasons at this point."
            if st.get("spell_pct") is not None else None,
        ]
    notes = _notes("dry-spells-dekads", *lines, f"Rule: {o['rule']}", f"Source: {o['source']}.",
                   blank="Blank cells: dekads still to come.", page_query=_page_query(o, region, lat, lon))
    return csvout.response(csvout.to_csv(notes, cols, rows),
                           f"dry-spells-dekads-{o['season']}-{o['year']}-{_place_code(region, lat)}.csv")


@router.get("/dry-spells-years.csv", response_class=Response)
def dry_spells_years_csv(
    season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90), lon: float | None = Query(None, ge=-180, le=180),
) -> Response:
    """Dry spells in every season since 1981."""
    o = rain_routes.dry_spells_series(season=season, year=year, region=region, lat=lat, lon=lon)
    if o["place"]["kind"] == "point":
        n = o["spell_dekads"]
        cols = ["year", "enso_phase", "rains_started", "longest_dry_run_dekads", "had_dry_spell", "season_complete"]
        rows = [[h["year"], h.get("enso"), h.get("started"), h.get("longest") if h.get("started") else None,
                 (h.get("longest", 0) >= n) if h.get("started") else None, h["done"]] for h in o["history"]]
        counts = "; ".join(f"{b['enso']}: {b.get('with')} of {b.get('n')} seasons" for b in o.get("by_enso") or [])
        lines = [
            f"{_where(o)}, {o['season_label']}, every season since {o['years'][0]}: the longest run of dry dekads after the "
            f"rains started (a dry spell is {n} or more).",
            f"Seasons with a dry spell by ENSO phase: {counts}." if counts else None,
        ]
    else:
        cols = ["year", "enso_phase", "pct_had_dry_spell", "season_complete"]
        rows = [[h["year"], h.get("enso"), h.get("pct"), h["done"]] for h in o["history"]]
        st = o.get("stats") or {}
        by = st.get("spell_pct_by_enso") or {}
        lines = [
            f"{_where(o)}, {o['season_label']}, every season since {o['years'][0]}: the share of the area where the rains "
            "had started that had a dry spell during the season (for an incomplete season, so far).",
            ("Average by ENSO phase at this point of the season: "
             + "; ".join(f"{k} {_num(v)}%" for k, v in by.items() if v is not None) + ".") if by else None,
        ]
    notes = _notes("dry-spells-years", *lines, f"Rule: {o['rule']}", f"Source: {o['source']}.",
                   blank="Blank cells: the rains never started there that season.", page_query=_page_query(o, region, lat, lon))
    return csvout.response(csvout.to_csv(notes, cols, rows), f"dry-spells-years-{o['season']}-{_place_code(region, lat)}.csv")


@router.get("/dry-spells-regions.csv", response_class=Response)
def dry_spells_regions_csv(season: Season | None = Query(None), year: int | None = Query(None, ge=1981, le=2100)) -> Response:
    """Ethiopia and each region: dry spells so far against an average season and by ENSO phase."""
    o = rain_routes.dry_spells_overview(season=season, year=year)
    phases = (("El Niño", "el_nino"), ("Neutral", "neutral"), ("La Niña", "la_nina"))
    cols = ["pcode", "area", "small_region", "minor_season", "monitored_pct", "started_pct", "pct_had_dry_spell",
            "pct_in_dry_spell_now", "pct_dry_latest_dekad", "pct_had_dry_spell_normal",
            *[f"pct_had_dry_spell_{k}" for _, k in phases], "rank_widest", "of_seasons", "season_complete"]
    rows = []
    for r in [o["ethiopia"], *o["regions"]]:
        st = r.get("stats") or {}
        rows.append([r["pcode"], r["name"], r.get("small"), r.get("minor"), st.get("onset_area_pct"), st.get("started_pct"),
                     st.get("spell_pct"), st.get("spell_now_pct"), st.get("dry_now_pct"), st.get("normal_spell_pct"),
                     *[_get(st, "spell_pct_by_enso", ph) for ph, _ in phases], st.get("rank_widest"), st.get("of"),
                     st.get("complete")])
    notes = _notes(
        "dry-spells-regions",
        f"{o['season_label']} {o['year']}, through {o['through']}.",
        "monitored_pct: share of the area where dry dekads are tracked; started_pct: share of that where the rains had "
        "started. The other pct_ columns are shares of the started area: had a dry spell so far, in one now, the latest "
        "dekad dry; _normal: the 1991–2020 average at this point; by ENSO phase: the average in past seasons of each phase.",
        "rank_widest: 1 = the widest dry spells of the seasons since 1981 at this point.",
        f"Rule: {o['rule']}",
        f"Source: {o['source']}.",
        blank="Blank cells: no area to monitor (the season brings too little rain there).",
        page_query=f"?season={o['season']}&year={o['year']}",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"dry-spells-regions-{o['season']}-{o['year']}.csv")


# --- Track record ---------------------------------------------------------------------


_NMME_COLS = ["nmme_run",
              "nmme_nino34_forecast", "nmme_enso_pct_la_nina", "nmme_enso_pct_neutral", "nmme_enso_pct_el_nino",
              "enso_value_observed", *[f"enso_nmme_odds_pct_{c}" for c in ("below", "near", "above")], "favoured_enso_nmme_odds",
              "nmme_dmi_forecast", "nmme_iod_pct_negative", "nmme_iod_pct_neutral", "nmme_iod_pct_positive",
              "iod_dmi_observed", "iod_phase", *[f"iod_odds_pct_{c}" for c in ("below", "near", "above")], "favoured_iod_odds"]


def _nmme_cells(r: dict | None) -> list:
    if not r:
        return [None] * len(_NMME_COLS)
    cats = ("below", "near", "above")
    return [r["run"],
            r["nino34_forecast"], *[_get(r, "enso_odds", k) for k in ("la_nina", "neutral", "el_nino")],
            r.get("enso_value"), *[_get(r, "enso_nmme", c) for c in cats], csvout.category(_get(r, "favoured", "enso_nmme")),
            r["dmi_forecast"], *[_get(r, "iod_odds", k) for k in ("negative", "neutral", "positive")],
            r.get("dmi"), r.get("iod"), *[_get(r, "iod_nmme", c) for c in cats],
            csvout.category(_get(r, "favoured", "iod_nmme"))]


@router.get("/track-record.csv", response_class=Response)
def track_record_csv(season: Season = Query("kiremt"), region: str = Query("ET")) -> Response:
    """One area's season-by-season record of the ENSO rainfall outlook."""
    a = rain_routes.outlook_track_record_area(season=season, region=region)
    cats = ("below", "near", "above")
    cols = ["year", "enso_phase", "oni", "oni_season", "outlook_issued",
            "enso_odds_el_nino", "enso_odds_neutral", "enso_odds_la_nina",
            *[f"beforehand_pct_{c}" for c in cats], *[f"knowing_pct_{c}" for c in cats],
            "favoured_beforehand", "favoured_knowing", "observed", *_NMME_COLS]
    try:
        nm = rain_routes.outlook_track_record_nmme(season=season, region=region)
    except HTTPException:
        nm = {}
    nm_rows = {r["year"]: r for r in nm.get("rows", [])}
    rows = [[
        r["year"], r.get("phase"), r.get("oni"), r.get("oni_season"), r.get("issued"),
        _get(r, "enso_odds", "el_nino"), _get(r, "enso_odds", "neutral"), _get(r, "enso_odds", "la_nina"),
        *[_get(r, "beforehand", c) for c in cats], *[_get(r, "knowing", c) for c in cats],
        csvout.category(_get(r, "favoured", "beforehand")), csvout.category(_get(r, "favoured", "knowing")),
        csvout.category(r.get("obs")),
        *_nmme_cells(nm_rows.get(r["year"])),
    ] for r in a["rows"]]
    sb, sk = _get(a, "summary", "beforehand") or {}, _get(a, "summary", "knowing") or {}
    se, si = _get(nm, "summary", "enso_nmme") or {}, _get(nm, "summary", "iod_nmme") or {}
    notes = _notes(
        "track-record",
        f"{a['name']}, {a['season_label']}, every season since 1981 (each scored leaving that season out).",
        "beforehand: with only the ENSO odds known a month before the season; knowing: knowing the ENSO phase the "
        f"season had. A category is favoured when its chance is at least {a['likely_min_pct']}%.",
        f"Scores: beforehand RPSS {sb.get('rpss')}, {sb.get('hits')} hits in {sb.get('calls')} calls; knowing RPSS "
        f"{sk.get('rpss')}, {sk.get('hits')} hits in {sk.get('calls')} calls.",
        "nmme_*, enso_nmme_*, iod_*: from 2018, the outlook with NMME's odds from the latest run out on the issue date "
        "(nmme_run), driven by ENSO with its Nino 3.4 odds (published error table) and by the Indian Ocean Dipole with "
        "its IOD odds (calibration refitted without that year), next to the season's observed Nino 3.4 value, DMI and "
        f"IOD phase. Only a handful of seasons, so indicative: ENSO RPSS {se.get('rpss')} ({se.get('hits')} hits in "
        f"{se.get('calls')} calls), IOD RPSS {si.get('rpss')} ({si.get('hits')} hits in {si.get('calls')} calls).",
        "Source: CHIRPS v3.0 seasonal rainfall; ENSO odds from NOAA's ONI history; NMME forecasts from NOAA CPC.",
        blank="Blank favoured_* cells: no category reached that chance. Blank nmme_*, enso_nmme_* and iod_* cells: before NMME's archive (2018).",
        page_query=f"?season={season}" + (f"&region={region}" if region != "ET" else ""),
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"track-record-{season}-{region}.csv")


@router.get("/track-record-reliability.csv", response_class=Response)
def track_record_reliability_csv(season: Season = Query("kiremt")) -> Response:
    """The outlook's chances grouped by size, against how often the category came."""
    o = rain_routes.outlook_track_record(season=season)
    ri = o["reliability_iod"]
    cols = ["version", "chance_from_pct", "chance_to_pct", "forecasts", "seasons",
            "average_chance_pct", "came_pct", "came_low90_pct", "came_high90_pct"]
    rows = []
    for v in ("beforehand", "knowing"):
        for b in o["reliability"][v]:
            rows.append([v, b["lo"], b["hi"], b["n"], b["seasons"], b["mean_pct"], b["observed_pct"],
                         b["observed_lo90"], b["observed_hi90"]])
        f = o["reliability_favoured"][v]
        rows.append([f"{v}, favoured", f["lo"], f["hi"], f["n"], f["seasons"], f["mean_pct"], f["observed_pct"],
                     f["observed_lo90"], f["observed_hi90"]])
    for b in ri["knowing"]:
        rows.append(["iod knowing", b["lo"], b["hi"], b["n"], b["seasons"], b["mean_pct"], b["observed_pct"],
                     b["observed_lo90"], b["observed_hi90"]])
    f = ri["favoured"]
    rows.append(["iod knowing, favoured", f["lo"], f["hi"], f["n"], f["seasons"], f["mean_pct"], f["observed_pct"],
                 f["observed_lo90"], f["observed_hi90"]])
    nt = o["reliability_note"]
    notes = _notes(
        "track-record-reliability",
        f"{o['season_label']}, {o['first_year']}–{o['last_year']}: every chance of below, near and above normal the "
        f"outlook gave, for Ethiopia and {nt['areas'] - 1} regions, each season scored leaving that season out.",
        "beforehand: with only the ENSO odds known a month before the season; knowing: knowing the ENSO phase the "
        f"season had; iod knowing: knowing the Indian Ocean Dipole phase ({ri['first_year']} on; no IOD odds from "
        f"before the season exist until NMME's 2018 archive). The live {o['season_label']} outlook follows "
        f"{'ENSO' if o['driver'] == 'enso' else 'the IOD'}. The favoured rows pool every chance of {o['likely_min_pct']}% or more.",
        "came_pct: how often that category came. A well-judged outlook's came_pct is near its average_chance_pct.",
        f"came_low90_pct, came_high90_pct: a 90% range from resampling whole seasons ({nt['draws']} times), as the "
        f"areas in one season share its rain; widened to at least the Wilson range for that many seasons where fewer "
        f"than {nt['few_seasons']} seasons, or all hits or all misses, are in the row.",
        "Source: CHIRPS v3.0 seasonal rainfall; ENSO odds from NOAA's ONI history.",
        blank=f"Blank cells: no chances of that size, or (ranges) under {nt['min_seasons']} seasons.",
        page_query=f"?season={season}",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"track-record-reliability-{season}.csv")


@router.get("/season-end-reliability.csv", response_class=Response)
def season_end_reliability_csv(season: Season = Query("kiremt")) -> Response:
    """The end-of-season outlook's chances grouped by size, by third of the season."""
    o = rain_routes.season_end_reliability(season=season)
    cols = ["stage", "after_dekads_from", "after_dekads_to", "chance_from_pct", "chance_to_pct", "forecasts", "seasons",
            "average_chance_pct", "came_pct", "came_low90_pct", "came_high90_pct"]
    rows = []
    for st in o["stages"]:
        for b in [*st["bins"], st["favoured"]]:
            label = st["key"] if b is not st["favoured"] else f"{st['key']}, favoured"
            rows.append([label, st["from_dekad"], st["to_dekad"], b["lo"], b["hi"], b["n"], b["seasons"], b["mean_pct"],
                         b["observed_pct"], b["observed_lo90"], b["observed_hi90"]])
    nt = o["note"]
    notes = _notes(
        "season-end-reliability",
        f"{o['season_label']}, {o['first_year']}–{o['last_year']} ({o['n_seasons']} seasons of {o['n_dekads']} dekads): "
        f"every chance of ending below, near and above normal the end-of-season outlook gave, for Ethiopia and "
        f"{o['areas'] - 1} regions, after each dekad, each season left out of its own odds.",
        "stage: the early, middle or late third of the season, by dekads of rain already in (after_dekads_from to "
        f"after_dekads_to). The favoured rows pool every chance of {o['likely_min_pct']}% or more.",
        "came_pct: how often that category came. A well-judged outlook's came_pct is near its average_chance_pct.",
        f"came_low90_pct, came_high90_pct: a 90% range from resampling whole seasons ({nt['draws']} times), as the "
        f"areas and dekads of one season share its rain; widened to at least the Wilson range for that many seasons where "
        f"fewer than {nt['few_seasons']} seasons, or all hits or all misses, are in the row.",
        "Source: CHIRPS v3.0 dekadal rainfall; ENSO phases from NOAA's ONI.",
        blank=f"Blank cells: no chances of that size, or (ranges) under {nt['min_seasons']} seasons.",
        page_query=f"?season={season}",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"season-end-reliability-{season}.csv")


@router.get("/frozen-outlooks.csv", response_class=Response)
def frozen_outlooks_csv() -> Response:
    """Every frozen outlook, one row per area."""
    d = rain_routes.outlook_track_record_frozen()
    cols = ["season", "year", "issued", "frozen_at", "ocean", "nmme_run",
            "odds_pct_el_nino_or_positive_iod", "odds_pct_neutral", "odds_pct_la_nina_or_negative_iod",
            "pcode", "area", "pct_below", "pct_near", "pct_above", "favoured", "observed", "favoured_came", "rpss",
            "map_rpss"]
    rows = []
    for o in d["outlooks"]:
        nm = o["nmme"] or {}
        warm, cold = ("el_nino", "la_nina") if o["driver"] == "enso" else ("positive", "negative")
        for a in o["areas"]:
            ch = a["chances"]
            rows.append([o["season"], o["year"], o["issued"], o.get("frozen_at"), o["driver"].upper(), nm.get("run"),
                         nm.get(warm), nm.get("neutral"), nm.get(cold),
                         a["pcode"], a["name"], ch["below"], ch["near"], ch["above"],
                         csvout.category(a["favoured"]), csvout.category(a["obs"]),
                         None if a["hit"] is None else ("yes" if a["hit"] else "no"), a["rpss"],
                         o["map_rpss"] if a["pcode"] == "ET" else None])
    sm = d["summary"]
    nxt = d["next"]
    notes = _notes(
        "frozen-outlooks",
        "Each outlook as the dashboard showed it during its issue month (from the 1st of the month before the season), "
        f"saved once and committed to the repository: {d['repo_url']}",
        f"favoured: the single most likely category at {d['likely_min_pct']}% or more once rounded, as the page called it "
        "(blank on a tie for the top). observed: the season's category "
        "(1991–2020 terciles of the area's seasonal total). rpss: against always a third each (one season, so noisy); "
        "map_rpss (Ethiopia rows): the chance map's skill over every rainy-season cell, area-weighted.",
        f"So far: {sm['frozen']} frozen, {sm['scored']} scored. Next to be frozen: {nxt['season_label']} {nxt['year']} "
        f"on {nxt['issued']}.",
        "Source: CHIRPS v3.0 seasonal rainfall; NMME forecasts from NOAA CPC.",
        blank="Blank observed, favoured_came and rpss cells: the season is not in yet (or no category was favoured).",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), "frozen-outlooks.csv")


@router.get("/nmme-record.csv", response_class=Response)
def nmme_record_csv(index: Literal["dmi", "nino34"] = Query("dmi")) -> Response:
    """Every archived NMME-mean 3-month forecast of the DMI or Niño 3.4, with what came."""
    try:
        rows_in = nmme_record.forecasts(index)
    except nmme_record.RecordUnavailable as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    meta = nmme_record.INDEX[index]
    cats = meta["cats"]
    cols = ["run", "lead_months", "season_centre", "forecast_c", "observed_c",
            *[f"pct_{c}" for c in cats], "forecast_phase", "observed_phase"]
    rows = [[
        r["run"], r["lead"], r["centre"], round(r["forecast"], 2),
        None if r["observed"] is None else round(r["observed"], 2),
        *[r["probs"][c] for c in cats], r.get("fc_cat"), r.get("obs_cat"),
    ] for r in rows_in]
    notes = _notes(
        "nmme-record",
        f"{meta['label']}: NMME multi-model-mean 3-month forecasts, centred lead_months after the run month, against "
        "the observed CPC index over the same 3 months (°C, 1991–2020 base).",
        f"Phases: beyond ±{meta['threshold']} °C. Chances as the dashboard gives them: a normal distribution around "
        f"the forecast with NMME's typical error at that lead{' (for the IOD, growing with the forecast size)' if index == 'dmi' else ''}, {meta['error_note']}.",
        "Source: NOAA CPC NMME real-time ensemble-mean anomalies; NOAA CPC monthly indices.",
        blank="Blank observed cells: those months have not all been observed yet.",
        page_query=f"&index={index}" if index != "dmi" else "",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"nmme-record-{index}.csv")


# --- Alerts ------------------------------------------------------------------------------


@router.get("/alerts.csv", response_class=Response)
def alerts_csv(region: str | None = Query(None), kinds: str | None = Query(None)) -> Response:
    """The alerts, newest first."""
    f = alert_routes.alert_list(region=region, kinds=kinds)
    cols = ["date", "area", "category", "kind", "title", "summary", "link", "id"]

    def link(s: str) -> str:
        # No "#section": the file must read with pd.read_csv(..., comment="#").
        s = s.split("#")[0]
        return s if s.startswith("http") else SITE_URL + s

    rows = [[e["date"], e.get("area"), e.get("category"), e["kind"], e["title"], e.get("summary"),
             link(e["link"]), e["id"]] for e in f["entries"]]
    notes = _notes(
        "alerts",
        f"{f['name']}: every alert, newest first, each dated when it could first be known (UTC).",
        f"Data through the {f['last_dekad']} dekad; feed updated {f['updated']}." if f.get("last_dekad") else None,
        blank="Blank area: an alert about ENSO, not a place.",
        page_query=f"?region={region}" if region and region != "ET" else "",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"alerts-{region or 'ET'}.csv")
