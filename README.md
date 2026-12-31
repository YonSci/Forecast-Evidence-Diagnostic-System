# Oceanic Forecast Evidence and Diagnostic System

A web app that follows the ocean drivers of Ethiopia's rainy seasons — El Niño / La Niña and
the Indian Ocean Dipole — from NOAA's live data, turns NMME's ENSO forecasts into the odds of a
dry, near-normal or wet Belg, Kiremt and Bega at every location, shows how well that would have
worked in past seasons, and tracks each season dekad by dekad (rain so far, onset, dry spells,
drought), with decisions, regional profiles, alerts, briefings and bulletins built on top, in
English and Amharic. It began as a test of whether NMME's Kiremt/JJAS 2026 forecast was
physically consistent with the atmosphere and ocean (the May–July 2026 pipeline run behind the
*Evidence matrix*).

This repo has three parts:

- **`scripts/`, `config/`, `data/`, `outputs/`** — the original Python data pipeline (NMME/ERA5/CFSv2
  download, organization, anomaly computation, evidence scoring, map rendering). Scripts are
  numbered in run order; `01`-`12` are the original May-init pipeline, `13`-`22` extend it with
  June-init, July-init, and Leaflet-ready overlay rasters.
- **`backend/`** — a FastAPI service that reads the pipeline's own output CSVs and pre-rendered
  map images (curated into `backend/app/static_data/`, since the deploy host won't have the
  full local `outputs/` tree) and serves them as a JSON API.
- **`frontend/`** — a React + Vite app (React Router, react-leaflet, Recharts) that consumes
  that API.

## Architecture

```
Frontend (Vercel)                    Backend (Render)
React + React Router + Vite    --->  FastAPI + Uvicorn
react-leaflet (maps)                 reads backend/app/static_data/
Recharts (charts)                      tables/*.csv   (pipeline output CSVs)
                                        overlays/*.png (geo-referenced anomaly rasters)
                                        gallery/*.png  (report-style diagnostic figures)
```

The Leaflet maps (Season monitoring, ENSO & rainfall, Regions) draw gridded rasters as
geo-referenced `<ImageOverlay>` layers (positioned by their real lat/lon bounding box) over a
CartoDB Positron basemap — not a custom tile server. The dashboard opens on *Oceanic drivers*.
The earlier *Anomaly*, *Atmospheric* and *Oceanic* evidence tabs (the static May–July 2026 NMME /
ERA5 / CFSv2 pipeline run) were retired when the system turned to the live ocean drivers; their
old links open *Oceanic drivers*, and the pipeline's scores still feed the *Evidence matrix* and
the `/api/anomaly`, `/api/atmospheric` and `/api/oceanic` endpoints.

## Local development

**Backend**

```bash
cd backend
python -m venv .venv && .venv\Scripts\activate     # or source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # adjust FRONTEND_ORIGIN if your Vite port differs from 5173
uvicorn app.main:app --reload
```

Visit `http://localhost:8000/docs` for the interactive API reference.

**Frontend** (separate terminal)

```bash
cd frontend
npm install
cp .env.example .env.local   # VITE_API_BASE_URL=http://localhost:8000
npm run dev
```

Visit the printed local URL (usually `http://localhost:5173`).

**Refreshing the backend's static data** — if the pipeline scripts produce new outputs
(a new initialization cycle, updated CSVs), re-run the curation step to pull the latest
curated copy into `backend/app/static_data/`:

```bash
pip install -r backend/requirements-dev.txt   # adds Pillow, only needed for this script
python backend/scripts/sync_static_data.py
```

**Low-level (Somali) jet maps** — the Atmospheric Evidence page's two low-level-jet
diagnostics come from a separate, all-months ERA5 download, because the main ERA5 pull
(`scripts/02`) covers JJAS only and four pressure levels, which cannot locate a jet core
that moves in height. Run in order:

```bash
python scripts/29_download_era5_lowlevel_winds.py     # u/v, every level <= 600 hPa, Jan-Dec, 1991-2020 (~2.8 GB)
python scripts/30_download_era5_surface_pressure.py   # to mask ERA5's below-ground extrapolation
python scripts/31_compute_lowlevel_jet_diagnostics.py # column search, core location, traced pathway
python scripts/27_generate_atmospheric_leaflet_overlays.py
python scripts/28_generate_atmospheric_publication_figures.py
python backend/scripts/sync_static_data.py
```

`scripts/29` is chunked one file per year and skips what it already has, so an interrupted
download resumes by re-running it. `scripts/31` must run before `27`/`28`: those read the
jet core and pathway it writes to `outputs/tables/`, and will otherwise render the maps
without the pathway line. `31` prints a loud banner if it built the climatology from fewer
than all thirty years.

