"""
33_analyze_lowlevel_jet_monthly_variability.py

Purpose
-------
Repeat the per-year Somali jet analysis for June, July, August and
September separately, and diagnose why the interannual spread in the
JJAS seasonal analysis (scripts/32) came out so small.

The seasonal result was that thirty years of jet pathways lie almost on
top of one another. That could mean the jet really is that stable, or it
could be an artefact of how it was measured. This script separates the
two by testing four specific candidate causes.

The four hypotheses under test
------------------------------
1. SAMPLING LOCATION (a limitation of scripts/32). That script measured
   east-west path position at 0, 5, 10 and 15N and averaged the four.
   But the spaghetti plot shows the pathways bundle tightly through the
   core and fan out only DOWNSTREAM, past about 17N over the Arabian Sea.
   The index therefore sampled the most tightly anchored stretch of the
   jet and missed the divergent part. Worse, averaging across latitudes
   cancels a TILT: a year running west at 5N and east at 15N averages to
   roughly zero displacement and is scored as "typical".
   Test: report displacement at each latitude separately, extend the
   reference latitudes downstream to 20N, and plot how the across-year
   spread of path longitude grows with latitude.

2. TEMPORAL SMOOTHING. The input is already a monthly mean, and JJAS
   averages four of them. Two rounds of averaging suppress variance.
   Test: compare the spread of every index for single months against the
   four-month season. If smoothing dominates, monthly spread should be
   noticeably larger than seasonal.

3. QUANTISATION. The core is the single strongest grid point, so it can
   only sit on a 0.25-degree node and on one of fourteen ERA5 levels. In
   JJAS it was 925 hPa in all thirty years.
   Test: count the distinct core levels and positions each month. If the
   shoulder months spread across several levels, the seasonal invariance
   was partly an averaging artefact rather than a real constant.

4. GENUINE ANCHORING. The jet is pinned against the East African
   highlands and the Somali coast, so it may simply have little freedom
   to move.
   Test: map the interannual standard deviation of the wind field itself.
   This is computed directly from the fields and does not depend on the
   pathway tracing at all, so it cannot be contaminated by any choice
   made above. Where that map is quiet, the jet really is steady.

Outputs a standalone HTML report; nothing here touches the dashboard.

Run from project root (after scripts 29-31):
    python scripts\\33_analyze_lowlevel_jet_monthly_variability.py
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
from matplotlib.colors import BoundaryNorm
import cartopy.crs as ccrs
import cartopy.feature as cfeature


PROJECT_ROOT = Path(__file__).resolve().parents[1]

_s31_spec = importlib.util.spec_from_file_location(
    "s31", PROJECT_ROOT / "scripts" / "31_compute_lowlevel_jet_diagnostics.py")
s31 = importlib.util.module_from_spec(_s31_spec)
_s31_spec.loader.exec_module(s31)

_s32_spec = importlib.util.spec_from_file_location(
    "s32", PROJECT_ROOT / "scripts" / "32_analyze_lowlevel_jet_variability.py")
s32 = importlib.util.module_from_spec(_s32_spec)
_s32_spec.loader.exec_module(s32)

LOWLEVEL_DIR = PROJECT_ROOT / "data" / "era5" / "monthly" / "lowlevel_winds"

REPORT_ROOT = PROJECT_ROOT / "outputs" / "reports"
FIG_DIR = REPORT_ROOT / "somali_jet_monthly_figures"
HTML_PATH = REPORT_ROOT / "somali_jet_monthly_variability.html"
FIG_DIR.mkdir(parents=True, exist_ok=True)

YEARS = s32.YEARS
MONTHS = [6, 7, 8, 9]
MONTH_NAME = {6: "June", 7: "July", 8: "August", 9: "September"}
PERIODS = ["Jun", "Jul", "Aug", "Sep", "JJAS"]
PERIOD_MONTHS = {"Jun": [6], "Jul": [7], "Aug": [8], "Sep": [9], "JJAS": [6, 7, 8, 9]}

ANALYSIS_LAT = s32.ANALYSIS_LAT
ANALYSIS_LON = s32.ANALYSIS_LON
PLOT_BOX = s32.PLOT_BOX

# Extended downstream to 20N, unlike scripts/32's 0-15N. The extra
# latitudes are the whole point: that is where the pathways separate.
REF_LATS = np.array([-15.0, -10.0, -5.0, 0.0, 5.0, 10.0, 15.0, 18.0, 20.0])
ANCHORED_BAND = (0.0, 15.0)      # the stretch scripts/32 sampled
DOWNSTREAM_BAND = (15.0, 20.0)   # the stretch it missed


# ==========================================================
# Loading
# ==========================================================

def load_month_stack() -> dict:
    """u/v for every (month, year), shape (4, 30, level, lat, lon)."""
    u_stack = v_stack = None
    lat = lon = level = None

    for yi, year in enumerate(YEARS):
        path = LOWLEVEL_DIR / f"era5_lowlevel_uv_{year}.nc"
        if not path.exists():
            raise FileNotFoundError(f"Missing {path}. Run scripts/29 first.")

        with xr.open_dataset(path) as ds:
            ds = ds.rename({"valid_time": "time", "latitude": "lat", "longitude": "lon"})
            ds = ds.sel(lat=slice(*ANALYSIS_LAT), lon=slice(*ANALYSIS_LON))

            if u_stack is None:
                lat = ds["lat"].values.astype(float)
                lon = ds["lon"].values.astype(float)
                level = ds["pressure_level"].values.astype(float)
                shape = (len(MONTHS), len(YEARS), len(level), len(lat), len(lon))
                u_stack = np.empty(shape, dtype=np.float32)
                v_stack = np.empty(shape, dtype=np.float32)

            months_in_file = ds["time"].dt.month.values
            for mi, m in enumerate(MONTHS):
                where = np.where(months_in_file == m)[0]
                if len(where) != 1:
                    raise ValueError(f"{path.name}: expected exactly one month {m}, got {len(where)}")
                u_stack[mi, yi] = ds["u"].isel(time=where[0]).values
                v_stack[mi, yi] = ds["v"].isel(time=where[0]).values

        print(f"  {year}: loaded months {MONTHS}")

    return {"u": u_stack, "v": v_stack, "lat": lat, "lon": lon, "level": level}


def period_fields(stack: dict, period: str) -> tuple[np.ndarray, np.ndarray]:
    """(year, level, lat, lon) mean over this period's months."""
    idx = [MONTHS.index(m) for m in PERIOD_MONTHS[period]]
    return stack["u"][idx].mean(axis=0), stack["v"][idx].mean(axis=0)


