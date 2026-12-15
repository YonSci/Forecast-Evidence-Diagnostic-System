"""Drought monitor: the Standardized Precipitation Index (SPI) over Ethiopia
from CHIRPS monthly rainfall.

SPI-k for a month is that month's k-month rainfall total, expressed as a
standard normal value against the same calendar months of 1991-2020
(McKee et al. 1993; WMO 2012): a gamma distribution is fitted to the
1991-2020 totals at each cell (Thom's maximum-likelihood estimate), the
month's total is turned into its cumulative probability and then into the
normal value with that probability. Zero totals use the centre-of-mass
correction of Stagge et al. (2015). WMO classes: <= -2 extremely dry,
-1.5 to -2 severely dry, -1 to -1.5 moderately dry, -1 to +1 near normal,
and the same steps on the wet side.

Where the 1991-2020 mean total over the window is under MIN_MM_PER_MONTH
per month (the dry season), the SPI is left blank: a few millimetres more
or less there says nothing about drought.

Data: backend/app/static_data/rainfall/chirps_monthly_eth.nc (built by
scripts/34_build_chirps_seasonal.py), plus newer months fetched from the
IRI Data Library by update_chirps_recent() into the runtime data folder.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import urllib.parse
import urllib.request
import warnings
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from app.services import ncsafe  # noqa: F401 - one lock for every netCDF/HDF5 call (see ncsafe)
from app.config import OCEAN_DATA_DIR, STATIC_DATA

log = logging.getLogger(__name__)

DATA_PATH = STATIC_DATA / "rainfall" / "chirps_monthly_eth.nc"
RAIN_DATA_DIR = Path(os.environ.get("RAIN_DATA_DIR", str(OCEAN_DATA_DIR.parent / "rainfall")))
RECENT_PATH = RAIN_DATA_DIR / "chirps_recent.nc"
STATUS_PATH = RAIN_DATA_DIR / "chirps_recent_status.json"

SCALES = (1, 3, 4, 6, 12)
BASE_YEARS = (1991, 2020)
MIN_MM_PER_MONTH = 10.0
SPI_CLIP = 3.5
# Below this share of Ethiopia in its rainy season, a month's Ethiopia
# statistics are left out (they would describe a small corner of the country).
MIN_ASSESSED_PCT = 10.0
WIDESPREAD_PCT = 30.0
CHECK_EVERY = timedelta(hours=20)
# A failed download (network, IRIDL or CHC down) is tried again this soon,
# not after the full CHECK_EVERY.
RETRY_AFTER_ERROR = timedelta(hours=1)

SOURCE = "CHIRPS v2.0 monthly (UCSB Climate Hazards Center), 0.25°; SPI against 1991–2020"
BOX = {"lon": (33.0, 48.5), "lat": (3.0, 15.5)}
IRIDL_BASE = (
    "https://iridl.ldeo.columbia.edu/SOURCES/.UCSB/.CHIRPS/.v2p0/.monthly/.global/.precipitation/"
    f"X/{BOX['lon'][0]}/{BOX['lon'][1]}/RANGEEDGES/Y/{BOX['lat'][0]}/{BOX['lat'][1]}/RANGEEDGES/"
)
_MONTH_ABBR = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


class DroughtUnavailable(Exception):
    """No SPI for this request (missing data, unknown month, sea / dry-season cell)."""


def month_str(m: int) -> str:
    """Months since 1960-01 -> 'YYYY-MM'."""
    return f"{1960 + m // 12}-{m % 12 + 1:02d}"


def month_index(s: str) -> int:
    y, m = s.split("-")
    return (int(y) - 1960) * 12 + int(m) - 1


# --------------------------------------------------------------------------
# Data


def _read_nc(path: Path, coords_only: bool = False) -> dict:
    """A monthly file as {"months", "lat", "lon", "p"} (+ "mask" for the
    committed one); with coords_only, without "p"."""
    import netCDF4
    from xarray.backends.locks import HDF5_LOCK

    from app.services.rainfall import ncread

    with HDF5_LOCK, netCDF4.Dataset(path) as ds:
        def arr(name: str) -> np.ndarray:
            v = ds[name][:]
            return np.ma.filled(v.astype("float64"), np.nan) if np.ma.isMaskedArray(v) else np.asarray(v, dtype="float64")

        if "precip" in ds.variables:  # our compact file
            out = {"months": arr("time").astype(int), "lat": arr("lat"), "lon": arr("lon"), "mask": arr("ethiopia") > 0}
            if not coords_only:
                out["p"] = ncread.unpack(ds["precip"], "float64")
            return out
        # IRIDL's own netCDF (the recent-months download)
        t = np.floor(arr("T")).astype(int)
        lat = arr("Y")
        order = np.argsort(lat)
        out = {"months": t, "lat": lat[order], "lon": arr("X")}
        if not coords_only:
            out["p"] = arr("precipitation")[:, order, :]
        return out


def _load() -> dict:
    if not DATA_PATH.exists():
        raise DroughtUnavailable("The CHIRPS monthly rainfall file is missing; run scripts/34_build_chirps_seasonal.py.")
    d = _read_nc(DATA_PATH)
    months, p = d["months"], d["p"]
    if RECENT_PATH.exists():
        try:
            r = _read_nc(RECENT_PATH)
            same_grid = (
                r["lat"].shape == d["lat"].shape and r["lon"].shape == d["lon"].shape
                and np.allclose(r["lat"], d["lat"], atol=1e-3) and np.allclose(r["lon"], d["lon"], atol=1e-3)
            )
            new = r["months"] > months[-1]
            if same_grid and new.any():
                # Keep the months contiguous: only those that follow on directly.
                add = [i for i in np.flatnonzero(new)]
                want = months[-1] + 1 + np.arange(len(add))
                add = [i for i, w in zip(add, want) if r["months"][i] == w]
                if add:
                    months = np.concatenate([months, r["months"][add]])
                    p = np.concatenate([p, r["p"][add]], axis=0)
        except Exception as exc:  # a bad download must never break the page
            log.warning("Ignoring the recent CHIRPS file: %s", exc)
    lat, lon, mask = d["lat"], d["lon"], d["mask"]
    w = np.cos(np.deg2rad(lat))[:, None] * mask
    return {"months": months, "lat": lat, "lon": lon, "p": p, "mask": mask, "w": w, "static_last": int(d["months"][-1])}


_state_lock = threading.Lock()
_state: dict = {}


def _key() -> tuple:
    def mt(path: Path) -> float:
        try:
            return path.stat().st_mtime
        except OSError:
            return 0.0

    return (mt(DATA_PATH), mt(RECENT_PATH))


def _data() -> dict:
    """The monthly data, reloaded when the static or recent file changes.
    One load at a time (netCDF4/HDF5 is not thread-safe)."""
    key = _key()
    with _state_lock:
        if _state.get("key") != key:
            _state.clear()
            _state.update(key=key, data=_load(), spi={}, stats={})
        return _state["data"]


# --------------------------------------------------------------------------
# SPI


def accumulate(p: np.ndarray, k: int) -> np.ndarray:
    """k-month running totals ending at each month (NaN for the first k-1)."""
    out = np.full(p.shape, np.nan)
    if k > p.shape[0]:
        return out
    acc = np.zeros((p.shape[0] - k + 1,) + p.shape[1:])
    for j in range(k):
        acc += p[j : p.shape[0] - k + 1 + j]
    out[k - 1 :] = acc
    return out


def gamma_params(x: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Thom's MLE of a gamma fitted to the positive values of x (samples on
    axis 0). Returns shape, scale, zero count, sample count and the mean."""
    with warnings.catch_warnings(), np.errstate(invalid="ignore", divide="ignore"):
        warnings.simplefilter("ignore", RuntimeWarning)
        ok = np.isfinite(x)
        n = ok.sum(axis=0)
        n0 = ((x == 0) & ok).sum(axis=0)
        pos = np.where(ok & (x > 0), x, np.nan)
        mpos = np.nanmean(pos, axis=0)
        a = np.log(mpos) - np.nanmean(np.log(pos), axis=0)
        a = np.maximum(a, 1e-6)
        alpha = (1 + np.sqrt(1 + 4 * a / 3)) / (4 * a)
        beta = mpos / alpha
        mean = np.nanmean(np.where(ok, x, np.nan), axis=0)
    return alpha, beta, n0, n, mean


