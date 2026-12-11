"""
32_analyze_lowlevel_jet_variability.py

Purpose
-------
Year-by-year Somali jet analysis, written to a standalone HTML report
rather than to the dashboard.

scripts/31 locates the jet core and traces its pathway on the 1991-2020
climatology, which answers "where does the jet sit on average" but says
nothing about how much that position moves from one year to the next.
This script runs the same diagnostic on each JJAS season separately, so
there are thirty pathways instead of one, and then groups the years into
composites by where the core sat.

What it produces
----------------
1. All thirty per-year pathways on one map against the climatology, to
   show the spread of the core path directly.
2. The same pathways colored by the pressure of the core along each
   track, so the jet's height is readable as a color.
3. Per-year core positions and a time series of core longitude/pressure.
4. Composites of the ten most westward vs the ten most eastward years.
5. Composites of the ten highest vs the ten lowest core-pressure years.

Method notes that matter for reading the output
-----------------------------------------------
Compositing is done on the three-dimensional wind fields and the column
search is re-run on the composite mean, rather than averaging the
per-year diagnostics. Averaging per-year core pressures would invent a
level that no year's wind maximum actually occupied.

The below-ground mask uses the climatological JJAS surface pressure for
every year rather than each year's own. Interannual surface-pressure
variability is tiny next to the 25 hPa level spacing, and a fixed mask
keeps the searchable volume identical across years -- otherwise a year
could appear to have a different core height purely because a different
set of levels was available to it.

The west/east and high/low groups are defined BY core longitude and core
pressure, so those quantities differing between the composites is
circular and not a result. What is informative is everything else that
differs: jet speed, path curvature, where the flow crosses the equator,
and the downstream structure.

Run from project root (after scripts 29-31):
    python scripts\\32_analyze_lowlevel_jet_variability.py
"""

from __future__ import annotations

import base64
import importlib.util
from datetime import datetime
from pathlib import Path

import numpy as np
import xarray as xr
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.colors import BoundaryNorm, TwoSlopeNorm
import matplotlib.patheffects as pe
import cartopy.crs as ccrs
import cartopy.feature as cfeature


PROJECT_ROOT = Path(__file__).resolve().parents[1]

_spec = importlib.util.spec_from_file_location(
    "s31", PROJECT_ROOT / "scripts" / "31_compute_lowlevel_jet_diagnostics.py"
)
s31 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(s31)

LOWLEVEL_DIR = PROJECT_ROOT / "data" / "era5" / "monthly" / "lowlevel_winds"
SURFACE_PRESSURE_FILE = s31.SURFACE_PRESSURE_FILE

REPORT_ROOT = PROJECT_ROOT / "outputs" / "reports"
FIG_DIR = REPORT_ROOT / "somali_jet_variability_figures"
HTML_PATH = REPORT_ROOT / "somali_jet_variability.html"
FIG_DIR.mkdir(parents=True, exist_ok=True)

YEARS = list(range(1991, 2021))
SEASON_MONTHS = [6, 7, 8, 9]
SEASON_NAME = "JJAS"

# Analysis subset: wide enough for the pathway integration to run to its
# natural stopping point, small enough to hold all thirty years of the
# 3-D wind stack in memory at once (~220 MB) and composite without
# re-reading the files.
ANALYSIS_LAT = (32.0, -22.0)     # north, south (files store lat descending)
ANALYSIS_LON = (20.0, 95.0)
PLOT_BOX = [30.0, 92.0, -20.0, 30.0]   # lon_min, lon_max, lat_min, lat_max

COMPOSITE_N = 10                 # terciles of thirty years

# The fourteen ERA5 levels in the searched stack, ascending in pressure.
LEVELS_ASC = np.array(
    [600, 650, 700, 750, 775, 800, 825, 850, 875, 900, 925, 950, 975, 1000], float
)
# Discrete color per level, red at high pressure (near-surface core)
# through yellow in the middle to blue at low pressure (elevated core):
# ~925 hPa reads red, ~850 yellow, ~750 blue.
LEVEL_CMAP = plt.get_cmap("RdYlBu_r", len(LEVELS_ASC))
_mid = (LEVELS_ASC[:-1] + LEVELS_ASC[1:]) / 2.0
LEVEL_BOUNDS = np.concatenate(
    [[LEVELS_ASC[0] - 25], _mid, [LEVELS_ASC[-1] + 12.5]]
)
LEVEL_NORM = BoundaryNorm(LEVEL_BOUNDS, len(LEVELS_ASC))

CLIM_PATH_COLOR = "#111111"


# ==========================================================
# Loading
# ==========================================================

def load_stack() -> dict:
    """All thirty JJAS-mean u/v fields, unmasked, plus coordinates."""
    u_stack = v_stack = None
    lat = lon = level = None

    for i, year in enumerate(YEARS):
        path = LOWLEVEL_DIR / f"era5_lowlevel_uv_{year}.nc"
        if not path.exists():
            raise FileNotFoundError(f"Missing {path}. Run scripts/29 first.")

        with xr.open_dataset(path) as ds:
            ds = ds.rename({"valid_time": "time", "latitude": "lat", "longitude": "lon"})
            ds = ds.sel(lat=slice(*ANALYSIS_LAT), lon=slice(*ANALYSIS_LON))
            sub = ds.sel(time=ds["time"].dt.month.isin(SEASON_MONTHS))

            if u_stack is None:
                lat = ds["lat"].values.astype(float)
                lon = ds["lon"].values.astype(float)
                level = ds["pressure_level"].values.astype(float)
                shape = (len(YEARS), len(level), len(lat), len(lon))
                u_stack = np.empty(shape, dtype=np.float32)
                v_stack = np.empty(shape, dtype=np.float32)

            n_months = sub.sizes["time"]
            if n_months != len(SEASON_MONTHS):
                raise ValueError(f"{path.name}: expected {len(SEASON_MONTHS)} season months, got {n_months}")

            u_stack[i] = sub["u"].mean("time").values
            v_stack[i] = sub["v"].mean("time").values

        print(f"  {year}: loaded {SEASON_NAME} mean")

    return {"u": u_stack, "v": v_stack, "lat": lat, "lon": lon, "level": level}


def load_underground_mask(lat, lon, level) -> np.ndarray:
    """(level, lat, lon) True where the level is below the climatological
    JJAS surface."""
    with xr.open_dataset(SURFACE_PRESSURE_FILE) as ds:
        ds = ds.rename({"valid_time": "time", "latitude": "lat", "longitude": "lon"})
        ds = ds.sel(lat=slice(*ANALYSIS_LAT), lon=slice(*ANALYSIS_LON))
        ds = ds.sel(time=ds["time"].dt.month.isin(SEASON_MONTHS))
        ds = ds.sel(time=ds["time"].dt.year.isin(YEARS))
        sp_hpa = (ds["sp"].mean("time").values / 100.0).astype(np.float32)

    mask = level[:, None, None] > sp_hpa[None, :, :]
    print(f"Below-ground mask: {mask.mean() * 100:.1f}% of the searched volume")
    return mask


# ==========================================================
# Diagnostics
# ==========================================================

def diagnose(u3d, v3d, mask, lat, lon, level) -> dict:
    """Column search + core + pathway for one 3-D wind field."""
    u = np.where(mask, np.nan, u3d)
    v = np.where(mask, np.nan, v3d)

    fields = s31.compute_core_surface(u, v, level)
    core = s31.find_core(fields["llj_speed"], lat, lon, fields["llj_level"], fields["llj_v"])

    path = None
    origin_lat = None
    if core is not None and core["is_jet"]:
        path = s31.trace_pathway(
            fields["llj_u"], fields["llj_v"], lat, lon, fields["llj_level"], core
        )
        origin_lat = min(path["lat"])
        core["crosses_equator"] = origin_lat < 0

    return {"fields": fields, "core": core, "path": path, "origin_lat": origin_lat}


# Speed threshold defining the "core region" whose centroid gives the
# continuous indices below. Absolute rather than a fraction of each
# year's own core speed: a relative threshold makes the region shrink in
# strong years and grow in weak ones, so the centroid would move with
# intensity as well as with position, confounding the two.
CORE_REGION_MIN_SPEED = 18.0   # m/s


def core_region_indices(fields: dict, lat: np.ndarray, lon: np.ndarray) -> dict:
    """Speed-weighted centroid of the jet core region.

    The single strongest grid point is far too quantised to composite on:
    it can only land on a 0.25-degree grid node and on one of fourteen
    discrete ERA5 levels, and in practice every JJAS season of the record
    puts it at exactly 925 hPa within about one degree of longitude. A
    speed-weighted centroid over the core region varies continuously and
    is what the composites are actually built from."""
    speed = fields["llj_speed"]
    level = fields["llj_level"]

    lon_min, lon_max, lat_min, lat_max = s31.SOMALI_JET_SEARCH_BOX
    in_box = np.zeros_like(speed, dtype=bool)
    in_box[np.ix_((lat >= lat_min) & (lat <= lat_max),
                  (lon >= lon_min) & (lon <= lon_max))] = True

    w = np.where(in_box & np.isfinite(speed) & np.isfinite(level)
                 & (speed >= CORE_REGION_MIN_SPEED), speed, 0.0)
    total = w.sum()
    if total <= 0:
        return {"lon": np.nan, "lat": np.nan, "level": np.nan, "area": 0}

    lon2d, lat2d = np.meshgrid(lon, lat)
    return {
        "lon": float((w * lon2d).sum() / total),
        "lat": float((w * lat2d).sum() / total),
        "level": float((w * np.nan_to_num(level)).sum() / total),
        "area": int((w > 0).sum()),
    }


# --- The two indices the composites are actually built from ----------
#
# Latitudes at which each year's path is compared with the climatological
# path. They span the stretch where every year has a well-defined track:
# from the equatorial crossing up to just downstream of the core.
# Latitudes at which each year's path is compared with the climatological
# path. Extended well downstream of the core, unlike the first version of
# this analysis.
REF_LATS = np.array([-15.0, -10.0, -5.0, 0.0, 5.0, 10.0, 15.0, 18.0])

# The single latitude the west/east composites are built from.
#
# Chosen from the along-path spread profile measured in scripts/33: the
# across-year spread of path longitude is U-shaped, large in the
# southern-hemisphere trades, collapsing to a minimum between the equator
# and about 10N, then rising steeply downstream. 18N sits in the
# divergent downstream stretch AND is still reached by all thirty JJAS
# pathways, so every year contributes and the samples are identical.
#
# The first version of this script averaged displacement over 0-15N,
# which is exactly the trough of that U: it reported sigma = 0.18 deg,
# smaller than one grid cell, and the composites built on it were
# effectively sorting on rounding noise. At 18N the same quantity has
# sigma near 2.9 deg. Averaging across latitudes was the second error --
# it cancels a TILT, since a year running west near the equator and east
# downstream averages to roughly zero and scores as perfectly typical.
# Hence a single latitude, never a mean across several.
DIAGNOSTIC_LAT = 18.0