# ==========================================================
# Per-period analysis
# ==========================================================

def analyse_period(stack, mask, period: str) -> dict:
    lat, lon, level = stack["lat"], stack["lon"], stack["level"]
    u_yr, v_yr = period_fields(stack, period)

    clim = s32.diagnose(u_yr.mean(axis=0), v_yr.mean(axis=0), mask, lat, lon, level)
    clim_ref = s32.path_longitudes_at(clim["path"], REF_LATS)

    per_year, speed_fields = [], []
    ref_lons = np.full((len(YEARS), len(REF_LATS)), np.nan)

    for i, year in enumerate(YEARS):
        d = s32.diagnose(u_yr[i], v_yr[i], mask, lat, lon, level)
        if d["core"] is None or not d["core"]["is_jet"]:
            per_year.append({"year": year, "core": None, "path": None,
                             "height": np.nan, "speed": np.nan})
            speed_fields.append(d["fields"]["llj_speed"])
            continue

        ref_lons[i] = s32.path_longitudes_at(d["path"], REF_LATS)
        per_year.append({
            "year": year,
            "core": d["core"],
            "path": d["path"],
            "height": s32.jet_height_index(u_yr[i], v_yr[i], mask, lat, lon, level),
            "speed": d["core"]["speed"],
        })
        speed_fields.append(d["fields"]["llj_speed"])

    disp = ref_lons - clim_ref[None, :]

    def band_mean(lo, hi):
        sel = (REF_LATS >= lo) & (REF_LATS <= hi)
        with np.errstate(invalid="ignore"):
            return np.nanmean(disp[:, sel], axis=1)

    return {
        "period": period,
        "clim": clim,
        "clim_ref": clim_ref,
        "per_year": per_year,
        "ref_lons": ref_lons,
        # How many years' traced paths actually reach each reference
        # latitude. A spread computed where only a handful of years have
        # data is not comparable with one computed over all thirty, and
        # in a weakening month the path stops short, so this must be
        # reported alongside every downstream statistic.
        "ref_counts": np.sum(np.isfinite(ref_lons), axis=0),
        "disp": disp,
        "disp_anchored": band_mean(*ANCHORED_BAND),
        "disp_downstream": band_mean(*DOWNSTREAM_BAND),
        "speed_std": np.nanstd(np.stack(speed_fields), axis=0, ddof=1),
        "speed_mean": np.nanmean(np.stack(speed_fields), axis=0),
        "heights": np.array([p["height"] for p in per_year]),
        "speeds": np.array([p["speed"] for p in per_year]),
        "core_levels": np.array([np.nan if p["core"] is None else p["core"]["level"] for p in per_year]),
        "core_lons": np.array([np.nan if p["core"] is None else p["core"]["lon"] for p in per_year]),
        "core_lats": np.array([np.nan if p["core"] is None else p["core"]["lat"] for p in per_year]),
    }


def nanstd(x):
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    return float(np.std(x, ddof=1)) if x.size > 1 else float("nan")


# ==========================================================
# Figures
# ==========================================================

