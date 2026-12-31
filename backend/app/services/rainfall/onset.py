"""Season onset: when the rains started, from CHIRPS dekads.

The rule is FEWS NET's start-of-season rule for dekadal rainfall: the
season starts in the first dekad with at least ONSET_MM, provided the two
dekads after it bring at least FOLLOW_MM together (so a single wet dekad
followed by dry ones is a false start). The search runs from the dekad
before the season's first one (an onset there means the rains were already
under way when the season began) to the third-last dekad of the season, so
that the two confirming dekads are inside it.

Each cell's usual onset is the median over 1991-2020 (a season without an
onset counts as later than any). It is compared with this year's: more than
one dekad earlier is early, more than one dekad later is late. Cells are
left out where the season is not a rainy one (enso_rain.MIN_CLIM_MM), where
the rule is met in fewer than half of 1991-2020 (no regular onset), and,
shown separately, where the rains were already under way at the season's
start in at least half of 1991-2020: in western and south-western Ethiopia
the rains that run through Kiremt begin in spring, and Kiremt's rains run on
into Bega, so there is no distinct onset to date.

For a season under way, an onset can be confirmed only once the dekads after
it are out: a wet dekad at the end of the data is a possible start, and a
cell with no possible start, whose usual onset is more than a dekad behind
the data, is late. A region's onset date is the dekad by which the rains had
started over half of its cells with a regular onset.

Data and dekad helpers: season_progress (the same dekad files and grid).
"""
from __future__ import annotations

import threading
import warnings

import numpy as np

from app.services.rainfall import drought, enso_rain, regions
from app.services.rainfall import season_progress as sp

ONSET_MM = 25.0
FOLLOW_MM = 20.0
# A dekad after the onset with less than this is a dry dekad.
DRY_MM = 10.0
# The rule must be met in at least this share of 1991-2020 for a cell to
# have a regular onset; rains under way at the season's start in at least
# this share make it a "continuing" cell.
MIN_ONSET_SHARE = 0.5
CONTINUING_SHARE = 0.5
# Beyond this many dekads from the usual date an onset is early or late.
TOLERANCE = 1.0

# Status codes (the map grid and the area shares).
STATUS = ("early", "normal", "late", "late_waiting", "failed", "pending", "waiting", "continuing")
EARLY, NORMAL, LATE, LATE_WAITING, FAILED, PENDING, WAITING, CONTINUING = range(len(STATUS))

SOURCE = "CHIRPS v2.0 dekadal (UCSB Climate Hazards Center), 0.25°; usual onset dates from 1991–2020"
RULE = (
    f"First dekad with at least {ONSET_MM:.0f} mm, followed by at least {FOLLOW_MM:.0f} mm in the next two "
    "dekads (the FEWS NET start-of-season rule)"
)


def _pos_label(season: str, year: int, pos: float | None, with_year: bool = False) -> str | None:
    """Season position (−1 = the dekad before the season) -> '11–20 Jun'."""
    if pos is None or not np.isfinite(pos):
        return None
    return sp.dekad_label(sp.season_start(season, year) + int(np.floor(pos)), year=with_year)


# --------------------------------------------------------------------------
# Onset for every year and cell


def onset_positions(R: np.ndarray, known: int) -> tuple[np.ndarray, np.ndarray]:
    """R: (L+1, ...) dekad rain, index 0 the dekad before the season; only
    the first `known` indices are out. Returns the onset position (index − 1,
    so −1 is the pre-season dekad; NaN if none confirmed) and the position of
    a possible start that the data out cannot yet confirm or reject."""
    n = R.shape[0]
    shape = R.shape[1:]
    onset = np.full(shape, np.nan)
    pend = np.full(shape, np.nan)
    with np.errstate(invalid="ignore"):
        for idx in range(n - 2):  # positions −1 .. L−3
            if idx >= known:
                break
            cand = R[idx] >= ONSET_MM
            if idx + 2 < known:
                conf = cand & (R[idx + 1] + R[idx + 2] >= FOLLOW_MM)
                undecided = np.zeros(shape, dtype=bool)
            elif idx + 1 < known:  # one confirming dekad out: enough if it alone brings FOLLOW_MM
                conf = cand & (R[idx + 1] >= FOLLOW_MM)
                undecided = cand & ~conf
            else:
                conf = np.zeros(shape, dtype=bool)
                undecided = cand
            free = np.isnan(onset)
            onset = np.where(conf & free & np.isnan(pend), idx - 1, onset)
            pend = np.where(undecided & free & np.isnan(pend), idx - 1, pend)
    return onset, pend


