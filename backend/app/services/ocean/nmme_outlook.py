"""ENSO / IOD outlook from the latest NMME run (NOAA CPC).

Source: CPC's real-time NMME ensemble-mean anomaly files,
https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom/ENSMEAN/YYYYMM0800/ --
one ~2 MB netCDF of surface-temperature (tmpsfc) anomaly per model plus the
NMME multi-model mean, 1-degree global grid, 12 monthly targets starting
with the initial month. Anomalies are against each model's own 1991-2020
hindcast climatology, so they are on the same base as the observed CPC
indices.

From each file the Niño 3.4, IOD West and IOD East box means (and the DMI)
are taken with the same area-weighted boxes as the observed indices.

Probabilities follow the approach of the IRI objective ENSO outlook: a
Gaussian centred on the multi-model mean 3-month value, whose width is the
expected error of the NMME mean at that lead (ERROR_SD_BY_LEAD). Categories
are NOAA's: El Niño >= +0.5, La Niña <= -0.5, neutral in between.

IOD odds (positive >= +0.4, negative <= -0.4 on the DMI, the Bureau of
Meteorology's threshold) use the same Gaussian, but its width grows with the
size of the forecast DMI (_iod_error_sd): NMME's DMI misses by more when it
forecasts a large anomaly. They are added when the outlook is read
(with_iod_probs), so a cached or seed outlook written before they existed
gets them too, and always with the current calibration.

A new run is published around the 8th-10th of each month. The check is one
small directory listing; the files are downloaded only when a new run
appears.
"""
from __future__ import annotations

import json
import logging
import math
import re
import shutil
import threading
import urllib.request
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import xarray as xr

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import OCEAN_DATA_DIR, OCEAN_SEED_DIR
from app.services.ocean import sources as src
from app.services.ocean.enso_events import SEASONS, _SEASON_CODES
from app.services.ocean.indices import ENSO_THRESHOLD, IOD_THRESHOLD, OCEAN_BOXES, box_mean

logger = logging.getLogger(__name__)

NMME_ENSMEAN_URL = "https://ftp.cpc.ncep.noaa.gov/NMME/realtime_anom/ENSMEAN/"
OUTLOOK_PATH = OCEAN_DATA_DIR / "nmme_outlook.json"
SEED_PATH = OCEAN_SEED_DIR / "nmme_outlook.json"
RAW_DIR = OCEAN_DATA_DIR / "raw" / "nmme"
# Every run's NMME-mean Niño 3.4 and DMI fetched on this machine, for the
# track record (nmme_record); the committed archive covers the earlier runs.
ARCHIVE_PATH = OCEAN_DATA_DIR / "nmme_archive.json"
SCHEMA_VERSION = 1
MEAN_MODEL = "NMME"

# Expected error (1 standard deviation, deg C) of the NMME-mean 3-month
# Niño 3.4 forecast by lead, the centre month's distance in months from the
# initial month. Rounded from published NMME verification (Barnston et al.
# 2019, Clim. Dyn.; RMSE about 0.3 at short leads rising to about 0.9 at
# 8-10 months, larger for forecasts made before the northern spring).
# Checked against the 24 NMME runs from Dec 2024 to Nov 2026: RMSE 0.27 °C
# at lead 1, 0.31 at lead 4 and 0.66 at lead 7, so the table is slightly
# cautious, as it should be for a sample that short.
ERROR_SD_BY_LEAD = {1: 0.3, 2: 0.4, 3: 0.5, 4: 0.6, 5: 0.7, 6: 0.75, 7: 0.8, 8: 0.85, 9: 0.9, 10: 0.9}
STRONG = 1.5
# Expected error (1 SD, deg C) of the NMME-mean 3-month DMI, calibrated on
# CPC's 105 archived NMME-mean runs, Apr 2018 - Dec 2026, against the CPC
# monthly DMI (see nmme_record and the Track record tab). The error has two
# parts: a floor by lead, the RMSE of forecasts inside +/-0.4 (runs started
# February-May, the IOD's "spring barrier", have their own, wider floor),
# and a part proportional to the forecast DMI, IOD_AMP_K x |DMI|, capped at
# |DMI| = IOD_AMP_CAP: forecasts of 0.4-0.8 missed by about 0.41 against
# 0.26 for small ones, so one width per lead made the 70-90 % chances come
# only 58 % of the time. Scored leave-one-year-out the calibrated chances
# came about as often as they said (70-90 %: 74 %) and RPSS rose from 0.44
# to 0.46; IOD_AMP_K fitted 0.5-0.75 whichever year was left out. Floors
# rounded to 0.05; leads 8-10 extrapolated. Recheck with
# nmme_record.calibrate_iod() when the archive has grown.
IOD_ERROR_FLOOR_BY_LEAD = {1: 0.2, 2: 0.2, 3: 0.2, 4: 0.25, 5: 0.25, 6: 0.25, 7: 0.25, 8: 0.3, 9: 0.3, 10: 0.3}
IOD_ERROR_FLOOR_BY_LEAD_SPRING = {1: 0.25, 2: 0.25, 3: 0.3, 4: 0.3, 5: 0.4, 6: 0.45, 7: 0.55, 8: 0.6, 9: 0.6, 10: 0.6}
IOD_AMP_K = 0.65
IOD_AMP_CAP = 0.8  # deg C: beyond twice the threshold the extra error stops growing
IOD_SPRING_RUNS = (2, 3, 4, 5)  # start months that use the spring floor
MAX_ABS_ANOM = 10.0  # K; larger values in an anomaly file are land or fill, not sea