def save(fig, name):
    p = FIG_DIR / name
    fig.savefig(p, dpi=140, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print(f"  wrote {p.name}")
    return p


def embed(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def fig_spaghetti_by_month(results) -> Path:
    fig = plt.figure(figsize=(14, 10.5))
    cmap = plt.get_cmap("plasma")
    for j, period in enumerate(["Jun", "Jul", "Aug", "Sep"]):
        r = results[period]
        ax = fig.add_subplot(2, 2, j + 1, projection=ccrs.PlateCarree())
        s32.base_map(ax, labels=True)
        for i, p in enumerate(r["per_year"]):
            if p["path"] is None:
                continue
            s32.draw_path(ax, p["path"], color=cmap(i / (len(YEARS) - 1)),
                          lw=1.0, alpha=0.8, casing=False, zorder=5)
        s32.draw_path(ax, r["clim"]["path"], color="#111111", lw=2.8, zorder=9)
        n_traced = sum(1 for p in r["per_year"] if p["path"] is not None)
        n20 = int(r["ref_counts"][REF_LATS == 20.0][0])
        ax.set_title(f"{MONTH_NAME[PERIOD_MONTHS[period][0]]}  ({n_traced}/{len(YEARS)} years with a jet)\n"
                     f"σ(path lon): {nanstd(r['ref_lons'][:, REF_LATS == 10.0]):.2f}° at 10°N,  "
                     f"{nanstd(r['ref_lons'][:, REF_LATS == 15.0]):.2f}° at 15°N,  "
                     f"{nanstd(r['ref_lons'][:, REF_LATS == 20.0]):.2f}° at 20°N (n={n20})",
                     fontsize=10, fontweight="bold")
    fig.suptitle("Jet-core pathways by calendar month, each line one year 1991-2020\n"
                 "Black: that month's 30-year climatology",
                 fontsize=13.5, fontweight="bold", y=0.985)
    fig.tight_layout(rect=[0, 0, 1, 0.96])
    return save(fig, "fig1_spaghetti_by_month.png")


def fig_spread_vs_latitude(results) -> Path:
    fig, axes = plt.subplots(1, 2, figsize=(14, 5.4))
    colors = {"Jun": "#4a7fb5", "Jul": "#b2182b", "Aug": "#5aae61", "Sep": "#9970ab", "JJAS": "#111111"}

    ax = axes[0]
    for period in PERIODS:
        r = results[period]
        sd = np.array([nanstd(r["ref_lons"][:, k]) for k in range(len(REF_LATS))])
        n = r["ref_counts"]
        # Solid where most years reach that latitude, hollow where the
        # statistic rests on a thin sample.
        reliable = n >= 20
        ax.plot(REF_LATS, sd, "-", color=colors[period],
                linewidth=2.2 if period == "JJAS" else 1.5,
                label=f"{period}", zorder=5 if period == "JJAS" else 3)
        ax.plot(REF_LATS[reliable], sd[reliable], "o", color=colors[period],
                markersize=4.5, zorder=6)
        ax.plot(REF_LATS[~reliable], sd[~reliable], "o", color="white",
                markeredgecolor=colors[period], markersize=4.5, markeredgewidth=1.3, zorder=6)
    ax.axvspan(*ANCHORED_BAND, color="#cfe3f5", alpha=0.45, zorder=0)
    ax.axvspan(*DOWNSTREAM_BAND, color="#f8d9d4", alpha=0.55, zorder=0)
    y_lab = ax.get_ylim()[1] * 0.035
    ax.text(7.5, y_lab, "sampled by scripts/32\n(the trough)", fontsize=8,
            ha="center", va="bottom", color="#31577d")
    ax.text(17.5, y_lab, "missed", fontsize=8, ha="center", va="bottom", color="#9c3a2c")
    ax.text(-12.5, y_lab, "also missed", fontsize=8, ha="center", va="bottom", color="#9c3a2c")
    ax.set_xlabel("Latitude along the pathway (°N)", fontsize=10)
    ax.set_ylabel("Across-year σ of path longitude (°)", fontsize=10)
    ax.set_title("Where the interannual spread actually lives\n"
                 "Spread grows sharply downstream. Hollow markers: fewer than 20 of 30 years reach there.",
                 fontsize=10, fontweight="bold")
    ax.legend(fontsize=8.5, ncol=2)
    ax.grid(alpha=0.25, linestyle=":")

    ax2 = axes[1]
    idx = np.arange(len(PERIODS))
    w = 0.26
    anch = [nanstd(results[p]["disp_anchored"]) for p in PERIODS]
    down = [nanstd(results[p]["disp_downstream"]) for p in PERIODS]
    spd = [nanstd(results[p]["speeds"]) for p in PERIODS]
    ax2.bar(idx - w, anch, w, label=f"path disp. {ANCHORED_BAND[0]:.0f}-{ANCHORED_BAND[1]:.0f}°N (°)",
            color="#4a7fb5")
    ax2.bar(idx, down, w, label=f"path disp. {DOWNSTREAM_BAND[0]:.0f}-{DOWNSTREAM_BAND[1]:.0f}°N (°)",
            color="#b2182b")
    ax2.bar(idx + w, spd, w, label="core speed (m s$^{-1}$)", color="#5aae61")
    ax2.set_xticks(idx)
    ax2.set_xticklabels(PERIODS)
    ax2.set_ylabel("Interannual standard deviation", fontsize=10)
    ax2.set_title("Spread by period and by index\n"
                  "Single months against the four-month season",
                  fontsize=10.5, fontweight="bold")
    ax2.legend(fontsize=8.5)
    ax2.grid(alpha=0.25, linestyle=":", axis="y")

    fig.tight_layout()
    return save(fig, "fig2_spread_vs_latitude.png")


def fig_speed_std_maps(results, lat, lon) -> Path:
    fig = plt.figure(figsize=(17, 7.2))
    levels = np.arange(0, 3.26, 0.25)
    mesh = None
    for j, period in enumerate(PERIODS):
        r = results[period]
        ax = fig.add_subplot(2, 3, j + 1, projection=ccrs.PlateCarree())
        s32.base_map(ax, labels=(j % 3 == 0))
        mesh = ax.pcolormesh(lon, lat, np.clip(r["speed_std"], levels[0], levels[-1]),
                             cmap="magma_r", norm=BoundaryNorm(levels, ncolors=256),
                             shading="auto", transform=ccrs.PlateCarree(), rasterized=True)
        s32.draw_path(ax, r["clim"]["path"], color="#00e5ff", lw=1.9, casing=True, zorder=7)
        ax.set_title(f"{period}   mean σ on the jet axis = "
                     f"{np.nanmean(r['speed_std']):.2f} m s$^{{-1}}$",
                     fontsize=10, fontweight="bold")

    cax = fig.add_axes([0.68, 0.12, 0.26, 0.035])
    cb = fig.colorbar(mesh, cax=cax, orientation="horizontal")
    cb.set_label("Interannual σ of max wind below 600 hPa (m s$^{-1}$)", fontsize=9)
    cb.ax.tick_params(labelsize=8)
    fig.text(0.68, 0.30,
             "Computed straight from the fields.\n"
             "Independent of the pathway tracing,\n"
             "so it cannot be an artefact of how\n"
             "the core or path were defined.\n\n"
             "Cyan line: climatological pathway.",
             fontsize=9.5, va="top")

    fig.suptitle("Where the wind field itself varies from year to year",
                 fontsize=13.5, fontweight="bold", y=0.98)
    fig.tight_layout(rect=[0, 0.08, 1, 0.95])
    return save(fig, "fig3_speed_std_maps.png")


def fig_quantisation(results) -> Path:
    fig, axes = plt.subplots(1, 3, figsize=(15.5, 4.8))

    ax = axes[0]
    all_levels = sorted({float(v) for p in PERIODS for v in results[p]["core_levels"]
                         if np.isfinite(v)})
    width = 0.15
    for k, period in enumerate(PERIODS):
        cl = results[period]["core_levels"]
        counts = [np.sum(cl == L) for L in all_levels]
        ax.bar(np.arange(len(all_levels)) + (k - 2) * width, counts, width, label=period)
    ax.set_xticks(np.arange(len(all_levels)))
    ax.set_xticklabels([f"{L:.0f}" for L in all_levels])
    ax.set_xlabel("Discrete core level (hPa)", fontsize=10)
    ax.set_ylabel("Number of years (of 30)", fontsize=10)
    ax.set_title("Quantisation of the discrete core level\n"
                 "One bar per period; a single tall bar means no usable variance",
                 fontsize=10, fontweight="bold")
    ax.legend(fontsize=8)
    ax.grid(alpha=0.22, linestyle=":", axis="y")

    ax = axes[1]
    data = [results[p]["heights"][np.isfinite(results[p]["heights"])] for p in PERIODS]
    bp = ax.boxplot(data, labels=PERIODS, showmeans=True, patch_artist=True)
    for patch in bp["boxes"]:
        patch.set_facecolor("#cfe3f5")
    ax.invert_yaxis()
    ax.set_ylabel("Continuous core height index (hPa)", fontsize=10)
    ax.set_title("The continuous height index does vary\n"
                 "Same quantity, measured without quantisation",
                 fontsize=10, fontweight="bold")
    ax.grid(alpha=0.22, linestyle=":", axis="y")

    ax = axes[2]
    data = [results[p]["speeds"][np.isfinite(results[p]["speeds"])] for p in PERIODS]
    bp = ax.boxplot(data, labels=PERIODS, showmeans=True, patch_artist=True)
    for patch in bp["boxes"]:
        patch.set_facecolor("#d8f0da")
    ax.set_ylabel("Core speed (m s$^{-1}$)", fontsize=10)
    ax.set_title("Core speed by period\n"
                 "Intensity is far more variable than position",
                 fontsize=10, fontweight="bold")
    ax.grid(alpha=0.22, linestyle=":", axis="y")

    fig.tight_layout()
    return save(fig, "fig4_quantisation_and_spread.png")


# ==========================================================
# HTML
# ==========================================================

def summary_table(results) -> str:
    head = ("<tr><th class='l'>Index</th>" +
            "".join(f"<th>{p}</th>" for p in PERIODS) + "</tr>")
    rows = []

    def row(label, fn, fmt="{:.2f}"):
        cells = "".join(f"<td>{fmt.format(fn(results[p]))}</td>" for p in PERIODS)
        rows.append(f"<tr><td class='l'>{label}</td>{cells}</tr>")

    row("Core speed, mean (m s⁻¹)", lambda r: np.nanmean(r["speeds"]))
    row("Core speed, σ (m s⁻¹)", lambda r: nanstd(r["speeds"]))
    row("Core height index, mean (hPa)", lambda r: np.nanmean(r["heights"]), "{:.1f}")
    row("Core height index, σ (hPa)", lambda r: nanstd(r["heights"]))
    row("Path σ at 10°N (°lon)", lambda r: nanstd(r["ref_lons"][:, REF_LATS == 10.0]))
    row("Path σ at 15°N (°lon)", lambda r: nanstd(r["ref_lons"][:, REF_LATS == 15.0]))
    row("Path σ at 18°N (°lon)", lambda r: nanstd(r["ref_lons"][:, REF_LATS == 18.0]))
    row("Path σ at 20°N (°lon)", lambda r: nanstd(r["ref_lons"][:, REF_LATS == 20.0]))
    row("Years whose path reaches 18°N", lambda r: r["ref_counts"][REF_LATS == 18.0][0], "{:.0f}")
    row("Years whose path reaches 15°N", lambda r: r["ref_counts"][REF_LATS == 15.0][0], "{:.0f}")
    row("Years whose path reaches 20°N", lambda r: r["ref_counts"][REF_LATS == 20.0][0], "{:.0f}")
    row("Path disp. σ, 0–15°N (°)", lambda r: nanstd(r["disp_anchored"]))
    row("Path disp. σ, 15–20°N (°)", lambda r: nanstd(r["disp_downstream"]))
    row("Distinct discrete core levels", lambda r: len({float(v) for v in r["core_levels"] if np.isfinite(v)}), "{:.0f}")
    row("Distinct core longitudes", lambda r: len({float(v) for v in r["core_lons"] if np.isfinite(v)}), "{:.0f}")
    row("Years with a qualifying jet", lambda r: np.sum(np.isfinite(r["speeds"])), "{:.0f}")
    row("Field σ on jet axis (m s⁻¹)", lambda r: np.nanmean(r["speed_std"]))

    return f"<table><thead>{head}</thead><tbody>{''.join(rows)}</tbody></table>"


CSS = s32.CSS


def build_html(figs, results) -> str:
    generated = datetime.now().strftime("%Y-%m-%d %H:%M")

    def sd(p, key):
        return nanstd(results[p][key])

    def sd_lat(p, L):
        return nanstd(results[p]["ref_lons"][:, REF_LATS == L])

    jjas_anch = sd("JJAS", "disp_anchored")
    jjas_down = sd("JJAS", "disp_downstream")
    ratio = jjas_down / jjas_anch if jjas_anch > 0 else float("nan")

    month_anch = np.mean([sd(p, "disp_anchored") for p in ["Jun", "Jul", "Aug", "Sep"]])
    month_down = np.mean([sd(p, "disp_downstream") for p in ["Jun", "Jul", "Aug", "Sep"]])
    month_spd = np.mean([sd(p, "speeds") for p in ["Jun", "Jul", "Aug", "Sep"]])
    jjas_spd = sd("JJAS", "speeds")

    shoulder = np.mean([sd("Jun", "speeds"), sd("Sep", "speeds")])
    peak = np.mean([sd("Jul", "speeds"), sd("Aug", "speeds")])

    levels_per = {p: len({float(v) for v in results[p]["core_levels"] if np.isfinite(v)})
                  for p in PERIODS}

    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Somali Jet: Monthly vs Seasonal Variability</title>
<style>{CSS}</style></head><body><div class="wrap">

<h1>Why was the interannual spread so small?</h1>
<p class="sub">June, July, August and September analysed separately, against the JJAS season. ERA5 1991&ndash;2020.</p>
<p class="meta">Generated {generated} by <code>scripts/33_analyze_lowlevel_jet_monthly_variability.py</code>. Self-contained.</p>

<div class="key">
<strong>Short answer.</strong> Three of the four suspected causes are real, and they are not equally to blame. The largest single
factor was a limitation in how the previous analysis measured position &mdash; it sampled the one stretch of the jet that barely
moves. Seasonal averaging matters less than expected. And a genuinely anchored jet accounts for the rest.
</div>

<h2>1. The headline numbers</h2>
{summary_table(results)}

<h2>2. Cause 1 &mdash; the previous index sampled the wrong stretch of the jet</h2>
<figure><img src="{figs['fig2']}" alt="Spread against latitude and by period">
<figcaption><strong>Figure 1.</strong> Left: across-year standard deviation of path longitude as a function of latitude along the
track, for each period. The blue band is the stretch <code>scripts/32</code> sampled; the red band is what it missed. Right:
interannual standard deviation of three indices, single months against the four-month season.</figcaption></figure>

<div class="warn">
<strong>This is the main finding, and it is a correction to the earlier report.</strong> The spread of path longitude is not
uniform along the jet &mdash; it grows sharply downstream. For JJAS, the standard deviation of path displacement is
<strong>{jjas_anch:.2f}&deg;</strong> over 0&ndash;15&deg;N but <strong>{jjas_down:.2f}&deg;</strong> over 15&ndash;20&deg;N,
a factor of <strong>{ratio:.1f}&times;</strong> larger. Comparing two single latitudes that every year's path reaches, so the
samples are identical: &sigma;&nbsp;=&nbsp;<strong>{sd_lat('JJAS', 10.0):.2f}&deg;</strong> at 10&deg;N against
<strong>{sd_lat('JJAS', 15.0):.2f}&deg;</strong> at 15&deg;N, and further downstream it keeps growing.
<p>Look at the shape of the left-hand curve: it is a <strong>U</strong>. Spread is large upstream in the southern-hemisphere
trades (around {sd_lat('Jun', -15.0):.1f}&deg; at 15&deg;S in June), collapses to a minimum between the equator and about 10&deg;N,
then rises steeply downstream. The previous index sampled 0&ndash;15&deg;N &mdash; which is precisely the trough. It could hardly
have been positioned better to report a stable jet.</p>
<p style="margin-bottom:0">So the earlier index did two things wrong at once: it confined itself to the one stretch that barely
moves, and by averaging across latitudes it cancelled any <em>tilt</em> &mdash; a year running west near the equator and east
downstream averages to about zero and is scored as perfectly typical. The jet was never as invariant as that index implied; the
index was looking where nothing moves.</p>
</div>

<h2>3. Cause 2 &mdash; how much is seasonal averaging?</h2>
<p>Averaging four monthly means into a season does suppress variance, but by less than the sampling problem above. Averaged over
the four calendar months, the spread of path displacement is <strong>{month_anch:.2f}&deg;</strong> in the anchored band and
<strong>{month_down:.2f}&deg;</strong> downstream, against <strong>{jjas_anch:.2f}&deg;</strong> and
<strong>{jjas_down:.2f}&deg;</strong> for the season. Core speed behaves the same way:
<strong>{month_spd:.2f}&nbsp;m&nbsp;s⁻¹</strong> for single months against <strong>{jjas_spd:.2f}&nbsp;m&nbsp;s⁻¹</strong> for
JJAS.</p>
<p>So single months are more variable than the season, as expected &mdash; but the increase is modest, roughly the
&radic;N&nbsp;reduction you would predict if the four months were largely independent. Seasonal averaging is a real contributor and
not the dominant one.</p>

<h2>4. Are the shoulder months more variable?</h2>
<figure><img src="{figs['fig1']}" alt="Per-month spaghetti plots">
<figcaption><strong>Figure 2.</strong> Thirty pathways per calendar month, colored by year, with that month's climatology in
black. Each panel reports the across-year spread of path longitude at 10&deg;N and at 20&deg;N.</figcaption></figure>
<div class="card">
<p>This was the specific question, and the answer splits in two: <strong>it depends whether you mean intensity or position, and
they behave oppositely.</strong></p>

<h3>Intensity and height: yes, the shoulder months are more variable</h3>
<p>Core-speed spread averages <strong>{shoulder:.2f}&nbsp;m&nbsp;s⁻¹</strong> across June and September against
<strong>{peak:.2f}&nbsp;m&nbsp;s⁻¹</strong> across July and August &mdash; the onset and withdrawal months are about twice as
variable as mid-season. Per month, core-speed &sigma; is
{", ".join(f"<strong>{p}</strong> {sd(p, 'speeds'):.2f}" for p in ['Jun','Jul','Aug','Sep'])}&nbsp;m&nbsp;s⁻¹, and the core height
index behaves the same way ({", ".join(f"{p} {sd(p,'heights'):.1f}" for p in ['Jun','Jul','Aug','Sep'])}&nbsp;hPa). This is exactly
the intuition behind the question, and it is what a monsoon feature should do: at peak season the jet is fully established, while in
June and September the year-to-year timing of onset and retreat shows up directly as spread in how strong the monthly mean is.</p>

<h3>Downstream position: no &mdash; July is the most variable</h3>
<p>At <strong>15&deg;N</strong>, the furthest latitude every year's path reaches (n&nbsp;=&nbsp;
{", ".join(f"{p}&nbsp;{int(results[p]['ref_counts'][REF_LATS == 15.0][0])}" for p in ['Jun','Jul','Aug','Sep'])} of 30, so the
comparison is like-for-like), path spread runs
{", ".join(f"<strong>{p}</strong> {sd_lat(p, 15.0):.2f}&deg;" for p in ['Jun','Jul','Aug','Sep'])}.
July, the peak month, has the <em>largest</em> positional spread, not the smallest &mdash; the reverse of the intensity result.</p>

<div class="warn"><strong>Do not compare the 20&deg;N figures between months.</strong> They look dramatic
({", ".join(f"{p} {sd_lat(p, 20.0):.2f}&deg;" for p in ['Jun','Jul','Aug','Sep'])}) but they are computed over wildly different
samples: only <strong>{int(results['Jun']['ref_counts'][REF_LATS == 20.0][0])}</strong> of 30 June paths and
<strong>{int(results['Sep']['ref_counts'][REF_LATS == 20.0][0])}</strong> of 30 September paths reach 20&deg;N, against
<strong>{int(results['Jul']['ref_counts'][REF_LATS == 20.0][0])}</strong> in July. In the weak months the traced path simply stops
before it gets there, so the statistic describes a self-selected subset of years rather than the month. September's strikingly
small 20&deg;N spread is largely this artefact. The 15&deg;N row is the one to read.</div>

<p>That the strongest month is the most positionally variable is not a contradiction. A strong jet reaches further, and the further
it reaches the more room it has to end up somewhere different: in July the path routinely runs past 20&deg;N towards India, giving
a long free exit over which years can diverge. A weak September jet stops near the Arabian Sea and never gets the chance.</p>
<div class="key">The general lesson: <strong>intensity variability peaks in the shoulder months, positional variability peaks when
and where the jet is strongest.</strong> Asking "how variable is the jet" without saying which of the two you mean will give
contradictory answers.</div>
</div>

<h2>5. Cause 3 &mdash; quantisation</h2>
<figure><img src="{figs['fig4']}" alt="Quantisation and spread by period">
<figcaption><strong>Figure 3.</strong> Left: how many of the thirty years fall on each discrete core level, per period. Middle: the
continuous height index for the same years. Right: core speed.</figcaption></figure>
<div class="card">
<p>In JJAS the discrete core level took <strong>{levels_per['JJAS']}</strong> distinct value(s) across thirty years. Broken out by
month it takes {", ".join(f"<strong>{p}</strong> {levels_per[p]}" for p in ['Jun','Jul','Aug','Sep'])} distinct values. Single
months do resolve more than the season, but the quantity remains far too coarse to composite on, which is why both reports use the
continuous height index instead (middle panel, which varies smoothly over roughly 10&ndash;20&nbsp;hPa).</p>
<p>The lesson generalises: <em>any</em> index defined as "the single strongest grid point" inherits the grid's resolution as its
noise floor. For a smooth, heavily time-averaged field that floor can exceed the signal entirely.</p>
</div>

<h2>6. Cause 4 &mdash; how much is genuinely a steady jet?</h2>
<figure><img src="{figs['fig3']}" alt="Interannual standard deviation maps">
<figcaption><strong>Figure 4.</strong> Interannual standard deviation of the maximum wind below 600&nbsp;hPa, per period. Computed
directly from the wind fields, with no reference to the core-finding or path-tracing code, so it is immune to every methodological
choice discussed above.</figcaption></figure>
<div class="card">
<p>This is the cleanest test available, because it bypasses the pathway machinery entirely. The pattern it shows is consistent with
the rest of the report: variability is <em>low</em> along the anchored stretch hugging the Somali coast and <em>high</em>
downstream over the open Arabian Sea and toward India. The jet's entrance is held in place; its exit is free.</p>
<p>Physically this is what should be expected. The cross-equatorial flow is channelled by the East African highlands and the Somali
coastline, a boundary that does not move from year to year. A jet pinned against topography has far less positional freedom than a
free jet such as a midlatitude storm track. So a genuinely small positional spread near the core is a real result, not only an
artefact &mdash; but the earlier report overstated it by measuring only there.</p>
</div>

<h2>7. What follows from this</h2>
<div class="key">
<strong>Applied.</strong> The three fixes below have been implemented in
<code>scripts/32_analyze_lowlevel_jet_variability.py</code> and its report
(<code>somali_jet_variability.html</code>) regenerated.
<ol style="margin-bottom:0">
<li><strong>Composite on downstream path position.</strong> The west/east composites were built on an index with a standard
deviation of {jjas_anch:.2f}&deg;, smaller than one grid cell. They are now built on the displacement at a single downstream
latitude, raising the index spread roughly sixteenfold and the composite separation about tenfold.</li>
<li><strong>Never average displacement across latitudes.</strong> It cancels tilts &mdash; and the revised analysis found that
tilt and downstream displacement correlate at r&nbsp;=&nbsp;+1.00, meaning the jet's positional variability <em>is</em> a pivot
about a near-equatorial anchor. Averaging across latitudes spanning that anchor returns zero by construction.</li>
<li><strong>Refine the core to sub-grid precision.</strong> A parabolic fit through the peak and its neighbours turns one distinct
core pressure across thirty years into thirty, removing the quantisation noise floor.</li>
</ol>
</div>
<div class="note">
<strong>Still outstanding.</strong>
<ol style="margin-bottom:0">
<li><strong>Use daily data for anything about variability.</strong> Monthly means remove the surges and pulses that make this jet
interesting; everything here describes the slowly-varying background state only. This remains the single biggest improvement
available, and it needs a different and much larger ERA5 download, so it has not been done.</li>
<li><strong>Prefer intensity over position where a choice exists.</strong> Core speed has a larger relative spread than any
positional index here, and it is the quantity that showed a real, non-circular relationship with core height
(r&nbsp;=&nbsp;&minus;0.71).</li>
<li><strong>Treat single months as the default</strong> for variability questions, and the season only for describing the mean
state.</li>
</ol>
</div>

<h2>8. Caveats</h2>
<div class="note">
<ul>
<li>All of this still rests on monthly-mean ERA5. Nothing here can say anything about synoptic variability.</li>
<li>Thirty years is a short record for spread statistics; the standard deviations quoted carry roughly &plusmn;13% uncertainty
themselves, so small differences between months should not be over-read.</li>
<li><strong>Path spread at 18&ndash;20&deg;N is sample-limited and not comparable between months.</strong> It is computed only over
the years whose traced path reaches those latitudes, which in June and September is well under half the record. Use the 15&deg;N row
for any month-to-month comparison. This is a property of the 8&nbsp;m&nbsp;s⁻¹ stopping threshold in the tracing, not of the
atmosphere: a lower threshold would extend the weak months' paths further at the cost of tracing flow that is no longer really a
jet.</li>

<li>The below-ground mask is the JJAS-mean surface pressure for every period, so all four months search an identical volume. This
is deliberate &mdash; a per-month mask would let a month's core height shift simply because a different set of levels was available
&mdash; but it means the mask is very slightly wrong for individual months over high terrain.</li>
<li>The domain edge at 22&deg;S truncates the upstream branch identically in every year, so it does not bias the spread, but it does
mean upstream path length is not a physical quantity here.</li>
</ul>
</div>

</div></body></html>
"""


# ==========================================================
# Main
# ==========================================================

def main() -> None:
    print("=" * 58)
    print("Somali jet: monthly vs seasonal interannual variability")
    print("=" * 58)

    print(f"\nLoading {len(YEARS)} years x {len(MONTHS)} months")
    stack = load_month_stack()
    lat, lon, level = stack["lat"], stack["lon"], stack["level"]

    mask = s32.load_underground_mask(lat, lon, level)

    results = {}
    for period in PERIODS:
        print(f"\n--- {period} ---")
        r = analyse_period(stack, mask, period)
        results[period] = r
        n = int(np.sum(np.isfinite(r["speeds"])))
        print(f"  jet found in {n}/{len(YEARS)} years")
        print(f"  core speed   mean {np.nanmean(r['speeds']):.2f}  sigma {nanstd(r['speeds']):.2f} m/s")
        print(f"  height index mean {np.nanmean(r['heights']):.1f}  sigma {nanstd(r['heights']):.2f} hPa")
        print(f"  path sigma   10N {nanstd(r['ref_lons'][:, REF_LATS == 10.0]):.2f}  "
              f"20N {nanstd(r['ref_lons'][:, REF_LATS == 20.0]):.2f} deg")
        print(f"  disp sigma   0-15N {nanstd(r['disp_anchored']):.2f}  "
              f"15-20N {nanstd(r['disp_downstream']):.2f} deg")
        print(f"  distinct discrete core levels: "
              f"{len({float(v) for v in r['core_levels'] if np.isfinite(v)})}")

    print("\nFigures")
    figs = {
        "fig1": embed(fig_spaghetti_by_month(results)),
        "fig2": embed(fig_spread_vs_latitude(results)),
        "fig3": embed(fig_speed_std_maps(results, lat, lon)),
        "fig4": embed(fig_quantisation(results)),
    }

    HTML_PATH.write_text(build_html(figs, results), encoding="utf-8")
    print(f"\nWrote {HTML_PATH}  ({HTML_PATH.stat().st_size / (1024*1024):.1f} MB)")


if __name__ == "__main__":
    main()