# The two latitudes whose difference measures how much a year's path is
# rotated relative to climatology rather than shifted bodily.
TILT_LATS = (5.0, 18.0)

# Fixed box around the climatological core, used for the height index.
# Fixed rather than speed-thresholded on purpose: a threshold-defined
# region changes size from year to year (889 to 1454 grid points in this
# record), and its mean height would then partly measure how far the
# core region extends rather than how high the core sits.
CORE_FIXED_BOX = (48.0, 58.0, 6.0, 14.0)
JET_HEIGHT_PROFILE_FRACTION = 0.9


def jet_height_index(u3d, v3d, mask, lat, lon, level) -> float:
    """Area-controlled mean pressure of the jet core, in hPa.

    In each column of CORE_FIXED_BOX the levels within 10% of that
    column's maximum speed are averaged, weighted by speed, giving the
    pressure the wind maximum actually occupies there; those column
    values are then averaged over the box weighted by column strength so
    that fast columns dominate. Unlike the single strongest grid point --
    which is pinned to one of fourteen discrete ERA5 levels and is 925
    hPa in every season of this record -- this varies continuously."""
    u = np.where(mask, np.nan, u3d)
    v = np.where(mask, np.nan, v3d)

    lon_min, lon_max, lat_min, lat_max = CORE_FIXED_BOX
    iy = (lat >= lat_min) & (lat <= lat_max)
    ix = (lon >= lon_min) & (lon <= lon_max)
    sp = np.sqrt(u**2 + v**2)[:, iy][:, :, ix]

    searchable = np.where(np.isnan(sp), -np.inf, sp)
    colmax = searchable.max(axis=0)
    colmax = np.where(np.isfinite(colmax), colmax, np.nan)

    w = np.nan_to_num(np.where(sp >= JET_HEIGHT_PROFILE_FRACTION * colmax[None], sp, 0.0))
    p_jet = (w * level[:, None, None]).sum(0) / np.maximum(w.sum(0), 1e-9)

    ok = np.isfinite(colmax) & (colmax > 10.0)
    if not ok.any():
        return float("nan")
    return float((p_jet[ok] * colmax[ok]).sum() / colmax[ok].sum())


# The conventional Somali/Findlater jet index: mean 850 hPa wind speed
# over a fixed box. This is the long-established way the strength of this
# jet is measured, and it is computed here purely as an external check --
# if the bespoke column-search diagnostics disagreed with it, they would
# be measuring something other than the Somali jet.
CONVENTIONAL_BOX = (50.0, 65.0, 5.0, 15.0)   # lon_min, lon_max, lat_min, lat_max
CONVENTIONAL_LEVEL = 850.0


def conventional_jet_index(u3d, v3d, lat, lon, level) -> float:
    k = int(np.argmin(np.abs(level - CONVENTIONAL_LEVEL)))
    lon_min, lon_max, lat_min, lat_max = CONVENTIONAL_BOX
    iy = (lat >= lat_min) & (lat <= lat_max)
    ix = (lon >= lon_min) & (lon <= lon_max)
    speed = np.sqrt(u3d[k] ** 2 + v3d[k] ** 2)
    return float(np.nanmean(speed[np.ix_(iy, ix)]))


def path_longitudes_at(path: dict | None, ref_lats=REF_LATS) -> np.ndarray:
    out = []
    for L in ref_lats:
        v = None if path is None else path_longitude_at(path, float(L))
        out.append(np.nan if v is None else v)
    return np.array(out, dtype=float)


def path_displacement(path: dict | None, clim_lons: np.ndarray,
                      at_lat: float = DIAGNOSTIC_LAT) -> float:
    """East-west offset of this path from the climatological path at ONE
    latitude, in degrees. Positive means east of climatology.

    Deliberately not averaged over latitudes -- see DIAGNOSTIC_LAT."""
    k = int(np.argmin(np.abs(REF_LATS - at_lat)))
    d = path_longitudes_at(path)[k] - clim_lons[k]
    return float(d)


def path_tilt(path: dict | None, clim_lons: np.ndarray) -> float:
    """How much the path is rotated rather than shifted: the downstream
    displacement minus the upstream one. Near zero means the whole track
    moved together; large means it pivoted, which is precisely what an
    across-latitude mean would have hidden."""
    lo = int(np.argmin(np.abs(REF_LATS - TILT_LATS[0])))
    hi = int(np.argmin(np.abs(REF_LATS - TILT_LATS[1])))
    pl = path_longitudes_at(path)
    return float((pl[hi] - clim_lons[hi]) - (pl[lo] - clim_lons[lo]))


# ---- Sub-grid refinement, removing the quantisation noise floor -------
#
# The core is the strongest grid point, so its position is a multiple of
# 0.25 degrees and its pressure is one of fourteen ERA5 levels. Across
# thirty JJAS seasons that produced four distinct core longitudes and a
# single core level (925 hPa in every year) -- a noise floor larger than
# the signal. Fitting a parabola through the peak and its two neighbours
# and taking the vertex recovers a continuous position, which is standard
# peak refinement and costs nothing.

def _parabolic_vertex(x0: float, x1: float, x2: float,
                      f0: float, f1: float, f2: float) -> float:
    """Vertex of the parabola through three points, or x1 if the fit is
    degenerate or the vertex falls outside the bracket."""
    if not all(np.isfinite(v) for v in (f0, f1, f2, x0, x1, x2)):
        return x1
    denom = (x0 - x1) * (x0 - x2) * (x1 - x2)
    if denom == 0:
        return x1
    a = (x2 * (f1 - f0) + x1 * (f0 - f2) + x0 * (f2 - f1)) / denom
    b = (x2 * x2 * (f0 - f1) + x1 * x1 * (f2 - f0) + x0 * x0 * (f1 - f2)) / denom
    if a >= 0:                      # not a maximum
        return x1
    vertex = -b / (2 * a)
    lo, hi = min(x0, x2), max(x0, x2)
    return float(vertex) if lo <= vertex <= hi else x1


def refine_core(fields: dict, u: np.ndarray, v: np.ndarray, level: np.ndarray,
                lat: np.ndarray, lon: np.ndarray, core: dict) -> dict:
    """Continuous core longitude, latitude and pressure."""
    speed2d = fields["llj_speed"]
    iy = int(np.argmin(np.abs(lat - core["lat"])))
    ix = int(np.argmin(np.abs(lon - core["lon"])))

    out = {"lon": core["lon"], "lat": core["lat"], "level": core["level"]}

    if 0 < ix < len(lon) - 1:
        out["lon"] = _parabolic_vertex(
            lon[ix - 1], lon[ix], lon[ix + 1],
            speed2d[iy, ix - 1], speed2d[iy, ix], speed2d[iy, ix + 1])
    if 0 < iy < len(lat) - 1:
        out["lat"] = _parabolic_vertex(
            lat[iy - 1], lat[iy], lat[iy + 1],
            speed2d[iy - 1, ix], speed2d[iy, ix], speed2d[iy + 1, ix])

    # Vertical: refine against the speed profile in the core column.
    profile = np.sqrt(u[:, iy, ix] ** 2 + v[:, iy, ix] ** 2)
    valid = np.where(np.isfinite(profile))[0]
    if valid.size >= 3:
        k = valid[int(np.argmax(profile[valid]))]
        if valid.min() < k < valid.max():
            out["level"] = _parabolic_vertex(
                level[k - 1], level[k], level[k + 1],
                profile[k - 1], profile[k], profile[k + 1])
    return out


def path_longitude_at(path: dict, target_lat: float) -> float | None:
    """Longitude where the pathway FIRST crosses target_lat, following the
    track downstream from its upstream origin.

    First crossing, not the mean of all crossings. A path that meanders
    can cross the same latitude several times: in this record the 1994
    season crosses 18N three times, at 67.6, 82.3 and 84.2E as it wanders
    over the Arabian Sea. Averaging those gives 78.0E and makes 1994 look
    like a 14.5-degree eastward outlier that then dominates the eastward
    composite, when the jet in fact first reaches that latitude at 67.6E,
    a far more ordinary 4.1 degrees east of climatology. The mean of
    several crossings is a longitude the jet need not occupy in any
    meaningful sense; the first crossing is where the jet actually gets
    there."""
    if path is None:
        return None
    lats = np.asarray(path["lat"])
    lons = np.asarray(path["lon"])
    for i in range(len(lats) - 1):
        a, b = lats[i], lats[i + 1]
        if (a - target_lat) * (b - target_lat) <= 0 and a != b:
            f = (target_lat - a) / (b - a)
            return float(lons[i] + f * (lons[i + 1] - lons[i]))
    return None


# ==========================================================
# Map helpers
# ==========================================================

def base_map(ax, box=PLOT_BOX, labels=True):
    ax.set_extent(box, crs=ccrs.PlateCarree())
    ax.coastlines(linewidth=0.6, color="#3a3a3a")
    ax.add_feature(cfeature.BORDERS, linewidth=0.35, edgecolor="#8a8a8a")
    gl = ax.gridlines(draw_labels=labels, linewidth=0.3, linestyle="--", alpha=0.35, color="gray")
    gl.top_labels = False
    gl.right_labels = False
    gl.xlabel_style = {"size": 8}
    gl.ylabel_style = {"size": 8}
    return ax


def shade_speed(ax, speed, lat, lon, levels=np.arange(0, 29, 2), cmap="YlGnBu", alpha=1.0):
    return ax.pcolormesh(
        lon, lat, np.clip(speed, levels[0], levels[-1]),
        cmap=cmap, norm=BoundaryNorm(levels, ncolors=256),
        shading="auto", transform=ccrs.PlateCarree(), rasterized=True, alpha=alpha,
    )


def draw_path(ax, path, color, lw=2.0, alpha=1.0, casing=True, zorder=6):
    if path is None:
        return
    lons, lats = np.asarray(path["lon"]), np.asarray(path["lat"])
    if casing:
        ax.plot(lons, lats, color="white", linewidth=lw + 2.0, alpha=min(1.0, alpha + 0.15),
                solid_capstyle="round", transform=ccrs.PlateCarree(), zorder=zorder)
    ax.plot(lons, lats, color=color, linewidth=lw, alpha=alpha, solid_capstyle="round",
            transform=ccrs.PlateCarree(), zorder=zorder + 1)


