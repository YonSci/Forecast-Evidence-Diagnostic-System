import { Link } from "react-router-dom";
import { API_BASE } from "../api/client";

interface EndpointDoc {
  method: string;
  path: string;
  desc: string;
}

const ENDPOINTS: { group: string; items: EndpointDoc[] }[] = [
  {
    group: "Meta",
    items: [
      { method: "GET", path: "/api/meta", desc: "Regions, variables, initializations (with their valid periods), and period labels — drives every selector in the app." },
      { method: "GET", path: "/api/health", desc: "Is the API up, plus startup: when the server started, whether its start-up build is still running (warming) and its first rainfall check still to finish (checking), and what the rainfall loaded runs to (rain_through, rain_from_seed when it is the copy stored with the app). The page's server bar uses it." },
    ],
  },
  {
    group: "Anomaly",
    items: [
      { method: "GET", path: "/api/anomaly?init=&region=&variable=", desc: "All periods valid for the given initialization, for one region/variable — feeds the chart and stat tiles." },
      { method: "GET", path: "/api/anomaly/table?init=&region=", desc: "Full readout rows; region=all returns every region." },
      { method: "GET", path: "/api/anomaly/overlay?init=&region=&period=&variable=", desc: "Geo-referenced image overlay metadata (url, bounds, vmin/vmax, unit) for the Leaflet map, or { available: false }." },
    ],
  },
  {
    group: "Evidence",
    items: [
      { method: "GET", path: "/api/evidence/matrix?source=&domain=&period=&q=", desc: "The full integrated NMME + CFSv2 + ERA5 evidence matrix, filterable." },
      { method: "GET", path: "/api/evidence/summary", desc: "Weighted score, dry/wet support counts, and overall classification by period." },
    ],
  },
  {
    group: "Atmospheric",
    items: [
      { method: "GET", path: "/api/atmospheric/tej-climatology", desc: "ERA5 1991-2020 Tropical Easterly Jet strength climatology." },
      { method: "GET", path: "/api/atmospheric/moisture-flux?domain=", desc: "ERA5 850 hPa moisture flux / convergence." },
      { method: "GET", path: "/api/atmospheric/vertical-divergence?domain=", desc: "ERA5 omega500/700 and 200 hPa divergence climatology." },
      { method: "GET", path: "/api/atmospheric/cfsv2?domain=", desc: "Raw CFSv2 NOMADS dynamic diagnostics." },
    ],
  },
  {
    group: "Oceanic",
    items: [
      { method: "GET", path: "/api/oceanic/sst-proxy", desc: "Nino3.4 / IOD-West / IOD-East / DMI proxies from NMME tmpsfc, with classification." },
      { method: "GET", path: "/api/drivers/indices", desc: "Observed monthly ENSO/IOD indices from NOAA (CPC Niño, ERSSTv5 IOD/DMI) since 1982, an OISST month-to-date provisional value, the derived ENSO/IOD state, and update status." },
      { method: "GET", path: "/api/data-status", desc: "How current each live source is (CHIRPS dekads and months, NOAA ocean indices, ONI and the ENSO alert, ENSO diagnostics, NMME): the latest period held, the last and next check, the next release and whether it is late, and the last error in plain words; plus when the decision record was built, and the job that saves each outlook as issued (the last saved, the next due, late if one goes unsaved). Shown on Methodology & data." },
      { method: "GET", path: "/api/drivers/status", desc: "When NOAA was last checked, the result, whether a check is running, and when the next automatic check (every 6 h) is due. `rainfall` gives the same for the CHIRPS downloads (months and dekads): status, error, last and next check (an hour after an error), and the latest period held." },
      { method: "GET", path: "/api/drivers/enso-events", desc: "Historical El Niño / La Niña / neutral years since 1950 from NOAA CPC's ONI, classified separately for Kiremt (JJAS) and Belg (FMAM), plus the NOAA ONI episodes (peak, strength, start and end seasons), the full ONI series, the latest weekly Niño 3.4, NOAA's ENSO Alert System status, and the current event stage (onset, growing, near peak, decaying, ended) with how past events of similar strength wound down." },
      { method: "GET", path: "/api/drivers/nmme-record?index=dmi&season=ond", desc: "NMME's track record for the IOD (index=dmi) or Niño 3.4 (nino34), every archived run since April 2018 against the observed CPC index: typical error, bias, phase named right and skill against climatology by lead 1–7 (all runs, runs started February–May, the rest), a reliability table (for the IOD, each year's chances from the calibration refitted without that year, next to the odds given before it), the forecast and observed 3-month values at each lead, and for each year's Belg, Kiremt or Bega the chances from the runs 1–3 months before against what came." },
      { method: "GET", path: "/api/drivers/enso-outlook", desc: "ENSO and IOD outlook from NOAA's latest NMME run: each model's ensemble-mean Niño 3.4 and DMI by month for up to 9 months, the multi-model mean, the chance of La Niña / neutral / El Niño and of a negative / neutral / positive IOD (DMI ±0.4 °C; its error width grows with the forecast DMI, calibrated on NMME's archive) for each 3-month season and for the coming Belg, Kiremt and Bega, and the last 12 observed months." },
      { method: "GET", path: "/api/drivers/enso-diagnostics", desc: "Atmospheric and below-surface ENSO indicators from NOAA CPC: SOI, OLR near the date line and the central-Pacific trade winds (standardised) with a coupling verdict, the relative ONI next to the ONI, equatorial upper-300 m heat content, and an equatorial SST anomaly time–longitude section (ERSSTv5)." },
      { method: "GET", path: "/api/rainfall/enso-composite?season=belg|kiremt|ond&enso=&min_strength=&iod=&years=", desc: "Observed CHIRPS rainfall in the chosen past seasons (by ENSO phase/strength and IOD phase, or an explicit year list) as % of the 1991–2020 normal and as the share of years below/near/above normal at each 0.25° cell, plus an Ethiopia summary." },
      { method: "GET", path: "/api/rainfall/enso-iod?season=belg|kiremt|ond", desc: "Both oceans together: the Ethiopia-average rainfall of past seasons (1982 on) in every ENSO phase × IOD phase combination, with the totals of each, as % of the 1991–2020 normal and as below/near/above-normal counts, with the years." },
      { method: "GET", path: "/api/rainfall/history?season=&lat=&lon=", desc: "Every year's seasonal rainfall at a point (~0.75° box) or the Ethiopia average, with each season's ENSO and IOD phase." },
      { method: "GET", path: "/api/rainfall/outlook/drivers", desc: "Which ocean to use for each season's rainfall outlook: the leave-one-out skill (RPSS over the map and for the Ethiopia average, and the share of the rainy area beating climatology) of ENSO alone, the IOD alone and two ways of using both (past seasons of the same ENSO and IOD phase, pulled towards the two single-ocean odds; half of each), on the same seasons since 1982, and the better single ocean (best; null if neither beat climatology). The outlook opens on it unless an ocean is picked." },
      { method: "GET", path: "/api/rainfall/outlook?season=belg&driver=enso|iod|auto", desc: "Ocean-driver rainfall outlook: for El Niño, neutral and La Niña (or, with driver=iod, a positive, neutral or negative Indian Ocean Dipole; with driver=auto, whichever has the better record for the season), the chance of a below / near / above-normal season (1991–2020 terciles) at every CHIRPS cell and for Ethiopia, from past seasons of that phase shrunk towards 1/3. For Ethiopia, ethiopia is the chance for its average rainfall (from the area-mean series), and area_share is the expected share of the rainy area in each local category (the cell chances averaged over the area); the method's leave-one-out skill (RPSS, hit rate); and NMME's odds of each phase for the next such season. The page weights the phases by those odds. Add summary=1 for the Ethiopia averages without the grids." },
      { method: "GET", path: "/api/rainfall/spi?scale=3&month=2026-10", desc: "Drought monitor: the Standardized Precipitation Index (SPI-1, 3, 4, 6 or 12) over Ethiopia for one month (default the latest) from CHIRPS, gamma-fitted against 1991–2020 at each 0.25° cell (blank in the dry season), the share of Ethiopia in each WMO class, and how that month's drought area ranks against the same month since 1981." },
      { method: "GET", path: "/api/rainfall/spi/series?scale=3", desc: "Every month since 1981: the % of Ethiopia (where it is the rainy season) at SPI ≤ −1, −1.5, −2 and ≥ +1, +1.5, +2, the area-mean SPI, the ENSO phase (NOAA episodes), and the worst droughts on record (peak month, area, how long it stayed widespread)." },
      { method: "GET", path: "/api/rainfall/spi/point?lat=9&lon=38.75&scale=3", desc: "SPI at the 0.25° cell nearest a point for every month since 1981, with that cell's normal monthly rainfall." },
      { method: "GET", path: "/api/rainfall/regions?season=kiremt", desc: "Each of Ethiopia's regions (OCHA admin-1): drought now (area-mean SPI-3 and SPI-12, % of the area at SPI ≤ −1), the season's normal rainfall, its average and below / near / above counts in past El Niño, neutral and La Niña seasons and (iod) in past positive, neutral and negative IOD seasons, the NMME-weighted outlook for the next such season, and that method's leave-one-out skill; plus (driven) the outlook and skill from the ocean with the better record for the season, ENSO or the IOD; and (oceans) the region's own past skill for ENSO alone and the IOD alone and which leads, shown but not used, with ocean_stability: how many regions' preferred ocean held up between the two halves of the record; and beside each live outlook (driven.favoured, driven.calls, calls_basis) how often the region's past calls of the category favoured now came, leave-one-out as in the track record (ENSO odds a month before; for the IOD, knowing the phase), with a Wilson 90% range and a verdict against chance (a third)." },
      { method: "GET", path: "/api/rainfall/regions/ETH.003?season=kiremt", desc: "One region: its seasonal rainfall in every year since 1981 with the ENSO phase and (1982 on) the IOD phase and season-mean DMI, and its area-mean SPI-3 every month." },
      { method: "GET", path: "/api/rainfall/season-progress?season=ond&year=2026", desc: "Season so far (default: the season holding the latest dekad): rainfall since the season began from CHIRPS v3.0 dekads (the latest ones preliminary) as % of the 1991–2020 normal for the same dekads and its tercile at each 0.25° cell; the same for Ethiopia and each region with the rank since 1981 and the rain still needed for a normal season; and how past seasons in the same tercile at this point ended; while the season is under way, the end-of-season outlook (`end`): the chance of ending below, near or above normal and the likely final total at each cell (map of the favoured category) and for Ethiopia and each region, from the rain so far plus the rest of every past season weighted towards the same ENSO phase, with its leave-one-out skill at this point." },
      { method: "GET", path: "/api/rainfall/season-end/reliability?season=kiremt", desc: "Are the end-of-season chances honest? Every chance the end-of-season outlook gave in past seasons (each category, Ethiopia and every region, after each dekad, each season left out of its own odds), grouped by tenths for the early, middle and late third of the season (`stages`): how many, from how many seasons, the average chance and how often that category came, with its 90% range from resampling seasons, and every chance of 40% or more together (`favoured`)." },
      { method: "GET", path: "/api/rainfall/season-progress/series?season=ond&region=ETH.003", desc: "Running season totals dekad by dekad for Ethiopia (default), a region (pcode) or a point (lat, lon): this year, the normal, the near-normal band (middle third of 1991–2020), the record low and high, and the closest past seasons with how they ended; while the season is under way, the likely rest of the season (10th, 50th and 90th percentile of the scenarios) and the end-of-season odds." },
      { method: "GET", path: "/api/rainfall/onset?season=kiremt&year=2015", desc: "Season onset from CHIRPS dekads with the FEWS NET start-of-season rule (a dekad of at least 25 mm followed by at least 20 mm in the next two): at each 0.25° cell this season's onset dekad, the usual one (1991–2020 median) and whether it came early, on time or late, has not come yet or never came; cells whose rains are usually under way when the season starts are marked apart. For Ethiopia and each region, the shares of the onset area by status and the dekad by which half of it had started." },
      { method: "GET", path: "/api/rainfall/onset/series?season=kiremt&region=ETH.002", desc: "Onset detail for a point (lat, lon: dekad rain against the normal, the onset, false starts and dry dekads after it) or for Ethiopia or a region (the share of the onset area started by each dekad, this year, on average and its range since 1981); with the onset in every year and how often it came early or late in El Niño, neutral and La Niña seasons." },
      { method: "GET", path: "/api/rainfall/dry-spells?season=kiremt&year=2015", desc: "Dry spells since the rains started, from CHIRPS dekads: a dry dekad brings under half its 1991–2020 normal (counted where that normal is at least 20 mm), a dry spell is two or more in a row. At each 0.25° cell the longest run so far, the run going on now and the share of 1991–2020 seasons with one as long by this point; for Ethiopia and each region the share of the started area that has had a dry spell or is in one now, against an average season and past El Niño and La Niña seasons." },
      { method: "GET", path: "/api/rainfall/dry-spells/series?season=kiremt&region=ETH.004", desc: "Dry-spell detail for a point (lat, lon: this year's dekads with the dry ones, the runs and the longest run every year, with counts by ENSO phase) or for Ethiopia or a region (the share of the started area in a dry spell dekad by dekad, this year against 1991–2020 and El Niño and La Niña seasons, and every year since 1981)." },
      { method: "GET", path: "/api/rainfall/track-record?season=kiremt", desc: "Outlook track record (leave-one-out, every season since 1981): RPSS, how often the favoured category came and how often below-normal warnings came true, for Ethiopia and each region, with the ENSO odds a month before the season (a regression on the latest ONI and its trend, standing in for NMME, whose archive starts in 2018; see /track-record/nmme for NMME's own odds since then) and knowing the ENSO phase; RPSS maps for both, the ENSO forecast's own record and a reliability table (pooled over Ethiopia and the regions, with 90% ranges from resampling seasons, and every favoured chance together), the same for the outlook knowing the IOD phase (1982 on), and the ocean the live outlook follows (driver)." },
      { method: "GET", path: "/api/rainfall/track-record/area?season=ond&region=ETH.005", desc: "One area's season-by-season record: the ENSO odds a month before, the outlook's chances of below, near and above normal in both versions, the favoured category and what fell." },
      { method: "GET", path: "/api/rainfall/track-record/frozen", desc: "Every rainfall outlook saved as it was issued (one file per season in the repository, written once by a scheduled GitHub Action and never changed), scored once its season is in: Ethiopia's and each region's chances, the favoured category and what came, RPSS against always a third, the chance map's skill, the totals and the next outlook to be saved." },
      { method: "GET", path: "/api/rainfall/track-record/roni", desc: "Would NOAA's Relative Oceanic Niño Index (RONI) make the ENSO rainfall outlook better? For each season, every past season classed by the ONI and by the RONI in the same way (the 3-month values inside the season, NOAA's episode rule), the outlook's leave-one-out skill with each on the same seasons (RPSS over the map and for the Ethiopia average, and the share of the rainy area above zero), a 90% bootstrap interval on the map difference, a verdict fixed in advance (better or worse only if the map RPSS moves by at least 0.02 and the interval excludes zero), and the seasons classed differently. switch lists the seasons where RONI did clearly better." },
      { method: "GET", path: "/api/rainfall/outlook/issue", desc: "The outlook being issued today, as the freezing job saves it: the season due (from the 1st of the month before it until it starts), its snapshot (the ocean it follows, NMME's odds and run, Ethiopia's and each region's chances, the chance at every cell, the method's settings) with whether NMME's run is fresh, and the next outlook to be issued." },
      { method: "GET", path: "/api/rainfall/track-record/nmme?season=kiremt&region=ETH.002", desc: "The rainfall outlook scored with NMME's archived odds as they stood a month before each season since 2018 (the latest run out on the issue date): driven by ENSO with NMME's Niño 3.4 odds (the published error table) and by the Indian Ocean Dipole with its IOD odds (the calibration refitted without that year), next to the stand-in ENSO odds the rest of the track record uses and to knowing either phase, on the same seasons. RPSS and hits for Ethiopia and each region, the whole record for scale, and the chosen area season by season (NMME's forecasts and odds, what the ocean did, the outlook's chances, the favoured category and what fell). Only about eight seasons, so indicative." },
      { method: "GET", path: "/api/rainfall/bulletin?region=ETH.006", desc: "One-page rainfall bulletin for Ethiopia (ET, the default) or a region: the season so far (% of normal, tercile, rank, projection) and how past seasons that started the same way ended, when the rains started, drought now (SPI-3 / SPI-12), ENSO now (NOAA) and the odds for the coming seasons NMME covers, each from the ocean with the better record for it (driver: enso or iod, with phase_probs), with the key messages written out. Printable at /bulletin?region=…" },
      { method: "GET", path: "/api/alerts?region=ETH.002&kinds=season_dry,onset_late", desc: "Alerts, newest first, each dated when it could first be known: ENSO confirmed, strengthening or ending (enso_start, enso_strength, enso_end), NOAA's latest ENSO status (noaa_alert), an Indian Ocean Dipole beginning or ending (iod_start, iod_end: the monthly DMI two months running beyond ±0.4 °C) and NMME's latest run giving a positive or negative IOD at least a 60% chance for a coming season (iod_outlook), a new NMME run with the rainfall outlook (outlook), a season's rain so far falling into the driest third or ending there (season_dry, season_ended_dry), rains starting late (onset_late), and a third of an area's started part in a dry spell at once (dry_spell), for Ethiopia and every region or one region. Also data_late: a late or failed input that the alerts, decisions or bulletins rely on, or an outlook not frozen in time." },
      { method: "GET", path: "/api/changes?limit=12", desc: "What changed since the last update (the home page and briefing panel): the latest dekad against the one before it for Ethiopia and every region (rain so far changing tercile, the rains starting over more of the onset area, dry spells spreading or easing), drought month on month (SPI-3), a new ONI season or NOAA alert, and for the Indian Ocean a new DMI month, an IOD beginning or ending, and NMME's chance of a positive or negative IOD for a coming season moving 15 points or more since the run before (`iod` gives the latest DMI and the event under way). Ethiopia's numbers now and before, and items ranked worse, better, then news, each with a link and what it compares." },
      { method: "GET", path: "/api/alerts/feed.atom?region=ETH.002", desc: "The same alerts as an Atom 1.0 feed for a feed reader (same region and kinds filters); entries link to the dashboard tab, season and region they are about." },
      { method: "GET", path: "/api/decision?region=ETH.006", desc: "Decision record for Ethiopia (ET, the default) or a region: dry- and wet-stress signals in three timelines (already observed, the rest of this season, the next seasons), each with its rule and source type; a concern level counting the dry signals (not a probability of harm); every region ranked; how far the ENSO-based odds have earned trust (track record); suggested actions with a lead, trigger, impact window and last useful date; people and cropland in the area and under each rainfall condition now (WorldPop 2026, ESA WorldCover 2021), with the exposure layers still missing; the latest alerts; short brief text; and a policy block for the printable policy brief (decisions requested with where, lead and decide-by date, plausible consequences, options compared, the action package, validity, assumptions and sources); and freshness (when the record was built, and updating: true while a newer one is built in the background). Right after a deploy, before any record exists, the answer is 503 with Retry-After. Each outlook carries its tests (track: knowing the phase, the ONI a month before, NMME's archived runs at the issue month); an outlook counts towards an action only with advance skill, otherwise it is listed in scenario_review. stale_inputs: late or failed sources right now." },
      { method: "GET", path: "/api/decision/exposure-map?region=ET", desc: "The cells behind the decision record's exposure counts: people (WorldPop 2026 projection) and cropland km² (ESA WorldCover 2021) in each 0.25° cell of Ethiopia or a region, each with bit flags for the rainfall conditions that hold there now (keys gives the bit order: dry now, rain so far in the driest third, SPI-3 and SPI-12 at or below −1, rain so far in the wettest third) and the region holding most of its people; the totals per condition; the data dates; and the same freshness block as the record. A region's map holds only its own share of border cells." },
      { method: "GET", path: "/api/advisory?region=ETH.006", desc: "Sector advisories (agriculture and extension, livestock and pastoral, water supply, health and WASH) for Ethiopia or a region, read from the decision record: status (action advised, watch, opportunity, none), what each met signal means for the sector, for Ethiopia every region ranked by the sector's exposure where it is dry now (cropland for agriculture, people otherwise), exposure under each condition with source and data year, consequences, actions with leads and last useful dates, what to watch, opportunities, caveats, missing evidence and the next review; with the same freshness block as the decision record." },
      { method: "GET", path: "/api/rainfall/analogs?window=6&k=5", desc: "Past years whose ONI over the same months best matches this year's, with the ENSO phase and Ethiopia-average rainfall of their next two seasons." },
      { method: "GET", path: "/api/drivers/sst-map/periods", desc: "First/latest OISST day, latest published month, the default week (latest complete Sunday–Saturday week), default comparison years and map domains." },
      { method: "GET", path: "/api/drivers/sst-map?res=week|month&start=&domain=pacific|indian|tropics", desc: "Absolute SST and SST anomaly (vs OISST 1991–2020) for the week (CPC Sunday–Saturday) or month containing start, on a 0.5° grid, with Niño/IOD box means. First request for a period fetches from NOAA (~3–15 s); then it is cached and served with long-lived HTTP caching." },
      { method: "POST", path: "/api/drivers/refresh", desc: "Start a NOAA check now in the background (refused while one runs or within 60 s of the last). Poll /api/drivers/status for the result." },
    ],
  },
  {
    group: "Downloads (CSV)",
    items: [
      { method: "GET", path: "/api/downloads", desc: "The CSV files on offer: name, title, what each holds, the page it comes from, its query parameters and its path. Each file starts with lines beginning with # (what it holds, source and baseline, the latest period, when it was downloaded), then a header row; UTF-8 with a byte-order mark. In pandas: read_csv(url, comment=\"#\")." },
      { method: "GET", path: "/api/downloads/ocean-indices.csv", desc: "Monthly Niño 1+2, 3, 3.4, 4, IOD West, IOD East and DMI anomalies (1991–2020 base) and SSTs since 1982, plus this month's provisional OISST row." },
      { method: "GET", path: "/api/downloads/spi.csv?scale=1|3|4|6|12", desc: "Ethiopia's area-mean SPI every month since 1981, the share of the rainy-season area in each SPI class, and the ENSO phase." },
      { method: "GET", path: "/api/downloads/regions.csv?season=belg|kiremt|ond", desc: "Each region: SPI-3 and SPI-12 now, the season's normal, its record by ENSO phase, the outlook's chances and its past skill." },
      { method: "GET", path: "/api/downloads/season-so-far.csv?season=&year=&region=&lat=&lon=", desc: "Running season totals dekad by dekad for Ethiopia, a region or a point: this year (final, preliminary or to come), the normal, the near-normal band, the record low and high, and the closest past seasons." },
      { method: "GET", path: "/api/downloads/season-regions.csv?season=&year=", desc: "Ethiopia and each region at the latest dekad: rain so far, the normal to date, % of normal, tercile, rank and the projected season." },
      { method: "GET", path: "/api/downloads/onset-dekads.csv?season=&year=&region=&lat=&lon=", desc: "Season onset dekad by dekad: for Ethiopia or a region the share of the onset area where the rains had started, this year against 1991–2020 and the earliest and latest seasons; for a point each dekad's rain against normal with the onset, false starts and dry dekads marked." },
      { method: "GET", path: "/api/downloads/onset-years.csv?season=&year=&region=&lat=&lon=", desc: "The onset in every season since 1981 (for an area, the dekad by which half of it had started), how many dekads from the usual date, and the ENSO phase." },
      { method: "GET", path: "/api/downloads/onset-regions.csv?season=&year=", desc: "Ethiopia and each region: the share of the onset area early, on time, late, not started or with no onset, and the dekad half of it had started against the usual one." },
      { method: "GET", path: "/api/downloads/dry-spells-dekads.csv?season=&year=&region=&lat=&lon=", desc: "Dry spells dekad by dekad: for an area the share of the started area in a dry spell and that has had one, against 1991–2020, El Niño and La Niña seasons; for a point each dekad's rain, whether it was dry and the length of the dry run." },
      { method: "GET", path: "/api/downloads/dry-spells-years.csv?season=&year=&region=&lat=&lon=", desc: "Dry spells in every season since 1981 (for an area the share of the started area with one, for a point the longest dry run), with the ENSO phase." },
      { method: "GET", path: "/api/downloads/dry-spells-regions.csv?season=&year=", desc: "Ethiopia and each region: the share of the started area that has had a dry spell, is in one now or had a dry latest dekad, against an average season and by ENSO phase." },
      { method: "GET", path: "/api/downloads/track-record.csv?season=&region=", desc: "One area's outlook record, season by season since 1981: the ENSO odds a month before, the outlook's chances (both versions), the favoured category and what fell." },
      { method: "GET", path: "/api/downloads/season-end-reliability.csv?season=", desc: "The end-of-season outlook's past chances grouped by size, for each third of the season (and every chance of 40% or more together): how many, from how many seasons, the average chance and how often that category came, with its 90% range." },
      { method: "GET", path: "/api/downloads/track-record-reliability.csv?season=", desc: "The outlook's chances for a season grouped by size (both versions, and every favoured chance together): how many, from how many seasons, the average chance and how often that category came, with its 90% range from resampling seasons." },
      { method: "GET", path: "/api/downloads/frozen-outlooks.csv", desc: "Every saved outlook, one row per area: the season, when it was saved, the ocean and NMME's odds, the chances of each category, the favoured one, what came, whether it came and the skill." },
      { method: "GET", path: "/api/downloads/nmme-record.csv?index=dmi", desc: "Every archived NMME multi-model-mean 3-month forecast of the DMI (or nino34) since April 2018, leads 1–7: the forecast, the chance of each phase, the forecast phase, and what was observed." },
      { method: "GET", path: "/api/downloads/alerts.csv?region=&kinds=", desc: "The alerts, newest first, with absolute links." },
    ],
  },
  {
    group: "Methodology & assets",
    items: [
      { method: "GET", path: "/api/methodology/domains", desc: "Named bounding boxes used throughout the pipeline." },
      { method: "GET", path: "/api/methodology/weights", desc: "Evidence-type -> scoring weight -> rationale." },
      { method: "GET", path: "/api/methodology/limitations", desc: "The project's own stated limitations." },
      { method: "GET", path: "/api/gallery", desc: "Curated report-style diagnostic map metadata (url, caption, group)." },
    ],
  },
];