MODEL_LABELS = {
    "NMME": "NMME mean",
    "CFSv2": "NCEP CFSv2",
    "CanESM5": "ECCC CanESM5",
    "GEM5.2_NEMO": "ECCC GEM5.2-NEMO",
    "GEM5_NEMO": "ECCC GEM5-NEMO",
    "NCAR_CCSM4": "NCAR CCSM4",
    "NCAR_CESM1": "NCAR CESM1",
    "GFDL_SPEAR": "GFDL SPEAR",
    "NASA_GEOS5v2": "NASA GEOS-S2S",
}

_lock = threading.Lock()
_FILE_RE = re.compile(r'href="([A-Za-z0-9_.]+)\.tmpsfc\.(\d{6})\.ENSMEAN\.anom\.nc"')
_DIR_RE = re.compile(r'href="(\d{6})0800/"')


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# --------------------------------------------------------------------------
# Pure helpers (unit-tested)
# --------------------------------------------------------------------------

def latest_run(listing: str) -> str | None:
    """'YYYYMM' of the newest run directory in the ENSMEAN listing."""
    runs = sorted(set(_DIR_RE.findall(listing)))
    return runs[-1] if runs else None


def run_models(listing: str, run: str) -> list[str]:
    """Model names with a tmpsfc ensemble-mean anomaly file for `run`, the
    multi-model mean first."""
    names = sorted({m for m, ym in _FILE_RE.findall(listing) if ym == run})
    return sorted(names, key=lambda n: (n != MEAN_MODEL, n.lower()))


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def category_probs(mean: float, sd: float, threshold: float = ENSO_THRESHOLD) -> dict:
    """Percent chance of La Niña / neutral / El Niño (and of a strong event,
    |value| >= 1.5) for a Gaussian forecast."""
    p_la = _norm_cdf((-threshold - mean) / sd)
    p_el = 1.0 - _norm_cdf((threshold - mean) / sd)
    pct = lambda p: int(round(100 * p))  # noqa: E731
    la, el = pct(p_la), pct(p_el)
    return {
        "la_nina": la,
        "neutral": max(0, 100 - la - el),
        "el_nino": el,
        "strong_el_nino": pct(1.0 - _norm_cdf((STRONG - mean) / sd)),
        "strong_la_nina": pct(_norm_cdf((-STRONG - mean) / sd)),
    }


def _error_sd(lead: float) -> float:
    lead = min(max(int(round(lead)), 1), max(ERROR_SD_BY_LEAD))
    return ERROR_SD_BY_LEAD[lead]


def _month_str(ts: pd.Timestamp) -> str:
    return ts.strftime("%Y-%m")


def _r2(x) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), 2)


