"""Check NOAA for new observed ENSO / IOD index data now (the same update the
API runs every OCEAN_REFRESH_HOURS hours in the background).

    cd backend
    python scripts/update_ocean_indices.py              # update the live cache
    python scripts/update_ocean_indices.py --force      # recompute everything
    python scripts/update_ocean_indices.py --write-seed # also refresh the committed seeds

--write-seed copies the result into app/static_data/oceanic/, the snapshot a
fresh deploy serves until its own first NOAA check finishes. Commit it.
"""
from __future__ import annotations

import argparse
import json
import logging
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.ocean import enso_diagnostics, enso_events, nmme_outlook, updater  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="recompute the monthly table even if NOAA reports nothing new")
    parser.add_argument("--no-provisional", action="store_true", help="skip the OISST month-to-date value")
    parser.add_argument("--no-nmme", action="store_true", help="skip the NMME outlook (about 15 MB to download for a new run)")
    parser.add_argument("--write-seed", action="store_true", help="copy the result to app/static_data/oceanic/")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # ° and ñ on a Windows console

    status = updater.update_ocean_indices(force=args.force, include_provisional=not args.no_provisional)
    status.pop("refreshing", None)  # read while this run still held the lock
    print(json.dumps(status, indent=2, ensure_ascii=False))
    if status.get("last_result") == "error":
        return 1

    events = enso_events.update_enso_events()
    print(f"ENSO year list: {events}")
    print(f"ENSO diagnostics: {enso_diagnostics.update_enso_diagnostics()}")
    if not args.no_nmme:
        print(f"NMME outlook: {nmme_outlook.update_nmme_outlook(force=args.force)}")

    if args.write_seed:
        updater.SEED_PATH.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(updater.INDICES_PATH, updater.SEED_PATH)
        print(f"Seed snapshot written to {updater.SEED_PATH}")
        if enso_events.EVENTS_PATH.exists():
            shutil.copyfile(enso_events.EVENTS_PATH, enso_events.SEED_PATH)
            print(f"Seed snapshot written to {enso_events.SEED_PATH}")
        for live, seed in (
            (enso_diagnostics.DIAG_PATH, enso_diagnostics.SEED_PATH),
            (enso_diagnostics.HOV_PATH, enso_diagnostics.HOV_SEED_PATH),
            (nmme_outlook.OUTLOOK_PATH, nmme_outlook.SEED_PATH),
        ):
            if live.exists():
                shutil.copyfile(live, seed)
                print(f"Seed snapshot written to {seed}")

    data = updater.load_indices() or {}
    state = data.get("state", {})
    enso, iod = state.get("enso", {}), state.get("iod", {})
    print(f"Latest month {data.get('latest_month')}: "
          f"ENSO {enso.get('phase')} ({enso.get('period')}, {enso.get('value')} °C); "
          f"IOD {iod.get('phase')} ({iod.get('period')}, DMI {iod.get('value')} °C)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