def draw_path_by_level(ax, path, lw=1.8, alpha=0.95, zorder=6):
    """Pathway drawn as segments colored by the core pressure there."""
    if path is None:
        return
    lons = np.asarray(path["lon"])
    lats = np.asarray(path["lat"])
    lev = np.asarray([np.nan if v is None else v for v in path["level"]], float)

    pts = np.column_stack([lons, lats]).reshape(-1, 1, 2)
    segs = np.concatenate([pts[:-1], pts[1:]], axis=1)
    seg_lev = (lev[:-1] + lev[1:]) / 2.0

    ax.plot(lons, lats, color="white", linewidth=lw + 1.8, alpha=0.75,
            solid_capstyle="round", transform=ccrs.PlateCarree(), zorder=zorder)
    lc = LineCollection(segs, cmap=LEVEL_CMAP, norm=LEVEL_NORM, linewidths=lw,
                        alpha=alpha, transform=ccrs.PlateCarree(), zorder=zorder + 1)
    lc.set_array(seg_lev)
    ax.add_collection(lc)
    return lc


def level_colorbar(fig, ax_or_cax, orientation="vertical", label="Jet-core pressure (hPa)"):
    sm = plt.cm.ScalarMappable(cmap=LEVEL_CMAP, norm=LEVEL_NORM)
    sm.set_array([])
    cb = fig.colorbar(sm, cax=ax_or_cax, orientation=orientation, ticks=LEVELS_ASC)
    cb.set_label(label, fontsize=9)
    cb.ax.tick_params(labelsize=7.5)
    if orientation == "vertical":
        cb.ax.invert_yaxis()   # near-surface at the bottom, reads like a sounding
    return cb


