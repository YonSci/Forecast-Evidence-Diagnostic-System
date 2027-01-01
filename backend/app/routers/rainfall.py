"""Observed Ethiopian seasonal rainfall (CHIRPS) by ENSO / IOD phase -- the
ENSO & Rainfall tab. See app/services/rainfall/enso_rain.py."""
from __future__ import annotations

from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.services.rainfall import bulletin, drought, dry_spells, enso_rain, frozen, onset, outlook, regions, roni_check, season_end, season_progress, track_record

router = APIRouter(prefix="/api/rainfall", tags=["observed rainfall by ENSO phase"])

Season = Literal["belg", "kiremt", "ond"]


@lru_cache(maxsize=256)
def _composite(season: str, years: tuple[int, ...]) -> dict:
    return enso_rain.composite(season, list(years))


def _unavailable(exc: Exception) -> HTTPException:
    return HTTPException(status_code=404, detail=str(exc))


@router.get("/enso-composite")
def enso_composite(
    season: Season = Query("kiremt"),
    enso: Literal["any", "El Niño", "La Niña", "Neutral"] = Query("El Niño"),
    min_strength: Literal["weak", "moderate", "strong", "very strong"] = Query("weak", description="El Niño / La Niña only"),
    iod: Literal["any", "Positive", "Neutral", "Negative"] = Query("any"),
    years: str | None = Query(None, description="Comma-separated years; overrides the ENSO / IOD filter (e.g. analog years)"),
) -> dict:
    """Rainfall in the chosen years as a % change from the 1991-2020 normal
    and as the share of those years below / near / above normal (1991-2020
    terciles) at each 0.25-degree cell, plus an Ethiopia summary."""
    try:
        if years:
            try:
                chosen = [int(y) for y in years.split(",") if y.strip()]
            except ValueError as exc:
                raise HTTPException(status_code=422, detail="years must be comma-separated integers") from exc
            label = {"years": chosen}
        else:
            chosen = enso_rain.select_years(season, enso, min_strength, iod)
            label = {"enso": enso, "min_strength": min_strength, "iod": iod}
        out = dict(_composite(season, tuple(sorted(set(chosen)))))
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc
    out["filter"] = label
    return out


@router.get("/history")
def rainfall_history(
    season: Season = Query("kiremt"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=360),
) -> dict:
    """Every year's seasonal rainfall at a point (~0.75-degree box around it)
    or, without lat/lon, the Ethiopia average, with each year's ENSO and IOD
    phase for that season."""
    try:
        return enso_rain.history(season, lat, lon)
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/analogs")
def rainfall_analogs(
    window: int = Query(6, ge=3, le=12, description="Months of ONI to match"),
    k: int = Query(5, ge=1, le=10, description="Number of analog years"),
) -> dict:
    """Past years whose ONI path over the same calendar months best matches
    this year's, with the ENSO phase and Ethiopia-average rainfall of their
    next two seasons."""
    try:
        return enso_rain.analogs(window, k)
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@lru_cache(maxsize=8)
def _joint(season: str, latest: tuple[str | None, str | None]) -> dict:
    return enso_rain.joint(season)


@router.get("/enso-iod")
def enso_iod(season: Season = Query("ond")) -> dict:
    """Both oceans together: the Ethiopia-average rainfall of past seasons in
    every ENSO x IOD combination (e.g. El Niño with and without a positive
    IOD), as a % of normal and as below / near / above-normal counts."""
    try:
        out = dict(_joint(season, _latest_months()))
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc
    return out


def _latest_months() -> tuple[str | None, str | None]:
    return outlook.latest_months()


@lru_cache(maxsize=16)
def _outlook(season: str, driver: str, latest: tuple[str | None, str | None]) -> dict:
    # Keyed on _latest_months(), so a newly finished season is picked up.
    return outlook.build(season, driver)


@lru_cache(maxsize=4)
def _drivers(latest: tuple[str | None, str | None]) -> dict:
    return {"seasons": [outlook.compare_drivers(s) for s in ("belg", "kiremt", "ond")]}


