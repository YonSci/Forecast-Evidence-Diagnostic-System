"""Freeze the rainfall outlook being issued today, as the live API shows it.

Run by .github/workflows/freeze-outlooks.yml each day of the issue months
(January for the Belg, May for the Kiremt, September for the Bega); the
workflow commits any new file. Only the standard library, so the job needs
no installs.

    python backend/scripts/freeze_outlook.py                      # the live API
    python backend/scripts/freeze_outlook.py --api http://127.0.0.1:8010

Writes backend/app/static_data/frozen_outlooks/<season>-<year>.json when an
outlook is due, it isn't frozen yet, and the API's NMME run is fresh (no
older than the month before issue). Never overwrites a file: a frozen
outlook stays as it was. Exits 0 when there is nothing to do, so a quiet
day isn't a failed run; 1 only on a broken answer.

A correction is saved as a linked revision, never over the original, and
only while the outlook is still being issued (before its season starts):

    python backend/scripts/freeze_outlook.py --revise "why it was corrected"

writes <season>-<year>.r2.json (then .r3, ...) with revision_of naming the
original file. The original stays the outlook of record and the one scored.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

API = "https://forecast-evidence-api.onrender.com"
OUT = Path(__file__).resolve().parents[1] / "app" / "static_data" / "frozen_outlooks"
UA = "forecast-evidence-dashboard/1.0 (freeze-outlooks)"


def fetch(url: str, tries: int = 3, wait: float = 20.0) -> dict:
    last = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.loads(r.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:  # a cold start or a blip
            last = exc
            if k + 1 < tries:
                time.sleep(wait)
    raise SystemExit(f"Could not read {url}: {last}")


def dumps(obj: dict) -> str:
    """Indented for reading, with each list of numbers on one line (the
    chance grid would otherwise take ten thousand lines)."""
    text = json.dumps(obj, ensure_ascii=False, indent=1)
    return re.sub(r"\[\s+([-0-9.,\snul]*?)\s+\]", lambda m: "[" + re.sub(r"\s+", "", m.group(1)).replace(",", ", ") + "]", text) + "\n"


def freeze(answer: dict, out: Path, source: str, now: datetime | None = None) -> tuple[str, Path | None]:
    """Decide and write. Returns (what happened, the file written)."""
    due = answer.get("due")
    if not due:
        nxt = answer.get("next") or {}
        return f"Nothing due today; next: {nxt.get('season_label')} {nxt.get('year')} on {nxt.get('issued')}.", None
    path = out / f"{due['season']}-{due['year']}.json"
    if path.exists():
        return f"{path.name} is already frozen; left as it is.", None
    snap = answer.get("snapshot")
    if not snap:
        return f"{due['season_label']} {due['year']} is due but has no outlook yet ({answer.get('reason')}); trying again tomorrow.", None
    if (snap.get("season"), snap.get("year")) != (due["season"], due["year"]) or not snap.get("areas"):
        raise SystemExit(f"The API's snapshot does not match {due['season']} {due['year']}.")
    if not snap.get("fresh"):
        run = (snap.get("nmme") or {}).get("run")
        return f"The API's NMME run ({run}) is older than {snap.get('min_run')}; not freezing a stale outlook, trying again tomorrow.", None
    now = now or datetime.now(timezone.utc)
    rec = {**snap, "frozen_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "frozen_from": source}
    out.mkdir(parents=True, exist_ok=True)
    path.write_text(dumps(rec), encoding="utf-8")
    return f"Froze {due['season_label']} {due['year']} (NMME run {snap['nmme'].get('run')}) to {path.name}.", path


def revise(answer: dict, out: Path, source: str, reason: str, now: datetime | None = None) -> tuple[str, Path | None]:
    """Save today's outlook as the next revision of the frozen one."""
    due = answer.get("due")
    if not due:
        return "Nothing is being issued today; an outlook can only be revised before its season starts.", None
    original = out / f"{due['season']}-{due['year']}.json"
    if not original.exists():
        return f"{original.name} is not frozen yet; nothing to revise.", None
    if not reason.strip():
        raise SystemExit("A revision needs a reason.")
    snap = answer.get("snapshot")
    if not snap or (snap.get("season"), snap.get("year")) != (due["season"], due["year"]) or not snap.get("areas"):
        raise SystemExit(f"The API has no outlook for {due['season']} {due['year']} to save as a revision.")
    n = 2
    while (out / f"{due['season']}-{due['year']}.r{n}.json").exists():
        n += 1
    path = out / f"{due['season']}-{due['year']}.r{n}.json"
    now = now or datetime.now(timezone.utc)
    rec = {**snap, "frozen_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "frozen_from": source,
           "revision_of": original.name, "revision": n, "reason": reason.strip()}
    path.write_text(dumps(rec), encoding="utf-8")
    return f"Saved revision {n} of {original.name} as {path.name}.", path


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", default=API, help="API base URL (default: the live one)")
    ap.add_argument("--out", type=Path, default=OUT, help="folder for the frozen files")
    ap.add_argument("--revise", metavar="REASON", help="save today's outlook as a linked revision of the frozen one")
    a = ap.parse_args()
    url = a.api.rstrip("/") + "/api/rainfall/outlook/issue"
    if a.revise is not None:
        msg, path = revise(fetch(url), a.out, url, a.revise)
    else:
        msg, path = freeze(fetch(url), a.out, url)
    print(msg)
    if path:
        print(f"FROZEN={path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
