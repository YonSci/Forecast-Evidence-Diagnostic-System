"""CSV downloads of the dashboard's main tables: GET /api/downloads lists
them, GET /api/downloads/<name>.csv serves one.

Each is built from the very endpoint the page reads (same caches, same
validation), so a file holds what the page showed at that moment. See
app/services/csvout.py for the file layout.
"""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query, Response

from app.routers import alerts as alert_routes
from app.routers import rainfall as rain_routes
from app.routers.rainfall import Season
from app.services import csvout
from app.services.alerts import SITE_URL
from app.services.ocean import updater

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
                       "neutral and La Niña seasons, the outlook for the next one and its past skill.",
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
        "name": "track-record",
        "title": "Outlook track record, season by season",
        "description": "Every past season since 1981 for Ethiopia or a region: the ENSO odds a month before, the "
                       "outlook's chances of each category (both versions), the favoured category and what fell.",
        "page": "/dashboard/track-record",
        "params": {"season": "belg, kiremt (default) or ond", "region": "region pcode, or ET (default)"},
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
        f"From the Forecast Evidence and Diagnostic System, {SITE_URL}{d['page']}{page_query}",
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


@router.get("/regions.csv", response_class=Response)
def regions_csv(season: Season = Query("kiremt")) -> Response:
    """Each region: drought now, its record by ENSO phase, the outlook and its skill."""
    s = rain_routes.regions_summary(season=season)
    cols = [
        "pcode", "region", "area_km2", "drought_month", "spi3", "spi12", "pct_in_drought", "pct_assessed",
        "season", "normal_mm", "pct_area_with_season", "minor_season",
        *[f"anom_pct_{p}" for p in _PHASES],
        *[f"{p}_{c}" for p in _PHASES for c in ("seasons", "below", "near", "above")],
        "outlook_pct_below", "outlook_pct_near", "outlook_pct_above",
        "skill_rpss", "skill_hit_pct", "skill_seasons",
        "latest_year", "latest_anom_pct", "latest_category", "latest_enso_phase",
    ]
    rows = []
    for r in s["regions"]:
        se = r.get("season") or {}
        rows.append([
            r["pcode"], r["name"], r.get("area_km2"),
            _get(r, "drought", "month"), _get(r, "drought", "spi3"), _get(r, "drought", "spi12"),
            _get(r, "drought", "pct_in_drought"), _get(r, "drought", "assessed_pct"),
            s["season_label"], se.get("normal_mm"), se.get("rainy_share_pct"), se.get("minor"),
            *[_get(se, "anom_pct", p) for p in _PHASES],
            *[_get(se, "by_phase", p, c) for p in _PHASES for c in ("n", "below", "near", "above")],
            _get(se, "outlook", "below"), _get(se, "outlook", "near"), _get(se, "outlook", "above"),
            _get(se, "skill", "rpss"), _get(se, "skill", "hit_pct"), _get(se, "skill", "n"),
            _get(se, "latest", "year"), _get(se, "latest", "anom_pct"),
            csvout.category(_get(se, "latest", "category")), _get(se, "latest", "enso"),
        ])
    nm = s.get("nmme") or {}
    notes = _notes(
        "regions",
        f"Season: {s['season_label']}. Drought: SPI-3 and SPI-12 for {s['drought_month']}; pct_in_drought is the share "
        "of the region's assessed area with SPI-3 at or below -1.",
        f"Normals and terciles: {s['base']}. anom_pct_*: mean rainfall anomaly (% of normal) in past seasons of each "
        "ENSO phase; *_seasons and *_below/near/above: how many such seasons and how they fell.",
        f"Outlook: the NMME {nm['run']} run gives El Niño {nm['el_nino']}%, neutral {nm['neutral']}%, La Niña "
        f"{nm['la_nina']}% for {s['season_label']} {nm['year']}" + (f" (covering {nm['covered']} only)" if nm.get("partial") else "")
        + "; outlook_pct_* are the chances of each category from past seasons with those odds." if nm.get("run") else None,
        "skill_rpss: the outlook's ranked probability skill score in past seasons (0 = no better than climatology).",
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
        "Source: CHIRPS v2.0 dekadal rainfall (UCSB Climate Hazards Center), 0.25° area means.",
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


# --- Track record ---------------------------------------------------------------------


@router.get("/track-record.csv", response_class=Response)
def track_record_csv(season: Season = Query("kiremt"), region: str = Query("ET")) -> Response:
    """One area's season-by-season record of the ENSO rainfall outlook."""
    a = rain_routes.outlook_track_record_area(season=season, region=region)
    cats = ("below", "near", "above")
    cols = ["year", "enso_phase", "oni", "oni_season", "outlook_issued",
            "enso_odds_el_nino", "enso_odds_neutral", "enso_odds_la_nina",
            *[f"beforehand_pct_{c}" for c in cats], *[f"knowing_pct_{c}" for c in cats],
            "favoured_beforehand", "favoured_knowing", "observed"]
    rows = [[
        r["year"], r.get("phase"), r.get("oni"), r.get("oni_season"), r.get("issued"),
        _get(r, "enso_odds", "el_nino"), _get(r, "enso_odds", "neutral"), _get(r, "enso_odds", "la_nina"),
        *[_get(r, "beforehand", c) for c in cats], *[_get(r, "knowing", c) for c in cats],
        csvout.category(_get(r, "favoured", "beforehand")), csvout.category(_get(r, "favoured", "knowing")),
        csvout.category(r.get("obs")),
    ] for r in a["rows"]]
    sb, sk = _get(a, "summary", "beforehand") or {}, _get(a, "summary", "knowing") or {}
    notes = _notes(
        "track-record",
        f"{a['name']}, {a['season_label']}, every season since 1981 (each scored leaving that season out).",
        "beforehand: with only the ENSO odds known a month before the season; knowing: knowing the ENSO phase the "
        f"season had. A category is favoured when its chance is at least {a['likely_min_pct']}%.",
        f"Scores: beforehand RPSS {sb.get('rpss')}, {sb.get('hits')} hits in {sb.get('calls')} calls; knowing RPSS "
        f"{sk.get('rpss')}, {sk.get('hits')} hits in {sk.get('calls')} calls.",
        "Source: CHIRPS v2.0 seasonal rainfall; ENSO odds from NOAA's ONI history.",
        blank="Blank favoured_* cells: no category reached that chance.",
        page_query=f"?season={season}" + (f"&region={region}" if region != "ET" else ""),
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"track-record-{season}-{region}.csv")


# --- Alerts ------------------------------------------------------------------------------


@router.get("/alerts.csv", response_class=Response)
def alerts_csv(region: str | None = Query(None), kinds: str | None = Query(None)) -> Response:
    """The alerts, newest first."""
    f = alert_routes.alert_list(region=region, kinds=kinds)
    cols = ["date", "area", "category", "kind", "title", "summary", "link", "id"]
    rows = [[e["date"], e.get("area"), e.get("category"), e["kind"], e["title"], e.get("summary"),
             e["link"] if e["link"].startswith("http") else SITE_URL + e["link"], e["id"]] for e in f["entries"]]
    notes = _notes(
        "alerts",
        f"{f['name']}: every alert, newest first, each dated when it could first be known (UTC).",
        f"Data through the {f['last_dekad']} dekad; feed updated {f['updated']}." if f.get("last_dekad") else None,
        blank="Blank area: an alert about ENSO, not a place.",
        page_query=f"?region={region}" if region and region != "ET" else "",
    )
    return csvout.response(csvout.to_csv(notes, cols, rows), f"alerts-{region or 'ET'}.csv")