def file_indices(path) -> pd.DataFrame:
    """Niño 3.4 / IOD West / IOD East / DMI per target month from one NMME
    ensemble-mean anomaly file."""
    with xr.open_dataset(path, decode_times=False) as ds:
        var = "fcst" if "fcst" in ds else next(iter(ds.data_vars))
        da = ds[var].load()
    # Some runs (Nov 2018 - Mar 2021) leave land unmasked, holding absolute
    # temperatures (~270-300 K) or fill values like -4e13. The IOD East box
    # takes in Sumatra and Java, so those cells would swamp the DMI. No real
    # sea-surface anomaly is anywhere near 10 K: treat anything beyond as missing.
    da = da.where(np.abs(da) < MAX_ABS_ANOM)
    if "target" not in da.dims:
        raise ValueError(f"{path}: no 'target' dimension")
    months = pd.to_datetime(
        [pd.Timestamp("1960-01-01") + pd.DateOffset(months=int(round(float(t)))) for t in da["target"].values]
    )
    da = da.rename(target="time").assign_coords(time=months, lon=da["lon"] % 360.0)
    # Targets past the run's last lead are written as all-zero (or empty)
    # fields, not left out: drop them so they don't read as "neutral".
    filled = ((da != 0) & da.notnull()).any(("lat", "lon"))
    da = da.sel(time=filled.values)
    if da.sizes["time"] == 0:
        raise ValueError(f"{path}: every target is empty")
    out = pd.DataFrame({k: box_mean(da, OCEAN_BOXES[k]).to_series() for k in ("nino34", "iod_west", "iod_east")})
    out["dmi"] = out["iod_west"] - out["iod_east"]
    out.index = pd.DatetimeIndex(out.index).to_period("M").to_timestamp()
    return out


def iod_category_probs(mean: float, sd: float, threshold: float = IOD_THRESHOLD) -> dict:
    """Percent chance of a negative / neutral / positive IOD for a Gaussian
    forecast of the DMI."""
    neg = int(round(100 * _norm_cdf((-threshold - mean) / sd)))
    pos = int(round(100 * (1.0 - _norm_cdf((threshold - mean) / sd))))
    return {"negative": neg, "neutral": max(0, 100 - neg - pos), "positive": pos}


def _is_spring_run(run: str | None) -> bool:
    """Runs 'YYYY-MM' started February-May cross the IOD's spring barrier."""
    try:
        return int(str(run)[5:7]) in IOD_SPRING_RUNS
    except ValueError:
        return False


def _iod_error_sd(lead: float, run: str | None = None, dmi: float = 0.0,
                  floor: dict | None = None, k: float = IOD_AMP_K) -> float:
    """Expected error of a forecast 3-month DMI `dmi` at `lead` months from
    the run: sqrt(floor(lead)^2 + (k * min(|dmi|, cap))^2). `floor` and `k`
    are for refitting (nmme_record); by default the calibrated values."""
    if floor is None:
        floor = IOD_ERROR_FLOOR_BY_LEAD_SPRING if _is_spring_run(run) else IOD_ERROR_FLOOR_BY_LEAD
    lead = min(max(int(round(lead)), 1), max(floor))
    return math.hypot(floor[lead], k * min(abs(dmi), IOD_AMP_CAP))


def with_iod_probs(data: dict) -> dict:
    """Add IOD odds (`iod_probs`, `iod_sd`) to every 3-month and Ethiopian
    season that has a DMI value."""
    run = data.get("run")
    for key in ("seasons", "ethiopia_seasons"):
        for e in data.get(key) or []:
            if e.get("dmi") is None or e.get("lead") is None:
                continue
            sd = _iod_error_sd(e["lead"], run, float(e["dmi"]))
            e["iod_sd"] = round(sd, 3)
            e["iod_probs"] = iod_category_probs(float(e["dmi"]), sd)
    spring = _is_spring_run(run)
    data["iod_threshold"] = IOD_THRESHOLD
    data["iod_spring_run"] = spring
    data["iod_method"] = (
        "IOD odds: a normal distribution centred on the NMME-mean 3-month DMI, calibrated on 105 NMME runs from April "
        "2018 to December 2026. Its width has two parts: NMME's typical error when it forecasts a small DMI, about "
        "0.2–0.25 °C for runs started June–January and 0.25–0.55 °C over seven months for runs started February–May, "
        "when IOD forecasts are hardest; plus an extra error that grows with the forecast DMI (about 0.3 °C at ±0.5 °C, "
        "0.5 °C at ±0.8 °C and beyond), because NMME misses by more when it forecasts a large anomaly. Tested on the "
        "years left out, chances calibrated this way came about as often as they said. This run uses the "
        f"{'February–May' if spring else 'June–January'} figures. "
        f"Positive IOD ≥ +{IOD_THRESHOLD:g} °C, negative ≤ −{IOD_THRESHOLD:g} °C."
    )
    return data