@router.get("/outlook/drivers")
def rainfall_outlook_drivers() -> dict:
    """Which ocean to use for each season's rainfall outlook: the
    leave-one-out skill of ENSO alone, the IOD alone and two ways of using
    both (seasons of the same ENSO and IOD phase; half of each), on the
    same past seasons, and the better single ocean (none if neither beat
    climatology)."""
    try:
        return _drivers(_latest_months())
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/outlook")
def rainfall_outlook(
    season: Season = Query("belg"),
    driver: Literal["enso", "iod", "auto"] = Query(
        "enso",
        description="enso: El Niño / neutral / La Niña; iod: positive / neutral / negative Indian Ocean Dipole; "
        "auto: the one with the better record for the season (see /outlook/drivers).",
    ),
    summary: bool = Query(False, description="Ethiopia averages and skill only, without the grids."),
) -> dict:
    """Rainfall outlook from an ocean driver: for each ENSO phase (or IOD
    phase with driver=iod), the chance of a below / near / above-normal
    season at each cell (how often it happened in past seasons of that
    phase, shrunk towards 1/3), their Ethiopia averages, the leave-one-out
    hindcast skill (RPSS) of the method, and the NMME phase probabilities
    for the next such season, if NMME covers it. The page combines the
    phases with the NMME (or the user's) probabilities."""
    auto = driver == "auto"
    if auto:
        driver = outlook.season_driver(season)
    try:
        out = dict(_outlook(season, driver, _latest_months()))
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc
    if summary:
        for k in ("lats", "lons", "bounds"):
            out.pop(k, None)
        out["conditional"] = {
            ph: {k: v for k, v in c.items() if not k.startswith("p_")} for ph, c in out["conditional"].items()
        }
        out["skill"] = {k: v for k, v in out["skill"].items() if k not in ("rpss", "hit_pct")}
    out["nmme"] = outlook.nmme_phase_probs(season, driver)
    out["driver_auto"] = auto
    return out


# --- Drought monitor (SPI) -------------------------------------------------

def _scale(scale: int) -> int:
    if scale not in drought.SCALES:
        raise HTTPException(status_code=422, detail=f"scale must be one of {list(drought.SCALES)}")
    return scale


@router.get("/spi")
def spi_map(
    scale: int = Query(3, description="SPI timescale in months: 1, 3, 4, 6 or 12"),
    month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$", description="YYYY-MM; default the latest"),
) -> dict:
    """Standardized Precipitation Index over Ethiopia for one month: the
    grid (blank in the dry season), the share of Ethiopia in each WMO class,
    and how this month's drought area ranks against the same month since 1981."""
    try:
        return drought.spi_map(_scale(scale), month)
    except drought.DroughtUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/spi/series")
def spi_series(scale: int = Query(3)) -> dict:
    """Every month since 1981: the % of Ethiopia (where it is the rainy
    season) in each SPI class, the area-mean SPI, the ENSO phase, and the
    worst droughts on record."""
    try:
        return drought.spi_series(_scale(scale))
    except drought.DroughtUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/spi/point")
def spi_point(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    scale: int = Query(3),
) -> dict:
    """SPI at the grid cell nearest a point, every month since 1981."""
    try:
        return drought.spi_point(_scale(scale), lat, lon)
    except drought.DroughtUnavailable as exc:
        raise _unavailable(exc) from exc


# --- Regional summaries ------------------------------------------------------


@lru_cache(maxsize=16)
def _regions_summary(season: str, data_key: tuple, events_month: str | None) -> dict:
    # Keyed on the monthly-data files and the ENSO list, which is all that changes.
    out = regions.summary(season)
    # Beside each region's live outlook: the category it favours now, and how
    # often that region's past calls of it came (track_record.favoured_calls).
    try:
        fc = track_record.favoured_calls(season, out["driver"])
    except (track_record.TrackUnavailable, enso_rain.RainfallUnavailable):
        fc = None
    out["calls_basis"] = None if fc is None else {"version": fc["version"], "first_year": fc["first_year"],
                                                  "min_calls": track_record.CALL_MIN}
    for r in out["regions"]:
        dv = r["season"]["driven"]
        fav, tied = track_record.live_favoured(dv.get("outlook"))
        rec = (fc or {}).get("areas", {}).get(r["pcode"])
        dv["favoured"] = fav
        dv["favoured_tie"] = tied
        dv["calls"] = None if rec is None else {"all": rec["all"], "now": None if fav is None else rec[track_record._CALL_KEYS[fav]]}
    return out


@router.get("/regions")
def regions_summary(season: Season = Query("kiremt")) -> dict:
    """Each of Ethiopia's regions: drought now (SPI-3 / SPI-12), the season's
    normal rainfall and its record in past El Niño / neutral / La Niña seasons,
    the NMME-weighted outlook for the next such season and its past skill."""
    from app.services.ocean import enso_events

    try:
        ev = enso_events.load_events() or {}
        return _regions_summary(season, drought._key(), ev.get("latest_month"))
    except (regions.RegionsUnavailable, enso_rain.RainfallUnavailable, drought.DroughtUnavailable) as exc:
        raise _unavailable(exc) from exc


@router.get("/regions/{pcode}")
def region_detail(pcode: str, season: Season = Query("kiremt")) -> dict:
    """One region: its seasonal rainfall in every year with the ENSO phase,
    and its area-mean SPI-3 every month."""
    try:
        return regions.detail(pcode, season)
    except (regions.RegionsUnavailable, enso_rain.RainfallUnavailable, drought.DroughtUnavailable) as exc:
        raise _unavailable(exc) from exc