**Observed ocean drivers (Oceanic Drivers tab)** — the one part of the API that updates
itself. It serves NOAA's observed ENSO/IOD indices: CPC monthly Niño indices, IOD West/East
and DMI computed from ERSSTv5, and an OISST month-to-date provisional value. A background
thread started with the API re-checks NOAA every 6 hours (`OCEAN_REFRESH_HOURS`, `0` turns it
off, along with the rainfall downloads). The CHIRPS downloads run in a second thread, so a slow or
stalled NOAA server never holds up new rainfall; it starts once the start-up build is done and is
woken after each NOAA check to rebuild the alerts. The dashboard's **Check for updates** button calls `POST /api/drivers/refresh`, which
is refused within 60 s of the previous check (`OCEAN_MANUAL_COOLDOWN_S`). The same tab's **SST maps** show absolute SST or SST anomaly from NOAA OISST v2.1 for
any week (Sunday–Saturday, CPC's convention) or month since September 1981, and stack up
to three years on one colour scale (defaults: this year, 1997, 2015). A period nobody has
viewed yet is fetched from NOAA on demand, taking roughly 10–40 s. After that it is served
from a disk cache. The background job pre-loads the default view after each index check.
**Historical El Niño and La Niña years** (`GET /api/drivers/enso-events`) lists every year
since 1950 as El Niño, La Niña or neutral, separately for Kiremt (JJAS) and Belg (FMAM), from
NOAA CPC's Oceanic Niño Index: a season counts as El Niño / La Niña when its mean monthly
Niño 3.4 (ONI basis) is at or beyond ±0.5 °C and it overlaps a NOAA ONI episode (5 or more
consecutive overlapping seasons beyond ±0.5 °C). Clicking a year from 1982 on adds it to the
SST map comparison. It is refreshed with the indices. The same endpoint drives the **ENSO
event tracker** (a gauge of the ONI and the latest weekly Niño 3.4, the event's stage, NOAA's
official ENSO alert status, and how past events of similar strength wound down), the **event
comparison** chart (the current ONI against chosen past events, lined up by calendar year or
by event start) and **What usually followed** (the next Belg and Kiremt after past El Niño or
La Niña Kiremts).
**ENSO & IOD Outlook tab** (`GET /api/drivers/enso-outlook`, `GET /api/drivers/enso-diagnostics`)
— where NOAA's NMME models expect ENSO and the IOD to go (a plume of each model's
ensemble-mean Niño 3.4 or DMI, and the chance of La Niña / neutral / El Niño for each season
and for the coming Belg, Kiremt and Bega, each with the observed rainfall in past seasons of
the most likely phase); whether the atmosphere is responding (SOI, OLR near the date line and
the trade winds); equatorial upper-ocean heat content and the relative ONI; an equatorial SST
time–longitude section; and an interactive explainer of the Walker circulation. NMME files
(~15 MB per monthly run, from `ftp.cpc.ncep.noaa.gov/NMME/realtime_anom/ENSMEAN/`) are only
downloaded when a new run appears. Probabilities put a normal distribution around the NMME
mean with a width set by NMME's typical error at each lead (`ERROR_SD_BY_LEAD` in
`nmme_outlook.py`). A **rainfall outlook** (`GET /api/rainfall/outlook`,
`app/services/rainfall/outlook.py`) turns those ENSO odds into the chance of a below-, near-
or above-normal Belg, Kiremt or Bega at every CHIRPS cell: Σ P(phase) × how often each
category came in past seasons of that phase, shrunk towards 1/3 with the weight of 3 seasons.
The odds can be changed by hand, and a leave-one-out hindcast (RPSS, an upper bound since it
knows the phase) shows where the method has worked: well for Kiremt, little for Belg and Bega.
The hit rate (El Niño and La Niña seasons only) counts a tie for the favoured category as 1/k of a
hit when the category that came is one of the k tied, as the pages name every tied category.
Ethiopia as a whole gets two numbers that answer different questions. `ethiopia` is the
chance for the **national average rainfall**: the same formula applied to the area-mean
series, classed by its own 1991–2020 terciles. It is the series the skill is scored on, and
the bulletin, Decisions, the briefing and the frozen record all use it. `area_share` is the
**expected share of the rainy area** in each local category (the map's chances averaged over the
area), for spatial planning. They can disagree, because wet and dry parts cancel in the average.
After a sure El Niño the Belg's national average ties near and above normal (9 past seasons:
1 below, 4 near, 4 above, so 2, 5 and 5 of 12 with the shrinkage, 16.7 / 41.7 / 41.7 %), and
no category is favoured. Yet the expected share of the area that is locally above normal is
39.6 %. Until December 2026 the national chance was the area average, which rounded to 40 %
and favoured a wet Belg 2027. An outside review pointed this out before the first outlook was frozen.
The tab links to a printable one-page **ENSO & IOD briefing** (`/briefing`), which also gives the
latest DMI, the IOD event under way and NMME's IOD odds for the coming Ethiopian seasons.
An **Indian Ocean Dipole** section gives NMME's chance of a positive, neutral or negative IOD
(DMI beyond ±0.4 °C) for each 3-month season and the coming Ethiopian seasons, by the same
method, with a width calibrated on CPC's 105 archived NMME runs from April 2018 to December 2026
(`_iod_error_sd`): a floor by lead, about 0.2–0.25 °C for runs started June–January and 0.25–0.55 °C
over seven months for runs started February–May (the IOD's spring barrier), plus an error that grows
with the forecast DMI (see the NMME ocean-forecast record below). Each season
card says what past positive- or negative-IOD seasons brought, and whether the IOD on its
own has helped forecast that season. **Both oceans together** (`GET /api/rainfall/enso-iod`)
lays out the Ethiopia-average rainfall of every past season by ENSO phase × IOD phase: in the
Bega, the five El Niño years with a positive IOD averaged +72 % of normal (4 of 5 above
normal), the ten without one −5 %. The rainfall outlook can switch its **ocean driver** to the
IOD (`?driver=iod`), with the same map, sliders and leave-one-out skill: the IOD helps most
for the Bega (59 % of the rainy area beat climatology), little for the Kiremt, and the Belg
has had only five positive or negative IOD seasons since 1982. **Which ocean** (`GET /api/rainfall/outlook/drivers`,
`outlook.compare_drivers`) scores ENSO alone, the IOD alone and two ways of using both on the
same 44–45 seasons since 1982, leave-one-out: past seasons of the same ENSO *and* IOD phase
(pulled towards the mean of the two single-ocean odds with the weight of 8 seasons; 1–23 seasons
per pair) and half of each. Neither combination beats the better single ocean in any season (over
the map, Kiremt: ENSO +6 %, pairs +4 %; Bega: IOD +4 %, half of each +3 %; Belg: all below zero),
so the outlook opens on the better one for the season (ENSO for the Kiremt, the IOD for the Bega,
ENSO for the Belg, where neither has helped) unless `?driver=` picks one, and says why. The rest of the
platform follows the same choice (`outlook.season_driver`, `?driver=auto`): the briefing's and the
bulletin's season odds, each region's outlook on the Regions tab (`driven`, next to the ENSO
figures), and the next-season signals and advice on the Decisions tab and in the advisories, which
name the ocean they use. An IOD-based season is judged on its leave-one-out skill knowing the IOD
phase, as there is no record yet of IOD odds issued beforehand. NMME reaches the Bega from runs of
about February; until then only the Belg and Kiremt are covered, and both stay with ENSO. NMME files from November 2018
to March 2021 leave land unmasked (absolute temperatures and fill values over Sumatra and
Java, inside the IOD East box); `file_indices` drops any value beyond ±10 K so such a run
cannot distort the DMI.
The SST maps on the Oceanic Drivers tab also have an **Animation** view: the last 8–26 weeks
or 6–24 months up to the chosen period, played as a loop.
**ENSO & Rainfall tab** (`/api/rainfall/*`) — observed CHIRPS v3.0 rainfall (0.25°, 1981 on)
for every Belg (FMAM), Kiremt (JJAS) and Bega (OND) season, grouped by that season's ENSO
phase (NOAA ONI) and IOD phase (season-mean DMI beyond ±0.4 °C): maps of the change from the
1991–2020 normal and of the share of years below / above normal, any location's rainfall in
every year with odds by ENSO × IOD, and the past years whose recent ONI path best matches this
year's. Wherever the outlook names a **favoured category** (the outlook text and maps, the Regions
tab, the bulletin, the briefing, the decision record, the end-of-season outlook, the track record
and the outlooks as issued), it is the single most likely one, its chance rounding to 40 % or more;
when two tie at the top (Somali's Belg 2027 outlook: near and above normal, 41.7 % each) none is
favoured and the pages say which two tie. Ties are judged at the precision the API gives: 0.1 % for
the seasonal outlook, whole percents for the end-of-season outlook, whose odds then read "a 40 %
chance each of ending near or above normal". The track record's knowing-the-phase calls had 9–13 such
ties per season, once counted for the first category (below before near before above); dropping
them moved its hit rates by under a percentage point.
**Rainfall record (CHIRPS v3.0).** All three rainfall files — every dekad
(`backend/app/static_data/rainfall/chirps_dekad_eth.nc`), every month (`chirps_monthly_eth.nc`) and
every Belg / Kiremt / Bega total (`chirps_seasonal_eth.nc`) — are built by
`scripts/39_build_chirps_v3.py` from CHC's yearly global v3.0 dekad netCDFs (about 470 MB a year).
Only the chunks over Ethiopia are read, with HTTP range requests (h5py over a small range-reading
file object): about 46 MB a year, about 2 GB for 1981 to date, cached a year at a time in
`data/chirps/v3/` (gitignored). CHC answers bursts of requests with 429 and then refuses the address
for a while, so requests are spaced 10 s apart and a refusal is waited out. Each dekad's 0.05° cells
are averaged in 5 × 5 blocks onto the 0.25° grid (sea cells left out), a month is the sum of its three
dekads and a season the sum of its months, so the three files share one grid (centres 3.125–15.125 N,
33.125–48.375 E) and one Ethiopia mask (1,475 cells). CHC's Africa BIL archives are far smaller but
hold whole millimetres, truncated (about 0.34 mm a dekad drier per cell), so they are not used.
Re-run the script after each season and commit the three files. CHC rate-limits bursts of requests
(429), so the script spaces them 10 s apart; the GitHub workflow `.github/workflows/build-chirps-v3.yml`
(Actions > Build CHIRPS v3 rainfall record > Run workflow) runs the same build, about 2 hours, and
returns the three files as an artifact.

Until 31 December 2026 the record was CHIRPS v2.0 from the IRI Data Library
(`scripts/34_build_chirps_seasonal.py`, `36_build_chirps_dekads.py`, kept for reference). CHC ended
v2.0 after December 2026, and IRIDL's v3.0 copy needs a login, so the whole record, its 1991–2020
normals and terciles moved to v3.0 at once: no v3.0 rain is set against a v2.0 normal. Over Ethiopia
(area-weighted, 1991–2020) v3.0 is wetter than v2.0 in every season: Belg 278 against 248 mm (+12 %),
Kiremt 515 against 437 mm (+18 %), OND 146 against 128 mm (+15 %). The years rise and fall together
(correlation 0.97–0.99), so anomalies and terciles shift far less than totals, but totals, normals and
skill scores differ from those shown before the move.
The live cache is
written to `backend/app/runtime_data/oceanic/` (gitignored). Until the first check finishes
on a fresh deploy, the API serves the committed snapshot in
`backend/app/static_data/oceanic/`. To refresh that snapshot by hand:

```bash
cd backend
python scripts/update_ocean_indices.py --write-seed   # 1–2 min (more for a new NMME run), needs internet access to NOAA
python -m pytest                                      # needs requirements-dev.txt
```

**Drought Monitor tab** (`GET /api/rainfall/spi`, `/spi/series`, `/spi/point`;
`app/services/rainfall/drought.py`) — the Standardized Precipitation Index over Ethiopia from
CHIRPS monthly rainfall at 1-, 3-, 4-, 6- and 12-month timescales for any month since 1981: a
map in WMO classes (cells in their dry season left blank), the share of Ethiopia in drought
each month with NOAA El Niño / La Niña episodes marked, the worst droughts on record, and any
location's SPI history. The SPI is a gamma fit per 0.25° cell and calendar month against
1991–2020 (zero totals as in Stagge et al. 2015), using `scipy.special`. The monthly file
`backend/app/static_data/rainfall/chirps_monthly_eth.nc` (~2 MB) is written by
`scripts/39_build_chirps_v3.py`; the API's scheduler adds each newer month once its three dekads are
all final, as their sum (nothing is downloaded for it; at most once every 20 hours, or an hour after
a failed attempt), into `runtime_data/rainfall/`. A month file from before the move to v3.0 is left
out.

**Regions tab** (`GET /api/rainfall/regions`, `/regions/{pcode}`;
`app/services/rainfall/regions.py`) — each of Ethiopia's 14 regions and chartered cities
(OCHA COD-AB admin-1, CC BY-IGO): drought now (SPI-3 / SPI-12), each season's normal and its
record in past El Niño / neutral / La Niña seasons and in past positive / neutral / negative IOD
seasons (season-mean DMI ±0.4 °C, 1982 on; map layers, the detail panel, and the year-by-year
chart, whose bars can be coloured by either; the Bega opens on the IOD: Somali's Bega averaged
+125 % of normal in the five positive-IOD seasons, all also El Niño years, and −37 % in the ten
negative ones), the NMME-weighted outlook with its past
skill, the latest season's onset and dry spells (from the Season onset and Dry spells
tabs' data), a choropleth map and a year-by-year chart per region. Region rainfall is the
area-weighted mean over the 0.25° cells where it is that region's rainy season, each cell
weighted by the share inside the region. `scripts/35_build_regions.py` builds
`frontend/public/eth_regions.geojson` (outlines, also drawn on the ENSO & Rainfall, rainfall
outlook and Drought Monitor maps) and `backend/app/static_data/rainfall/eth_regions.json`
(grid weights). The area OCHA marks as contested is outlined and left out of the summaries.
The outlook follows the national choice of ocean for the season (`driven`). A **Which ocean**
layer (`oceans`, `_ocean_record`) shows each region's own leave-one-out RPSS for ENSO alone and
the IOD alone on the 44–45 seasons since 1982, and which leads (about equal within 0.02; neither
under 0.05). It is shown, not used: split into the two halves of the record, the preferred ocean
held up in 10 of 14 regions for the Kiremt (where ENSO leads everywhere it has skill), but only
6 of 14 for the Belg and 4 of 13 for the Bega (`ocean_stability`), so a region-by-region choice
would mostly follow noise. For the Bega the IOD leads in Somali, Gambela and South West Ethiopia
and ENSO in Harari; neither ocean has shown skill in most other regions.
Beside each region's live outlook, **past calls like it** (`driven.favoured`, `driven.calls`,
`calls_basis`; `track_record.favoured_calls`) counts how often that region's past calls of the
category favoured now came: every season since 1981 scored leave-one-out with the ENSO odds a
month before (the track record's `beforehand`), or for the IOD-driven Bega, knowing the IOD
phase since 1982 (a best case: no IOD odds were issued before 2018). Each season is one call,
with a Wilson 90 % range; under 5 calls is too few to judge. A call is flagged when its whole
range is under a third (it came less often than chance), or under the chance the outlook gives
now (that chance looks too sure). A tie for the top chance is no call. A third to a half of a
season's region-and-category records have fewer than 5 calls; of the rest, those that came less
often than chance are few (Belg: 6 of 24, among them Dire Dawa's above-normal calls, 1 of 21;
Kiremt: 1 of 22; Bega: 4 of 29, among them Benishangul-Gumuz's below-normal calls, 0 of 23).

**Season so far tab** (`GET /api/rainfall/season-progress`, `/season-progress/series`;
`app/services/rainfall/season_progress.py`) — how the current Belg, Kiremt or Bega is going,
from CHIRPS dekadal (10-day) rainfall: the total since the season began against the 1991–2020
normal for the same dekads at every 0.25° cell, for Ethiopia and for each region (% of normal,
tercile, rank since 1981, what is still needed for a normal season); the running total dekad by
dekad against the normal, the near-normal band, the record range and the closest past seasons;
and how past seasons that stood in the same tercile at the same point ended. Any past season
can be picked too. `scripts/39_build_chirps_v3.py` writes
`backend/app/static_data/rainfall/chirps_dekad_eth.nc` (every CHIRPS v3.0 dekad since 1981, 0.1 mm
int16). The scheduler adds newer *final* dekads from CHC's Africa GeoTIFFs (about 4 MB each, out a
few weeks after the month) and, after those, *preliminary* dekads from CHC's global GeoTIFFs (about
18 MB, out a few days after a dekad ends; not the Africa ones: CHC's first Africa preliminary file
for 11–20 Dec 2026 held another region's rain under Africa's grid). Each file is downloaded whole
(streamed to disk, its length checked, deleted after), read with Pillow and cropped to Ethiopia (the
grid the file declares is checked first), tried up to three times, and averaged in 5 × 5 blocks onto
the 0.25° grid; the dekads already fetched are kept when a later one fails, a file with rain figures
for under half of the cells over Ethiopia is refused and tried again an hour later, and a final dekad
replaces its preliminary one. Every stored dekad carries its CHIRPS version, and dekads stored from
v2.0 before the move (and IRIDL's own final-dekad file) are dropped and fetched again as v3.0. At most
once every 12 hours, into `runtime_data/rainfall/`; a file is rewritten only when what it holds
changes, so the products are not recomputed for nothing.
A failed download (CHC unreachable) keeps what is there and is tried again an hour
later: the rainfall thread sleeps until the sooner of the two sources' next checks (12 h for
dekads, 20 h for months, an hour after a failure), apart from NOAA's 6-hour cycle. On a fresh
disk (each Render deploy or restart) the record shows the committed dekads until this first
download finishes, a few minutes after start-up. `GET /api/drivers/status` reports both
downloads under `rainfall` (`months`, `dekads`): status, error, last and next check, and the
latest month or final / preliminary dekad held.