def build_outlook(run: str, per_model: dict[str, pd.DataFrame]) -> dict:
    """Payload from {model name: file_indices frame}. Must include the
    multi-model mean (MEAN_MODEL); if CPC ever drops it, the mean of the
    other models is used instead."""
    if not per_model:
        raise ValueError("No NMME model files.")
    init = pd.Timestamp(f"{run[:4]}-{run[4:]}-01")
    members = {k: v for k, v in per_model.items() if k != MEAN_MODEL}
    if MEAN_MODEL in per_model:
        mean = per_model[MEAN_MODEL]
        mean_note = "CPC's NMME multi-model ensemble mean"
    else:
        mean = sum(members.values()) / len(members)
        mean_note = "Mean of the individual models below"
    targets = list(mean.index)

    models = []
    for name in sorted(members, key=str.lower):
        df = members[name].reindex(targets)
        models.append({
            "key": name,
            "label": MODEL_LABELS.get(name, name.replace("_", " ")),
            "nino34": [_r2(v) for v in df["nino34"]],
            "dmi": [_r2(v) for v in df["dmi"]],
        })

    # Overlapping 3-month seasons fully inside the forecast range.
    seasons = []
    for i in range(1, len(targets) - 1):
        centre = targets[i]
        win = mean.iloc[i - 1 : i + 2]
        m = float(win["nino34"].mean())
        lead = (centre.year - init.year) * 12 + centre.month - init.month
        sd = _error_sd(lead)
        spread = [float(members[k]["nino34"].reindex(win.index).mean()) for k in members]
        seasons.append({
            "season": _SEASON_CODES[centre.month - 1],
            "centre": _month_str(centre),
            "label": _season_label(centre),
            "lead": lead,
            "nino34": _r2(m),
            "dmi": _r2(float(win["dmi"].mean())),
            "model_min": _r2(min(spread)) if spread else None,
            "model_max": _r2(max(spread)) if spread else None,
            "sd": sd,
            "probs": category_probs(m, sd),
        })

    # Ethiopian seasons whose months are all inside the forecast range.
    eth = []
    for key, s in SEASONS.items():
        for year in sorted({t.year for t in targets}):
            wanted = [pd.Timestamp(year=year, month=mo, day=1) for mo in s["months"]]
            months = [mo for mo in wanted if mo in mean.index]
            # A season is forecast if at least 3 of its months are in range
            # (Kiremt usually loses September to the 9-month NMME horizon).
            if len(months) < min(3, len(wanted)) or wanted[0] < targets[0]:
                continue
            m = float(mean.loc[months, "nino34"].mean())
            lead = float(np.mean([(t.year - init.year) * 12 + t.month - init.month for t in months]))
            sd = _error_sd(lead)
            eth.append({
                "season": key,
                "label": s["label"],
                "months_label": s["months_label"],
                "year": year,
                "covered": "".join("JFMAMJJASOND"[mo.month - 1] for mo in months),
                "partial": len(months) < len(wanted),
                "nino34": _r2(m),
                "dmi": _r2(float(mean.loc[months, "dmi"].mean())),
                "lead": round(lead, 1),
                "sd": sd,
                "probs": category_probs(m, sd),
            })
    eth.sort(key=lambda e: (e["year"], SEASONS[e["season"]]["months"][0]))

    return {
        "schema_version": SCHEMA_VERSION,
        "run": _month_str(init),
        "targets": [_month_str(t) for t in targets],
        "mean": {
            "key": MEAN_MODEL,
            "label": MODEL_LABELS[MEAN_MODEL],
            "note": mean_note,
            "nino34": [_r2(v) for v in mean["nino34"]],
            "dmi": [_r2(v) for v in mean["dmi"]],
        },
        "models": models,
        "seasons": seasons,
        "ethiopia_seasons": eth,
        "threshold": ENSO_THRESHOLD,
        "base": "1991–2020 (each model's hindcast climatology)",
        "method": (
            "Niño 3.4 and DMI are area means of each model's ensemble-mean surface-temperature anomaly. "
            "Probabilities: a normal distribution centred on the NMME-mean 3-month value, with a width equal "
            "to the typical error of NMME at that lead (about 0.3 °C one month ahead, 0.9 °C nine months ahead). "
            "El Niño ≥ +0.5 °C, La Niña ≤ −0.5 °C."
        ),
        "source": "NOAA CPC North American Multi-Model Ensemble (NMME), real-time ensemble-mean anomalies",
        "source_url": NMME_ENSMEAN_URL + f"{run}0800/",
    }


