"""Dry spells within the rainy season, from CHIRPS dekads.

After the rains have started (onset.py: the FEWS NET start-of-season
rule; where the season's rains are usually already under way when it
begins, from its first dekad), a dekad is dry when it brings under
DRY_FRACTION (half) of its 1991-2020 normal. Only dekads that normally
bring at least WET_NORMAL_MM (20 mm) count: a dry dekad where the rains
usually ease off anyway, such as the end of the season, is not a spell.
A dry spell is a run of SPELL dekads or more (20 days); a dekad that does
not count ends a run.

Why half of normal rather than a fixed amount (the onset tab's 10 mm):
a dekad under 10 mm where 20 mm or more is normal is rare, and two in a
row rarer still; over 1981-2025 even the 2015 El Niño Kiremt had them
over only 3% of the area. Half of normal picks out the drought seasons
(Kiremt 1984, 1987, 1997, 2015; Belg 1999, 2022; Bega 1984, 2010) and
the ENSO signal in each season.

For every cell: the longest run so far, the run going on at the latest
dekad, and how many 1991-2020 seasons had a run at least as long by the
same point. For Ethiopia and each region: the share of the area where
the rains have started that has had a dry spell so far, or is in one now,
against 1991-2020 and against past El Niño and La Niña seasons, dekad by
dekad and in every year.
"""
from __future__ import annotations

import threading
import warnings

import numpy as np

from app.services.rainfall import drought, enso_rain, onset, regions
from app.services.rainfall import season_progress as sp

DRY_FRACTION = 0.5
WET_NORMAL_MM = 20.0
SPELL = 2  # dekads
MAX_CLASS = 3  # "3 dekads or more"
SOURCE = "CHIRPS v2.0 dekadal (UCSB Climate Hazards Center), 0.25°; normals from 1991–2020"
RULE = (
    f"A dry dekad: under half its normal rain (1991–2020) after the rains have started, in a dekad that normally "
    f"brings at least {WET_NORMAL_MM:.0f} mm. A dry spell: {SPELL} or more dry dekads in a row."
)

_lock = threading.Lock()
_cache: dict = {}


