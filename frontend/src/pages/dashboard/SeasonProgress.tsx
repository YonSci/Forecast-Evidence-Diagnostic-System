import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { EndOutlook, ProgressArea, ProgressSeries, ProgressStats, SeasonProgress as Progress } from "../../api/seasonProgress";
import { dekadText, TERCILE_NAME } from "../../api/seasonProgress";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { BinnedLegend } from "../../components/maps/BinnedLegend";
import { LikelyLegend, TercileBar, TercileLegend } from "../../components/outlook/RainfallOutlook";
import { SeasonOutcomes, SeasonProgressChart } from "../../components/season/SeasonProgressChart";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { DRY_HEX, OUTLOOK_NEAR_HEX, OUTLOOK_SCALE, RAIN_PCT_SCALE, WET_HEX } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";
import { DataProblemsNote } from "../../components/status/DataProblemsNote";
import { CsvGroup, DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";

type Layer = "pct" | "tercile" | "end";
const LAYER = oneOf<Layer>(["pct", "tercile", "end"], "pct");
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

/** "96% likely above normal" for the favoured (or most likely) category. */
function oddsText(e: EndOutlook): string {
  const [k, v] = (Object.entries(e.probs) as [keyof EndOutlook["probs"], number][]).sort((a, b) => b[1] - a[1])[0];
  return `${v}% chance of ending ${k} normal`;
}

function skillText(rpss: number | null): string {
  if (rpss == null) return "";
  if (rpss < 0.05) return "at this point of the season the method has done no better than climatology here";
  return `past skill at this point: RPSS ${signed(rpss, 2)} (1 = perfect, 0 = no better than climatology)`;
}

/** The end-of-season odds for one place: bar, likely range and skill. */
function EndBox({ e, n, nSame, enso, seasonShort }: { e: EndOutlook; n: number; nSame: number; enso: string | null; seasonShort: string }) {
  return (
    <div className="season-outcomes">
      <p>
        <b>How the season may end:</b> most likely at <b>{e.median_pct}%</b> of normal ({e.p10_pct}–{e.p90_pct}% in 8 of 10 scenarios), a{" "}
        {oddsText(e)}.
      </p>
      <TercileBar t={e.probs} />
      <p className="hint">
        Scenarios: the rain so far plus the rest of each of the {n} past {seasonShort} seasons, weighted towards the {nSame}{" "}
        {enso ?? "same-phase"} seasons; {skillText(e.rpss)}.
      </p>
    </div>
  );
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

function EndCell({ o }: { o: EndOutlook }) {
  const [k, v] = (Object.entries(o.probs) as [keyof EndOutlook["probs"], number][]).sort((a, b) => b[1] - a[1])[0];
  const hex = k === "below" ? DRY_HEX : k === "above" ? WET_HEX : OUTLOOK_NEAR_HEX;
  return (
    <>
      <i className="season-cat-dot" style={{ background: hex }} /> {k} {v}%
      {o.rpss != null && o.rpss < 0.05 && <span className="hint"> · no skill</span>}
    </>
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
  // All kept in the address, so a link (e.g. from an alerts-feed entry) opens this view.
  const [season, setSeason] = useUrlState("season", SEASON_OR_NULL); // null = the current one
  const [year, setYear] = useUrlState("year", YEAR_OR_NULL); // null = the latest
  const [layerPick, setLayer] = useUrlState("layer", LAYER);
  const [place, setPlace] = useUrlPlace();

  const ov = useFetch<Progress>("/api/rainfall/season-progress", { season: season ?? undefined, year: year == null ? undefined : String(year) });
  const p = ov.data;
  // "Likely end" only exists while a season is under way.
  const layer: Layer = layerPick === "end" && !p?.end ? "pct" : layerPick;
  const ser = useFetch<ProgressSeries>(p ? "/api/rainfall/season-progress/series" : null, p
    ? {
        season: p.season,
        year: String(p.year),
        region: place.region,
        lat: place.lat?.toFixed(3),
        lon: place.lon?.toFixed(3),
      }
    : undefined);
  const sRaw = ser.data && p && ser.data.season === p.season && ser.data.year === p.year ? ser.data : null;
  const s = useMemo(() => named(sRaw, place.name), [sRaw, place.name]);

  const overlay: OverlayInfo | null = useMemo(() => {
    if (!p) return null;
    if (layer === "end" && p.end) {
      return { available: true, url: renderRaster(p.end.likely, p.lats, p.lons, p.bounds, OUTLOOK_SCALE, 10), bounds: p.bounds, unit: "%" };
    }
    const vals = layer === "tercile" ? p.category : p.anom_pct;
    return { available: true, url: renderRaster(vals, p.lats, p.lons, p.bounds, layer === "tercile" ? TERCILE_SCALE : RAIN_PCT_SCALE, 10), bounds: p.bounds, unit: "%" };
  }, [p, layer]);
  const endLayer = layer === "end" && !!p?.end;
  const endHover = useCallback(
    (_v: number, i: number, j: number) => {
      const so = p?.anom_pct[i]?.[j];
      const lk = p?.end?.likely[i]?.[j];
      const med = p?.end?.median_anom_pct[i]?.[j];
      const end = lk == null ? "no category favoured" : lk < 0 ? `below normal favoured (${-lk}%)` : lk > 0 ? `above normal favoured (${lk}%)` : "near normal favoured";
      return `End: ${end}${med != null ? `, likely ${signed(med, 0)}%` : ""}${so != null ? ` · so far ${signed(so, 0)}%` : ""}`;
    },
    [p],
  );
  // Hover shows the % vs normal on either layer.
  const grid: GridResponse | null = useMemo(() => (p ? { lats: p.lats, lons: p.lons, values: p.anom_pct, unit: "% vs normal" } : null), [p]);

  const seasonShort = p ? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const endE = p?.end?.areas[0] ?? null;
  const endOf = (r: ProgressArea) => (p?.end ? p.end.areas[1 + p.regions.indexOf(r)] ?? null : null);
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    () => [...(p?.regions ?? [])].sort((a, b) => (a.stats?.anom_pct ?? 1e9) - (b.stats?.anom_pct ?? 1e9)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });

  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>Season so far</h2>
          <p className="sub">
            How the current rainy season is going: rainfall since the season began against what normally falls by this point, at every
            location, for each region and for Ethiopia, updated every 10 days from CHIRPS satellite rainfall, with the past seasons that
            started the same way and how they ended.
          </p>
        </div>
        <div className="head-actions">
          <ShareLink />
          <Link to={`/bulletin${place.region ? `?region=${place.region}` : ""}`} className="btn" target="_blank" rel="noopener">
            Rainfall bulletin (print / PDF)
          </Link>
          <CsvGroup>
            <DownloadCsv
              plain
              name="season-so-far"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label="Dekads"
              what="this area's running totals, dekad by dekad"
            />
            <DownloadCsv plain name="season-regions" params={{ season, year }} label="Regions" what="every region's season so far" />
          </CsvGroup>
        </div>
      </div>

      <DataProblemsNote tab="Season so far" />

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle" role="group" aria-label="Season">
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
          <div className="scope-toggle" role="group" aria-label="Map shows">
            <button className={layer === "pct" ? "active" : ""} aria-pressed={layer === "pct"} onClick={() => setLayer("pct")}>% of normal</button>
            <button className={layer === "tercile" ? "active" : ""} aria-pressed={layer === "tercile"} onClick={() => setLayer("tercile")}>Below / near / above</button>
            {p?.end && <button className={layer === "end" ? "active" : ""} aria-pressed={layer === "end"} onClick={() => setLayer("end")}>Likely end</button>}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <PlaceSearch onPick={(t) => setPlace({ lat: t.lat, lon: t.lon, name: t.name })} />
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
                  {!e.complete && endE ? (
                    <>
                      {" "}Most likely end: <b>{endE.median_pct}%</b> of normal ({endE.p10_pct}–{endE.p90_pct}% in 8 of 10 scenarios), a{" "}
                      <b>{oddsText(endE)}</b>.
                    </>
                  ) : (
                    !e.complete && e.projected_pct_of_normal != null && (
                      <>
                        {" "}If the rest of the season brings its normal {e.remaining_normal_mm} mm, it ends at about <b>{e.projected_pct_of_normal}%</b> of
                        normal.
                      </>
                    )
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
                    {endE ? (
                      <Tile value={`${endE.median_pct}%`} label={`likely end of season (${endE.p10_pct}–${endE.p90_pct}%); ${oddsText(endE)}`} />
                    ) : (
                      <Tile value={`${e.projected_pct_of_normal}%`} label="at the end, if the rest of the season is normal" />
                    )}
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
                hoverFormat={endLayer ? endHover : undefined}
                onMapClick={(lat, lon) => setPlace({ lat, lon })}
                marker={place.lat != null && place.lon != null ? [place.lat, place.lon] : null}
                emptyReason="No map for this season."
              />
              <div className="leaflet-map-card" style={{ marginTop: 10 }}>
                {endLayer ? (
                  <>
                    <LikelyLegend />
                    <p className="hint" style={{ margin: "6px 0 0" }}>
                      From the rain so far and the rest of past seasons, weighted towards {p.end!.enso ?? "same-phase"} years. On past seasons
                      the method beats climatology at this point over {p.end!.skill_area_pct}% of the rainy area.
                    </p>
                  </>
                ) : layer === "pct" ? (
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
                  {place.lat != null && <option value="point">{place.name ?? "Clicked location"}</option>}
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
                  {s.end && <EndBox e={s.end} n={s.end.n_past} nSame={s.end.n_same_phase} enso={s.end.enso} seasonShort={seasonShort} />}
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
                  {!e?.complete && <th className="num">Likely end</th>}
                  {!e?.complete && <th>End of season</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: ProgressArea) => (
                  <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                    <td>
                      <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{r.name}</button>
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
                        {!e?.complete && <td className="num">{endOf(r)?.median_pct ?? r.stats.projected_pct_of_normal ?? "–"}%</td>}
                        {!e?.complete && <td>{endOf(r) ? <EndCell o={endOf(r)!} /> : <span className="hint">–</span>}</td>}
                      </>
                    ) : (
                      <td colSpan={e?.complete ? 5 : 7} className="hint">Not a {seasonShort} rainy area</td>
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