**End-of-season outlook** (on the Season so far tab, `end` in the same endpoints;
`app/services/rainfall/season_end.py`) — while a season is under way: its rain so far plus what
fell in the rest of each past season since 1981 gives ~45 scenarios for the final total at every
cell and for each area, weighted towards past seasons of the same ENSO phase (blended with all
seasons as if the record were 5 more seasons; on leave-one-out hindcasts the weighting lifts early
Kiremt skill from RPSS +0.04 to about +0.25 and barely changes Belg or Bega). Shown: the chance of
ending below, near or above normal (season-end terciles of 1991–2020, shrunk towards 1/3 like the
ENSO outlook), the likely final total (median and 10th–90th percentile), the fan on the running
total chart, a "Likely end" map layer and the method's hindcast skill at this point of the season.
Whether its chances are honest (`GET /api/rainfall/season-end/reliability?season=`, CSV
`season-end-reliability`): every chance the same leave-one-out hindcast gave (each category,
Ethiopia and the regions, after each dekad), grouped by tenths for the early, middle and late third
of the season, against how often that category came, with 90 % ranges from resampling whole
seasons; the card opens on the third the season is in. On the record to 2025/26, chances of 40 % or
more came about as often as they said through most of each season (late Bega: 89 % given, 92 %
came), a little more often than said in mid-Kiremt (62 %, 66 %), and too seldom only early in Belg,
after 1–4 of 12 dekads (48 % given, 38 % came, 90 % range 32–44 %).

