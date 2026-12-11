"""Fetch the latest observed ENSO / IOD indices and refresh the API's copy.

    python scripts/update_ocean_indices.py            # update only if new data exists
    python scripts/update_ocean_indices.py --force    # recompute everything
    python scripts/update_ocean_indices.py --no-provisional

Run from backend/ (pip install -r requirements-ocean.txt first). Writes
app/static_data/oceanic/ocean_indices.json, served at GET /api/oceanic/observed.
The scheduled workflow .github/workflows/update-ocean-indices.yml runs this
daily and commits the file when it changes. Exit code 1 on failure.
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from ocean_monitor.updater import INDICES_PATH, load_indices, update_ocean_indices  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--force", action="store_true", help="recompute even if no source has changed")
    parser.add_argument("--no-provisional", action="store_true", help="skip the OISST month-to-date provisional value")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    status = update_ocean_indices(force=args.force, include_provisional=not args.no_provisional)
    print(f"Result: {status['result']}")
    if status["result"] == "error":
        print(f"Error: {status['error']}", file=sys.stderr)
        return 1

    data = load_indices()
    if data:
        print(f"File: {INDICES_PATH}")
        print(f"Latest complete month: {data['latest_month']}  (baseline {data['baseline']})")
        for idx in data["indices"]:
            print(f"  {idx['name']:<9} {idx['latest']:+.2f} °C   [{idx['source']}]")
        prov = data.get("provisional")
        if prov:
            vals = ", ".join(f"{k}={v:+.2f}" for k, v in prov["anom"].items() if v is not None)
            print(f"Provisional {prov['month']} (through {prov['through']}, {prov['days']} days): {vals}")
        enso, iod = data["state"]["enso"], data["state"]["iod"]
        print(f"ENSO: {enso['phase']} {enso.get('strength') or ''} ({enso['period']}: {enso['value']:+.2f})")
        print(f"IOD:  {iod['phase']} ({iod['period']}: DMI {iod['value']:+.2f})")
    for w in status.get("warnings") or []:
        print(f"Warning: {w}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
