import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { RainSeason } from "../../api/rainfall";
import type { ProgressArea, ProgressSeries, ProgressStats, SeasonProgress as Progress } from "../../api/seasonProgress";
import { TERCILE_NAME } from "../../api/seasonProgress";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { BinnedLegend } from "../../components/maps/BinnedLegend";
import { TercileLegend } from "../../components/outlook/RainfallOutlook";
import { SeasonOutcomes, SeasonProgressChart } from "../../components/season/SeasonProgressChart";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { DRY_HEX, OUTLOOK_NEAR_HEX, RAIN_PCT_SCALE, WET_HEX } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";

type Layer = "pct" | "tercile";
const TERCILE_SCALE: BinScale = { edges: [-0.5, 0.5], colors: [DRY_HEX, OUTLOOK_NEAR_HEX, WET_HEX], signed: true };
const TERCILE_HEX: Record<string, string> = { "-1": DRY_HEX, "0": OUTLOOK_NEAR_HEX, "1": WET_HEX };

/** "the 2nd-driest start in 46 years" near either end; otherwise nothing. */
function rankText(st: ProgressStats): string | null {
  const what = st.complete ? "season" : "start";
  const wet = st.of - st.rank_driest + 1;
  if (st.rank_driest === 1) return `the driest ${what} in ${st.of} years`;
  if (st.rank_driest <= 5) return `the ${ordinal(st.rank_driest)}-driest ${what} in ${st.of} years`;
  if (wet === 1) return `the wettest ${what} in ${st.of} years`;
  if (wet <= 5) return `the ${ordinal(wet)}-wettest ${what} in ${st.of} years`;
  return null;
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function Tile({ value, label, hex }: { value: string; label: string; hex?: string }) {
  return (
    <div className="rain-stat">
      <div className="rain-stat-value">
        {hex && <i className="season-cat-dot" style={{ background: hex }} />}
        {value}
      </div>
      <div className="rain-stat-label">{label}</div>
    </div>
  );
}

function CatCell({ c }: { c: number | null | undefined }) {
  if (c == null) return <span className="hint">–</span>;
  return (
    <>
      <i className="season-cat-dot" style={{ background: TERCILE_HEX[String(c)] }} /> {TERCILE_NAME[String(c)]}
    </>
  );
}

/**
 * Season so far: rainfall since the start of the current Belg, Kiremt or
 * Bega against normal for the same stretch of the season, from CHIRPS
 * dekads (10-day totals, the latest ones preliminary): a map, Ethiopia and
 * region numbers, the running total against the normal and past seasons,
 * and how seasons that started the same way ended.
 */
export function SeasonProgress() {
  const [season, setSeason] = useState<RainSeason | null>(null); // null = the current one
  const [year, setYear] = useState<number | null>(null); // null = the latest
  const [layer, setLayer] = useState<Layer>("pct");
  const [place, setPlace] = useState<{ region?: string; lat?: number; lon?: number }>({});

  const ov = useFetch<Progress>("/api/rainfall/season-progress", { season: season ?? undefined, year: year == null ? undefined : String(year) });
  const p = ov.data;
  const ser = useFetch<ProgressSeries>(p ? "/api/rainfall/season-progress/series" : null, p
    ? {
        season: p.season,
        year: String(p.year),
        region: place.region,
        lat: place.lat?.toFixed(3),
        lon: place.lon?.toFixed(3),
      }
    : undefined);
  const s = ser.data && p && ser.data.season === p.season && ser.data.year === p.year ? ser.data : null;

  const overlay: OverlayInfo | null = useMemo(() => {
    if (!p) return null;
    const vals = layer === "pct" ? p.anom_pct : p.category;
    return { available: true, url: renderRaster(vals, p.lats, p.lons, p.bounds, layer === "pct" ? RAIN_PCT_SCALE : TERCILE_SCALE, 10), bounds: p.bounds, unit: "%" };
  }, [p, layer]);
  // Hover shows the % vs normal on either layer.
  const grid: GridResponse | null = useMemo(() => (p ? { lats: p.lats, lons: p.lons, values: p.anom_pct, unit: "% vs normal" } : null), [p]);

  const seasonShort = p ? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    () => [...(p?.regions ?? [])].sort((a, b) => (a.stats?.anom_pct ?? 1e9) - (b.stats?.anom_pct ?? 1e9)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });

  return (
    <div className="tabpanel">
      <div className="panel-head">
        <h2>Season so far</h2>
        <p className="sub">
          How the current rainy season is going: rainfall since the season began against what normally falls by this point, at every
          location, for each region and for Ethiopia, updated every 10 days from CHIRPS satellite rainfall, with the past seasons that
          started the same way and how they ended.
        </p>
      </div>

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle">
            {RAIN_SEASONS.map((x) => (
              <button
                key={x.key}
                className={p?.season === x.key ? "active" : ""}
                aria-pressed={p?.season === x.key}
                onClick={() => { setSeason(x.key); setYear(null); }}
              >
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label htmlFor="season-year">Year</label>
          <select id="season-year" className="control-select" value={p?.year ?? ""} onChange={(ev) => setYear(Number(ev.target.value))} disabled={!p}>
            {[...(p?.years ?? [])].reverse().map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle">
            <button className={layer === "pct" ? "active" : ""} aria-pressed={layer === "pct"} onClick={() => setLayer("pct")}>% of normal</button>
            <button className={layer === "tercile" ? "active" : ""} aria-pressed={layer === "tercile"} onClick={() => setLayer("tercile")}>Below / near / above</button>
          </div>
        </div>
      </div>

      {ov.error ? (
        <div className="card map-empty-card">
          <p>{ov.error.includes("404") ? "No dekadal rainfall for that season and year." : `Could not load the season so far (${ov.error}).`}</p>
        </div>
      ) : !p ? (
        <p className="hint">Loading the season so far…</p>
      ) : (
        <>
          <div className="rain-summary">
            <div className="rain-summary-text">
              <b>
                {seasonShort} {p.year}, {periodText(p.dekads[0], p.through)}
              </b>{" "}
              ({p.reached} of {p.n_dekads} dekads{prelimDekads > 0 && `, the last ${prelimDekads === 1 ? "one" : prelimDekads} preliminary`})
              {e ? (
                <>
                  : Ethiopia&apos;s rainy-season areas {e.complete ? "had" : "have had"} <b>{e.mm} mm</b>, <b>{e.pct_of_normal}%</b> of the{" "}
                  {e.normal_mm} mm {e.complete ? "of a normal season" : "that normally falls by now"} — <b>{TERCILE_NAME[String(e.category)]}</b>
                  {rankText(e) && <>, {rankText(e)}</>}.
                  {!e.complete && e.projected_pct_of_normal != null && (
                    <>
                      {" "}If the rest of the season brings its normal {e.remaining_normal_mm} mm, it ends at about <b>{e.projected_pct_of_normal}%</b> of
                      normal.
                    </>
                  )}
                </>
              ) : (
                ": too early in the season for an Ethiopia figure."
              )}
              {p.enso && p.enso !== "Neutral" && <> ENSO this season: <b>{p.enso}</b>.</>}
              {ov.loading && <span className="hint"> Updating…</span>}
            </div>
            {e && (
              <div className="rain-stats">
                <Tile value={`${e.pct_of_normal}%`} label={`of normal ${e.complete ? "for the season" : "to date"} (${e.mm} of ${e.normal_mm} mm)`} hex={e.category == null ? undefined : TERCILE_HEX[String(e.category)]} />
                <Tile value={`${e.rank_driest} of ${e.of}`} label={`rank from the driest ${e.complete ? "season" : "start"} since 1981`} />
                {e.complete ? (
                  <Tile value={`${e.season_normal_mm} mm`} label="the season's normal total" />
                ) : (
                  <>
                    <Tile value={`${e.projected_pct_of_normal}%`} label="at the end, if the rest of the season is normal" />
                    <Tile
                      value={e.needed_for_normal_mm ? `${e.needed_for_normal_mm} mm` : "reached"}
                      label={e.needed_for_normal_mm ? `still needed for a normal season${e.needed_for_normal_pct != null ? ` (${e.needed_for_normal_pct}% of the rest's normal)` : ""}` : "the season's normal total"}
                    />
                  </>
                )}
              </div>
            )}
          </div>

          <div className="season-top">
            <div>
              <AnomalyLeafletMap
                showRegions
                overlay={overlay}
                grid={grid}
                height={500}
                hideLegend
                signedValues
                onMapClick={(lat, lon) => setPlace({ lat, lon })}
                marker={place.lat != null && place.lon != null ? [place.lat, place.lon] : null}
                emptyReason="No map for this season."
              />
              <div className="leaflet-map-card" style={{ marginTop: 10 }}>
                {layer === "pct" ? (
                  <BinnedLegend scale={RAIN_PCT_SCALE} title={`Rainfall so far vs normal for the same dekads (${p.base}), %; within ±10% pale`} format={(v) => `${signed(v, 0)}%`} />
                ) : (
                  <TercileLegend />
                )}
              </div>
              <p className="hint" style={{ marginTop: 6 }}>
                Hover for the % vs normal; click a location for its running total. Blank: sea, outside the {seasonShort} rains (under{" "}
                {p.min_clim_mm} mm a season), or under {p.min_to_date_mm} mm normally by now.
              </p>
            </div>

            <div className="card season-detail">
              <div className="card-head">
                <h3>{s ? s.place.name : "Ethiopia"}: rain since the season began</h3>
                <select
                  className="control-select"
                  aria-label="Place"
                  value={place.region ?? (place.lat != null ? "point" : "ET")}
                  onChange={(ev) => ev.target.value !== "point" && pick(ev.target.value)}
                >
                  <option value="ET">Ethiopia</option>
                  {[...p.regions].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
                    <option key={r.pcode} value={r.pcode}>{r.name}</option>
                  ))}
                  {place.lat != null && <option value="point">Clicked location</option>}
                </select>
              </div>
              {ser.error ? (
                <p className="hint">{ser.error.includes("404") ? "No rainfall data there." : ser.error}</p>
              ) : !s ? (
                <p className="hint">Loading…</p>
              ) : (
                <>
                  {s.place.kind === "point" && !s.place.rainy_season && (
                    <p className="hint">{seasonShort} is not a rainy season here (under {p.min_clim_mm} mm normally).</p>
                  )}
                  {s.stats && (
                    <p className="season-place-text">
                      {s.stats.mm} mm {s.stats.complete ? "in the season" : "so far"}, <b>{s.stats.pct_of_normal}%</b> of normal (
                      {TERCILE_NAME[String(s.stats.category)]}; {s.stats.rank_driest} of {s.stats.of} from the driest).
                      {!s.stats.complete && !!s.stats.needed_for_normal_mm && (
                        <>
                          {" "}A normal season needs {s.stats.needed_for_normal_mm} mm more
                          {s.stats.needed_for_normal_pct != null
                            ? ` (${s.stats.needed_for_normal_pct}% of the rest's normal ${s.stats.remaining_normal_mm} mm).`
                            : `, but only ${s.stats.remaining_normal_mm} mm normally falls in the rest of the season.`}
                        </>
                      )}
                    </p>
                  )}
                  <SeasonProgressChart s={s} />
                  {s.outcomes && <SeasonOutcomes o={s.outcomes} seasonShort={seasonShort} through={s.through} />}
                  {s.stats?.complete && <p className="hint">This season is over: pick the current year to see one under way.</p>}
                </>
              )}
            </div>
          </div>

          <div className="card-head" style={{ marginTop: 24 }}>
            <h3>All regions, {seasonShort} {p.year} so far</h3>
            <span className="hint">Driest first · click a region for its chart</span>
          </div>
          <div className="table-scroll">
            <table className="regions-table">
              <thead>
                <tr>
                  <th>Region</th>
                  <th className="num">So far</th>
                  <th className="num">Normal by now</th>
                  <th className="num">% of normal</th>
                  <th>Tercile</th>
                  <th className="num">Rank (driest = 1)</th>
                  {!e?.complete && <th className="num">If the rest is normal</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: ProgressArea) => (
                  <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                    <td>
                      <button type="button" className="link-btn" onClick={() => pick(r.pcode)}>{r.name}</button>
                      {r.small && <span className="hint"> · small</span>}
                      {r.minor && r.stats && <span className="hint"> · minor season</span>}
                    </td>
                    {r.stats ? (
                      <>
                        <td className="num">{r.stats.mm} mm</td>
                        <td className="num">{r.stats.normal_mm} mm</td>
                        <td className="num">{r.stats.pct_of_normal}%</td>
                        <td><CatCell c={r.stats.category} /></td>
                        <td className="num">{r.stats.rank_driest} of {r.stats.of}</td>
                        {!e?.complete && <td className="num">{r.stats.projected_pct_of_normal ?? "–"}%</td>}
                      </>
                    ) : (
                      <td colSpan={e?.complete ? 5 : 6} className="hint">Not a {seasonShort} rainy area</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Callout title="Reading the season so far.">
            A season&apos;s start says only part of how it ends: compare the spread of outcomes above before drawing conclusions, and
            remember that a dry start in a region whose rains peak late can still recover. The latest dekads are CHIRPS{" "}
            <i>preliminary</i> estimates (fewer rain-gauge reports), replaced by final data about three weeks after each month ends. See the{" "}
            <Link to="/dashboard/drought">Drought Monitor</Link> for longer-term dryness and the{" "}
            <Link to="/dashboard/enso-outlook">ENSO Outlook</Link> for the odds ahead.
          </Callout>
          <p className="hint">
            Source: {p.source}. Final dekads to {dekadText(p.last_final_dekad)}
            {p.live_from && ` (from ${dekadText(p.live_from)} added automatically from the IRI Data Library)`}
            {p.last_dekad !== p.last_final_dekad && `; preliminary dekads to ${dekadText(p.last_dekad)} from the Climate Hazards Center, averaged from 0.05° to 0.25°`}
            . Area figures average the cells where {seasonShort} is a rainy season. Terciles and ranks compare the same dekads of every
            year since 1981.
          </p>
        </>
      )}
    </div>
  );
}

/** ("1–10 Oct", "21–30 Nov 2026") -> "1 Oct to 30 Nov 2026". */
function periodText(first: string, through: string): string {
  return `${first.split("–")[0]} ${first.split(" ")[1]} to ${through.split("–")[1]}`;
}

/** "2026-11-3" -> "21–30 Nov 2026". */
function dekadText(d: string): string {
  const [y, m, k] = d.split("-").map(Number);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  const end = k === 1 ? 10 : k === 2 ? 20 : new Date(y, m, 0).getDate();
  return `${(k - 1) * 10 + 1}–${end} ${mon} ${y}`;
}