# --- Season so far (dekadal) -----------------------------------------------

_PROGRESS_ERRORS = (season_progress.ProgressUnavailable, regions.RegionsUnavailable, enso_rain.RainfallUnavailable)


@lru_cache(maxsize=32)
def _progress(season: str | None, year: int | None, data_key: tuple, events_month: str | None) -> dict:
    # Keyed on the dekad files and the ENSO list, which is all that changes.
    return season_progress.overview(season, year)


@router.get("/season-progress")
def season_progress_overview(
    season: Season | None = Query(None, description="Default: the season holding the latest dekad"),
    year: int | None = Query(None, ge=1981, le=2100),
) -> dict:
    """The rainy season to date, from CHIRPS dekads: % of the 1991-2020
    normal to date and its tercile at every cell, the same for Ethiopia and
    each region, and how past seasons that stood where Ethiopia stands ended."""
    from app.services.ocean import enso_events

    try:
        ev = enso_events.load_events() or {}
        return _progress(season, year, season_progress._key(), ev.get("latest_month"))
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@router.get("/season-end/reliability")
def season_end_reliability(season: Season = Query("kiremt")) -> dict:
    """Are the end-of-season outlook's chances honest? Every chance it gave
    in past seasons (each category, Ethiopia and every region, each season
    left out of its own odds), grouped by size for each third of the season,
    against how often that category came, with 90% ranges from resampling
    seasons."""
    try:
        return season_end.reliability_record(season)
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@router.get("/season-progress/series")
def season_progress_series(
    season: Season | None = Query(None),
    year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
) -> dict:
    """Running season totals dekad by dekad for Ethiopia, a region or a
    point: this year, the normal, the near-normal band, the record low and
    high, and the closest past seasons."""
    try:
        return season_progress.series(season, year, region, lat, lon)
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@lru_cache(maxsize=32)
def _onset(season: str | None, year: int | None, data_key: tuple, events_month: str | None) -> dict:
    return onset.overview(season, year)


@router.get("/onset")
def onset_overview(
    season: Season | None = Query(None, description="Default: the season holding the latest dekad"),
    year: int | None = Query(None, ge=1981, le=2100),
) -> dict:
    """When the rains started, from CHIRPS dekads (the FEWS NET
    start-of-season rule): at every cell this season's onset, its usual
    date (1991-2020 median) and whether it was early, on time, late or has
    not come yet; the same as shares of Ethiopia and of each region."""
    from app.services.ocean import enso_events

    try:
        ev = enso_events.load_events() or {}
        return _onset(season, year, season_progress._key(), ev.get("latest_month"))
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@router.get("/onset/series")
def onset_series(
    season: Season | None = Query(None),
    year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
) -> dict:
    """Onset detail for a point (dekad rain against normal, the onset,
    false starts, dry dekads, and its onset every year) or for Ethiopia or a
    region (the share of it where the rains had started by each dekad, and
    the dekad they reached half of it every year), with counts by ENSO phase."""
    try:
        return onset.series(season, year, region, lat, lon)
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc



@lru_cache(maxsize=32)
def _dry_spells(season: str | None, year: int | None, data_key: tuple, events_month: str | None) -> dict:
    return dry_spells.overview(season, year)


