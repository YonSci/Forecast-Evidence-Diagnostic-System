# Rainfall outlooks as issued

Each file here is one live rainfall outlook from the Oceanic Forecast Evidence and Diagnostic System,
saved during its issue month (from the 1st of the month before the season: January for the Belg, May
for the Kiremt, September for the Bega) by the `Freeze rainfall outlooks` GitHub Action
(`.github/workflows/freeze-outlooks.yml`, running `backend/scripts/freeze_outlook.py`).

`<season>-<year>.json` holds what the dashboard showed then: the ocean the outlook followed (ENSO or
the Indian Ocean Dipole), NMME's odds of each phase and its run, the chances of a below, near and
above-normal season for Ethiopia and each region, the chance at every 0.25° cell, the method's
settings, and when it was frozen (`frozen_at`).

A file is written once and never changed: the script refuses to overwrite one, and this folder's
commit history shows when each was added. The API scores each against the rain that came once the
season is in (`GET /api/rainfall/track-record/frozen`, shown on the Track Record tab).