_lock = threading.Lock()
_cache: dict = {}


def _cube(season: str) -> dict:
    """Onset for every year at every cell, the 1991-2020 usual onset, and
    each area's share of cells started by each dekad."""
    key = (sp._key(), season)
    with _lock:
        if key in _cache:
            return _cache[key]
        # New dekads: drop the old cubes now, not after the new one is built,
        # so the two versions are never held at once (~25 MB each).
        if any(k[0] != key[0] for k in _cache):
            _cache.clear()
    d = sp._data()
    c = sp._cube(season)
    p, dek = d["p"], d["dek"]
    years, reached, base = c["years"], c["reached"], c["base"]
    L = sp.season_len(season)
    S = L - 2  # onset positions −1 .. S−1; S means "none" in medians
    n = years.size
    R = np.full((n, L + 1) + p.shape[1:], np.nan, dtype="float32")
    onset = np.full((n,) + p.shape[1:], np.nan)
    pend = np.full_like(onset, np.nan)
    for k, y in enumerate(years):
        i0 = sp.season_start(season, y) - int(dek[0]) - 1
        lo = max(i0, 0)
        hi = min(i0 + L + 1, p.shape[0])
        R[k, lo - i0 : hi - i0] = p[lo:hi]
        known = int(reached[k]) + 1
        onset[k], pend[k] = onset_positions(R[k], known)

    ob = np.where(np.isfinite(onset), onset, S)[base]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        usual = np.median(ob, axis=0)
        rate = np.mean(np.isfinite(onset[base]), axis=0)
        pre = np.mean(onset[base] == -1, axis=0)
    wet = c["wet"] & np.isfinite(R[base, 1]).any(axis=0)
    continuing = wet & (pre >= CONTINUING_SHARE)
    eligible = wet & ~continuing & (rate >= MIN_ONSET_SHARE) & (usual < S)
    usual = np.where(eligible, usual, np.nan)

    reg = regions._regions()
    AW = np.concatenate([d["w"][None], reg["W"]], axis=0)
    # Share of each area's eligible cells started by position −1 .. S−1: (year, S+1, area).
    started = np.stack(
        [np.where(eligible, np.nan_to_num(onset, nan=1e9) <= pos, np.nan) for pos in range(-1, S)], axis=1
    )
    started_share, _ = regions._means(started.astype(float), AW)
    elig_share, _ = regions._means(np.where(wet, eligible.astype(float), np.nan), AW)
    cont_share, _ = regions._means(np.where(wet, continuing.astype(float), np.nan), AW)
    _, wet_share = regions._means(np.where(wet, 1.0, np.nan), AW)
    out = {
        "years": years, "reached": reached, "base": base, "L": L, "S": S,
        "R": R, "onset": onset, "pend": pend, "usual": usual,
        "wet": wet, "eligible": eligible, "continuing": continuing,
        "AW": AW, "started_share": started_share, "elig_share": elig_share, "cont_share": cont_share,
        "wet_share": wet_share, "areas": c["areas"],
    }
    with _lock:
        if any(k[0] != key[0] for k in _cache):  # new dekads: drop the old cubes
            _cache.clear()
        _cache[key] = out
    return out