def _season_label(centre: pd.Timestamp) -> str:
    """'DJF 2026–27' style label for the 3-month season centred on `centre`."""
    code = _SEASON_CODES[centre.month - 1]
    first = centre - pd.DateOffset(months=1)
    last = centre + pd.DateOffset(months=1)
    if first.year != last.year:
        return f"{code} {first.year}–{str(last.year)[-2:]}"
    return f"{code} {centre.year}"


# --------------------------------------------------------------------------
# Cache + update
# --------------------------------------------------------------------------

def _read(path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def load_outlook() -> dict | None:
    data = _read(OUTLOOK_PATH)
    if data is not None and data.get("schema_version") == SCHEMA_VERSION:
        return with_iod_probs(data)
    seed = _read(SEED_PATH)
    if seed is not None:
        seed["from_seed"] = True
        with_iod_probs(seed)
    return seed


def _get_text(url: str) -> str:
    def _do():
        with urllib.request.urlopen(src._request(url), timeout=60) as resp:
            return resp.read().decode("utf-8", "replace")

    return src._retry(_do, f"List {url}", attempts=3, base_delay=3.0)


def _download(url: str, target) -> None:
    def _do():
        tmp = target.with_suffix(".part")
        with urllib.request.urlopen(src._request(url), timeout=600) as resp, tmp.open("wb") as fh:
            while chunk := resp.read(1 << 18):
                fh.write(chunk)
        tmp.replace(target)

    src._retry(_do, f"Download {url}", attempts=3, base_delay=5.0)


def _remember(payload: dict) -> None:
    """Add the run's NMME-mean series to the live archive (best effort)."""
    try:
        arc = _read(ARCHIVE_PATH) or {"schema_version": 1, "runs": {}}
        arc["runs"][payload["run"]] = {"dmi": payload["mean"]["dmi"], "nino34": payload["mean"]["nino34"]}
        tmp = ARCHIVE_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(arc, ensure_ascii=False), encoding="utf-8")
        tmp.replace(ARCHIVE_PATH)
    except Exception as exc:  # the outlook itself is already saved
        logger.warning("NMME run not added to the archive: %s", exc)


def update_nmme_outlook(force: bool = False) -> dict:
    """Look for a newer NMME run and rebuild the outlook if there is one.
    Keeps the last good outlook on any failure."""
    if not _lock.acquire(blocking=False):
        return {"result": "already_running"}
    try:
        current = load_outlook()
        try:
            run = latest_run(_get_text(NMME_ENSMEAN_URL))
            if run is None:
                raise ValueError("no run directories in the NMME listing")
            # The live cache or the committed seed may already hold this run
            # (after a restart on an ephemeral disk, only the seed is left).
            have = (current or {}).get("run")
            if not force and have == f"{run[:4]}-{run[4:]}":
                return {"result": "no_new_data", "run": have}
            run_url = f"{NMME_ENSMEAN_URL}{run}0800/"
            names = run_models(_get_text(run_url), run)
            if not names:
                raise ValueError(f"no tmpsfc ensemble-mean files in {run_url}")
            run_dir = RAW_DIR / run
            run_dir.mkdir(parents=True, exist_ok=True)
            per_model: dict[str, pd.DataFrame] = {}
            for name in names:
                fname = f"{name}.tmpsfc.{run}.ENSMEAN.anom.nc"
                path = run_dir / fname
                try:
                    if not path.exists():
                        _download(run_url + fname, path)
                    per_model[name] = file_indices(path)
                except Exception as exc:  # one bad model shouldn't sink the outlook
                    logger.warning("NMME %s %s skipped: %s", name, run, exc)
            if not per_model or (MEAN_MODEL not in per_model and len(per_model) < 2):
                raise ValueError(f"too few usable NMME files for {run}")
            payload = build_outlook(run, per_model)
        except Exception as exc:
            logger.warning("NMME outlook not updated: %s", exc)
            return {"result": "error", "error": str(exc)}
        payload["generated_at"] = _now()
        OUTLOOK_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = OUTLOOK_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
        tmp.replace(OUTLOOK_PATH)
        _remember(payload)
        # Only the newest run's files are needed.
        for old in RAW_DIR.iterdir():
            if old.is_dir() and old.name != run:
                shutil.rmtree(old, ignore_errors=True)
        logger.info("NMME outlook updated to the %s run", payload["run"])
        return {"result": "updated", "run": payload["run"]}
    finally:
        _lock.release()