export function Docs() {
  return (
    <div>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="wrap topbar-inner">
          <Link to="/" className="back-link">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M19 12H5M11 18l-6-6 6-6" />
            </svg>
            Overview
          </Link>
          <Link to="/dashboard" className="brand">
            Oceanic Forecast Evidence &amp; Diagnostic System
          </Link>
        </div>
      </header>

      <main id="main" className="wrap tabpanel" tabIndex={-1}>
        <div className="panel-head">
          <h1 className="panel-title">Docs</h1>
          <p className="sub">
            How this app is put together, and the API the React frontend talks to. For a live, interactive schema, see{" "}
            <a href={`${API_BASE}/docs`} target="_blank" rel="noreferrer">
              {API_BASE}/docs
            </a>{" "}
            (FastAPI&apos;s auto-generated Swagger UI).
          </p>
        </div>

        <div className="docs-body">
          <h2>Architecture</h2>
          <p>
            <b>Frontend:</b> React + React Router + Vite, deployed on Vercel. <b>Maps:</b> react-leaflet, rendering the
            pipeline&apos;s precipitation-anomaly rasters as geo-referenced <code>ImageOverlay</code> layers over a
            CartoDB Positron basemap. <b>Charts:</b> Recharts. <b>Backend:</b> FastAPI + Uvicorn, deployed on Render,
            reading directly from the project&apos;s own pipeline output CSVs and pre-rendered map assets &mdash; not a
            frozen snapshot.
          </p>
          <p>
            The data itself comes from a Python pipeline (CPC NMME downloads, ERA5 climatology, CFSv2 NOMADS extraction,
            anomaly computation, evidence scoring) that runs independently of this web app; the API layer is a thin,
            read-only surface over its outputs. The one exception is the Oceanic Drivers tab: the API itself fetches
            NOAA&apos;s observed ENSO/IOD indices and re-checks for new data every 6 hours in a background thread.
          </p>
          <p>
            <b>Install and offline:</b> the site can be installed as an app (the <i>Install app</i> button in the
            dashboard&apos;s top bar, when the browser offers it; on iPhone, Share &rarr; Add to Home Screen). A service
            worker saves the app and every API answer as it arrives, so pages opened before still open without a
            connection, or when the API is slow to wake, with a bar saying when their data was saved. Map tiles are
            not saved: offline maps show the region outlines without the base map. Each page is its own file, so a
            phone downloads only the page it opens; after the first visit the rest are saved in the background (not
            with the browser&apos;s data saver on), so pages never opened also work offline.
          </p>
          <p>
            <b>Find a town:</b> the Season so far, Season onset, Dry spells and Drought monitor tabs have a search box: type a
            town (any common spelling) and pick it with the arrow keys and Enter, or a click, to see that location by name
            without using the map. The town list (about 520 towns) comes from Wikidata and GeoNames (CC BY 4.0).
          </p>
          <p>
            <b>Accessibility:</b> every chart has a one-sentence summary for screen readers, maps are labelled, and
            the regions on the Regions map can be reached with Tab and picked with Enter. Each dashboard tab has a
            <i> Skip to content</i> link, text and coloured cells meet WCAG AA contrast in light and dark mode, and the
            same figures are always in a table or in the text beside the chart.
          </p>
          <p>
            <b>Amharic (አማርኛ):</b> the <i>አማርኛ / English</i> button on the home page, the dashboard&apos;s top bar and the
            briefing switches the interface language, and the choice is kept on the device (a link can carry it with{" "}
            <code className="mono">?lang=am</code>; a browser set to Amharic starts in Amharic). The navigation, home page,
            status bars, the <i>Since the last update</i> panel, the briefing&apos;s frame and the four <i>Season monitoring</i>{" "}
            tabs (season so far, onset, dry spells, drought monitor, including their maps, charts and tables) are translated,
            with region names and dates in Amharic; the other dashboard tabs are still in English.
          </p>

          <h2>API reference</h2>
          {ENDPOINTS.map((group) => (
            <div key={group.group}>
              <h3 style={{ fontFamily: "var(--sans)", fontSize: "0.95rem", marginTop: 24 }}>{group.group}</h3>
              {group.items.map((e) => (
                <div className="endpoint-card" key={e.path}>
                  <div className="path">
                    {e.method} {e.path}
                  </div>
                  <div className="desc">{e.desc}</div>
                </div>
              ))}
            </div>
          ))}

          <h2>Known caveats</h2>
          <ul style={{ color: "var(--ink-2)", fontSize: "0.95rem" }}>
            <li>
              This is a research-grade diagnostic tool, not an official seasonal outlook &mdash; see the Methodology tab
              for the full limitations list.
            </li>
            <li>
              react-router-dom currently carries an upstream advisory (GHSA-qwww-vcr4-c8h2) scoped to React Server
              Components mode. This app is a plain client-side SPA and does not use RSC, so the advisory does not apply
              here, but it&apos;s worth re-checking before adopting any RSC features later.
            </li>
          </ul>
        </div>
      </main>
    </div>
  );
}