def compute_spi(p: np.ndarray, months: np.ndarray, k: int, base: tuple[int, int] = BASE_YEARS) -> np.ndarray:
    """SPI-k (float32, NaN where undefined) for every month of p (time, lat, lon)."""
    from scipy.special import gammainc, ndtri

    acc = accumulate(p, k)
    cal = months % 12
    year = 1960 + months // 12
    out = np.full(p.shape, np.nan, dtype="float32")
    in_base = (year >= base[0]) & (year <= base[1])
    for m in range(12):
        sel = cal == m
        alpha, beta, n0, n, mean = gamma_params(acc[sel & in_base])
        valid = (mean >= MIN_MM_PER_MONTH * k) & (n - n0 >= 10)
        x = acc[sel]
        with np.errstate(invalid="ignore", divide="ignore"):
            q = n0 / np.maximum(n, 1)
            g = gammainc(alpha, np.where(x > 0, x, 0.0) / beta)
            h = np.where(x > 0, q + (1 - q) * g, (n0 + 1) / (2 * (n + 1)))
            z = ndtri(np.clip(h, 1e-6, 1 - 1e-6))
        z = np.clip(z, -SPI_CLIP, SPI_CLIP)
        z[~np.isfinite(x)] = np.nan
        z[:, ~valid] = np.nan
        out[sel] = z
    return out