**Season onset tab** (`GET /api/rainfall/onset`, `/onset/series`; `app/services/rainfall/onset.py`)
— when the rains started, from the same dekads, with the FEWS NET start-of-season rule: the first
dekad with at least 25 mm, followed by at least 20 mm in the next two. Each cell's onset is
compared with its 1991–2020 median: more than a dekad off is early or late, and while the season
is under way a cell with no start yet is late once its usual date is more than a dekad behind
the data. Cells whose rains are usually already under way when the season starts (most of
western Ethiopia for Kiremt, and Kiremt's rains running into Bega) are shown apart, since there
is no onset to date there. Per region: the share started by each dekad, the dekad half of it had
started, and how early or late the start was in past El Niño, neutral and La Niña seasons; per
point: the dekads against normal, false starts and dry dekads (under 10 mm) after the start.

**Outlook track record** (Track record tab; `GET /api/rainfall/track-record`, `/track-record/area`;
`app/services/rainfall/track_record.py`) — how the ENSO rainfall outlook would have done in every
past Belg, Kiremt and Bega since 1981, for Ethiopia, each region and each cell, leave-one-out (the
season itself is left out of the odds). Scored twice: knowing the season's ENSO phase (the best case;
the skill the ENSO & Rainfall tab reports) and with only the ENSO odds known a month before the
season. NMME's archived forecasts only go back to 2018, so those odds come from a stand-in: a regression of the
season's Niño-3.4 on the latest ONI and its 3-month change (every other year since 1951), with
normal errors (how NMME's own ENSO odds compare on the seasons since 2018 is scored below). Shows the
RPSS, how often the favoured category (the single most likely, 40 % or more; none on a tie) came, how often below-normal warnings came true,
a season-by-season strip, RPSS maps and a reliability diagram. For Kiremt over Ethiopia: RPSS +7 % with
the odds a month before against +22 % knowing the phase; below-normal warnings came true 9 of 17
times.

The **reliability diagram** ("Are the chances honest?") pools every chance the outlook gave (each
category, Ethiopia and the 14 regions) into groups by size and plots each group's average chance
against how often that category came. Each point has a 90 % range from resampling whole seasons
(1000 times, `track_record.reliability`): the areas in one season share its rain, so the season is
the unit and the range is wider than the count of chances suggests. Where fewer than 15 seasons fill
a group, or every chance in it hit or every one missed, the range is widened to at least the Wilson
range for that many seasons; under 5 seasons it has none. Each group is called about right (the chance
given is inside the range), too sure (it came nearer a third) or too timid. A sentence pools every
favoured chance (40 % or more): with the odds a month before, for Kiremt they averaged 48 % and came
43 % (34–52 %, about right); for Belg 44 % and 32 % (25–38 %, too sure); for Bega 46 % and 37 %
(29–45 %, too sure). Part of the shortfall is the strict leave-one-out test. The figures are in a
table under the chart and in `GET /api/downloads/track-record-reliability.csv?season=`.

The card has an ocean toggle, opening on the one the live outlook follows: ENSO (the page's version)
or the outlook knowing the **Indian Ocean Dipole** phase (1982 on, leave-one-out; no IOD odds from
before the season exist until NMME's 2018 archive, so only the best case can be scored). For the
Bega, whose live outlook follows the IOD, the favoured chances knowing the phase averaged 47 % and
came 38 % (30–46 %, too sure). A stronger pull towards a third only lowers the Bega's IOD skill
(Ethiopia's RPSS +2.1 % at the weight of 3 seasons, +1.2 % at 20, +0.7 % at 45). The CSV has the
IOD rows as `iod knowing`.

**Outlooks as issued** (`GET /api/rainfall/track-record/frozen`; `frozen.py`). Everything else on
the Track Record tab re-runs the method on past seasons, so it could be refitted. These are the live
outlooks themselves. During each issue month (from the 1st of the month before the season: January
for the Belg, May for the Kiremt, September for the Bega), the `Freeze rainfall outlooks` GitHub
Action (`.github/workflows/freeze-outlooks.yml`) runs `backend/scripts/freeze_outlook.py` every day.
It asks the live API for the outlook due (`GET /api/rainfall/outlook/issue`) and, the first time it
gets one built on a fresh NMME run (no older than the month before issue), commits it as
`backend/app/static_data/frozen_outlooks/<season>-<year>.json`: the ocean it followed, NMME's odds
and run, Ethiopia's and each region's chances (as the Regions tab shows them) and the category each
favoured, the chance at every cell, the method's settings and when it was frozen, and a `provenance`
block: the target (months, categories, what Ethiopia's and each region's chance is for), the mask (0.25°
cells with a 1991–2020 normal of 50 mm or more, how many, the region boundaries), how much of the
season NMME covers, and the source and latest month of every input. A correction is never written over
the original: `freeze_outlook.py --revise "why"`, only while the outlook is still being issued, saves
`<season>-<year>.r2.json` (then `.r3` ...) with `revision_of` and the reason; the record shows it with the
original, which stays the outlook of record and the one scored. The script never overwrites a file, so the
folder's commit history shows when each outlook was saved and that it was not changed. Once the
season's rain is in, the API scores each one: for Ethiopia (against its seasonal total's tercile) and
each region, RPSS against always a third and whether the favoured category came: the call saved with
the outlook, made as the page makes it (the single most likely, rounding to 40 % or more: 39.6 %
counts, as the page shows it as 40 %, and a tie for the top is no call), and the chance map's area-weighted skill. The card shows the totals, each
outlook and its regions; `GET /api/downloads/frozen-outlooks.csv` has one row per area. The first
outlook saved is Belg 2027, on 1 January 2027. GitHub disables scheduled workflows after 60 days
without repository activity; re-enable it from the Actions tab if that happens.

**Tested and not adopted: a stronger pull towards a third.** The outlook shrinks P(category | phase)
towards 1/3 with the weight of 3 seasons (`outlook.PRIOR_YEARS`). Weights from 3 to 45 were scored on
the leave-one-out record, with the ENSO odds a month before, and with a nested choice (the weight
picked on the other seasons). In Belg and Bega a heavier weight only drifts the outlook towards
"always a third": Ethiopia's RPSS creeps from −0.7 % to +0.4 % (Belg) and 0.0 % to +1.2 % (Bega) at
a weight of 20, the nested choice scores −0.2 % and −1.3 %, and the favoured calls left still come
only 27–33 % (Belg) and 36–41 % (Bega) of the time. In Kiremt the current weight is best (+6.6 %
against +4.0 % nested; knowing the phase +22 % against +12 % at a weight of 20). Favouring a category
only where the area's own record (without that season) is skilful did no better (Belg 26 %, Bega 38 %
came) and is biased: leaving out a season that missed raises the record, so the filter picks misses.
The over-sure Belg and Bega chances reflect too little ENSO signal (and the leave-one-out penalty),
not chances that are too sharp, so the weight stays at 3 and the card says so.

The same tab scores the outlook with **NMME's archived odds** on the seasons since 2018
(`GET /api/rainfall/track-record/nmme?season=&region=`; `track_record.nmme_record`): for each season,
the odds from the latest NMME run out on the issue date (the April run for the Kiremt, out by 1 May;
the August run for the Bega, out by 1 September), mixed with P(category | phase) left-one-out. Two
oceans, one toggle (opening on the one the live outlook uses): ENSO with NMME's Niño 3.4 odds (the
published error table, as live), next to the stand-in ENSO odds and to knowing the ENSO phase; and the
Indian Ocean Dipole with its IOD odds (the IOD calibration refitted without that year), next to knowing
the IOD phase. Ethiopia and each region, with the whole record for scale. Only about eight seasons per
season, so it is flagged as indicative. What it shows for Ethiopia:
- **Kiremt (2018–2026):** NMME's ENSO odds −2 % against −11 % with the stand-in, better in 13 of 14
  regions (Afar +51 % against +24 %). The stand-in's spring-barrier weakness shows here; even knowing the
  phase scores only −11 % on these seasons, against +22 % over the whole record.
- **Bega (2018–2025):** NMME's IOD odds +17 % against −3 % with its ENSO odds and +2 % with the stand-in
  (Somali +40 %). NMME expected La Niña for 2024 (Niño 3.4 came −0.3 °C) and 2025 (−0.6 °C, but too
  short-lived to count as a La Niña episode). Knowing the IOD phase, the whole Bega record since 1981
  scores only +2 % over Ethiopia (+19 % in Somali), so the strong positive IODs of 2019 and 2023 flatter
  the recent seasons.
- **Belg (2019–2026):** NMME's ENSO odds +8 % against +6 % with the stand-in.

The track-record CSV carries these columns (`nmme_run`, `nmme_enso_pct_*`, `enso_nmme_odds_pct_*`,
`nmme_iod_pct_*`, `iod_odds_pct_*`, …) from 2018. `/track-record/iod`, its first name, still answers.

**NMME ocean-forecast record** (Track record tab, "NMME ocean forecasts"; `GET /api/drivers/nmme-record?index=&season=`;
`app/services/ocean/nmme_record.py`) — how NMME's own forecasts of the IOD (DMI) and Niño 3.4 compared
with what came. CPC keeps the real-time NMME ensemble-mean files from the April 2018 run on; their box
means (same boxes and land masking as the live outlook) are committed in
`static_data/oceanic/nmme_archive.json`, and each new run the server fetches is added to a live archive,
so the record grows. Each 3-month forecast at leads 1–7 is scored against the observed CPC index over the
same months: the typical error (RMSE), bias, how often the phase was named right and the skill of the
chances against climatology (RPSS against the 1991–2020 frequency in the same calendar season), by lead,
for all runs and split into runs started February–May (the spring barrier) and the rest. It also shows
how honest the chances were (a reliability table) and, for every Belg, Kiremt or Bega, the chances from
the runs one to three months before the season against the season mean that came. Over 105 runs the
DMI was typically 0.27 °C out one month ahead and 0.38 °C seven months ahead (0.51 °C for runs started
February–May), and the phase was named right 77 % of the time.

The record also calibrates the IOD odds. With one error width per lead, chances of 70–90 % for a positive
or negative IOD came only 56 % of the time: NMME's DMI misses by more when it forecasts a large anomaly
(about 0.41 °C for forecasts of 0.4–0.8 against 0.26 °C for small ones). The outlook's IOD width is now
`sqrt(floor(lead)² + (0.65 × min(|DMI|, 0.8))²)`: a floor by lead (the RMSE of forecasts inside ±0.4,
wider for runs started February–May) plus an error that grows with the forecast DMI
(`nmme_outlook._iod_error_sd`). In the record each run year's IOD chances come from that calibration
refitted without the year (`nmme_record.calibrate_iod`), so it never scores the fit on its own data:
there the 70–90 % chances came 74 % of the time and skill rose from +44 % to +46 %, and the factor came out
0.5–0.75 whichever year was left out. A test checks that the live constants still match a refit on the
committed archive. Niño 3.4 keeps the published error table: recalibrating it gained almost nothing on the
years left out.

**Decisions** (Decisions tab; `GET /api/decision?region=`; `app/services/decision.py`) — what the
evidence on the other tabs means for preparedness in Ethiopia or one region. Dry- and wet-stress
signals in three timelines: already observed (the last season's total, the season so far, onset, dry
spells, SPI-3 and SPI-12), the rest of this season (the end-of-season scenarios) and the next seasons
(the ENSO-based odds from NMME), each with its rule, value and source type (observed, platform model
estimate, historical ENSO relationship, official agency). The concern level counts the dry signals
met now (watch at 1, elevated at 2–3, high at 4 or more): it sorts regions for attention and is not a
probability of harm. Forecast usefulness comes from the track record: no demonstrated skill when even
knowing the ENSO phase gave an RPSS under 5 %; otherwise a **scenario for review** unless every
advance test there is reaches 5 % too: the odds with the ONI a month before the season (1981 on, ENSO
rows) and with NMME's own archived runs at the issue month (2018 on, either ocean; too few seasons
count as no test). Only advance skill lets an outlook count towards an action: a known-phase score
alone, or an advance test that is weak or missing, puts it in the record's `scenario_review` list,
shown on the page and never counted (Kiremt 2027 nationally: +22 % knowing the phase, +7 % with the
ONI a month before, but −2 % with NMME's April runs over 9 seasons, so a scenario). Each outlook shows
its tests beside its advice. Suggested actions (crop monitoring, input
support, water points, contingency plans, health surveillance, drainage, outlook coordination, water
harvesting) each carry a suggested lead institution, trigger, impact window, last useful date (season
end, or an assumed lead time before the next season), escalation and stand-down rules; triggers and
lead times are assumptions to agree with the implementing institutions, and progress recorded on the
page stays in the browser. Exposure (`app/services/exposure.py`, built by
`scripts/37_build_exposure.py`): people (WorldPop's 2026 projection, 1 km, UN-adjusted) and cropland
(ESA WorldCover 2021 class 40, read from the cloud-optimised tiles at ~80 m) summed by region and
0.25° cell, then counted under each condition now — rain so far in the driest or wettest third,
SPI-3 or SPI-12 at or below −1, the season's rains late (or not started when due), and a dry spell
since they started. These count where people live and crops grow, not people affected;
regions with equal signals are ordered by people where it is dry now. Livestock, water points,
health facilities and vulnerability are still listed as gaps. Also: assessment dates and the next
review, the latest alerts, copyable brief text and a CSV of the actions.

**Policy brief** (`/policy-brief?region=`, linked from the Decisions tab; the `policy` block of
`GET /api/decision`) — the decision record laid out for decision-makers, in eight sections: decisions
required (up to three triggered actions, most urgent first, each with where, a suggested lead and a
decide-by date; for Ethiopia, the regions where each trigger is met), situation and outlook, priority
locations (with people and cropland where it is dry now; groups are not identified), plausible
consequences with their scale (not modelled impacts), policy options compared (the action, a main alternative such as water trucking against
water-point repair, waiting for the next review, and no action), the action package (now, also
triggered, conditional on further evidence, opportunities), resources and responsibilities, and the
review record (validity until the next review, assumptions, confidence, sources). Costs, quantities,
funding and the implementing agency are blanks filled in on the page; they stay in the browser and
print with the brief. The review record (`lib/briefReview.ts`) logs each step (prepared, reviewed,
approved, issued, reached the field, acknowledged, closed) with who and when, against a fingerprint of
the evidence the brief stands on (data dates, NMME run, ONI, every signal, outlook and action; not when
the record was built). An approval covers that version only: when the evidence changes the brief is a
draft again and shows what changed. The record downloads as a file, and a second reviewer can load
one to see whether the evidence they see now is the one that was approved, and what differs.

**Sector advisories** (`/advisory?region=&sector=`, linked from the Decisions tab;
`GET /api/advisory?region=`; `app/services/advisory.py`) — the decision record read for four
sectors: agriculture and extension, livestock and pastoral, water supply, and health and WASH. Each
printable advisory gives the sector status (action advised when one of its actions is triggered,
watch, opportunity when only wet signals are met and water harvesting is open, or none), what each
met signal means for the sector, including a late onset and dry spells (for Ethiopia, with the regions
where each is met, and a separate list of signals met in some regions only), where (for Ethiopia, every region by sector status, then by
cropland or people where it is dry now, ranked by number or by share of the region — a choice shown
on the page, since numbers favour large regions and shares small ones), the exposure with its
source and data year, likely consequences, the actions with suggested leads, last useful dates and
escalation and stand-down rules, what to watch, opportunities and their conditions, the caveats
(a rainfall deficit does not establish crop failure; climate is not a forecast of cases), the
evidence the sector would need that is not loaded, and the next review.

**Exposure map** (Decisions tab, below the exposure counts; `GET /api/decision/exposure-map?region=`)
— the 0.25° cells behind the record's exposure numbers. Pick a condition (dry now, rain so far in the
driest third, SPI-3 or SPI-12 at or below −1, rains started late, had a dry spell, rain so far in the
wettest third) and people or cropland:
cells where the condition holds are coloured by amount (five bins, brown for dry and teal for wet, the
order flipped in dark mode so more is always more contrast) and the rest are grey. Hover a cell for its
numbers; on the Ethiopia view, click it to open its region. The cell counts add up to the record's
exposure rows, and come from the same build.

**Serving the record without waits** (`app/services/decision.py`) — the decision record, the policy
brief and the advisories all come from one build over every area. A build is needed whenever the
data key or the date changes (a new dekad, ENSO or NMME release, every midnight) and after a restart.
The last build is kept in memory and saved to `runtime_data/decision/record.pkl` (tagged with a hash
of the service code, so a record from older code is never served). The API serves it at once with
`freshness.updating` set while one background thread builds the new one, and the pages show a short
notice and refresh themselves. Only when no record exists at all (a fresh deploy) does a request
wait, for up to 20 s, then get `503` with `Retry-After`; the pages retry on their own. The season
cubes' tercile thresholds use a vectorized NaN-aware percentile (`app/services/rainfall/stats.py`,
results identical to `np.nanpercentile`), which cut a full build from about 47 s to 6 s locally.