def save(fig, name: str) -> Path:
    path = FIG_DIR / name
    fig.savefig(path, dpi=140, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print(f"  wrote {path.name}")
    return path


# ==========================================================
# Figures
# ==========================================================

def fig_spaghetti(years_info, clim, lat, lon) -> Path:
    fig = plt.figure(figsize=(12, 8))
    ax = fig.add_subplot(1, 1, 1, projection=ccrs.PlateCarree())
    base_map(ax)

    mesh = shade_speed(ax, clim["fields"]["llj_speed"], lat, lon, alpha=0.55)

    cmap = plt.get_cmap("plasma")
    for i, info in enumerate(years_info):
        if info["path"] is None:
            continue
        draw_path(ax, info["path"], color=cmap(i / (len(years_info) - 1)),
                  lw=1.1, alpha=0.85, casing=False, zorder=5)

    for info in years_info:
        if info["core"] is None:
            continue
        ax.plot(info["core"]["lon"], info["core"]["lat"], marker="o", markersize=3.4,
                markerfacecolor="white", markeredgecolor="#222222", markeredgewidth=0.6,
                transform=ccrs.PlateCarree(), zorder=8)

    draw_path(ax, clim["path"], color=CLIM_PATH_COLOR, lw=3.0, zorder=9)
    ax.plot(clim["core"]["lon"], clim["core"]["lat"], marker="*", markersize=20,
            markerfacecolor="#ffd400", markeredgecolor="#111111", markeredgewidth=1.4,
            transform=ccrs.PlateCarree(), zorder=11)

    cb = fig.colorbar(mesh, ax=ax, orientation="vertical", shrink=0.78, pad=0.02)
    cb.set_label("Climatological JJAS max wind below 600 hPa (m s$^{-1}$)", fontsize=9)
    cb.ax.tick_params(labelsize=7.5)

    sm = plt.cm.ScalarMappable(cmap=cmap, norm=plt.Normalize(YEARS[0], YEARS[-1]))
    sm.set_array([])
    cb2 = fig.colorbar(sm, ax=ax, orientation="horizontal", shrink=0.5, pad=0.06, aspect=40)
    cb2.set_label("Year (line color)", fontsize=9)
    cb2.ax.tick_params(labelsize=7.5)

    ax.set_title(
        "Somali jet core pathway, each JJAS season 1991-2020\n"
        "Thin colored lines: individual years.  Black line + star: 1991-2020 climatology.",
        fontsize=12, fontweight="bold",
    )
    return save(fig, "fig1_spaghetti.png")


def fig_level_colored(years_info, clim) -> Path:
    fig = plt.figure(figsize=(12, 8))
    ax = fig.add_subplot(1, 1, 1, projection=ccrs.PlateCarree())
    base_map(ax)

    for info in years_info:
        draw_path_by_level(ax, info["path"], lw=1.7, alpha=0.9, zorder=5)

    lons = np.asarray(clim["path"]["lon"])
    lats = np.asarray(clim["path"]["lat"])
    ax.plot(lons, lats, color=CLIM_PATH_COLOR, linewidth=2.6, linestyle=(0, (5, 2)),
            transform=ccrs.PlateCarree(), zorder=9,
            path_effects=[pe.withStroke(linewidth=4.6, foreground="white")])

    for info in years_info:
        if info["core"] is None:
            continue
        ax.scatter(info["core"]["lon"], info["core"]["lat"], s=52,
                   c=[info["core"]["level"]], cmap=LEVEL_CMAP, norm=LEVEL_NORM,
                   edgecolors="#111111", linewidths=0.9,
                   transform=ccrs.PlateCarree(), zorder=10)

    cax = fig.add_axes([0.92, 0.22, 0.018, 0.56])
    level_colorbar(fig, cax)

    ax.set_title(
        "Jet-core pathways colored by the pressure of the core along each track\n"
        "Red = core near the surface (~950-1000 hPa)   Yellow = ~850 hPa   Blue = elevated core (~700-750 hPa)\n"
        "Dashed black: climatological path.  Circles: each year's core, colored by its own pressure.",
        fontsize=11.5, fontweight="bold",
    )
    return save(fig, "fig2_level_colored.png")


def fig_indices(disp, height, spds, clim_height, stats) -> Path:
    fig, axes = plt.subplots(1, 2, figsize=(14.5, 5.8), width_ratios=[1, 1.05])

    ax = axes[0]
    sc = ax.scatter(disp, height, c=spds, cmap="viridis", s=90,
                    edgecolors="#111111", linewidths=0.8, zorder=5)
    for x, y, yr in zip(disp, height, YEARS):
        ax.annotate(str(yr)[2:], (x, y), fontsize=6.4, ha="center", va="center",
                    color="white", zorder=7, fontweight="bold")

    ax.axvline(0, color="#555555", linewidth=1.0)
    ax.axhline(clim_height, color="#555555", linewidth=1.0)
    ax.axvline(stats["disp_west_cut"], color="#2166ac", linestyle="--", linewidth=1.1)
    ax.axvline(stats["disp_east_cut"], color="#b2182b", linestyle="--", linewidth=1.1)
    ax.axhline(stats["hgt_high_cut"], color="#5aae61", linestyle="--", linewidth=1.1)
    ax.axhline(stats["hgt_low_cut"], color="#9970ab", linestyle="--", linewidth=1.1)

    ax.invert_yaxis()   # up on the page = higher in the atmosphere
    ax.set_xlabel("Path displacement from climatology (° longitude)\n← west            east →", fontsize=9.5)
    ax.set_ylabel("Jet-core pressure (hPa)\n← core higher            core lower →", fontsize=9.5)
    ax.set_title("The two composite indices, per JJAS season\n"
                 "Solid lines: climatology.  Dashed: tercile cut-offs.",
                 fontsize=10.5, fontweight="bold")
    ax.grid(alpha=0.22, linestyle=":")
    cb = fig.colorbar(sc, ax=ax, pad=0.02)
    cb.set_label("Core speed (m s$^{-1}$)", fontsize=9)
    cb.ax.tick_params(labelsize=7.5)

    ax2 = axes[1]
    ax2.plot(YEARS, disp, "-o", color="#1f5fa8", markersize=4, linewidth=1.4)
    ax2.axhline(0, color="#1f5fa8", linestyle=":", linewidth=1.2)
    ax2.set_ylabel("Path displacement (° lon)", color="#1f5fa8", fontsize=9.5)
    ax2.tick_params(axis="y", labelcolor="#1f5fa8", labelsize=8)
    ax2.set_xlabel("Year", fontsize=10)
    ax2.grid(alpha=0.22, linestyle=":")

    ax3 = ax2.twinx()
    ax3.plot(YEARS, height, "-s", color="#b2182b", markersize=4, linewidth=1.4)
    ax3.axhline(clim_height, color="#b2182b", linestyle=":", linewidth=1.2)
    ax3.set_ylabel("Jet-core pressure (hPa)", color="#b2182b", fontsize=9.5)
    ax3.tick_params(axis="y", labelcolor="#b2182b", labelsize=8)
    ax3.invert_yaxis()

    ax2.set_title("Interannual variability of the two indices\n"
                  "Blue: east-west path position.  Red: core height (axis inverted, up = higher).",
                  fontsize=10.5, fontweight="bold")
    fig.tight_layout()
    return save(fig, "fig3_indices.png")


def fig_composite(comp_a, comp_b, label_a, label_b, clim, lat, lon, filename, title) -> Path:
    fig = plt.figure(figsize=(16.5, 5.4))
    gs = fig.add_gridspec(1, 3, wspace=0.08)

    for j, (comp, label) in enumerate([(comp_a, label_a), (comp_b, label_b)]):
        ax = fig.add_subplot(gs[j], projection=ccrs.PlateCarree())
        base_map(ax, labels=(j == 0))
        mesh = shade_speed(ax, comp["diag"]["fields"]["llj_speed"], lat, lon)
        draw_path(ax, clim["path"], color="#555555", lw=1.6, alpha=0.9, zorder=5)
        draw_path(ax, comp["diag"]["path"], color=CLIM_PATH_COLOR, lw=2.8, zorder=7)
        c = comp["diag"]["core"]
        ax.plot(c["lon"], c["lat"], marker="*", markersize=18, markerfacecolor="#ffd400",
                markeredgecolor="#111111", markeredgewidth=1.3,
                transform=ccrs.PlateCarree(), zorder=9)
        ax.set_title(f"{label}\ncore {c['speed']:.1f} m s$^{{-1}}$ at "
                     f"{c['lon']:.2f}°E, {c['lat']:.2f}°N, {c['level']:.0f} hPa",
                     fontsize=10, fontweight="bold")
        if j == 0:
            cb = fig.colorbar(mesh, ax=ax, orientation="horizontal", pad=0.07, shrink=0.9, aspect=30)
            cb.set_label("Max wind below 600 hPa (m s$^{-1}$)", fontsize=8.5)
            cb.ax.tick_params(labelsize=7)

    ax = fig.add_subplot(gs[2], projection=ccrs.PlateCarree())
    base_map(ax, labels=False)
    diff = comp_a["diag"]["fields"]["llj_speed"] - comp_b["diag"]["fields"]["llj_speed"]
    lim = float(np.nanpercentile(np.abs(diff), 99))
    lim = lim if np.isfinite(lim) and lim > 0 else 1.0
    dm = ax.pcolormesh(lon, lat, diff, cmap="RdBu_r",
                       norm=TwoSlopeNorm(vmin=-lim, vcenter=0, vmax=lim),
                       shading="auto", transform=ccrs.PlateCarree(), rasterized=True)
    draw_path(ax, comp_a["diag"]["path"], color="#b2182b", lw=2.2, zorder=7)
    draw_path(ax, comp_b["diag"]["path"], color="#2166ac", lw=2.2, zorder=7)
    ax.set_title(f"Difference: {label_a} − {label_b}\n"
                 f"red path = {label_a},  blue path = {label_b}",
                 fontsize=10, fontweight="bold")
    cb = fig.colorbar(dm, ax=ax, orientation="horizontal", pad=0.07, shrink=0.9, aspect=30)
    cb.set_label("Δ max wind below 600 hPa (m s$^{-1}$)", fontsize=8.5)
    cb.ax.tick_params(labelsize=7)

    fig.suptitle(title, fontsize=13, fontweight="bold", y=1.04)
    return save(fig, filename)


def fig_displacement_profile(profiles, disp, disp_old, tilt, stats) -> Path:
    """Why a single diagnostic latitude replaced the across-latitude mean."""
    fig, axes = plt.subplots(1, 2, figsize=(14.5, 5.6))

    ax = axes[0]
    cmap = plt.get_cmap("coolwarm")
    order = np.argsort(disp)
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    for i in range(profiles.shape[0]):
        ax.plot(REF_LATS, profiles[i], "-", linewidth=1.1, alpha=0.8,
                color=cmap(rank[i] / (len(order) - 1)))
    ax.axhline(0, color="#111111", linewidth=1.4, zorder=5)
    ax.axvspan(0, 15, color="#cfe3f5", alpha=0.4, zorder=0)
    # Keep the bundle legible rather than letting one far-flung year set
    # the scale; anything outside is called out in the axis label.
    lim = float(np.nanpercentile(np.abs(profiles), 99)) * 1.35
    outside = int(np.sum(np.nanmax(np.abs(profiles), axis=1) > lim))
    ax.set_ylim(-lim, lim)
    if outside:
        ax.set_xlabel(f"Latitude along the pathway (°N)      "
                      f"[{outside} year(s) exceed this axis]", fontsize=10)
    ax.axvline(DIAGNOSTIC_LAT, color="#b2182b", linestyle="--", linewidth=1.6, zorder=4)
    y = ax.get_ylim()[0]
    ax.text(7.5, y * 0.92, "averaged by the\nfirst version", fontsize=8,
            ha="center", va="bottom", color="#31577d")
    ax.text(DIAGNOSTIC_LAT, y * 0.92, f"  index now\n  taken here",
            fontsize=8, ha="left", va="bottom", color="#b2182b")
    ax.set_xlabel("Latitude along the pathway (°N)", fontsize=10)
    ax.set_ylabel("Displacement from climatological path (° lon)", fontsize=10)
    ax.set_title("Every year's displacement profile\n"
                 "Lines cross: a single averaged number cannot describe these",
                 fontsize=10.5, fontweight="bold")
    ax.grid(alpha=0.25, linestyle=":")

    ax2 = axes[1]
    ax2.scatter(disp_old, disp, s=80, c=tilt, cmap="PuOr_r",
                edgecolors="#111111", linewidths=0.8, zorder=5)
    for x, y2, yr in zip(disp_old, disp, YEARS):
        ax2.annotate(str(yr)[2:], (x, y2), fontsize=6.2, ha="center", va="center", zorder=7)
    ax2.axhline(0, color="#888888", linewidth=0.9)
    ax2.axvline(0, color="#888888", linewidth=0.9)
    ax2.set_xlabel(f"OLD index: mean displacement 0–15°N (°)   σ = {stats['disp_old_std']:.2f}", fontsize=9.5)
    ax2.set_ylabel(f"NEW index: displacement at {DIAGNOSTIC_LAT:.0f}°N (°)   σ = {stats['disp_std']:.2f}",
                   fontsize=9.5)
    ax2.set_title(f"Old index vs new, r = {stats['corr_old_new']}\n"
                  f"Color: tilt (downstream minus upstream displacement)",
                  fontsize=10.5, fontweight="bold")
    ax2.grid(alpha=0.25, linestyle=":")
    cb = fig.colorbar(ax2.collections[0], ax=ax2, pad=0.02)
    cb.set_label("Tilt (° lon)", fontsize=9)
    cb.ax.tick_params(labelsize=7.5)

    fig.tight_layout()
    return save(fig, "fig7_displacement_profile.png")


def fig_all_composite_paths(comps, clim) -> Path:
    fig = plt.figure(figsize=(11.5, 7.5))
    ax = fig.add_subplot(1, 1, 1, projection=ccrs.PlateCarree())
    base_map(ax)

    styles = {
        "west": ("#2166ac", "Westward years"),
        "east": ("#b2182b", "Eastward years"),
        "high": ("#5aae61", "Elevated-core years"),
        "low": ("#9970ab", "Near-surface-core years"),
    }
    for key, (color, label) in styles.items():
        p = comps[key]["diag"]["path"]
        if p is None:
            continue
        draw_path(ax, p, color=color, lw=2.4, zorder=6)
        ax.plot([], [], color=color, linewidth=2.4, label=label)

    draw_path(ax, clim["path"], color=CLIM_PATH_COLOR, lw=3.2, zorder=8)
    ax.plot([], [], color=CLIM_PATH_COLOR, linewidth=3.2, label="1991-2020 climatology")
    ax.legend(loc="lower left", fontsize=9, framealpha=0.92)
    ax.set_title("All composite pathways against the climatology", fontsize=12, fontweight="bold")
    return save(fig, "fig6_composite_paths.png")


# ==========================================================
# HTML report
# ==========================================================

def embed(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


CSS = """
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin:0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
       color:#1a1a1a; background:#f6f7f9; line-height:1.62; }
.wrap { max-width: 1180px; margin:0 auto; padding: 32px 20px 80px; }
h1 { font-size: 1.9rem; line-height:1.25; margin:0 0 6px; }
h2 { font-size: 1.32rem; margin: 42px 0 10px; padding-bottom:6px; border-bottom:2px solid #d8dce2; }
h3 { font-size: 1.05rem; margin: 26px 0 8px; }
p, li { font-size: 0.95rem; }
.sub { color:#5a6572; font-size:0.95rem; margin:0 0 4px; }
.card { background:#fff; border:1px solid #e1e5ea; border-radius:10px; padding:18px 20px; margin:18px 0; }
figure { margin: 0 0 8px; }
img { max-width:100%; height:auto; display:block; border-radius:6px; border:1px solid #e1e5ea; }
figcaption { font-size:0.85rem; color:#5a6572; margin-top:8px; }
table { border-collapse: collapse; width:100%; font-size:0.84rem; margin:10px 0; }
th, td { border:1px solid #dfe3e8; padding:5px 8px; text-align:right; }
th { background:#eef1f4; font-weight:600; text-align:center; }
td.l, th.l { text-align:left; }
code { background:#eef1f4; padding:1px 5px; border-radius:4px; font-size:0.86em; }
.note { background:#fff8e6; border-left:4px solid #e0a800; padding:12px 16px; border-radius:0 6px 6px 0; margin:16px 0; }
.warn { background:#fdecea; border-left:4px solid #c0392b; padding:12px 16px; border-radius:0 6px 6px 0; margin:16px 0; }
.key  { background:#eaf3fb; border-left:4px solid #1f5fa8; padding:12px 16px; border-radius:0 6px 6px 0; margin:16px 0; }
.swatches { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0; }
.sw { display:flex; align-items:center; gap:5px; font-size:0.78rem; }
.chip { width:22px; height:13px; border-radius:3px; border:1px solid #999; display:inline-block; }
.meta { font-size:0.8rem; color:#6b7480; }
ol.steps > li { margin-bottom:10px; }
@media (max-width:640px){ .wrap{padding:20px 14px 60px;} h1{font-size:1.45rem;} }
"""


def level_swatches_html() -> str:
    out = []
    for i, lev in enumerate(LEVELS_ASC):
        r, g, b, _ = LEVEL_CMAP(i)
        hexc = "#%02x%02x%02x" % (int(r * 255), int(g * 255), int(b * 255))
        out.append(f'<span class="sw"><span class="chip" style="background:{hexc}"></span>{lev:.0f}</span>')
    return '<div class="swatches">' + "".join(out) + "</div>"


GROUP_LABEL = {
    "west": "west", "east": "east",
    "high": "core high", "low": "core low",
}


def year_table_html(years_info, groups, extra) -> str:
    rows = []
    for yr, info, x in zip(YEARS, years_info, extra):
        c = info["core"]
        tags = [GROUP_LABEL[g] for g, members in groups.items() if yr in members]
        tag_txt = ", ".join(tags) if tags else "—"
        lon10 = "—" if x["lon_at_10N"] is None else f"{x['lon_at_10N']:.2f}"
        rows.append(
            f"<tr><td class='l'>{yr}</td>"
            f"<td>{x['core_lon_r']:.3f}</td><td>{x['core_lat_r']:.3f}</td>"
            f"<td>{x['core_level_r']:.1f}</td><td>{c['speed']:.1f}</td>"
            f"<td>{x['disp']:+.2f}</td><td>{x['disp_old']:+.2f}</td><td>{x['tilt']:+.2f}</td>"
            f"<td>{x['height']:.1f}</td>"
            f"<td>{lon10}</td><td>{x['origin_lat']:.1f}</td>"
            f"<td class='l'>{tag_txt}</td></tr>"
        )
    return (
        "<table><thead><tr><th class='l'>Year</th>"
        "<th>Core lon (°E)<br><small>refined</small></th>"
        "<th>Core lat (°N)<br><small>refined</small></th>"
        "<th>Core level (hPa)<br><small>refined</small></th>"
        "<th>Core speed (m s⁻¹)</th>"
        "<th>Displacement<br><small>at 18°N (new)</small></th>"
        "<th>Displacement<br><small>0–15°N mean (old)</small></th>"
        "<th>Tilt (°)</th>"
        "<th>Core height index (hPa)</th>"
        "<th>Path lon at 10°N</th><th>Path origin lat (°N)</th>"
        "<th class='l'>Composite group</th></tr></thead><tbody>"
        + "".join(rows) + "</tbody></table>"
    )


def build_html(figs, years_info, clim, stats, groups, comps, extra) -> str:
    c = clim["core"]
    lons = np.array([i["core"]["lon"] for i in years_info])
    levs = np.array([i["core"]["level"] for i in years_info])
    spds = np.array([i["core"]["speed"] for i in years_info])
    lats = np.array([i["core"]["lat"] for i in years_info])
    disp = np.array([e["disp"] for e in extra])
    height = np.array([e["height"] for e in extra])

    def members(key):
        return ", ".join(str(y) for y in groups[key])

    def core_line(key):
        cc = comps[key]["diag"]["core"]
        return (f"{cc['speed']:.1f} m s⁻¹ at {cc['lon']:.2f}°E, {cc['lat']:.2f}°N, {cc['level']:.0f} hPa")

    generated = datetime.now().strftime("%Y-%m-%d %H:%M")

    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Somali Jet Core Variability, 1991-2020</title>
<style>{CSS}</style></head><body><div class="wrap">

<h1>Somali jet core: interannual variability of path and height</h1>
<p class="sub">ERA5 monthly means, {SEASON_NAME} seasons {YEARS[0]}&ndash;{YEARS[-1]}, every pressure level at or below 600 hPa.</p>
<p class="meta">Generated {generated} by <code>scripts/32_analyze_lowlevel_jet_variability.py</code>. Self-contained: all figures are embedded in this file.</p>

<div class="key">
<strong>What this adds to the climatological map.</strong> The dashboard shows a single jet pathway averaged over thirty years.
That answers <em>where the jet sits on average</em> but hides how far it roams. Here the identical diagnostic is run on each
{SEASON_NAME} season separately, giving thirty pathways, which are then grouped into composites by where the core sat.
</div>

<div class="warn">
<h3 style="margin-top:0">Revised version &mdash; three methodological fixes applied</h3>
<p>An earlier run of this analysis concluded that the jet's path barely moves between years. That conclusion was wrong, and a
companion diagnostic (<code>scripts/33_analyze_lowlevel_jet_monthly_variability.py</code>) traced why. Three fixes have been applied
and the composites rebuilt:</p>
<ol style="margin-bottom:0">
<li><strong>The position index is now measured at a single downstream latitude ({stats['diag_lat']:.0f}&deg;N)</strong> instead of
averaged over 0&ndash;15&deg;N. The old window sat in the trough of the spread profile;
&sigma; rises from {stats['disp_old_std']:.2f}&deg; to {stats['disp_std']:.2f}&deg;, a {stats['disp_gain']:.0f}&times; larger
signal, and the west/east composite separation grows from 0.38&deg; to
{abs(comps['east']['disp'] - comps['west']['disp']):.2f}&deg;.</li>
<li><strong>Displacement is never averaged across latitudes.</strong> Doing so cancelled the tilt, which turns out to be the
dominant mode (section 2).</li>
<li><strong>Core position and pressure are refined to sub-grid precision.</strong> Core pressure went from one distinct value
across thirty years to thirty.</li>
<li><strong>Path longitude is taken at the first crossing of a latitude, not the mean of all crossings.</strong> A meandering
track can cross the same latitude repeatedly &mdash; 1994 crosses 18&deg;N three times &mdash; and averaging those made it a
spurious 14.5&deg; eastward outlier that dominated the eastward composite.</li>
</ol>
</div>

<h2>1. Method</h2>
<ol class="steps">
<li><strong>Input.</strong> ERA5 monthly-mean <code>u</code> and <code>v</code> on all fourteen pressure levels at or below
600&nbsp;hPa (1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700, 650, 600), 0.25&deg; resolution, for every
{SEASON_NAME} month of {YEARS[0]}&ndash;{YEARS[-1]}. Subset here to {ANALYSIS_LON[0]:.0f}&ndash;{ANALYSIS_LON[1]:.0f}&deg;E,
{abs(ANALYSIS_LAT[1]):.0f}&deg;S&ndash;{ANALYSIS_LAT[0]:.0f}&deg;N.</li>

<li><strong>Seasonal mean per year.</strong> The four {SEASON_NAME} months of each year are averaged, giving one
3-D wind field <em>per year</em> rather than one for the whole record.</li>

<li><strong>Below-ground masking.</strong> ERA5 reports pressure-level values beneath the ground by downward extrapolation.
Over the Ethiopian highlands the surface sits near 800&ndash;700&nbsp;hPa, so levels underneath it are discarded
(<strong>{stats['mask_pct']:.1f}%</strong> of the searched volume). The climatological {SEASON_NAME} surface pressure is used for
every year, not each year's own, so that all thirty years search an identical volume &mdash; otherwise a year could appear to have a
different core height purely because a different set of levels was available to it.</li>

<li><strong>Column search.</strong> At every grid point the wind speed &radic;(u&sup2;+v&sup2;) is evaluated on all remaining
levels and the maximum is taken. This yields, per year: the jet speed, the <em>pressure at which it occurs</em>, and the wind
vector on that core surface.</li>

<li><strong>Core location.</strong> The core is the strongest point within 38&ndash;62&deg;E, 5&deg;S&ndash;18&deg;N that is
also southerly (v&nbsp;&gt;&nbsp;0) and at or below 700&nbsp;hPa, requiring at least 12&nbsp;m&nbsp;s⁻¹. Those physical
constraints matter: without them the search returns the subtropical westerly jet's lower flank, or the Bab-el-Mandeb channel flow.</li>

<li><strong>Pathway tracing.</strong> A streamline is integrated forward and backward from the core by the midpoint method in
25&nbsp;km steps, <em>across the core surface</em> rather than along a fixed pressure level &mdash; the jet climbs by well over
100&nbsp;hPa between its source and the Indian coast, so a fixed-level streamline would leave the core partway along. The trace
stops below 8&nbsp;m&nbsp;s⁻¹ or at the domain edge. A track is accepted as the Somali jet only if its upstream origin lies at or
south of 5&deg;N.</li>

<li><strong>Composites.</strong> Years are ranked by core longitude and, separately, by core pressure. The extreme terciles
({COMPOSITE_N} years each) form the composites. For each group the <em>three-dimensional wind fields</em> are averaged and steps 4&ndash;6
re-run on that mean &mdash; the diagnostics are never averaged directly, because averaging per-year core pressures would invent a
level that no year's wind maximum actually occupied.</li>
</ol>

<h2>2. The climatological reference</h2>
<div class="card">
<p>For comparison throughout, the {YEARS[0]}&ndash;{YEARS[-1]} {SEASON_NAME} climatological core sits at
<strong>{c['lon']:.2f}&deg;E, {c['lat']:.2f}&deg;N</strong>, at <strong>{c['level']:.0f}&nbsp;hPa</strong>, with a speed of
<strong>{c['speed']:.1f}&nbsp;m&nbsp;s⁻¹</strong>. Its pathway spans {stats['clim_path_span']}.</p>
<p>Across the thirty individual seasons the core ranges over
<strong>{lons.min():.2f}&ndash;{lons.max():.2f}&deg;E</strong> (a spread of just {lons.max()-lons.min():.2f}&deg; of longitude,
standard deviation {lons.std(ddof=1):.2f}&deg;),
<strong>{lats.min():.2f}&ndash;{lats.max():.2f}&deg;N</strong> in latitude,
<strong>{levs.min():.0f}&ndash;{levs.max():.0f}&nbsp;hPa</strong> in height, and
<strong>{spds.min():.1f}&ndash;{spds.max():.1f}&nbsp;m&nbsp;s⁻¹</strong> in speed.</p>
</div>

<div class="warn">
<h3 style="margin-top:0">The single strongest grid point cannot be composited on</h3>
<p>The core <em>pressure</em> above has a range of exactly zero: <strong>all thirty seasons put the core at 925&nbsp;hPa</strong>.
Core longitude fares little better, taking only {len(np.unique(lons))} distinct values across the record. This is not a property of
the atmosphere but of the measurement &mdash; the strongest grid point can only land on a 0.25&deg; grid node and on one of
fourteen discrete ERA5 levels, and a four-month seasonal mean is smooth enough that it lands in nearly the same place every year.</p>
<p>Composites built on that quantity would therefore be sorting on rounding noise. Everything in sections 6 and 7 is instead built
on <strong>continuous</strong> indices, defined next.</p>
</div>

<h3>Sub-grid refinement recovers the core position</h3>
<div class="card">
<p>Rather than discard the core point entirely, it can be refined. Fitting a parabola through the peak and its two neighbours and
taking the vertex &mdash; standard peak refinement, and essentially free &mdash; gives a continuous position in all three
dimensions. The effect on this record:</p>
<table><thead><tr><th class="l">Quantity</th><th>Distinct values, raw</th><th>Distinct values, refined</th><th>σ, refined</th></tr></thead>
<tbody>
<tr><td class="l">Core longitude</td><td>{stats['n_core_lon_raw']}</td><td>{stats['n_core_lon_ref']}</td><td>{stats['core_lon_r_std']:.3f}°</td></tr>
<tr><td class="l">Core pressure</td><td>{stats['n_core_lev_raw']}</td><td>{stats['n_core_lev_ref']}</td><td>{stats['core_lev_r_std']:.1f} hPa</td></tr>
</tbody></table>
<p>Core pressure goes from a single value across thirty years to a continuous range of
<strong>{stats['core_lev_r_range']}&nbsp;hPa</strong>. The refined values appear in the per-year table in section 9. The composites
still use the area-controlled height index rather than the refined core pressure, because a single column's profile is noisier than
a box average, but the refinement demonstrates that the invariance was an artefact of the grid rather than a property of the
atmosphere.</p>
</div>

<h3>The two continuous indices</h3>
<div class="card">
<p><strong>Path displacement (&deg; longitude), measured at {stats['diag_lat']:.0f}&deg;N.</strong> Each year's pathway and the
climatological pathway are both evaluated at {stats['diag_lat']:.0f}&deg;N and the offset taken. Positive means the jet ran east of
its usual track, negative means west.<br>
Observed range <strong>{stats['disp_range']}&deg;</strong>, standard deviation <strong>{stats['disp_std']:.2f}&deg;</strong>.</p>

<div class="warn"><strong>This replaces a flawed index, and the change is large.</strong> The first version of this analysis
averaged the displacement over 0, 5, 10 and 15&deg;N. A companion diagnostic
(<code>scripts/33_analyze_lowlevel_jet_monthly_variability.py</code>) showed that the across-year spread of path longitude is
U-shaped along the track: large upstream in the southern-hemisphere trades, collapsing to a minimum between the equator and about
10&deg;N, then rising steeply downstream. That 0&ndash;15&deg;N window was the trough.
<p>The old index had &sigma;&nbsp;=&nbsp;<strong>{stats['disp_old_std']:.2f}&deg;</strong> &mdash; smaller than one grid cell, so
the west/east composites built on it were close to sorting on rounding noise. Measured at {stats['diag_lat']:.0f}&deg;N instead, the
same quantity has &sigma;&nbsp;=&nbsp;<strong>{stats['disp_std']:.2f}&deg;</strong>, a
<strong>{stats['disp_gain']:.0f}&times;</strong> larger signal.</p>
<p>The two indices correlate at r&nbsp;=&nbsp;{stats['corr_old_new']}, so they agree on the broad ranking of the thirty years.
The problem with the old one was never that it ranked them wrongly &mdash; it is that it had almost no dynamic range: it squeezed
every year into a {stats['disp_old_std'] * 4:.1f}&deg;-wide interval, comparable to the grid spacing, so the differences it
reported were not meaningfully larger than the discretisation. Composite membership still shifts, because near-ties in a compressed
index are decided by noise.</p>
<p style="margin-bottom:0">{stats['diag_lat']:.0f}&deg;N was chosen because it lies in the divergent downstream stretch while
still being reached by <em>all thirty</em> JJAS pathways, so every year contributes and the comparison is like-for-like. Further
downstream the spread is larger still, but weak years' traces stop short and the sample stops being comparable.</p></div>

<p><strong>Path tilt (&deg; longitude).</strong> Displacement at {TILT_LATS[1]:.0f}&deg;N minus displacement at
{TILT_LATS[0]:.0f}&deg;N. Near zero means the whole track shifted bodily; large means it pivoted. Range
<strong>{stats['tilt_range']}&deg;</strong>, &sigma;&nbsp;=&nbsp;{stats['tilt_std']:.2f}&deg;.</p>

<div class="key"><strong>Tilt and displacement correlate at r&nbsp;=&nbsp;{stats['corr_tilt_disp']}</strong> &mdash; they are the
same quantity. That is the whole story in one number: the Somali jet's year-to-year positional variability is <em>not</em> a bodily
shift of the track east or west. It is a <strong>pivot</strong>, anchored near the equator where the flow is pinned against the
East African coast, swinging through several degrees at the downstream end.
<p style="margin-bottom:0">And the mean of a pivot, taken over latitudes spanning its anchor, is approximately zero <em>by
construction</em>. The first version of this analysis did not merely measure the jet imprecisely &mdash; it averaged over the exact
axis of rotation, which is the one operation guaranteed to return nothing. The finding that the jet "barely moves" was an artefact
of that choice.</p></div>

<p><strong>Core height index (hPa).</strong> Within a fixed box ({CORE_FIXED_BOX[0]:.0f}&ndash;{CORE_FIXED_BOX[1]:.0f}&deg;E,
{CORE_FIXED_BOX[2]:.0f}&ndash;{CORE_FIXED_BOX[3]:.0f}&deg;N) every column's levels within 10% of that column's peak speed are
averaged, weighted by speed; those column heights are then averaged over the box weighted by column strength. The box is
<em>fixed</em> rather than drawn around wherever the fast winds are, because a speed-thresholded region changes size from year to
year (889 to 1454 grid points here) and its mean height would then partly measure the region's extent instead of the core's
height.<br>
Observed range <strong>{stats['height_range']}&nbsp;hPa</strong>, standard deviation {stats['height_std']:.2f}&nbsp;hPa,
against a climatological value of <strong>{stats['clim_height']:.1f}&nbsp;hPa</strong>.</p>

<p>As an independent check, this index correlates at <strong>r&nbsp;=&nbsp;{stats['height_corr']}</strong> with a completely
separate measure of core height &mdash; the speed-weighted mean of the per-gridpoint core level over the
thresholded core region &mdash; so the two disagree about details but agree about which years have a high or low core.</p>
</div>

<h2>3. Figure 1 &mdash; all thirty pathways</h2>
<figure><img src="{figs['fig1']}" alt="Thirty per-year Somali jet pathways">
<figcaption><strong>Figure 1.</strong> One traced pathway per {SEASON_NAME} season, {YEARS[0]}&ndash;{YEARS[-1]}, colored from dark
purple (earliest) to yellow (latest) so any drift through the record would be visible as a color separation. Small white dots mark
each year's core. The thick black line and gold star are the thirty-year climatology. Shading is the climatological maximum wind
below 600&nbsp;hPa.</figcaption></figure>
<div class="card">
<h3>How to read it</h3>
<p>The question this answers is how tightly the thirty tracks bundle. Where the lines lie on top of one another the jet takes the
same route every year; where they fan out the route is genuinely variable. Note that the bundle is tightest through the core region
off the Somali coast and widest downstream over the Arabian Sea and approaching India, which is the usual behaviour of a jet
anchored at its entrance and free at its exit.</p>
<p>Because the lines are colored by year rather than by any physical quantity, a visible grouping of similar colors would indicate a
trend or decadal shift; a thorough mixing of colors indicates year-to-year variability with no systematic drift.</p>
</div>

<h2>4. Figure 2 &mdash; pathways colored by core height</h2>
<figure><img src="{figs['fig2']}" alt="Pathways colored by jet core pressure">
<figcaption><strong>Figure 2.</strong> The same thirty pathways, but each track is colored <em>segment by segment</em> by the
pressure of the jet core at that location. Circles are each year's core, colored by its own pressure. The dashed black line is the
climatological path.</figcaption></figure>
<div class="card">
<h3>The color scale</h3>
<p>Warm colors mean the core is close to the surface; cool colors mean it rides higher in the atmosphere. This follows the
convention requested &mdash; roughly red at 925&nbsp;hPa, yellow at 850&nbsp;hPa, blue at 750&nbsp;hPa &mdash; extended across all
fourteen searched levels:</p>
{level_swatches_html()}
<h3>How to read it</h3>
<p>Colour changing <em>along</em> a single track shows the jet climbing or descending as it travels: the Somali jet starts
near the surface in the southern-hemisphere trades, stays low as it accelerates around the Horn of Africa, then lifts as it crosses
the Arabian Sea toward India. That vertical journey is the main thing this figure reveals, and it is the reason the pathway is traced
across the core surface rather than along a fixed pressure level.</p>
<p>Colour differing <em>between</em> tracks at the same place would show interannual variability in core height. Note that the
circles &mdash; the core points themselves &mdash; are all the same colour, because as explained in section 2 every season places the
core at 925&nbsp;hPa. The genuine year-to-year height variability is real but finer than this discrete scale can resolve, which is
exactly why section 7's composites use the continuous height index instead.</p>
</div>

<h2>5. Figure 3 &mdash; the two composite indices</h2>
<figure><img src="{figs['fig3']}" alt="Index scatter and time series">
<figcaption><strong>Figure 3.</strong> Left: every season placed by its path displacement (horizontal, west at left) and its core
height (vertical, axis inverted so <em>higher on the page means higher in the atmosphere</em>), labelled by year and colored by core
speed. Solid grey lines are the climatological values; dashed lines are the tercile cut-offs that define the four composites. Right:
the same two indices as time series.</figcaption></figure>
<div class="card">
<p>Tercile cut-offs: the westward group is at or below <strong>{stats['disp_west_cut']:+.2f}&deg;</strong> and the eastward group at
or above <strong>{stats['disp_east_cut']:+.2f}&deg;</strong>; the elevated-core group is at or below
<strong>{stats['hgt_high_cut']:.1f}&nbsp;hPa</strong> and the near-surface group at or above
<strong>{stats['hgt_low_cut']:.1f}&nbsp;hPa</strong>.</p>
<p>The two indices are close to independent (r&nbsp;=&nbsp;{stats['disp_height_corr']}), so a year that runs east of the usual
track is not systematically a year with a high or low core: the horizontal and vertical displacements of this jet are largely
separate modes of variability.</p>

<div class="key">
<strong>The clearest signal in this report is in the colour, not the axes.</strong> Core speed and core height are strongly related
&mdash; r&nbsp;=&nbsp;{stats['height_speed_corr']} between core pressure and core speed, meaning <em>the higher the core sits, the
faster the jet runs</em>. The fast years (yellow) sit along the top of the panel and the slow years (dark purple) along the bottom,
with core speed spanning {stats['speed_range']}&nbsp;m&nbsp;s⁻¹. This is not circular: neither index was defined using speed.
Physically it is what a deeper, better-developed monsoon jet should look like &mdash; a stronger cross-equatorial flow lifts its
velocity maximum away from the frictional surface layer.</div>

<div class="note"><strong>Worth following up, not a result yet.</strong> The lowest and slowest cores in this record include 1997,
1992, 1995 and 2015, and the highest and fastest include 1998, 2003, 2010 and 2007. Several of those slow years are well-known
strong El Niño seasons and 1998 a strong La Niña, which would be directly relevant to this project's question about El Niño and
Kiremt rainfall. That pattern is suggestive only &mdash; it has not been tested against an ENSO index here, and with thirty seasons
a handful of coincidences is easy to find. It would be straightforward to test properly against the Niño indices the pipeline
already computes.</div>
</div>

<h2>5a. Validation against the conventional jet index</h2>
<div class="card">
<p>The diagnostics here are bespoke: a column search for the wind maximum, a streamline traced across the core surface, a
displacement measured at one latitude. None of that is the standard way this jet is usually quantified. The long-established
Somali (Findlater) jet index is far simpler &mdash; the mean 850&nbsp;hPa wind speed over a fixed box. If the bespoke diagnostics
were measuring something other than the Somali jet, they would disagree with it.</p>
<p>Computed over {stats['conv_box']} at {CONVENTIONAL_LEVEL:.0f}&nbsp;hPa, that index has mean
<strong>{stats['conv_mean']:.2f}&nbsp;m&nbsp;s⁻¹</strong> and &sigma;&nbsp;=&nbsp;{stats['conv_std']:.2f}&nbsp;m&nbsp;s⁻¹ across the
thirty seasons. Against the diagnostics used here:</p>
<table><thead><tr><th class="l">Conventional 850 hPa box index vs.</th><th>r</th><th class="l">Reading</th></tr></thead><tbody>
<tr><td class="l">Core speed (this report)</td><td>{stats['corr_conv_speed']}</td><td class="l">Strong agreement &mdash; the column search finds the same jet the conventional index measures.</td></tr>
<tr><td class="l">Core height index (this report)</td><td>{stats['corr_conv_height']}</td><td class="l">A stronger conventional jet goes with a lower core pressure, i.e. a higher core &mdash; independently reproducing the r&nbsp;=&nbsp;{stats['height_speed_corr']} speed/height relationship from a completely separate index.</td></tr>
<tr><td class="l">Path displacement at {stats['diag_lat']:.0f}&deg;N</td><td>{stats['corr_conv_disp']}</td><td class="l">Essentially unrelated, as it should be: the conventional index measures intensity, this one measures position.</td></tr>
</tbody></table>
<div class="key">This is the evidence that the intensity and height results rest on accepted ground rather than on an idiosyncratic
definition. The <em>positional</em> diagnostics have no conventional counterpart to be checked against, because the standard index
does not measure position at all &mdash; that is precisely the gap this analysis fills, and also why those results should be held
to a lower level of confidence than the intensity ones.</div>
</div>

<h2>5b. Figure 3b &mdash; why one latitude, not an average</h2>
<figure><img src="{figs['fig7']}" alt="Displacement profiles and index comparison">
<figcaption><strong>Figure 3b.</strong> Left: each year's displacement-from-climatology plotted along the track, colored from blue
(most westward at {stats['diag_lat']:.0f}&deg;N) to red (most eastward). The blue band is the stretch the first version averaged
over; the dashed red line is where the index is taken now. Right: the old index against the new one, each point a year, colored by
tilt.</figcaption></figure>
<div class="card">
<p>The left panel is the argument in one picture. The profiles <em>cross each other</em> &mdash; a year can be west of
climatology near the equator and east of it downstream. Collapsing such a curve to its mean destroys exactly the information that
distinguishes the years, and does so most severely in the region where the curves are bunched together. The right panel shows the
consequence: the two indices rank the thirty years quite differently (r&nbsp;=&nbsp;{stats['corr_old_new']}), and the years that
disagree most are the ones with the largest tilt.</p>
</div>

<h2>6. Figure 4 &mdash; westward vs eastward composites</h2>
<figure><img src="{figs['fig4']}" alt="West vs east composites">
<figcaption><strong>Figure 4.</strong> Composite maximum wind below 600&nbsp;hPa for the {COMPOSITE_N} most westward core years (left)
and the {COMPOSITE_N} most eastward (right), each with its own re-diagnosed pathway in black and the climatological path in grey.
Right panel: the difference between the two composites, with both composite pathways overlaid.</figcaption></figure>
<div class="card">
<p><strong>Westward years</strong> ({members('west')}) &mdash; mean path displacement
{comps['west']['disp']:+.2f}&deg;, composite core {core_line('west')}, core height index
{comps['west']['height']:.1f}&nbsp;hPa.</p>
<p><strong>Eastward years</strong> ({members('east')}) &mdash; mean path displacement
{comps['east']['disp']:+.2f}&deg;, composite core {core_line('east')}, core height index
{comps['east']['height']:.1f}&nbsp;hPa.</p>
<div class="warn"><strong>Read this carefully.</strong> These groups were <em>defined</em> by path displacement, so the fact that
their paths sit at different longitudes is circular and is not a finding. What is informative is everything the grouping did not
impose: the difference in core <em>speed</em> ({comps['west']['diag']['core']['speed']:.1f} vs
{comps['east']['diag']['core']['speed']:.1f}&nbsp;m&nbsp;s⁻¹), in core <em>height</em>
({comps['west']['height']:.1f} vs {comps['east']['height']:.1f}&nbsp;hPa), the shape and length of the path downstream, and the
structure of the difference map &mdash; particularly whether a westward track goes with a stronger or weaker jet and with a
different cross-equatorial inflow.</div>
<p>Note the magnitude. The separation between the two composite means is
{abs(comps['east']['disp'] - comps['west']['disp']):.2f}&deg; of longitude, well under one grid degree. The honest summary is that
the seasonal-mean Somali jet takes very nearly the same route every year, and the west/east composites contrast <em>subtle</em>
shifts rather than genuinely different regimes.</p>
</div>

<h2>7. Figure 5 &mdash; elevated vs near-surface core composites</h2>
<figure><img src="{figs['fig5']}" alt="High vs low core composites">
<figcaption><strong>Figure 5.</strong> Composites of the {COMPOSITE_N} years whose core sat highest in the atmosphere (lowest pressure,
left) against the {COMPOSITE_N} years whose core sat nearest the surface (highest pressure, right), with the difference at right.</figcaption></figure>
<div class="card">
<p><strong>Elevated-core years</strong> ({members('high')}) &mdash; core height index
{comps['high']['height']:.1f}&nbsp;hPa, composite core {core_line('high')}.</p>
<p><strong>Near-surface-core years</strong> ({members('low')}) &mdash; core height index
{comps['low']['height']:.1f}&nbsp;hPa, composite core {core_line('low')}.</p>
<p>This is the vertical counterpart of Figure 4 and answers the third question: whether the jet core sits systematically higher or
lower in some years. It does &mdash; the two composites are separated by
{abs(comps['low']['height'] - comps['high']['height']):.1f}&nbsp;hPa, against a year-to-year standard deviation of
{stats['height_std']:.1f}&nbsp;hPa. That separation is of course guaranteed by how the groups were formed and is not itself
evidence of anything.</p>
<div class="key"><strong>The non-circular result is the speed difference.</strong> Nothing in the grouping referred to wind speed,
yet the elevated-core composite is
{comps['high']['diag']['core']['speed'] - comps['low']['diag']['core']['speed']:.1f}&nbsp;m&nbsp;s⁻¹ faster at the core
({comps['high']['diag']['core']['speed']:.1f} vs {comps['low']['diag']['core']['speed']:.1f}&nbsp;m&nbsp;s⁻¹), and the difference
map shows that surplus extending along the whole jet axis and across the Arabian Sea rather than being confined to the core. The
years when the Somali jet lifts its maximum away from the surface are the years it blows hardest &mdash; the same relationship
Figure 3 shows across all thirty seasons at r&nbsp;=&nbsp;{stats['height_speed_corr']}.</div>
<p>Read the difference panel for structure rather than magnitude: note whether the stronger jet in elevated-core years is
accompanied by a compensating weakening elsewhere, which would point to a redistribution of the monsoon flow rather than a simple
intensification of it.</p>
</div>

<h2>8. Figure 6 &mdash; all composite pathways together</h2>
<figure><img src="{figs['fig6']}" alt="All composite pathways">
<figcaption><strong>Figure 6.</strong> The four composite pathways and the climatological pathway on one map, for direct comparison
of route rather than intensity.</figcaption></figure>

<h2>9. Per-year values</h2>
<p>Core position, height and speed for every season, with the path longitude at 10&deg;N, the latitude at which the traced path
originates (negative = the track reaches the southern hemisphere), and composite membership.</p>
{year_table_html(years_info, groups, extra)}

<h2>10. Caveats</h2>
<div class="note">
<ul>
<li><strong>Monthly means, not daily data.</strong> Everything here is built from monthly-mean winds, so it describes the
seasonally-averaged jet. Synoptic surges and the jet's day-to-day pulsing are averaged out, and the true instantaneous core is both
faster and more variable than any number in this report.</li>
<li><strong>The discrete core point is quantised, and that drove a method choice.</strong> The strongest grid point can only occupy
one of fourteen ERA5 levels and a 0.25&deg; grid node, and in this record it is 925&nbsp;hPa in all thirty seasons. The composites
therefore use continuous indices; if you compare these groups against any analysis that sorted years by the raw core level, expect
disagreement, because that quantity carries no information here.</li>

<li><strong>The composite separations are small.</strong> The west/east split differs by well under a degree of longitude. These are
subtle shifts of a very stable feature, not distinct regimes, and should be described as such.</li>
<li><strong>Composite groups are not independent samples.</strong> Terciles of a thirty-year record give {COMPOSITE_N} members per
group; no significance testing has been applied, and differences should be read as descriptive rather than established.</li>
<li><strong>The domain truncates the upstream branch.</strong> The download domain reaches 22&deg;S, so pathways that would continue
into the Mascarene High source region stop at the boundary. Upstream path length is therefore partly a property of the domain, not
only of the jet.</li>
<li><strong>Circularity.</strong> As flagged above, composites grouped by a quantity will always differ in that quantity.</li>
</ul>
</div>

<h2>11. Reproducing this</h2>
<p>From the project root, in order:</p>
<p><code>python scripts/29_download_era5_lowlevel_winds.py</code><br>
<code>python scripts/30_download_era5_surface_pressure.py</code><br>
<code>python scripts/31_compute_lowlevel_jet_diagnostics.py</code><br>
<code>python scripts/32_analyze_lowlevel_jet_variability.py</code></p>
<p class="meta">Script 32 writes this HTML file and its figures to <code>outputs/reports/</code>. It does not touch the dashboard or
the backend's static data.</p>

</div></body></html>
"""


# ==========================================================
# Main
# ==========================================================

def main() -> None:
    print("=" * 58)
    print("Somali jet interannual variability")
    print("=" * 58)

    print(f"\nLoading {len(YEARS)} {SEASON_NAME} seasons")
    stack = load_stack()
    lat, lon, level = stack["lat"], stack["lon"], stack["level"]

    mask = load_underground_mask(lat, lon, level)
    mask_pct = float(mask.mean() * 100)

    print("\nPer-year diagnostics")
    years_info = []
    for i, year in enumerate(YEARS):
        info = diagnose(stack["u"][i], stack["v"][i], mask, lat, lon, level)
        if info["core"] is None or not info["core"]["is_jet"]:
            raise RuntimeError(f"{year}: no qualifying Somali jet core found in {SEASON_NAME}")
        years_info.append(info)
        c = info["core"]
        print(f"  {year}: {c['speed']:5.1f} m/s at {c['lon']:6.2f}E {c['lat']:5.2f}N "
              f"{c['level']:6.0f} hPa  origin {info['origin_lat']:6.1f}N")

    print("\nClimatology (mean of all thirty seasons)")
    clim = diagnose(stack["u"].mean(axis=0), stack["v"].mean(axis=0), mask, lat, lon, level)
    cc = clim["core"]
    print(f"  {cc['speed']:.1f} m/s at {cc['lon']:.2f}E {cc['lat']:.2f}N {cc['level']:.0f} hPa")

    clim_ref_lons = path_longitudes_at(clim["path"])
    clim_height = jet_height_index(
        stack["u"].mean(axis=0), stack["v"].mean(axis=0), mask, lat, lon, level
    )
    print(f"  climatological path longitudes at {REF_LATS}: {np.round(clim_ref_lons, 2)}")
    print(f"  climatological jet-core height index: {clim_height:.1f} hPa")

    print("\nContinuous indices")
    extra = []
    for i, info in enumerate(years_info):
        centroid = core_region_indices(info["fields"], lat, lon)
        u_m = np.where(mask, np.nan, stack["u"][i])
        v_m = np.where(mask, np.nan, stack["v"][i])
        refined = refine_core(info["fields"], u_m, v_m, level, lat, lon, info["core"])
        extra.append({
            "lon_at_10N": path_longitude_at(info["path"], 10.0),
            "origin_lat": info["origin_lat"],
            "disp": path_displacement(info["path"], clim_ref_lons),
            "disp_old": float(np.nanmean(
                path_longitudes_at(info["path"])[(REF_LATS >= 0) & (REF_LATS <= 15)]
                - clim_ref_lons[(REF_LATS >= 0) & (REF_LATS <= 15)])),
            "tilt": path_tilt(info["path"], clim_ref_lons),
            "height": jet_height_index(stack["u"][i], stack["v"][i], mask, lat, lon, level),
            "centroid_level": centroid["level"],
            "core_lon_r": refined["lon"],
            "core_lat_r": refined["lat"],
            "core_level_r": refined["level"],
            "profile": path_longitudes_at(info["path"]) - clim_ref_lons,
            "conventional": conventional_jet_index(
                stack["u"][i], stack["v"][i], lat, lon, level),
        })

    disp = np.array([e["disp"] for e in extra])
    disp_old = np.array([e["disp_old"] for e in extra])
    tilt = np.array([e["tilt"] for e in extra])
    height = np.array([e["height"] for e in extra])
    centroid_lev = np.array([e["centroid_level"] for e in extra])
    core_lon_r = np.array([e["core_lon_r"] for e in extra])
    core_level_r = np.array([e["core_level_r"] for e in extra])
    profiles = np.array([e["profile"] for e in extra])

    n_at_diag = int(np.sum(np.isfinite(disp)))
    print(f"  displacement at {DIAGNOSTIC_LAT:.0f}N available for {n_at_diag}/{len(YEARS)} years")
    print(f"  sigma: new index {np.nanstd(disp, ddof=1):.2f} deg "
          f"vs old 0-15N mean {np.nanstd(disp_old, ddof=1):.2f} deg "
          f"({np.nanstd(disp, ddof=1)/max(np.nanstd(disp_old, ddof=1), 1e-9):.1f}x)")
    print(f"  tilt sigma {np.nanstd(tilt, ddof=1):.2f} deg")
    print(f"  core lon: {len(set(np.round(core_lon_r, 4)))} distinct after refinement "
          f"(was {len(set(np.array([i['core']['lon'] for i in years_info])))})")
    print(f"  core level: {len(set(np.round(core_level_r, 3)))} distinct after refinement "
          f"(was {len(set(np.array([i['core']['level'] for i in years_info])))})")

    # The discrete core point is far too quantised to composite on -- it
    # sits at 925 hPa in every season of this record -- so the groups are
    # formed from the continuous indices instead.
    if n_at_diag < len(YEARS):
        # argsort puts NaN last, so the "east" tercile would silently fill
        # with years that have no value at all.
        raise RuntimeError(
            f"Only {n_at_diag}/{len(YEARS)} pathways reach {DIAGNOSTIC_LAT:.0f}N. "
            "Pick a diagnostic latitude every year reaches, or the east composite "
            "would be built from missing data."
        )

    disp_order = np.argsort(disp, kind="stable")
    west_idx = disp_order[:COMPOSITE_N]
    east_idx = disp_order[-COMPOSITE_N:]

    # Ascending pressure: the first entries are the LOWEST pressures, i.e.
    # the years whose core rides highest.
    hgt_order = np.argsort(height, kind="stable")
    high_idx = hgt_order[:COMPOSITE_N]
    low_idx = hgt_order[-COMPOSITE_N:]

    groups = {
        "west": sorted(YEARS[i] for i in west_idx),
        "east": sorted(YEARS[i] for i in east_idx),
        "high": sorted(YEARS[i] for i in high_idx),
        "low": sorted(YEARS[i] for i in low_idx),
    }

    print("\nComposites")
    comps = {}
    for key, idx in [("west", west_idx), ("east", east_idx), ("high", high_idx), ("low", low_idx)]:
        u_c = stack["u"][idx].mean(axis=0)
        v_c = stack["v"][idx].mean(axis=0)
        d = diagnose(u_c, v_c, mask, lat, lon, level)
        comps[key] = {
            "diag": d,
            "years": groups[key],
            "disp": float(np.mean(disp[idx])),
            "height": jet_height_index(u_c, v_c, mask, lat, lon, level),
        }
        c = d["core"]
        print(f"  {key:5s} (n={len(idx)}): {c['speed']:5.1f} m/s at {c['lon']:6.2f}E "
              f"{c['lat']:5.2f}N {c['level']:6.0f} hPa | "
              f"disp {comps[key]['disp']:+.2f} deg, height {comps[key]['height']:.1f} hPa")

    corr_h = np.corrcoef(height, centroid_lev)[0, 1]
    core_speeds = np.array([i["core"]["speed"] for i in years_info])
    conventional = np.array([e["conventional"] for e in extra])
    print(f"  conventional 850 hPa box index: mean {conventional.mean():.2f}, "
          f"sigma {conventional.std(ddof=1):.2f} m/s")
    print(f"  corr with core speed {np.corrcoef(conventional, core_speeds)[0,1]:+.2f}, "
          f"height {np.corrcoef(conventional, height)[0,1]:+.2f}")
    corr_hs = np.corrcoef(height, core_speeds)[0, 1]
    corr_dh = np.corrcoef(disp, height)[0, 1]
    print(f"\n  corr(core height, core speed) = {corr_hs:+.2f}"
          f"   corr(displacement, height) = {corr_dh:+.2f}")

    cp = clim["path"]
    stats = {
        "mask_pct": mask_pct,
        "disp_west_cut": float(disp[west_idx].max()),
        "disp_east_cut": float(disp[east_idx].min()),
        "hgt_high_cut": float(height[high_idx].max()),
        "hgt_low_cut": float(height[low_idx].min()),
        "height_corr": f"{corr_h:.2f}",
        "height_speed_corr": f"{corr_hs:+.2f}",
        "disp_height_corr": f"{corr_dh:+.2f}",
        "speed_range": f"{core_speeds.min():.1f} to {core_speeds.max():.1f}",
        "diag_lat": DIAGNOSTIC_LAT,
        "disp_old_std": float(np.std(disp_old, ddof=1)),
        "disp_gain": float(np.std(disp, ddof=1) / max(np.std(disp_old, ddof=1), 1e-9)),
        "tilt_std": float(np.std(tilt, ddof=1)),
        "tilt_range": f"{tilt.min():+.2f} to {tilt.max():+.2f}",
        "n_core_lon_raw": len(set(np.array([i["core"]["lon"] for i in years_info]))),
        "n_core_lon_ref": len(set(np.round(core_lon_r, 4))),
        "n_core_lev_raw": len(set(np.array([i["core"]["level"] for i in years_info]))),
        "n_core_lev_ref": len(set(np.round(core_level_r, 3))),
        "core_lon_r_std": float(np.std(core_lon_r, ddof=1)),
        "core_lev_r_std": float(np.std(core_level_r, ddof=1)),
        "core_lev_r_range": f"{core_level_r.min():.1f} to {core_level_r.max():.1f}",
        "corr_tilt_disp": f"{np.corrcoef(tilt, disp)[0,1]:+.2f}",
        "corr_old_new": f"{np.corrcoef(disp_old, disp)[0,1]:+.2f}",
        "conv_mean": float(np.mean(conventional)),
        "conv_std": float(np.std(conventional, ddof=1)),
        "conv_box": (f"{CONVENTIONAL_BOX[2]:.0f}&ndash;{CONVENTIONAL_BOX[3]:.0f}&deg;N, "
                     f"{CONVENTIONAL_BOX[0]:.0f}&ndash;{CONVENTIONAL_BOX[1]:.0f}&deg;E"),
        "corr_conv_speed": f"{np.corrcoef(conventional, core_speeds)[0,1]:+.2f}",
        "corr_conv_height": f"{np.corrcoef(conventional, height)[0,1]:+.2f}",
        "corr_conv_disp": f"{np.corrcoef(conventional, disp)[0,1]:+.2f}",
        "clim_height": clim_height,
        "disp_range": f"{disp.min():+.2f} to {disp.max():+.2f}",
        "disp_std": float(np.std(disp, ddof=1)),
        "height_range": f"{height.min():.1f} to {height.max():.1f}",
        "height_std": float(np.std(height, ddof=1)),
        "clim_path_span": (
            f"{min(cp['lat']):.1f}&deg;N to {max(cp['lat']):.1f}&deg;N and "
            f"{min(cp['lon']):.1f}&deg;E to {max(cp['lon']):.1f}&deg;E"
        ),
    }

    print("\nFigures")
    figs = {
        "fig1": embed(fig_spaghetti(years_info, clim, lat, lon)),
        "fig2": embed(fig_level_colored(years_info, clim)),
        "fig3": embed(fig_indices(
            disp, height,
            np.array([i["core"]["speed"] for i in years_info]),
            clim_height, stats)),
        "fig4": embed(fig_composite(
            comps["west"], comps["east"], "Westward core years", "Eastward core years",
            clim, lat, lon, "fig4_composite_west_east.png",
            f"Composites by core longitude ({COMPOSITE_N} years each), {SEASON_NAME} {YEARS[0]}-{YEARS[-1]}")),
        "fig5": embed(fig_composite(
            comps["high"], comps["low"], "Elevated-core years", "Near-surface-core years",
            clim, lat, lon, "fig5_composite_high_low.png",
            f"Composites by core pressure ({COMPOSITE_N} years each), {SEASON_NAME} {YEARS[0]}-{YEARS[-1]}")),
        "fig6": embed(fig_all_composite_paths(comps, clim)),
        "fig7": embed(fig_displacement_profile(profiles, disp, disp_old, tilt, stats)),
    }

    html = build_html(figs, years_info, clim, stats, groups, comps, extra)
    HTML_PATH.write_text(html, encoding="utf-8")

    size_mb = HTML_PATH.stat().st_size / (1024 * 1024)
    print(f"\nWrote {HTML_PATH}  ({size_mb:.1f} MB, self-contained)")
    print(f"Figures also saved individually to {FIG_DIR}")


if __name__ == "__main__":
    main()