def _status(c: dict, yi: int) -> np.ndarray:
    K = int(c["reached"][yi])
    L, usual = c["L"], c["usual"]
    o, pd = c["onset"][yi], c["pend"][yi]
    with np.errstate(invalid="ignore"):
        anom = o - usual
        st = np.where(anom < -TOLERANCE, EARLY, np.where(anom > TOLERANCE, LATE, NORMAL)).astype(float)
        waiting = np.where(K - usual > TOLERANCE, LATE_WAITING, WAITING)
        none = FAILED if K >= L else np.where(np.isfinite(pd), PENDING, waiting)
        st = np.where(np.isfinite(o), st, none)
    st = np.where(c["eligible"], st, np.nan)
    return np.where(c["continuing"], CONTINUING, st)


def prewarm() -> None:
    """Build the current season's onset cube. Never raises."""
    try:
        season, _ = sp.current()
        _cube(season)
    except Exception as exc:  # pragma: no cover - logged, the page computes on demand
        sp.log.warning("Onset prewarm failed: %s", exc)


# --------------------------------------------------------------------------
# Area numbers


def _half_dates(share: np.ndarray, S: int) -> np.ndarray:
    """share: (year, S+1) started share by position −1..S−1 -> the first
    position where it reaches half (NaN if never)."""
    hit = share >= 0.5
    first = np.argmax(hit, axis=1).astype(float) - 1
    return np.where(hit.any(axis=1), first, np.nan)


def _usual(v: np.ndarray, base: np.ndarray, S: int) -> float:
    """Median over 1991-2020 of positions (NaN = none, later than any)."""
    b = v[base]
    if not b.size:
        return np.nan
    m = float(np.median(np.where(np.isfinite(b), b, S)))
    return m if m < S else np.nan


def _by_enso(v: np.ndarray, usual: float, years: np.ndarray, done: np.ndarray, S: int, classes: dict,
             season: str, ref_year: int) -> list[dict]:
    """For each ENSO phase, over its complete seasons: how often the start
    was early, about usual or late (no start counts as late), and the median."""
    out = []
    for phase in ("El Niño", "Neutral", "La Niña"):
        idx = [i for i, y in enumerate(years) if done[i] and (classes.get(int(y)) or {}).get("enso") == phase]
        if not idx:
            continue
        vals = np.where(np.isfinite(v[idx]), v[idx], S)
        med = float(np.median(vals))
        row = {
            "enso": phase,
            "n": len(idx),
            "median_pos": None if med >= S else med,
            "median_label": _pos_label(season, ref_year, med) if med < S else None,
            "none": int(np.sum(~np.isfinite(v[idx]))),
        }
        if np.isfinite(usual):
            anom = vals - usual
            row.update(
                early=int(np.sum(anom < -TOLERANCE)),
                normal=int(np.sum(np.abs(anom) <= TOLERANCE)),
                late=int(np.sum(anom > TOLERANCE)),
            )
        out.append(row)
    return out


def _area(c: dict, a: int, yi: int, st: np.ndarray, season: str, year: int) -> dict | None:
    """One area's numbers for year index yi, or None without onset cells."""
    S, K, L = c["S"], int(c["reached"][yi]), c["L"]
    share = c["started_share"][:, :, a]
    if not np.isfinite(c["elig_share"][a]) or c["elig_share"][a] <= 0:
        return None
    W = c["AW"][a : a + 1]
    shares = {}
    for code, name in enumerate(STATUS[:-1]):
        m, _ = regions._means(np.where(c["eligible"], (st == code).astype(float), np.nan), W)
        shares[name] = sp._r(m[0] * 100, 0)
    half = _half_dates(share, S)
    usual_half = _usual(half, c["base"], S)
    started_pct = sum(shares[k] or 0 for k in ("early", "normal", "late"))
    return {
        "shares_pct": shares,
        "started_pct": started_pct,
        "onset_area_pct": sp._r(c["elig_share"][a] * 100, 0),
        "continuing_pct": sp._r(c["cont_share"][a] * 100, 0),
        "half_pos": sp._r(half[yi], 1),
        "half_label": _pos_label(season, year, half[yi]),
        "usual_half_pos": sp._r(usual_half, 1),
        "usual_half_label": _pos_label(season, year, usual_half),
        "half_anom": sp._r(half[yi] - usual_half, 1) if np.isfinite(half[yi]) and np.isfinite(usual_half) else None,
        "complete": K >= L,
    }