def runs(dry: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """dry: (..., L, ...) booleans along axis 1 -> the run of dry dekads
    ending at each dekad, and the longest run up to it (same shape, int8)."""
    run = np.zeros(dry.shape, dtype=np.int8)
    longest = np.zeros(dry.shape, dtype=np.int8)
    cur = np.zeros(dry[:, 0].shape, dtype=np.int16)
    best = np.zeros_like(cur)
    for p in range(dry.shape[1]):
        cur = np.where(dry[:, p], cur + 1, 0)
        best = np.maximum(best, cur)
        run[:, p] = np.minimum(cur, 127)
        longest[:, p] = np.minimum(best, 127)
    return run, longest


def _cube(season: str) -> dict:
    """For every year, dekad and cell: started, counts, dry, the current
    run and the longest so far; and each area's shares."""
    key = (sp._key(), season)
    with _lock:
        if key in _cache:
            return _cache[key]
        # New dekads: drop the old cubes now, not after the new one is built,
        # so the two versions are never held at once (~25 MB each).
        if any(k[0] != key[0] for k in _cache):
            _cache.clear()
    oc = onset._cube(season)
    d = sp._data()
    R = oc["R"]
    D = R[:, 1:]  # (year, L, lat, lon), season dekads only
    L, base = oc["L"], oc["base"]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = np.nanmean(D[base], axis=0)  # (L, lat, lon)
    counts = np.nan_to_num(normal, nan=0.0) >= WET_NORMAL_MM
    monitored = oc["eligible"] | oc["continuing"]  # cells with a regular start, or already under way
    pos = np.arange(L)[None, :, None, None]
    on = np.nan_to_num(oc["onset"], nan=1e9)[:, None]
    started = monitored[None, None] & (oc["continuing"][None, None] | (on <= pos))  # rains under way by dekad p
    after = monitored[None, None] & (oc["continuing"][None, None] | (on < pos))  # dekads after the start
    known = np.isfinite(D)
    matter = after & counts[None] & known
    with np.errstate(invalid="ignore"):
        dry = matter & (D < DRY_FRACTION * normal[None])
    run, longest = runs(dry)

    reg = regions._regions()
    AW = np.concatenate([d["w"][None], reg["W"]], axis=0)

    def share(flag: np.ndarray) -> np.ndarray:
        """Share of the started area (year, L, area) where flag holds."""
        m, _ = regions._means(np.where(started, flag.astype(float), np.nan), AW)
        return m

    out = {
        "years": oc["years"], "reached": oc["reached"], "base": base, "L": L,
        "D": D, "normal": normal, "counts": counts, "monitored": monitored, "continuing": oc["continuing"],
        "onset": oc["onset"], "started": started, "dry": dry, "run": run, "longest": longest,
        "areas": oc["areas"], "AW": AW,
        "started_share": regions._means(np.where(monitored[None, None], started.astype(float), np.nan), AW)[0],
        "monitored_share": regions._means(np.where(oc["wet"], monitored.astype(float), np.nan), AW)[0],
        "wet_share": oc["wet_share"],
        "spell_share": share(longest >= SPELL),  # had a dry spell so far
        "now_share": share(run >= SPELL),  # in a dry spell at that dekad
        "dry_share": share(dry),  # dry that dekad
    }
    with _lock:
        if any(k[0] != key[0] for k in _cache):
            _cache.clear()
        _cache[key] = out
    return out


def prewarm() -> None:
    """Build the current season's cube. Never raises."""
    try:
        season, _ = sp.current()
        _cube(season)
    except Exception as exc:  # pragma: no cover - logged, computed on demand
        sp.log.warning("Dry-spell prewarm failed: %s", exc)


# --------------------------------------------------------------------------
# Numbers


def _pct(v) -> float | None:
    return sp._r(float(v) * 100, 0) if v is not None and np.isfinite(v) else None


def _phase_years(c: dict, classes: dict, phase: str) -> np.ndarray:
    return np.array([(classes.get(int(y)) or {}).get("enso") == phase and r >= c["L"] for y, r in zip(c["years"], c["reached"])])


def _rarity(c: dict, yi: int, K: int) -> np.ndarray:
    """% of 1991-2020 seasons (where the rains had started) with a run at
    least as long as this year's by dekad K, at cells with a run so far."""
    lg = c["longest"][:, K - 1]
    st = c["started"][:, K - 1]
    this = lg[yi].astype(float)
    b = c["base"]
    with np.errstate(invalid="ignore", divide="ignore"):
        n = st[b].sum(axis=0)
        ge = ((lg[b] >= this[None]) & st[b]).sum(axis=0)
        pct = ge / n * 100
    return np.where((this >= 1) & (n >= 10) & st[yi], pct, np.nan)


def _area(c: dict, a: int, yi: int, K: int, classes: dict) -> dict | None:
    if not np.isfinite(c["monitored_share"][a]) or c["monitored_share"][a] <= 0:
        return None
    k = K - 1
    b = c["base"]
    sp_, now = c["spell_share"][:, k, a], c["now_share"][:, k, a]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        normal = float(np.nanmean(sp_[b]))
        by_phase = {
            ph: float(np.nanmean(sp_[_phase_years(c, classes, ph)])) if _phase_years(c, classes, ph).any() else np.nan
            for ph in ("El Niño", "Neutral", "La Niña")
        }
    v = sp_[yi]
    ok = np.isfinite(sp_)
    rank = int((sp_[ok] > v).sum()) + 1 if np.isfinite(v) else None
    return {
        "started_pct": _pct(c["started_share"][yi, k, a]),
        "spell_pct": _pct(v),
        "spell_now_pct": _pct(now[yi]),
        "dry_now_pct": _pct(c["dry_share"][yi, k, a]),
        "normal_spell_pct": _pct(normal),
        "spell_pct_by_enso": {ph: _pct(x) for ph, x in by_phase.items()},
        "rank_widest": rank,
        "of": int(ok.sum()),
        "onset_area_pct": _pct(c["monitored_share"][a]),
        "complete": K >= c["L"],
    }


def _meta(season: str, year: int, c: dict, K: int) -> dict:
    return {
        "season": season,
        "season_label": sp.SEASON_LABELS[season],
        "year": year,
        "years": [int(y) for y in c["years"]],
        **sp._dekad_info(season, year, K),
        "rule": RULE,
        "dry_fraction": DRY_FRACTION,
        "wet_normal_mm": WET_NORMAL_MM,
        "spell_dekads": SPELL,
        "base": f"{sp.BASE_YEARS[0]}–{sp.BASE_YEARS[1]}",
        "source": sp.source_text(SOURCE),
    }


def overview(season: str | None = None, year: int | None = None) -> dict:
    """This season's dry spells at every cell (longest so far, going on
    now, how unusual) and for Ethiopia and each region."""
    season, year, _, yi, K = sp._resolve(season, year)
    c = _cube(season)
    d = sp._data()
    classes = enso_rain.season_classes(season)
    k = K - 1
    st = c["started"][yi, k]
    mon = c["monitored"]
    longest = np.where(mon, np.where(st, np.minimum(c["longest"][yi, k], MAX_CLASS), -1), np.nan).astype(float)
    now = np.where(mon, np.where(st, np.minimum(c["run"][yi, k], MAX_CLASS), -1), np.nan).astype(float)
    areas = []
    for a, meta in enumerate(c["areas"]):
        areas.append({
            **meta,
            **({"small": meta["cell_equivalents"] < regions.SMALL_CELLS} if a else {}),
            "minor": bool(not np.isfinite(c["wet_share"][a]) or c["wet_share"][a] < regions.MINOR_SEASON_SHARE),
            "stats": _area(c, a, yi, K, classes),
        })
    return {
        **_meta(season, year, c, K),
        "enso": sp._enso(season, year, classes),
        "lats": [round(float(x), 3) for x in d["lat"]],
        "lons": [round(float(x), 3) for x in d["lon"]],
        "bounds": drought._bounds(d["lat"], d["lon"]),
        "longest": drought._grid(longest, 0),
        "now": drought._grid(now, 0),
        "rarity": drought._grid(_rarity(c, yi, K), 0),
        "last_counts": bool(c["counts"][k].any()),
        "ethiopia": areas[0],
        "regions": areas[1:],
    }


def _by_enso_cells(flags: np.ndarray, years: np.ndarray, done: np.ndarray, classes: dict) -> list[dict]:
    """flags: (year,) booleans -> per ENSO phase, of its complete seasons, how many had it."""
    out = []
    for phase in ("El Niño", "Neutral", "La Niña"):
        idx = [i for i, y in enumerate(years) if done[i] and (classes.get(int(y)) or {}).get("enso") == phase]
        if idx:
            out.append({"enso": phase, "n": len(idx), "with": int(np.sum(flags[idx]))})
    return out


def series(season: str | None = None, year: int | None = None, region: str | None = None,
           lat: float | None = None, lon: float | None = None) -> dict:
    """Dry-spell detail for one place. A point: this year's dekads with the
    dry ones and the spells, and the longest spell in every year. Ethiopia
    or a region: the share of the started area in a dry spell, dekad by
    dekad, this year against 1991-2020 and past El Niño and La Niña
    seasons, and the share that had one in every year."""
    season, year, _, yi, K = sp._resolve(season, year)
    c = _cube(season)
    d = sp._data()
    classes = enso_rain.season_classes(season)
    years, base, L = c["years"], c["base"], c["L"]
    done = c["reached"] >= L
    out = {**_meta(season, year, c, K), "enso": sp._enso(season, year, classes)}

    def enso_of(y) -> str | None:
        return (classes.get(int(y)) or {}).get("enso")

    if lat is not None and lon is not None:
        la, lo = d["lat"], d["lon"]
        step = float(la[1] - la[0])
        if not (la[0] - step / 2 <= lat <= la[-1] + step / 2 and lo[0] - step / 2 <= lon <= lo[-1] + step / 2):
            raise sp.ProgressUnavailable("That point is outside the map.")
        i, j = int(np.abs(la - lat).argmin()), int(np.abs(lo - lon).argmin())
        D = c["D"][:, :, i, j].astype("float64")
        if not np.isfinite(D[base, 0]).any():
            raise sp.ProgressUnavailable("No rainfall data there (sea).")
        lg = c["longest"][:, :, i, j]
        stp = c["started"][:, :, i, j]
        last = lg[:, L - 1]
        rar = _rarity(c, yi, K)[i, j]
        o = c["onset"][yi, i, j]
        out.update(
            place={
                "kind": "point", "lat": round(float(la[i]), 3), "lon": round(float(lo[j]), 3),
                "in_ethiopia": bool(d["mask"][i, j]), "name": f"{la[i]:.2f}°N, {lo[j]:.2f}°E",
                "monitored": bool(c["monitored"][i, j]), "continuing": bool(c["continuing"][i, j]),
            },
            rain=[sp._r(v, 0) for v in D[yi, :K]],
            normal_rain=[sp._r(v, 0) for v in c["normal"][:, i, j]],
            counts=[bool(x) for x in c["counts"][:, i, j]],
            dry=[int(p) for p in range(K) if c["dry"][yi, p, i, j]],
            run=[int(x) for x in c["run"][yi, :K, i, j]],
            onset_pos=sp._r(o, 0),
            started=bool(stp[yi, K - 1]),
            longest=int(lg[yi, K - 1]),
            now=int(c["run"][yi, K - 1, i, j]),
            rarity_pct=sp._r(rar, 0),
            normal_longest=sp._r(float(np.mean(lg[base & stp[:, K - 1], K - 1])), 1) if (base & stp[:, K - 1]).any() else None,
            history=[
                {"year": int(y), "longest": int(last[n]) if done[n] else int(lg[n, int(c["reached"][n]) - 1]),
                 "started": bool(stp[n, int(c["reached"][n]) - 1]), "done": bool(done[n]), "enso": enso_of(y)}
                for n, y in enumerate(years)
            ],
            by_enso=_by_enso_cells((last >= SPELL) & stp[:, L - 1], years, done & stp[:, L - 1], classes),
        )
        return out

    code = region or "ET"
    a = next((n for n, m in enumerate(c["areas"]) if m["pcode"] == code), None)
    if a is None:
        raise sp.ProgressUnavailable(f"Unknown region '{region}'.")
    now, spell = c["now_share"][:, :, a] * 100, c["spell_share"][:, :, a] * 100
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)

        def mean_of(x: np.ndarray, sel: np.ndarray) -> list[float | None]:
            return [sp._r(v, 0) for v in np.nanmean(x[sel], axis=0)] if sel.any() else []

        out.update(
            place={"kind": "ethiopia" if a == 0 else "region", "pcode": code, "name": c["areas"][a]["name"]},
            stats=_area(c, a, yi, K, classes),
            now=[sp._r(v, 0) for v in now[yi, :K]],
            now_normal=mean_of(now, base),
            now_el_nino=mean_of(now, _phase_years(c, classes, "El Niño")),
            now_la_nina=mean_of(now, _phase_years(c, classes, "La Niña")),
            spell=[sp._r(v, 0) for v in spell[yi, :K]],
            spell_normal=mean_of(spell, base),
            history=[
                {"year": int(y), "pct": sp._r(spell[n, int(c["reached"][n]) - 1], 0), "done": bool(done[n]), "enso": enso_of(y)}
                for n, y in enumerate(years)
            ],
        )
    return out
