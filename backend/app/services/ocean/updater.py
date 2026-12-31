"""Ocean index updater: fetch -> compute -> cache, plus a background scheduler.

`update_ocean_indices()` is the single entry point used by both the CLI
(backend/scripts/update_ocean_indices.py) and the API's background scheduler
(app/main.py lifespan). Each run:

1. Downloads CPC's monthly Nino file (~40 kB) and HEADs the ERSSTv5 file
   for its Last-Modified stamp -- cheap checks for newly released months.
2. Recomputes the monthly table only if either changed (or `force`).
3. Recomputes the OISST month-to-date provisional value for the month after
   the latest released one (OISST updates daily).
4. Writes OCEAN_DATA_DIR/ocean_indices.json atomically only if the content
   changed, so the dashboard always reads a complete file.

Until the first successful run on a fresh deploy, `load_indices()` serves the
committed seed snapshot in static_data/oceanic/ (refresh it with
`python scripts/update_ocean_indices.py --write-seed`).

A failed run never deletes or corrupts the existing cache; the error is
recorded in update_status.json and surfaced on the dashboard.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

from app.config import OCEAN_DATA_DIR, OCEAN_SEED_DIR
from app.services.ocean import sources as src
from app.services.ocean.indices import (
    BASELINE_END_YEAR,
    BASELINE_START_YEAR,
    INDEX_KEYS,
    INDEX_META,
    IOD_BOX_KEYS,
    NINO_KEYS,
    OCEAN_BOXES,
    add_dmi,
    box_as_dict,
    box_means_frame,
    classify_enso,
    classify_iod,
    monthly_anomalies,
    monthly_climatology,
    parse_cpc_sstoi,
    round_or_none,
)

logger = logging.getLogger(__name__)

INDICES_PATH = OCEAN_DATA_DIR / "ocean_indices.json"
STATUS_PATH = OCEAN_DATA_DIR / "update_status.json"
SEED_PATH = OCEAN_SEED_DIR / "ocean_indices.json"
CPC_CACHE_PATH = src.OCEAN_RAW_DIR / "cpc_sstoi.indices"
SCHEMA_VERSION = 1
OUTPUT_START = "1982-01-01"  # CPC's ERSSTv5 Nino file starts January 1982

_update_lock = threading.Lock()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _read_json(path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _write_json_atomic(path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def load_indices() -> dict | None:
    """The live cache, or the committed seed snapshot if no run has
    succeeded on this machine yet (marked with `"from_seed": true`)."""
    data = _read_json(INDICES_PATH)
    if data is not None:
        return data
    seed = _read_json(SEED_PATH)
    if seed is not None:
        seed["from_seed"] = True
    return seed


def has_indices() -> bool:
    return INDICES_PATH.exists() or SEED_PATH.exists()


def load_status() -> dict:
    status = _read_json(STATUS_PATH) or {}
    status["refreshing"] = _update_lock.locked()
    return status


def _save_status(**fields) -> dict:
    status = _read_json(STATUS_PATH) or {}
    status.update(fields)
    status.pop("refreshing", None)
    _write_json_atomic(STATUS_PATH, status)
    status["refreshing"] = _update_lock.locked()
    return status


# --------------------------------------------------------------------------
# Building the payload
# --------------------------------------------------------------------------

def _month_str(ts: pd.Timestamp) -> str:
    return pd.Timestamp(ts).strftime("%Y-%m")


def build_monthly(cpc: pd.DataFrame | None, ersst_sst) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """(anomaly frame, total-SST frame, provenance) with one column per
    index in INDEX_KEYS (no SST column for DMI)."""
    boxes = box_means_frame(ersst_sst, tuple(OCEAN_BOXES))
    boxes.index = pd.DatetimeIndex(boxes.index).to_period("M").to_timestamp()
    clim = monthly_climatology(boxes, BASELINE_START_YEAR, BASELINE_END_YEAR)
    ersst_anom = monthly_anomalies(boxes, clim)

    provenance: dict = {"iod": "ersst_v5_computed"}
    if cpc is not None:
        nino_anom = cpc[list(NINO_KEYS)]
        nino_sst = cpc[[f"{k}_sst" for k in NINO_KEYS]].rename(columns=lambda c: c.removesuffix("_sst"))
        provenance["nino"] = "cpc_official"
        overlap = (ersst_anom["nino34"] - cpc["nino34"]).dropna().loc["2015":]
        if len(overlap):
            provenance["nino34_ersst_vs_cpc_rmse_since_2015"] = round(float(np.sqrt((overlap**2).mean())), 3)
    else:
        nino_anom = ersst_anom[list(NINO_KEYS)]
        nino_sst = boxes[list(NINO_KEYS)]
        provenance["nino"] = "ersst_v5_computed"

    anom = add_dmi(pd.concat([nino_anom, ersst_anom[list(IOD_BOX_KEYS)]], axis=1))
    sst = pd.concat([nino_sst, boxes[list(IOD_BOX_KEYS)]], axis=1)
    anom = anom.loc[OUTPUT_START:][list(INDEX_KEYS)]
    sst = sst.loc[OUTPUT_START:]
    return anom, sst, provenance


def _latest_complete_month(anom: pd.DataFrame) -> pd.Timestamp:
    complete = anom.dropna(how="any")
    if complete.empty:
        raise ValueError("No month has all ocean indices available.")
    return complete.index[-1]


def _payload(anom: pd.DataFrame, sst: pd.DataFrame, provenance: dict, provisional: dict | None, sources: dict) -> dict:
    latest = _latest_complete_month(anom)
    anom = anom.loc[:latest]
    sst = sst.loc[:latest]
    source_label = {
        "cpc_official": "NOAA CPC monthly Niño indices (ERSSTv5)",
        "ersst_v5_computed": "Computed from NOAA ERSSTv5 (area-weighted box mean)",
    }
    indices = []
    for k in INDEX_KEYS:
        meta = dict(INDEX_META[k])
        meta["source"] = source_label[provenance["nino" if k in NINO_KEYS else "iod"]]
        meta["box"] = box_as_dict(k) if k in OCEAN_BOXES else None
        meta["latest"] = round_or_none(anom[k].iloc[-1])
        meta["previous"] = round_or_none(anom[k].iloc[-2]) if len(anom) > 1 else None
        meta["latest_sst"] = round_or_none(sst[k].iloc[-1]) if k in sst else None
        indices.append(meta)

    prov_out = None
    if provisional:
        prov_out = {
            "month": _month_str(provisional["month"]),
            "first_day": provisional["first_day"].strftime("%Y-%m-%d"),
            "through": provisional["last_day"].strftime("%Y-%m-%d"),
            "days": provisional["days"],
            "days_in_month": provisional["days_in_month"],
            "source": "NOAA OISST v2.1 daily (month-to-date mean vs OISST 1991-2020 daily climatology)",
            "anom": {k: round_or_none(provisional["anom"][k]) for k in INDEX_KEYS},
        }

    return {
        "schema_version": SCHEMA_VERSION,
        "baseline": f"{BASELINE_START_YEAR}-{BASELINE_END_YEAR}",
        "units": "°C",
        "latest_month": _month_str(latest),
        "indices": indices,
        "monthly": {
            "months": [_month_str(t) for t in anom.index],
            "anom": {k: [round_or_none(v) for v in anom[k].to_numpy()] for k in INDEX_KEYS},
            "sst": {k: [round_or_none(v) for v in sst[k].to_numpy()] for k in sst.columns},
        },
        "provisional": prov_out,
        "state": {
            "enso": classify_enso(anom["nino34"]),
            "iod": classify_iod(anom["dmi"]),
        },
        "provenance": provenance,
        "sources": sources,
    }


def _content_key(payload: dict | None) -> str:
    if payload is None:
        return ""
    stripped = {k: v for k, v in payload.items() if k not in ("generated_at", "sources", "warnings", "from_seed")}
    return json.dumps(stripped, sort_keys=True, ensure_ascii=False)


def _cached_frames(cached: dict) -> tuple[pd.DataFrame, pd.DataFrame]:
    idx = pd.to_datetime(cached["monthly"]["months"], format="%Y-%m")
    anom = pd.DataFrame(cached["monthly"]["anom"], index=idx, dtype=float)
    sst = pd.DataFrame(cached["monthly"]["sst"], index=idx, dtype=float)
    return anom, sst


# --------------------------------------------------------------------------
# Public entry point
# --------------------------------------------------------------------------

def update_ocean_indices(force: bool = False, include_provisional: bool = True) -> dict:
    """Check every source and refresh the cached indices if anything new is
    available. Returns the update status dict (also written to
    update_status.json). Safe to call concurrently: a second caller returns
    immediately with result 'already_running'."""
    if not _update_lock.acquire(blocking=False):
        return {**load_status(), "result": "already_running"}
    started = _now()
    try:
        cached = load_indices()
        if cached and cached.get("schema_version") != SCHEMA_VERSION:
            cached = None
        cached_sources = (cached or {}).get("sources", {})
        sources: dict = {}
        warnings: list[str] = []

        # --- cheap change detection ------------------------------------
        cpc = None
        try:
            cpc_text, cpc_lm = src.fetch_cpc_sstoi()
            cpc = parse_cpc_sstoi(cpc_text)
            CPC_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
            CPC_CACHE_PATH.write_text(cpc_text, encoding="utf-8")
            sources["cpc"] = {"url": src.CPC_SSTOI_URL, "last_modified": cpc_lm, "latest_month": _month_str(cpc.index[-1])}
        except Exception as exc:  # noqa: BLE001 - recorded, not fatal
            if CPC_CACHE_PATH.exists():
                # A transient CPC outage shouldn't flip the Nino values to a different source.
                cpc = parse_cpc_sstoi(CPC_CACHE_PATH.read_text(encoding="utf-8"))
                sources["cpc"] = {**cached_sources.get("cpc", {}), "latest_month": _month_str(cpc.index[-1])}
                warnings.append(f"CPC Niño file unreachable ({exc}); using the last downloaded copy.")
            else:
                warnings.append(f"CPC Niño file unavailable ({exc}); Niño indices computed from ERSSTv5 instead.")
            logger.warning(warnings[-1])

        cached_ersst_lm = cached_sources.get("ersst", {}).get("last_modified")
        try:
            ersst_lm = src.head_last_modified(src.ERSST_FILE_URL)
        except Exception as exc:  # noqa: BLE001
            # Keep the last known stamp: a new ERSSTv5 month is still caught
            # via CPC (both are released together) or the next successful HEAD.
            ersst_lm = cached_ersst_lm
            warnings.append(f"Could not check ERSSTv5 for updates ({exc}); will retry at the next check.")
            logger.warning(warnings[-1])

        cpc_changed = (cpc is not None) and cached_sources.get("cpc", {}).get("latest_month") != sources["cpc"]["latest_month"]
        ersst_changed = ersst_lm is None or cached_ersst_lm != ersst_lm
        nino_source_changed = cached is not None and (cached.get("provenance", {}).get("nino") == "cpc_official") != (cpc is not None)
        recompute = force or cached is None or cpc_changed or ersst_changed or nino_source_changed

        # --- monthly table ----------------------------------------------
        if recompute:
            logger.info("Recomputing monthly ocean indices (force=%s, cpc_changed=%s, ersst_changed=%s)", force, cpc_changed, ersst_changed)
            ersst_sst = src.fetch_ersst_tropics(start="1982-01-01", last_modified=ersst_lm)
            anom, sst, provenance = build_monthly(cpc, ersst_sst)
            # The equatorial time-longitude section comes from the same grid.
            from app.services.ocean import enso_diagnostics

            enso_diagnostics.save_hovmoller(ersst_sst)
            sources["ersst"] = {
                "url": src.ERSST_DAP_URL,
                "last_modified": ersst_lm,
                "latest_month": _month_str(pd.Timestamp(ersst_sst["time"].values[-1])),
            }
        else:
            anom, sst = _cached_frames(cached)
            provenance = cached["provenance"]
            sources["ersst"] = cached_sources.get("ersst", {})
            if cpc is None and "cpc" in cached_sources:
                sources["cpc"] = cached_sources["cpc"]

        # --- provisional month-to-date ------------------------------------
        provisional = None
        if include_provisional:
            try:
                provisional = src.fetch_oisst_month_to_date(_latest_complete_month(anom))
                sources["oisst"] = {
                    "url": src.OISST_DAILY_DAP_URL.format(year="YYYY"),
                    "through": provisional["last_day"].strftime("%Y-%m-%d") if provisional else None,
                }
            except Exception as exc:  # noqa: BLE001 - provisional value is optional
                warnings.append(f"Provisional OISST month-to-date value unavailable ({exc}).")
                logger.warning(warnings[-1])
                if cached and cached.get("provisional"):
                    # keep showing the last good provisional value if it's still ahead of the monthly data
                    prev = cached["provisional"]
                    if prev["month"] > _month_str(_latest_complete_month(anom)):
                        sources["oisst"] = cached_sources.get("oisst", {})
                        provisional = {
                            "month": pd.Timestamp(prev["month"] + "-01"),
                            "first_day": pd.Timestamp(prev["first_day"]),
                            "last_day": pd.Timestamp(prev["through"]),
                            "days": prev["days"],
                            "days_in_month": prev["days_in_month"],
                            "anom": prev["anom"],
                        }

        payload = _payload(anom, sst, provenance, provisional, sources)
        payload["warnings"] = warnings
        changed = _content_key(payload) != _content_key(cached)
        if changed:
            payload["generated_at"] = _now()
            _write_json_atomic(INDICES_PATH, payload)
            logger.info("Ocean indices updated: latest month %s", payload["latest_month"])
        else:
            payload["generated_at"] = cached.get("generated_at")
            # sources' Last-Modified stamps may still have moved; keep them current
            cached["sources"] = sources
            cached["warnings"] = warnings
            cached.pop("from_seed", None)
            _write_json_atomic(INDICES_PATH, cached)

        return _save_status(
            last_checked=started,
            last_finished=_now(),
            last_result="updated" if changed else "no_new_data",
            last_updated=payload["generated_at"],
            latest_month=payload["latest_month"],
            provisional_through=(payload["provisional"] or {}).get("through"),
            last_error=None,
            warnings=warnings,
        )
    except Exception as exc:  # noqa: BLE001 - recorded; the cached file stays untouched
        logger.exception("Ocean index update failed")
        return _save_status(last_checked=started, last_finished=_now(), last_result="error", last_error=str(exc))
    finally:
        _update_lock.release()


# --------------------------------------------------------------------------
# Background scheduler (used by the API)
# --------------------------------------------------------------------------

class OceanIndexScheduler:
    """Daemon thread that runs the NOAA / outlook checks every
    `interval_hours`. The first check runs shortly after start-up if the
    last check is older than the interval (or never happened), so restarting
    the API doesn't hammer NOAA but a stale cache is refreshed promptly.

    The rainfall downloads run in a thread of their own (`rain`, started and
    stopped with this one), so a slow or stalled NOAA server never holds up
    new rainfall; after each NOAA check that thread is woken to rebuild what
    a new ENSO month or NMME run changes (the alerts)."""

    def __init__(self, interval_hours: float, include_provisional: bool = True, startup_delay_s: float = 5.0,
                 rain: RainfallScheduler | None = None):
        self.interval = timedelta(hours=interval_hours)
        self.include_provisional = include_provisional
        self.startup_delay_s = startup_delay_s
        self.rain = rain
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self.next_check: datetime | None = None

    def start(self) -> None:
        if self.rain is not None:
            self.rain.start()
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, name="ocean-index-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self.rain is not None:
            self.rain.stop()

    def trigger_now(self) -> None:
        """Ask the scheduler thread to run a check immediately."""
        self._wake.set()

    def _first_delay(self) -> float:
        last = load_status().get("last_checked")
        if not last or not INDICES_PATH.exists():  # a seed-only start checks NOAA promptly
            return self.startup_delay_s
        try:
            due = datetime.fromisoformat(last) + self.interval
        except ValueError:
            return self.startup_delay_s
        return max(self.startup_delay_s, (due - datetime.now(timezone.utc)).total_seconds())

    def _run(self) -> None:
        delay = self._first_delay()
        while not self._stop.is_set():
            self.next_check = datetime.now(timezone.utc) + timedelta(seconds=delay)
            self._wake.wait(timeout=delay)
            self._wake.clear()
            if self._stop.is_set():
                break
            self.next_check = None
            self._full_check()
            if self.rain is not None:
                self.rain.trigger_now()
            delay = self.interval.total_seconds()

    def _full_check(self) -> None:
        """NOAA indices and the other ocean / outlook sources."""
        from app.services import data_status

        try:
            update_ocean_indices(include_provisional=self.include_provisional)
            # Historical El Niño / La Niña years (two small CPC text files).
            from app.services.ocean import enso_events

            data_status.record("enso_events", enso_events.update_enso_events())
            # SOI / OLR / trade winds / RONI / heat content (small CPC files).
            from app.services.ocean import enso_diagnostics

            data_status.record("enso_diagnostics", enso_diagnostics.update_enso_diagnostics())
            # Warm the SST-map cache for the page's default view (after the
            # index update, so a slow map fetch never delays the indices).
            from app.services.ocean import sst_maps

            sst_maps.prewarm()
            # NMME's monthly run: one directory listing; ~15 MB of files only
            # when a new run is out (around the 8th-10th of each month).
            from app.services.ocean import nmme_outlook

            data_status.record("nmme_outlook", nmme_outlook.update_nmme_outlook())
        except Exception:  # noqa: BLE001 - each step records its own status; keep the thread alive
            logger.exception("Scheduled ocean / outlook update failed")


class RainfallScheduler:
    """Daemon thread for the CHIRPS downloads and everything rebuilt from
    them, apart from the NOAA checks. It waits for the start-up build
    (`ready`, so the two don't build the same caches side by side), runs
    `update_rainfall()`, then sleeps until the sooner of the two sources'
    next checks: 12 h for dekads, 20 h for months, an hour after a failed
    download. `trigger_now()` (called after every NOAA check) wakes it early;
    the downloads then still wait for their own times, and only the rebuilds
    run."""

    MIN_WAIT_S = 60.0  # never spin, even if a check reports itself overdue
    IDLE_WAIT_S = 3600.0  # when neither source has a next check yet

    def __init__(self, startup_delay_s: float = 5.0, ready: threading.Event | None = None):
        self.startup_delay_s = startup_delay_s
        self.ready = ready
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self.next_check: datetime | None = None
        self.running = False  # True while update_rainfall() runs
        self.runs = 0  # update_rainfall() runs finished since start-up

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run, name="rainfall-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()

    def trigger_now(self) -> None:
        self._wake.set()

    def _run(self) -> None:
        if self.ready is not None:
            while not self.ready.wait(timeout=1.0):
                if self._stop.is_set():
                    return
        delay = self.startup_delay_s
        while not self._stop.is_set():
            self.next_check = datetime.now(timezone.utc) + timedelta(seconds=delay)
            self._wake.wait(timeout=delay)
            self._wake.clear()
            if self._stop.is_set():
                break
            self.next_check = None
            self.running = True
            try:
                wait = update_rainfall()
            finally:
                self.running = False
                self.runs += 1
            delay = self.IDLE_WAIT_S if wait is None else max(self.MIN_WAIT_S, wait)


def update_rainfall() -> float | None:
    """Fetch new CHIRPS months and dekads (each at most every 20 / 12 hours,
    or an hour after a failed attempt) and recompute what depends on them.
    Returns seconds until the sooner of the two sources' next checks (0 if
    one is overdue), or None if neither has one."""
    from app.services import alerts, decision
    from app.services.rainfall import drought, dry_spells, onset, season_end, season_progress

    try:
        # CHIRPS v3.0 dekads after the committed file, for the Season so far
        # tab: final ones (~4 MB) and preliminary ones (~18 MB) from CHC, only
        # when a new dekad is out.
        season_progress.update_dekads()
        season_progress.prewarm()
        # Then the months whose three dekads are all final, for the Drought
        # monitor (summed from the dekads: nothing to download).
        drought.update_chirps_recent()
        drought.prewarm()  # recompute now if a new month came in
        onset.prewarm()
        dry_spells.prewarm()
        season_end.prewarm()
        alerts.prewarm()  # new dekads, ENSO month or NMME run
        # The decision record too, so the first visitor after new data does
        # not get the last record while it rebuilds (instant if nothing changed).
        decision.prewarm()
    except Exception:  # noqa: BLE001 - keep the scheduler thread alive
        logger.exception("Scheduled rainfall update failed")
    from app.services import memory

    memory.trim()
    now = datetime.now(timezone.utc)
    waits = [
        (due - now).total_seconds()
        for st in (drought.update_status(), season_progress.update_status())
        if (due := _parse_time(st.get("next_check")))
    ]
    return max(0.0, min(waits)) if waits else None


def _parse_time(text: str | None) -> datetime | None:
    try:
        return datetime.fromisoformat(text) if text else None
    except ValueError:
        return None