# --------------------------------------------------------------------------
# Public


def _meta(season: str, year: int, c: dict, K: int) -> dict:
    s0 = sp.season_start(season, year)
    return {
        "season": season,
        "season_label": sp.SEASON_LABELS[season],
        "year": year,
        "years": [int(y) for y in c["years"]],
        **sp._dekad_info(season, year, K),
        "pre_dekad": sp.dekad_label(s0 - 1, year=False),
        "search_last": sp.dekad_label(s0 + c["S"] - 1, year=False),
        "rule": RULE,
        "onset_mm": ONSET_MM,
        "follow_mm": FOLLOW_MM,
        "dry_mm": DRY_MM,
        "tolerance_dekads": TOLERANCE,
        "status_names": list(STATUS),
        "base": f"{sp.BASE_YEARS[0]}–{sp.BASE_YEARS[1]}",
        "min_clim_mm": enso_rain.MIN_CLIM_MM,
        "source": sp.source_text(SOURCE),
    }


def overview(season: str | None = None, year: int | None = None) -> dict:
    """This season's onset at every cell (status, date, usual date, dekads
    early or late), and the same summarised for Ethiopia and each region."""
    season, year, _, yi, K = sp._resolve(season, year)
    c = _cube(season)
    d = sp._data()
    st = _status(c, yi)
    o = np.where(c["eligible"], c["onset"][yi], np.nan)
    areas = []
    for a, meta in enumerate(c["areas"]):
        areas.append({
            **meta,
            **({"small": meta["cell_equivalents"] < regions.SMALL_CELLS} if a else {}),
            "stats": _area(c, a, yi, st, season, year),
        })
    return {
        **_meta(season, year, c, K),
        "enso": sp._enso(season, year, enso_rain.season_classes(season)),
        "lats": [round(float(x), 3) for x in d["lat"]],
        "lons": [round(float(x), 3) for x in d["lon"]],
        "bounds": drought._bounds(d["lat"], d["lon"]),
        "status": drought._grid(st, 0),
        "onset": drought._grid(o, 0),
        "usual": drought._grid(c["usual"], 1),
        "anom": drought._grid(o - c["usual"], 1),
        "ethiopia": areas[0],
        "regions": areas[1:],
    }