**Shareable views** (`frontend/src/hooks/useUrlState.ts`, `components/ui/ShareLink.tsx`) — every dashboard tab keeps its choices in the page address as they change (season, year, region or clicked point, map layer, SPI timescale and month, ENSO filters, chart range, sort order, search text, the outlook's odds), so a reload, a bookmark or a shared link opens the same view; each tab's header has a *Copy link* button. Choices at their default are left out of the address, a malformed value falls back to the default, and changes replace the address rather than adding history entries. The names match the links the alerts feed and decision record already build (`?season=kiremt&year=2026&region=ETH.002`). The tab menu returns to each tab's last choices.

**Data downloads** (`GET /api/downloads`, `app/routers/downloads.py`, `app/services/csvout.py`) — the
main tables as CSV files: monthly ENSO/IOD indices, Ethiopia's SPI, the regions table, the season so far
dekad by dekad (Ethiopia, a region or a point) and by region, the season onset and dry spells (dekad by
dekad, every year since 1981, and by region), an area's outlook track record, every archived NMME
forecast of the IOD or Niño 3.4 with what came, and the alerts. Each is built by calling the endpoint the page itself reads, so a file holds what the page
showed. A file starts with `# ` note lines (what it holds, source and baseline, the latest period, what
blank cells mean, when it was downloaded), then a header row; UTF-8 with a byte-order mark so Excel
opens names such as "Niño 3.4" correctly. In pandas: `pd.read_csv(url, comment="#")`. Each page has a
download button for the season, region or scale picked there; Methodology & data lists them all.

**Late inputs reach every product built on them.** `data_status.stale(feed)` lists the sources that are
late or failed; the bulletin opens with a "Data check" message for each, the decision record carries
them as `stale_inputs`, the Alerts feed gets a "Input late" entry (`data_late`, dated the day after it
was due, also when a frozen outlook goes unsaved), and the Decisions, Alerts, briefing and policy brief
pages show the warning (printed on the two printable ones).

**Data status** (Methodology & data; `GET /api/data-status`; `app/services/data_status.py`) — every
source the API downloads while it runs, with the latest period it holds, its last and next check, its
next release and whether that is late, and the last error in words a reader can act on (the raw text
alongside). A source is *late* once its next release is past the date it usually appears by: a dekad's
preliminary CHIRPS 5 days after it ends and NMME's run by the 12th (as the decision record uses them),
NOAA's ENSO discussion on the date it announces, ERSSTv5 / CPC monthly indices by the 10th and the
final monthly CHIRPS by the 25th of the next month. The scheduler records the outcome of the ENSO-event,
ENSO-diagnostics and NMME checks (`runtime_data/oceanic/source_checks.json`); the others keep their own
status. The Decisions, Season so far and Drought monitor tabs show a short warning when a source they
use has failed or is late.

The last row is the job that saves each outlook as issued (`frozen.job_status`), which runs on GitHub,
not on the server: the last outlook saved, the next one and its date (the 1st of the issue month plus
3 days' grace). It turns *late* when the outlook due is still unsaved after the grace days, or when an
issue month ended with nothing saved (both usually mean the scheduled Action was turned off: GitHub
does that after 60 days without repository activity). A missed outlook can't be saved afterwards, so
it stays listed; the row returns to up to date once the next one is saved. The Track Record tab shows
the same warning.

**Threads, netCDF and memory** (`app/services/ncsafe.py`, `app/services/memory.py`) — the API reads
netCDF from several threads (start-up prewarm, the update scheduler, SST-map requests and their
background date check). netCDF-C and HDF5 are not thread-safe and netCDF4 1.7 releases the GIL, while
xarray locks only reads and opens each file under a lock of its own: two OPeNDAP opens at once
crashed the process with a segmentation fault, which on Render is a restart onto a fresh disk.
`ncsafe` (imported by every module that reads netCDF) gives xarray's read locks, every netCDF4 file
manager and our own `with HDF5_LOCK, netCDF4.Dataset(...)` reads one re-entrant lock. It also gives
netCDF-C's OPeNDAP requests the time limits they otherwise lack (180 s a request, 30 s to connect;
an `.ncrc` setting wins): a NOAA server that took the connection and never answered used to block
the calling thread, and through the lock every other netCDF read, for good. On the free
plan's 512 MB the API also caps glibc's malloc arenas at two and trims the heap after large rebuilds,
unpacks the committed int16 rain files a block at a time (`rainfall/ncread.py`, values identical to
netCDF4's own unpacking), reads only coordinates where an update just checks the grid, computes area
means in blocks (`regions._means`, identical results), and drops stale onset / dry-spell cubes before
building new ones. Measured in a `python:3.11.9-slim` container from a fresh disk: steady memory
about 300–360 MB (was about 400), peaks about 430 MB when new dekads arrive (455 MB with 16 requests
at a time during start-up).

**Dry spells** (Dry spells tab; `GET /api/rainfall/dry-spells`, `/dry-spells/series`;
`app/services/rainfall/dry_spells.py`) — breaks in the rains after they have started (the onset
rule; from the season's first dekad where the rains are usually already under way). A dekad is dry
when it brings under half its 1991–2020 normal, counted only where that normal is at least 20 mm (so
the usual easing at the start and end of a season is not a spell); a dry spell is two or more dry
dekads in a row. Half of normal rather than a fixed 10 mm: under 10 mm in a dekad that normally
brings 20 mm or more is so rare that even the 2015 El Niño Kiremt had it over 3% of the area, while
half of normal picks out the drought seasons (Kiremt 1984, 1987, 1997, 2015; Belg 1999, 2022; Bega
1984, 2010) and each season's ENSO signal (more Kiremt spells in El Niño years, more Belg and Bega
spells in La Niña years). Per cell: the longest run so far, the run going on now, and the share of
1991–2020 seasons with one as long by the same point. Per region: the share of the started area that
has had a dry spell, against an average season and past El Niño and La Niña seasons, dekad by dekad
and every year. Also an alert kind (`dry_spell`: a third of an area's started part in a dry spell at
once) and a line in the bulletin.

**Rainfall bulletin** (`/bulletin?region=…`, `GET /api/rainfall/bulletin`;
`app/services/rainfall/bulletin.py`) — a printable page for Ethiopia or any region that puts the
rainfall tabs together: key messages in plain language, the season so far (map and running total),
when the rains started, drought now (SPI-3 / SPI-12), ENSO now (NOAA) and the ENSO-based odds for
the coming seasons NMME covers. Linked from the Season so far, Season onset and Regions tabs; the
maps are drawn as SVG (no map tiles), so they print cleanly.

**Alerts** (Alerts tab; `GET /api/alerts`, Atom feed at `GET /api/alerts/feed.atom`, both with
optional `region=` and `kinds=`; `app/services/alerts.py`) — an entry each time ENSO is confirmed
(NOAA's rule: five overlapping seasons at or beyond ±0.5 °C), reaches a new strength or ends; NOAA
issues its ENSO status; a positive or negative Indian Ocean Dipole begins (the monthly DMI two months
running beyond ±0.4 °C, the first between May and November) or ends, with what such Begas brought
and whether El Niño or La Niña is under way too; NMME's latest run gives a positive or negative IOD
a 60 % or greater chance for a coming season; a new NMME run comes out (with the rainfall outlook for the area); a season's
rain so far falls into the driest third of 1991–2020 (from its third dekad), or the season ends
there; or the rains are late (a dekad after the usual date, under half the onset area has started,
counting starts the data out then could not yet confirm); or a third of the area where the rains
have started is in a dry spell at once. Nothing is stored: every entry is worked
out again from the data and dated when it could first be known (an ONI season once its last month
has ended, a dekad or a month's DMI once it has ended), so its id and date are stable across rebuilds. Only NOAA's
latest status is listed, as its history is not kept. The all-Ethiopia list merges same-day entries
for several regions into one. Season so far and Season onset open on `?season=&year=&region=`, so
each entry links to what it is about. Set `PUBLIC_SITE_URL` on the backend if the frontend moves
(the feed's links point there).

**What changed since the last update** (home page and ENSO briefing; `GET /api/changes?limit=`;
`app/services/changes.py`) — the latest CHIRPS dekad against the one before it, for Ethiopia and
each region: rain so far moving into another third of 1991–2020 (from the season's fourth dekad);
the rains starting over half the onset area, or 15 points more of it (both sides as the data out
then showed it, since a start is only confirmed by the dekads after it); the started area in a dry
spell crossing a third or moving 20 points; the area in drought (SPI-3 ≤ −1) crossing half or
moving 20 points, month on month; a new ONI season or NOAA alert since the previous dekad was
out; and for the Indian Ocean a new DMI month, an IOD event beginning or ending (dated when the
month that confirms it was out), and NMME's chance of a positive or negative IOD for a coming
Ethiopian season moving 15 points or more from the run before (the earlier run's odds worked out
again from the archive, with today's calibration). Ethiopia's numbers both times, then the items ranked worse first, then better, then news, each
labelled with what it compares ("1–10 Dec vs 21–30 Nov", "Nov vs Oct"). Like the alerts, nothing is
stored: both sides are worked out from today's data.

**Install and offline** (`frontend/public/sw.js`, `public/manifest.webmanifest`,
`src/lib/offline.ts`) — the site can be installed as an app (an "Install app" button in the
dashboard's top bar when the browser offers it; on iPhone, Share → Add to Home Screen). A service
worker, registered in production builds only, saves the app itself on the first visit (every
file in `/asset-list.json`, written by the build, so pages never opened work offline too; with
the browser's data saver on, only pages as they are opened) and the answer to every API request
as it comes in (the last 400). Without a connection, on a server error,
or when the API takes more than 12 s (Render's free tier sleeps), pages opened before show their
saved data and a bar says when it was saved, with a link to load the latest. Pages never opened
need a connection, and map tiles and backend images are not saved, so maps show the region
outlines without the base map. CSV downloads, the alerts feed and `/api/health` are never served
from saved copies. Bump `VERSION` in `sw.js` to drop everything saved by an older worker; a new
deploy needs no bump, as each page opened online refreshes the saved app. The icons are rendered
from `public/icon.svg` and `public/icon-maskable.svg`.

**Amharic interface** (`frontend/src/i18n/`) — an *አማርኛ / English* button on the home page, the
dashboard's top bar and the briefing switches the interface language; the choice is kept in
`localStorage`, `?lang=am` or `?lang=en` in a link sets it, and a browser set to Amharic starts in
Amharic. `en.tsx` holds every English string, `am.tsx` the Amharic, typed against it so the build
fails if a key is missing; `format.ts` writes month names, dates and region names in either
language. Translated so far: the navigation and tab names, the home page, the offline and server
bars, page-loading messages, the *Since the last update* panel (its items are worded in the browser
from the `kind`, `now`, `before` and dates `/api/changes` gives each one), the briefing's frame, and
the four *Season monitoring* tabs (*Season so far*, *Season onset*, *Dry spells*, *Drought
monitor*): headings, controls, map layers and legends, stat tiles, tables, chart summaries,
tooltips and the shared town search, link and CSV buttons. Each tab's messages are an `{ en, am }`
pair in `i18n/tabs/` (shared ones in `tabs/common.tsx`), read with `useMsgs()`; the tabs' summary
sentences are worded in the browser from the figures the server sends. The other dashboard tabs
stay in English for now, and say so in Amharic. Ethiopic text uses the system fonts (Noto Sans Ethiopic, Nyala or Ebrima, Kefa).
The Amharic wording should be reviewed by a native-speaking climate specialist.

**Server wake-up notice** (`frontend/src/lib/serverWake.ts`, `components/ui/ServerNotice.tsx`,
`backend/app/services/startup.py`) — when no API answer has come 4 s after the first request and
`/api/health` does not answer within 2.5 s either, a bar at the top of every page says the server
is starting (it sleeps after a quiet spell and takes about a minute to wake), counts the seconds,
and checks `/api/health` every 4 s until it answers; with saved copies on show it says so. A
server that has just started (after a deploy or a sleep its disk is wiped) answers from the copy
of the data stored with the app until its first download check is done: `/api/health` reports
`startup` (`started_at`, `uptime_s`, `warming` while the start-up build runs, `checking` until the
first rainfall check finishes, `rain_through`, `rain_from_seed`), and while `checking` is true and
the rainfall is the stored copy, the bar says what it runs to. It looks again every 20 s and, when
the check brings newer dekads, offers a reload.

**Find a town** (`components/ui/PlaceSearch.tsx`, `lib/towns.ts`, `public/towns.json`) — on the
Season so far, Season onset, Dry spells and Drought monitor tabs, type a town's name (any common
spelling: Mekele, Mekelle, Mek'ele) and pick it with the arrow keys and Enter or a click; the tab
then shows that location as a map click would, under the town's name, and the address keeps it
(`?lat=&lon=&place=Gondar`, so shared links show the name). A map click or a region clears the
name. The list (about 520 towns, 26 kB) downloads the first time a search box is used, and the
service worker saves it for offline use. It is built by `scripts/38_build_towns.py` from Wikidata
(CC0: settlements with an English name, the names shown) and GeoNames (CC BY 4.0: towns with a
population figure and the regional and zone seats, plus spellings and population), with
duplicates and spelling variants merged and each town placed in the app's regions; towns in the
area OCHA marks as contested are listed without a region. The credit is shown under the list.

**Loading** (`src/pages/load.ts`, `vite.config.ts`) — each page and dashboard tab is its own file,
downloaded the first time it is opened. A small script the build puts at the top of `index.html`
(the `pageFiles` plugin in `vite.config.ts`, which reads the pages from `load.ts`) starts the opened
page's files downloading alongside React rather than after the app starts; a tab's file is also
fetched ahead when the pointer or keyboard reaches its link, and the old tab stays on screen until the new one is ready. React, the chart
library and the map library are separate files that change rarely and stay cached across deploys;
the home page loads only React and the app's frame (about 80 kB compressed, against 357 kB when
everything was one file). If a page's file cannot be fetched (a deploy replaced it while the page
was open, or offline before it was saved), the page reloads once, then `PageBoundary` says what
happened. `vercel.json` sends a 404 for a missing `/assets/` file rather than the app's page.

**Accessibility** — each chart is wrapped in `components/charts/ChartFrame.tsx`, which gives
screen readers one sentence on what it shows, built from the chart's own data (Recharts'
keyboard layer is off; the figures are also in the tables and text). Leaflet maps are labelled
regions, and on the Regions map each region can be reached with Tab and selected with Enter.
Dashboard tabs and Docs have a "Skip to content" link, one `<main>` and an `<h1>`; every toggle
group is labelled and says which button is pressed. Colours meet WCAG AA (4.5:1) in light and dark:
`--muted`, `--dry-text`, `--wet-text`, `--warm-text` and `--cool-text` in `tokens.css` are the
text shades, and cells coloured by value (`lib/contrast.ts`, `mixFill`) pick dark or light text
from the cell's actual colour. An axe-core audit of every page finds nothing in either theme.

## Deploying

You'll need your own GitHub, Vercel, and Render accounts — none of that is set up in this
repo yet.

1. **Push to GitHub**
   ```bash
   git remote add origin <your-repo-url>
   git push -u origin main
   ```

2. **Backend on Render**
   - New Web Service → connect this repo.
   - Render should pick up `backend/render.yaml` automatically (it sets root dir `backend`,
     build command `pip install -r requirements.txt`, start command
     `uvicorn app.main:app --host 0.0.0.0 --port $PORT`). If it doesn't auto-detect, set those
     fields manually with root directory `backend`.
   - After the first deploy, note the service URL (e.g. `https://forecast-evidence-api.onrender.com`).
   - Leave `FRONTEND_ORIGIN` as-is for now — you'll update it in step 4.

3. **Frontend on Vercel**
   - New Project → import this repo, set **root directory** to `frontend`.
   - Vercel auto-detects the Vite framework from `frontend/vercel.json`.
   - Add an environment variable: `VITE_API_BASE_URL` = your Render URL from step 2.
   - Deploy. Note the resulting Vercel URL (e.g. `https://your-app.vercel.app`).

4. **Close the loop** — go back to the Render service's environment variables and set
   `FRONTEND_ORIGIN` to your Vercel URL (comma-separate if you also want to keep
   `http://localhost:5173` for local testing against the deployed API):
   ```
   FRONTEND_ORIGIN=https://your-app.vercel.app,http://localhost:5173
   ```
   Redeploy the backend for the CORS change to take effect.

5. **Verify** — open the Vercel URL, go to the Oceanic drivers tab, and confirm the map and
   charts load real data (not stuck on "Loading…", which usually means the `VITE_API_BASE_URL`
   or `FRONTEND_ORIGIN` values don't match).

6. **Keep the API awake (optional)** — Render's free tier puts the service to sleep after 15
   minutes without traffic; the next visitor then waits ~30–60 s and the SST-map caches are
   lost. `.github/workflows/keep-render-awake.yml` calls `/api/health` every 5 minutes from
   GitHub Actions (set a repository variable `KEEPALIVE_URL` if your API URL differs). One
   always-on free service uses ~744 of Render's 750 free hours a month, so don't run a second
   free service in the same workspace. GitHub pauses scheduled workflows after 60 days
   without repository activity; re-enable it from the Actions tab.

## Known caveats

- **react-router-dom** currently carries an upstream advisory
  ([GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2)) scoped to React
  Server Components mode. This app is a plain client-side SPA and doesn't use RSC, so the
  advisory doesn't apply here — but re-check before adopting RSC features later.
- Only three initialization cycles are wired up (May/June/July 2026). Each successive cycle
  covers a narrower set of forecast months, since NMME real-time anomaly products skip the
  partially-elapsed initialization month (see the Methodology tab, or `scripts/13`-`22`'s
  docstrings, for the verification behind that).
- The Integrated Evidence Matrix is only backed by the
  May-init pipeline run (CFSv2/ERA5/evidence-scoring wasn't recomputed for June/July) — this is
  surfaced in the UI, not hidden.
- This is a research-grade diagnostic tool, not an official seasonal outlook. See the
  Methodology tab / `/api/methodology/limitations` for the full list.