@router.get("/dry-spells")
def dry_spells_overview(
    season: Season | None = Query(None, description="Default: the season holding the latest dekad"),
    year: int | None = Query(None, ge=1981, le=2100),
) -> dict:
    """Dry spells since the rains started, from CHIRPS dekads: a dry dekad
    brings under half its 1991-2020 normal (where that is at least 20 mm),
    a dry spell is two or more in a row. At every cell the longest run so
    far, the run going on now and how many 1991-2020 seasons had one as long
    by this point; for Ethiopia and each region the share of the started
    area that has had a dry spell, against 1991-2020 and by ENSO phase."""
    from app.services.ocean import enso_events

    try:
        ev = enso_events.load_events() or {}
        return _dry_spells(season, year, season_progress._key(), ev.get("latest_month"))
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@router.get("/dry-spells/series")
def dry_spells_series(
    season: Season | None = Query(None),
    year: int | None = Query(None, ge=1981, le=2100),
    region: str | None = Query(None, description="Region pcode (ET for Ethiopia, the default)"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
) -> dict:
    """Dry-spell detail for a point (this year's dekads, the dry ones and
    the runs, and the longest spell every year) or for Ethiopia or a region
    (the share of the started area in a dry spell dekad by dekad, against
    1991-2020 and past El Niño and La Niña seasons, and in every year)."""
    try:
        return dry_spells.series(season, year, region, lat, lon)
    except _PROGRESS_ERRORS as exc:
        raise _unavailable(exc) from exc


@router.get("/track-record")
def outlook_track_record(season: Season = Query("kiremt")) -> dict:
    """How the ENSO rainfall outlook would have done in every past season
    (leave-one-out), with the ENSO odds as they could be known a month
    before the season and knowing the phase it had: RPSS and hits for
    Ethiopia and each region, RPSS maps, the ENSO forecast's own record and
    a reliability table."""
    try:
        return track_record.overview(season)
    except (track_record.TrackUnavailable, enso_rain.RainfallUnavailable) as exc:
        raise _unavailable(exc) from exc


@router.get("/track-record/area")
def outlook_track_record_area(
    season: Season = Query("kiremt"),
    region: str = Query("ET", description="Region pcode, or ET for Ethiopia"),
) -> dict:
    """One area's season-by-season record: the ENSO odds a month before,
    the outlook's chances of each category (both versions), the favoured
    category and what fell."""
    try:
        return track_record.area(season, region)
    except (track_record.TrackUnavailable, enso_rain.RainfallUnavailable) as exc:
        raise _unavailable(exc) from exc

@router.get("/track-record/nmme")
def outlook_track_record_nmme(
    season: Season = Query("ond"),
    region: str = Query("ET", description="Region pcode, or ET for Ethiopia"),
) -> dict:
    """The rainfall outlook with NMME's archived odds as they stood a month
    before the season (2018 on): driven by ENSO with NMME's Nino 3.4 odds
    and by the IOD with its IOD odds (calibrated without the year), next to
    the stand-in ENSO odds and to knowing either phase, on the same seasons:
    Ethiopia and every region, and the chosen area season by season. Only a
    handful of seasons, so indicative."""
    try:
        return track_record.nmme_record(season, region)
    except (track_record.TrackUnavailable, enso_rain.RainfallUnavailable) as exc:
        raise _unavailable(exc) from exc


# The first name of /track-record/nmme, when it scored the IOD alone.
router.add_api_route("/track-record/iod", outlook_track_record_nmme, methods=["GET"], include_in_schema=False)


# --- Regional bulletin -------------------------------------------------------


@lru_cache(maxsize=32)
def _bulletin(region: str, data_key: tuple) -> dict:
    return bulletin.bulletin(region)


@router.get("/outlook/issue")
def outlook_issue() -> dict:
    """The outlook being issued today, as the freezing job saves it: the
    season due (from the 1st of the month before it to the day before it
    starts), its snapshot (the ocean it follows, NMME's odds, Ethiopia's and
    each region's chances, the chance at every cell; None if NMME doesn't
    cover it yet) with `fresh` (NMME's run no older than the month before
    issue), and the next outlook to be issued."""
    try:
        return frozen.issue_now()
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/track-record/frozen")
def outlook_track_record_frozen() -> dict:
    """Every outlook saved as it was issued (committed to the repository,
    never changed), scored once its season is complete: RPSS and whether
    the favoured category came for Ethiopia and each region, and the chance
    map's skill; with the totals and the next outlook to be frozen."""
    try:
        return frozen.record()
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@lru_cache(maxsize=4)
def _roni(latest: tuple[str | None, str | None], through: tuple[str | None, str | None]) -> dict:
    # Keyed on the finished seasons and how far each index runs.
    return roni_check.overview()


@router.get("/track-record/roni")
def outlook_track_record_roni() -> dict:
    """Would NOAA's Relative Oceanic Niño Index (RONI) make the ENSO outlook
    better? For each season, the outlook's leave-one-out skill with past
    seasons classed by the ONI and by the RONI (the same way, on the same
    seasons), a 90% bootstrap interval on the difference, a verdict fixed in
    advance, and the seasons whose class changes."""
    try:
        through = (roni_check.latest_season(roni_check.oni_series()), roni_check.latest_season(roni_check.roni_series()))
        return _roni(_latest_months(), through)
    except enso_rain.RainfallUnavailable as exc:
        raise _unavailable(exc) from exc


@router.get("/bulletin")
def regional_bulletin(region: str = Query("ET", description="Region pcode, or ET for Ethiopia")) -> dict:
    """One-page bulletin for Ethiopia or a region: the season so far and how
    past seasons that started the same way ended, when the rains started,
    drought now (SPI-3 / SPI-12), ENSO now and the ENSO-based odds for the
    coming seasons, with the key messages in plain language."""
    try:
        return _bulletin(region, bulletin.data_key())
    except (bulletin.BulletinUnavailable, *_PROGRESS_ERRORS, drought.DroughtUnavailable) as exc:
        raise _unavailable(exc) from exc