def series(season: str | None = None, year: int | None = None, region: str | None = None,
           lat: float | None = None, lon: float | None = None) -> dict:
    """Onset detail for one place. A point: this year's dekad rain against
    the normal, the onset, false starts and dry dekads, and its onset in
    every year. Ethiopia or a region: the share of the area where the rains
    had started by each dekad, this year against the usual, and the dekad
    the rains reached half of it in every year."""
    season, year, _, yi, K = sp._resolve(season, year)
    c = _cube(season)
    d = sp._data()
    classes = enso_rain.season_classes(season)
    years, base, S, L = c["years"], c["base"], c["S"], c["L"]
    done = c["reached"] >= L
    out = {**_meta(season, year, c, K), "enso": sp._enso(season, year, classes)}

    if lat is not None and lon is not None:
        la, lo = d["lat"], d["lon"]
        step = float(la[1] - la[0])
        if not (la[0] - step / 2 <= lat <= la[-1] + step / 2 and lo[0] - step / 2 <= lon <= lo[-1] + step / 2):
            raise sp.ProgressUnavailable("That point is outside the map.")
        i, j = int(np.abs(la - lat).argmin()), int(np.abs(lo - lon).argmin())
        R = c["R"][:, :, i, j].astype("float64")
        if not np.isfinite(R[base, 1]).any():
            raise sp.ProgressUnavailable("No rainfall data there (sea).")
        on = c["onset"][:, i, j]
        st = _status(c, yi)[i, j]
        o, pd = on[yi], c["pend"][yi, i, j]
        usual = c["usual"][i, j]
        rain = R[yi, 1 : K + 1]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            normal = np.nanmean(R[base, 1:], axis=0)
        # Wet dekads before the onset (or, with none yet, before now) that the next two did not confirm.
        stop = int(o) + 1 if np.isfinite(o) else K
        false_starts = [
            k for k in range(-1, min(stop, S))
            if R[yi, k + 1] >= ONSET_MM and k + 3 <= K and not (np.isfinite(o) and k == o) and not (np.isfinite(pd) and k == pd)
        ]
        dry, dry_normal = [], None
        if np.isfinite(o):
            dry = [k for k in range(int(o) + 1, K) if R[yi, k + 1] < DRY_MM]
            counts = [
                sum(R[b, k + 1] < DRY_MM for k in range(int(on[b]) + 1, K))
                for b in np.flatnonzero(base) if np.isfinite(on[b])
            ]
            dry_normal = sp._r(float(np.mean(counts)), 1) if counts else None
        out.update(
            place={
                "kind": "point", "lat": round(float(la[i]), 3), "lon": round(float(lo[j]), 3),
                "in_ethiopia": bool(d["mask"][i, j]), "name": f"{la[i]:.2f}°N, {lo[j]:.2f}°E",
                "rainy_season": bool(c["wet"][i, j]),
                "has_onset": bool(c["eligible"][i, j]),
                "continuing": bool(c["continuing"][i, j]),
            },
            rain=[sp._r(v, 0) for v in rain],
            normal_rain=[sp._r(v, 0) for v in normal],
            pre_rain=sp._r(R[yi, 0], 0),
            status=None if not np.isfinite(st) else STATUS[int(st)],
            onset_pos=sp._r(o, 0),
            onset_label=_pos_label(season, year, o),
            pending_pos=sp._r(pd, 0),
            usual_pos=sp._r(usual, 1),
            usual_label=_pos_label(season, year, usual),
            anom=sp._r(o - usual, 1) if np.isfinite(o) and np.isfinite(usual) else None,
            false_starts=false_starts,
            dry=dry,
            dry_normal=dry_normal,
            history=[
                {"year": int(y), "pos": sp._r(on[k], 0), "done": bool(done[k]), "enso": (classes.get(int(y)) or {}).get("enso")}
                for k, y in enumerate(years)
            ],
            by_enso=_by_enso(on, usual, years, done, S, classes, season, year),
        )
        return out

    code = region or "ET"
    a = next((n for n, m in enumerate(c["areas"]) if m["pcode"] == code), None)
    if a is None:
        raise sp.ProgressUnavailable(f"Unknown region '{region}'.")
    share = c["started_share"][:, :, a] * 100
    half = _half_dates(share / 100, S)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(share[base], axis=0)
        lo_, hi_ = np.nanmin(share[done], axis=0), np.nanmax(share[done], axis=0)
    st = _status(c, yi)
    # This year's curve as far as the data reach; the last two points can still rise as dekads are confirmed.
    upto = min(K, S)
    out.update(
        place={"kind": "ethiopia" if a == 0 else "region", "pcode": code, "name": c["areas"][a]["name"]},
        stats=_area(c, a, yi, st, season, year),
        this_year=[sp._r(v, 0) for v in share[yi, : upto + 1]],
        provisional_from=None if K >= L else max(min(K - 1, upto), 0),
        normal=[sp._r(v, 0) for v in normal],
        min=[sp._r(v, 0) for v in lo_],
        max=[sp._r(v, 0) for v in hi_],
        history=[
            {"year": int(y), "pos": sp._r(half[k], 0), "done": bool(done[k]), "enso": (classes.get(int(y)) or {}).get("enso")}
            for k, y in enumerate(years)
        ],
        by_enso=_by_enso(half, _usual(half, base, S), years, done, S, classes, season, year),
    )
    return out