def spi(k: int) -> tuple[dict, np.ndarray]:
    if k not in SCALES:
        raise DroughtUnavailable(f"SPI scale must be one of {SCALES}.")
    d = _data()
    with _state_lock:
        cache = _state.setdefault("spi", {})
        if k not in cache:
            cache[k] = compute_spi(d["p"], d["months"], k)
        return d, cache[k]


def prewarm(scales: tuple[int, ...] = (3, 12)) -> None:
    """Compute the SPI the pages open with (the Drought Monitor's SPI-3, and
    SPI-12 for the Regions tab), so the first visitor does not wait for it:
    several seconds on a small server. Never raises."""
    try:
        for k in scales:
            _stats(k)
    except Exception as exc:  # pragma: no cover - logged, the page computes on demand
        log.warning("SPI prewarm failed: %s", exc)


# --------------------------------------------------------------------------
# Ethiopia statistics and ENSO phases


def _area_stats(z: np.ndarray, w: np.ndarray) -> dict[str, np.ndarray]:
    """Per month: % of the assessed part of Ethiopia in each class, the
    assessed share of the country, and the area-mean SPI."""
    ok = np.isfinite(z)
    ww = np.where(ok, w, 0.0)
    area = ww.sum(axis=(1, 2))
    total = w.sum()
    zz = np.where(ok, z, 0.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        def pct(cond: np.ndarray) -> np.ndarray:
            return (np.where(cond & ok, ww, 0.0).sum(axis=(1, 2)) / area) * 100

        out = {
            "d1": pct(z <= -1), "d15": pct(z <= -1.5), "d2": pct(z <= -2),
            "w1": pct(z >= 1), "w15": pct(z >= 1.5), "w2": pct(z >= 2),
            "mean": (zz * ww).sum(axis=(1, 2)) / area,
            "assessed": area / total * 100,
        }
    low = out["assessed"] < MIN_ASSESSED_PCT
    for v in out.values():
        v[low] = np.nan
    return out


def _stats(k: int) -> tuple[dict, dict]:
    d, z = spi(k)
    with _state_lock:
        cache = _state.setdefault("stats", {})
        if k not in cache:
            cache[k] = _area_stats(z, d["w"])
        return d, cache[k]


def enso_by_month() -> dict[str, str]:
    """{'YYYY-MM': 'El Niño' | 'La Niña'} for months inside a NOAA ENSO
    episode; months not listed are neutral (or after the ONI record)."""
    from app.services.ocean import enso_events

    ev = enso_events.load_events() or {}
    out: dict[str, str] = {}
    for e in ev.get("episodes", []):
        try:
            a, b = month_index(e["start"]), month_index(e["end"])
        except (KeyError, ValueError):
            continue
        for m in range(a, b + 1):
            out[month_str(m)] = e["phase"]
    oni = ev.get("oni_series") or {}
    out["__last__"] = month_str(month_index(oni["start"]) + len(oni.get("values", [])) - 1) if oni.get("start") else ""
    return out


def _phase(phases: dict[str, str], m: str) -> str | None:
    last = phases.get("__last__")
    if last and m > last:
        return None
    return phases.get(m, "Neutral")


def _r(v: float, nd: int = 1) -> float | None:
    return None if v is None or not np.isfinite(v) else round(float(v), nd)


def _grid(a: np.ndarray, nd: int = 1) -> list[list[float | None]]:
    return [[None if not np.isfinite(v) else round(float(v), nd) for v in row] for row in a]


def _bounds(lat: np.ndarray, lon: np.ndarray) -> list[list[float]]:
    dlat = float(lat[1] - lat[0]) if lat.size > 1 else 0.25
    dlon = float(lon[1] - lon[0]) if lon.size > 1 else 0.25
    return [[round(float(lat[0]) - dlat / 2, 3), round(float(lon[0]) - dlon / 2, 3)],
            [round(float(lat[-1]) + dlat / 2, 3), round(float(lon[-1]) + dlon / 2, 3)]]


def _month_stats(st: dict, i: int) -> dict | None:
    if not np.isfinite(st["assessed"][i]):
        return None
    return {k: _r(v[i], 2 if k == "mean" else 1) for k, v in st.items()}


# --------------------------------------------------------------------------
# Public


def spi_map(k: int, month: str | None = None) -> dict:
    """SPI-k grid for one month (default: the latest), with Ethiopia stats
    and how this month's drought area ranks among the same month of every year."""
    d, z = spi(k)
    _, st = _stats(k)
    months = d["months"]
    try:
        target = int(months[-1]) if month is None else month_index(month)
    except ValueError as exc:
        raise DroughtUnavailable(f"Bad month '{month}', expected YYYY-MM.") from exc
    hit = np.flatnonzero(months == target)
    if not hit.size or hit[0] < k - 1:
        raise DroughtUnavailable(f"No SPI-{k} for {month}: data run {month_str(int(months[k - 1]))} to {month_str(int(months[-1]))}.")
    i = int(hit[0])
    m = month_str(int(months[i]))
    same = np.flatnonzero((months % 12 == months[i] % 12) & np.isfinite(st["d1"]))
    rank = None
    if np.isfinite(st["d1"][i]) and same.size:
        rank = {"rank": int((st["d1"][same] > st["d1"][i]).sum()) + 1, "of": int(same.size)}
    phases = enso_by_month()
    return {
        "scale": k,
        "month": m,
        "first_month": month_str(int(months[k - 1])),
        "last_month": month_str(int(months[-1])),
        "live_from": month_str(d["static_last"] + 1) if months[-1] > d["static_last"] else None,
        "lats": [round(float(v), 3) for v in d["lat"]],
        "lons": [round(float(v), 3) for v in d["lon"]],
        "bounds": _bounds(d["lat"], d["lon"]),
        "values": _grid(z[i]),
        "ethiopia": _month_stats(st, i),
        "drought_rank": rank,
        "enso": _phase(phases, m),
        "base": f"{BASE_YEARS[0]}–{BASE_YEARS[1]}",
        "min_mm_per_month": MIN_MM_PER_MONTH,
        "source": SOURCE,
    }


def _events(st: dict, months: np.ndarray, phases: dict[str, str], top: int = 8) -> list[dict]:
    """The worst droughts: the months with the most area at SPI <= -1, at
    most one per 12 months, with how long the drought stayed widespread."""
    d1 = st["d1"]
    order = [int(i) for i in np.argsort(-np.nan_to_num(d1, nan=-1.0)) if np.isfinite(d1[i])]
    picked: list[int] = []
    for i in order:
        if all(abs(i - j) >= 12 for j in picked):
            picked.append(i)
        if len(picked) == top:
            break
    out = []
    for i in picked:
        a = b = i
        if d1[i] >= WIDESPREAD_PCT:
            while a > 0 and np.isfinite(d1[a - 1]) and d1[a - 1] >= WIDESPREAD_PCT:
                a -= 1
            while b < len(d1) - 1 and np.isfinite(d1[b + 1]) and d1[b + 1] >= WIDESPREAD_PCT:
                b += 1
        m = month_str(int(months[i]))
        out.append({
            "month": m,
            **_month_stats(st, i),
            "widespread_from": month_str(int(months[a])) if d1[i] >= WIDESPREAD_PCT else None,
            "widespread_to": month_str(int(months[b])) if d1[i] >= WIDESPREAD_PCT else None,
            "widespread_months": int(b - a + 1) if d1[i] >= WIDESPREAD_PCT else 0,
            "enso": _phase(phases, m),
        })
    return out


def spi_series(k: int) -> dict:
    """Ethiopia's SPI-k history: per month, the % of the assessed area in
    each class, the area-mean SPI, and the ENSO phase; plus the worst droughts."""
    d, st = _stats(k)
    months = d["months"]
    phases = enso_by_month()
    ms = [month_str(int(m)) for m in months]
    keep = slice(k - 1, None)
    return {
        "scale": k,
        "months": ms[keep],
        **{key: [_r(v, 2 if key == "mean" else 1) for v in arr[keep]] for key, arr in st.items()},
        "enso": [_phase(phases, m) for m in ms[keep]],
        "events": _events(st, months, phases),
        "widespread_pct": WIDESPREAD_PCT,
        "min_assessed_pct": MIN_ASSESSED_PCT,
        "last_month": ms[-1],
        "source": SOURCE,
    }


def spi_point(k: int, lat: float, lon: float) -> dict:
    """SPI-k at the grid cell nearest (lat, lon), every month."""
    d, z = spi(k)
    la, lo = d["lat"], d["lon"]
    step = float(la[1] - la[0])
    if not (la[0] - step / 2 <= lat <= la[-1] + step / 2 and lo[0] - step / 2 <= lon <= lo[-1] + step / 2):
        raise DroughtUnavailable("That point is outside the map.")
    i = int(np.abs(la - lat).argmin())
    j = int(np.abs(lo - lon).argmin())
    s = z[:, i, j]
    if not np.isfinite(s).any():
        raise DroughtUnavailable("No SPI there: sea, or too dry all year for this timescale.")
    months = d["months"]
    keep = slice(k - 1, None)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        clim = [_r(np.nanmean(d["p"][months % 12 == c, i, j]), 0) for c in range(12)]
    return {
        "scale": k,
        "lat": round(float(la[i]), 3),
        "lon": round(float(lo[j]), 3),
        "in_ethiopia": bool(d["mask"][i, j]),
        "months": [month_str(int(m)) for m in months[keep]],
        "spi": [_r(v, 2) for v in s[keep]],
        "mean_monthly_mm": clim,  # Jan..Dec, all years
    }


# --------------------------------------------------------------------------
# Live update of the months after the committed file


def _read_status() -> dict:
    try:
        return json.loads(STATUS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write_status(**fields) -> None:
    RAIN_DATA_DIR.mkdir(parents=True, exist_ok=True)
    st = _read_status()
    st.update(fields)
    STATUS_PATH.write_text(json.dumps(st), encoding="utf-8")


def recent_url(first: int, last: int) -> str:
    def lbl(m: int) -> str:
        return urllib.parse.quote(f"({_MONTH_ABBR[m % 12]} {1960 + m // 12})")

    return IRIDL_BASE + f"T/{lbl(first)}/{lbl(last)}/RANGEEDGES/X/0.25/boxAverage/Y/0.25/boxAverage/data.nc"


def next_check(st: dict, every: timedelta) -> datetime | None:
    """When an updater with status `st` will next fetch: `every` after its
    last check, or RETRY_AFTER_ERROR after a failed one."""
    try:
        last = datetime.fromisoformat(st["last_check"])
    except (KeyError, TypeError, ValueError):
        return None
    return last + (RETRY_AFTER_ERROR if st.get("status") == "error" else every)


def update_status() -> dict:
    """The monthly updater's last result, with when it will next fetch."""
    st = _read_status()
    due = next_check(st, CHECK_EVERY)
    return {**st, "next_check": due.isoformat(timespec="seconds") if due else None}


def update_chirps_recent(force: bool = False, now: datetime | None = None) -> dict:
    """Fetch the CHIRPS months after the committed file from IRIDL (one
    small request, ~40 kB), at most once every CHECK_EVERY (an hour after a
    failed attempt). Never raises."""
    now = now or datetime.now(timezone.utc)
    st = _read_status()
    due = next_check(st, CHECK_EVERY)
    if not force and due is not None and now < due:
        return {**st, "skipped": True}
    try:
        static = _read_nc(DATA_PATH, coords_only=True)
        first = int(static["months"][-1]) + 1
        current = (now.year - 1960) * 12 + now.month - 1
        if first >= current:  # nothing after the committed file can be out yet
            _write_status(last_check=now.isoformat(timespec="seconds"), status="up to date", last_month=month_str(first - 1), error=None)
            return _read_status()
        # Start two months back, inside the committed file, so the range is
        # never empty (IRIDL errors on a range with no data yet).
        url = recent_url(first - 2, current)
        req = urllib.request.Request(url, headers={"User-Agent": "forecast-evidence-dashboard/1.0 (CHIRPS monthly)"})
        with urllib.request.urlopen(req, timeout=180) as resp:
            body = resp.read()
        RAIN_DATA_DIR.mkdir(parents=True, exist_ok=True)
        tmp = RECENT_PATH.with_suffix(".part")
        tmp.write_bytes(body)
        got = _read_nc(tmp)  # validate before replacing
        if got["p"].shape[1:] != (static["lat"].size, static["lon"].size):
            raise ValueError(f"unexpected grid {got['p'].shape}")
        last = int(got["months"].max()) if got["months"].size else first - 1
        prev = _read_nc(RECENT_PATH, coords_only=True)["months"].max() if RECENT_PATH.exists() else first - 1
        if last > prev or force:
            tmp.replace(RECENT_PATH)
        else:
            tmp.unlink(missing_ok=True)
        _write_status(last_check=now.isoformat(timespec="seconds"), status="ok", last_month=month_str(max(last, int(prev))), error=None)
    except Exception as exc:  # network / IRIDL hiccups: keep what we have
        log.warning("CHIRPS recent-months update failed: %s", exc)
        _write_status(last_check=now.isoformat(timespec="seconds"), status="error", error=str(exc)[:300])
    return _read_status()
