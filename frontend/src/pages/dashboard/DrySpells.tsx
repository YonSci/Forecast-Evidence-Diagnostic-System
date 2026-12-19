import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { SpellArea, SpellAreaSeries, SpellAreaStats, SpellOverview, SpellPointSeries, SpellSeries } from "../../api/drySpells";
import { isSpellPoint, runText } from "../../api/drySpells";
import { dekadText } from "../../api/seasonProgress";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { ensoColor } from "../../lib/ensoStyle";
import { SpellAreaChart, SpellHistory, SpellRainChart } from "../../components/season/SpellCharts";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import { RARITY_SCALE, SPELL_HEX, SPELL_SCALE } from "../../lib/rainScales";
import { CsvGroup, DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";

type Layer = "longest" | "now" | "rarity";
const LAYER = oneOf<Layer>(["longest", "now", "rarity"], "longest");

const CLASSES: { code: number; color: string; label: (now: boolean) => string }[] = [
  { code: -1, color: SPELL_HEX.not_started, label: () => "Rains not started" },
  { code: 0, color: SPELL_HEX.none, label: (now) => (now ? "Latest dekad not dry" : "No dry dekad") },
  { code: 1, color: SPELL_HEX.one, label: () => "1 dry dekad" },
  { code: 2, color: SPELL_HEX.two, label: () => "2 in a row (a dry spell)" },
  { code: 3, color: SPELL_HEX.three, label: () => "3 or more in a row" },
];
const RARITY: { color: string; label: string }[] = [
  { color: SPELL_HEX.not_started, label: "Rains not started" },
  { color: SPELL_HEX.none, label: "No dry dekad" },
  { color: RARITY_SCALE.colors[2], label: "Rare: under 10% of seasons" },
  { color: RARITY_SCALE.colors[3], label: "Unusual: 10–33%" },
  { color: RARITY_SCALE.colors[4], label: "Common: 33% or more" },
];

function pct(v: number | null | undefined): string {
  return v == null ? "–" : `${v}%`;
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rain-stat">
      <div className="rain-stat-value">{value}</div>
      <div className="rain-stat-label">{label}</div>
    </div>
  );
}

function ordinal(n: number): string {
  const t = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${t}`;
}

/**
 * Dry spells: after the rains have started, runs of dekads with under half
 * their normal rain, at every location, for Ethiopia and each region,
 * against 1991–2020 and past El Niño and La Niña seasons.
 */
export function DrySpells() {
  // All kept in the address, so a link (e.g. from an alerts-feed entry) opens this view.
  const [season, setSeason] = useUrlState("season", SEASON_OR_NULL); // null = the current one
  const [year, setYear] = useUrlState("year", YEAR_OR_NULL); // null = the latest
  const [layerPick, setLayer] = useUrlState("layer", LAYER);
  const [place, setPlace] = useUrlPlace();

  const ov = useFetch<SpellOverview>("/api/rainfall/dry-spells", { season: season ?? undefined, year: year == null ? undefined : String(year) });
  const p = ov.data;
  const ser = useFetch<SpellSeries>(p ? "/api/rainfall/dry-spells/series" : null, p
    ? { season: p.season, year: String(p.year), region: place.region, lat: place.lat?.toFixed(3), lon: place.lon?.toFixed(3) }
    : undefined);
  const sRaw = ser.data && p && ser.data.season === p.season && ser.data.year === p.year ? ser.data : null;
  const s = useMemo(() => named(sRaw, place.name), [sRaw, place.name]);
  const complete = p ? p.reached >= p.n_dekads : false;
  // "Dry now" only means something while a season is under way.
  const layer: Layer = layerPick === "now" && complete ? "longest" : layerPick;

  const values = useMemo(() => {
    if (!p) return null;
    if (layer !== "rarity") return layer === "now" ? p.now : p.longest;
    // Rarity where there is a run; the not-started and no-dry-dekad cells from the longest-run layer.
    return p.longest.map((row, i) => row.map((v, j) => (v == null ? null : v < 0 ? -2 : v === 0 ? -1 : p.rarity[i][j])));
  }, [p, layer]);
  const overlay: OverlayInfo | null = useMemo(() => {
    if (!p || !values) return null;
    const scale = layer === "rarity" ? RARITY_SCALE : SPELL_SCALE;
    return { available: true, url: renderRaster(values, p.lats, p.lons, p.bounds, scale, 10), bounds: p.bounds, unit: "" };
  }, [p, values, layer]);
  const grid: GridResponse | null = useMemo(() => (p && values ? { lats: p.lats, lons: p.lons, values, unit: "" } : null), [p, values]);
  const hover = useCallback(
    (_v: number, i: number, j: number) => {
      if (!p) return null;
      const lg = p.longest[i][j];
      if (lg == null) return null;
      if (lg < 0) return "The rains have not started here yet";
      const now = p.now[i][j] ?? 0;
      const r = p.rarity[i][j];
      const parts = [`Longest run of dry dekads: ${runText(lg)}${lg >= 3 ? " or more" : ""}`];
      if (!complete) parts.push(now > 0 ? `now: ${runText(now)}${now >= 3 ? " or more" : ""}` : "latest dekad not dry");
      if (r != null) parts.push(`${r}% of ${p.base} seasons had one as long`);
      return parts.join(" · ");
    },
    [p, complete],
  );

  const seasonShort = p ? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    // Small regions (one or two cells, so all-or-nothing shares) after the rest.
    () => [...(p?.regions ?? [])].sort((a, b) => Number(!!a.small) - Number(!!b.small) || (b.stats?.spell_pct ?? -1) - (a.stats?.spell_pct ?? -1)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });

  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>Dry spells</h2>
          <p className="sub">
            Breaks in the rains after they have started: dekads (10 days) with under half their normal rain, and spells of two or more in a
            row, at every location and for each region, against an average season and past El Niño and La Niña seasons. From CHIRPS 10-day
            rainfall, updated every dekad.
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
              name="dry-spells-dekads"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label="Dekads"
              what="dry spells, dekad by dekad"
            />
            <DownloadCsv
              plain
              name="dry-spells-years"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label="Years"
              what="dry spells in every year since 1981"
            />
            <DownloadCsv plain name="dry-spells-regions" params={{ season, year }} label="Regions" what="every region's dry spells" />
          </CsvGroup>
        </div>
      </div>

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle" role="group" aria-label="Season">
            {RAIN_SEASONS.map((x) => (
              <button key={x.key} className={p?.season === x.key ? "active" : ""} aria-pressed={p?.season === x.key} onClick={() => { setSeason(x.key); setYear(null); }}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label htmlFor="spell-year">Year</label>
          <select id="spell-year" className="control-select" value={p?.year ?? ""} onChange={(ev) => setYear(Number(ev.target.value))} disabled={!p}>
            {[...(p?.years ?? [])].reverse().map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle" role="group" aria-label="Map shows">
            <button className={layer === "longest" ? "active" : ""} aria-pressed={layer === "longest"} onClick={() => setLayer("longest")}>Longest so far</button>
            <button className={layer === "now" ? "active" : ""} aria-pressed={layer === "now"} onClick={() => setLayer("now")} disabled={complete} title={complete ? "The season is over" : undefined}>Dry now</button>
            <button className={layer === "rarity" ? "active" : ""} aria-pressed={layer === "rarity"} onClick={() => setLayer("rarity")}>How unusual</button>
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <PlaceSearch onPick={(t) => setPlace({ lat: t.lat, lon: t.lon, name: t.name })} />
        </div>
      </div>

      {ov.error ? (
        <div className="card map-empty-card">
          <p>{ov.error.includes("404") ? "No dekadal rainfall for that season and year." : `Could not load the dry spells (${ov.error}).`}</p>
        </div>
      ) : !p ? (
        <p className="hint">Loading the dry spells…</p>
      ) : (
        <>
          <div className="rain-summary">
            <div className="rain-summary-text">
              <b>{seasonShort} {p.year}</b>, data to {p.through} ({p.reached} of {p.n_dekads} dekads
              {prelimDekads > 0 && `, the last ${prelimDekads === 1 ? "one" : prelimDekads} preliminary`})
              {e && e.spell_pct != null ? (
                <>
                  : {complete ? "" : "so far "}<b>{e.spell_pct}%</b> of the area where the rains {complete ? "had started" : "have started"}{" "}
                  {complete ? "had" : "has had"} a dry spell (two or more dekads in a row with under half their normal rain), against{" "}
                  {e.normal_spell_pct}% in an average season{complete ? "" : " by this point"}
                  {e.rank_widest != null && e.rank_widest <= 10 && (
                    <>, the {e.rank_widest === 1 ? "" : `${ordinal(e.rank_widest)}-`}most widespread in {e.of} years</>
                  )}
                  .{!complete && <> <b>{pct(e.spell_now_pct)}</b> is in one now and {pct(e.dry_now_pct)} had a dry latest dekad.</>}
                </>
              ) : (
                ": the rains have not started yet over the area where they usually start."
              )}
              {p.enso && p.enso !== "Neutral" && <> ENSO this season: <b>{p.enso}</b>.</>}
              {!complete && !p.last_counts && (
                <span className="hint"> The latest dekad normally brings under {p.wet_normal_mm} mm almost everywhere, so it does not count.</span>
              )}
              {ov.loading && <span className="hint"> Updating…</span>}
            </div>
            {e && e.spell_pct != null && (
              <div className="rain-stats">
                <Tile value={`${e.spell_pct}%`} label={`of the started area ${complete ? "had" : "has had"} a dry spell`} />
                <Tile value={pct(e.normal_spell_pct)} label={`in an average season (${p.base})${complete ? "" : " by now"}`} />
                <Tile value={pct(e.spell_pct_by_enso["El Niño"])} label={`on average in El Niño seasons${complete ? "" : " by now"}`} />
                {!complete ? (
                  <Tile value={pct(e.spell_now_pct)} label="in a dry spell now" />
                ) : (
                  <Tile value={pct(e.spell_pct_by_enso["La Niña"])} label="on average in La Niña seasons" />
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
                hoverFormat={hover}
                onMapClick={(lat, lon) => setPlace({ lat, lon })}
                marker={place.lat != null && place.lon != null ? [place.lat, place.lon] : null}
                emptyReason="No map for this season."
              />
              <div className="leaflet-map-card" style={{ marginTop: 10 }}>
                <div className="binned-legend-title">
                  {layer === "longest" ? "Longest run of dry dekads so far" : layer === "now" ? `Run of dry dekads going on at ${p.through}` : `How many ${p.base} seasons had a run as long by this point`}
                </div>
                <div className="prob-legend onset-legend">
                  {layer === "rarity"
                    ? RARITY.map((x) => <span key={x.label}><i style={{ background: x.color }} /> {x.label}</span>)
                    : CLASSES.map((x) => <span key={x.code}><i style={{ background: x.color }} /> {x.label(layer === "now")}</span>)}
                </div>
              </div>
              <p className="hint" style={{ marginTop: 6 }}>
                Hover for the numbers; click a location for its dekads. {p.rule} Counted from the dekad after the rains started (Season onset
                tab); where the rains are usually already under way when the season starts, from its first dekad. Blank: sea, outside the{" "}
                {seasonShort} rains or no regular onset.
              </p>
            </div>

            <div className="card season-detail">
              <div className="card-head">
                <h3>{s ? s.place.name : "Ethiopia"}: {s?.place.kind === "point" ? "rain by dekad" : "share in a dry spell"}</h3>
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
              ) : isSpellPoint(s) ? (
                <>
                  <p className="season-place-text">{pointText(s, seasonShort, complete)}</p>
                  {s.place.monitored && (
                    <>
                      <SpellRainChart s={s} />
                      <h4 className="onset-subhead">Longest run of dry dekads, every {seasonShort} since {s.years[0]}</h4>
                      <SpellHistory s={s} />
                      <SpellByEnso rows={s.by_enso} />
                    </>
                  )}
                </>
              ) : (
                <>
                  <p className="season-place-text">{areaText(s, seasonShort, complete)}</p>
                  {s.stats && (
                    <>
                      <SpellAreaChart s={s} />
                      <h4 className="onset-subhead">Share of the started area with a dry spell, every {seasonShort} since {s.years[0]}</h4>
                      <SpellHistory s={s} />
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="card-head" style={{ marginTop: 24 }}>
            <h3>All regions, {seasonShort} {p.year}</h3>
            <span className="hint">Most widespread first (small regions last) · shares of the part of each region where the rains {complete ? "had" : "have"} started · click a region for its chart</span>
          </div>
          <div className="table-scroll">
            <table className="regions-table">
              <thead>
                <tr>
                  <th>Region</th>
                  <th className="num">Rains started</th>
                  <th className="num">Had a dry spell</th>
                  <th className="num">Average{complete ? "" : " by now"}</th>
                  <th className="num">El Niño average</th>
                  <th className="num">La Niña average</th>
                  {!complete && <th className="num">In one now</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: SpellArea) => (
                  <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                    <td>
                      <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{r.name}</button>
                      {r.small && <span className="hint"> · small</span>}
                      {r.minor && <span className="hint"> · minor season</span>}
                    </td>
                    {r.stats ? (
                      <RegionCells st={r.stats} complete={complete} />
                    ) : (
                      <td colSpan={complete ? 5 : 6} className="hint">No {seasonShort} rains with a regular start</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Callout title="Reading dry spells.">
            A dekad is 10 days, so this finds breaks of about three weeks or more; shorter dry spells within a dekad, which can still hurt a
            crop at flowering, do not show. &quot;Dry&quot; is measured against each place&apos;s own normal, so a dry dekad in the wet
            highlands may still bring more rain than a normal one in the lowlands. Dekads that normally bring under {p.wet_normal_mm} mm,
            mostly at the start and end of the season, are left out, as dry ones there are expected. The newest dekads are CHIRPS{" "}
            <i>preliminary</i> estimates. See <Link to="/dashboard/onset">Season onset</Link> for when the rains started and{" "}
            <Link to="/dashboard/season">Season so far</Link> for the rainfall totals.
          </Callout>
          <p className="hint">
            Source: {p.source}. Final dekads to {dekadText(p.last_final_dekad)}
            {p.last_dekad !== p.last_final_dekad && `; preliminary dekads to ${dekadText(p.last_dekad)} from the Climate Hazards Center`}. Region figures
            are area-weighted over the cells where the rains had started; El Niño and La Niña averages are over the complete seasons of
            each phase since 1981.
          </p>
        </>
      )}
    </div>
  );
}

function RegionCells({ st, complete }: { st: SpellAreaStats; complete: boolean }) {
  return (
    <>
      <td className="num">{pct(st.started_pct)}</td>
      <td className="num"><b>{pct(st.spell_pct)}</b></td>
      <td className="num">{pct(st.normal_spell_pct)}</td>
      <td className="num">{pct(st.spell_pct_by_enso["El Niño"])}</td>
      <td className="num">{pct(st.spell_pct_by_enso["La Niña"])}</td>
      {!complete && <td className="num">{pct(st.spell_now_pct)}</td>}
    </>
  );
}

function SpellByEnso({ rows }: { rows: SpellPointSeries["by_enso"] }) {
  if (!rows.length) return null;
  return (
    <table className="regions-table">
      <thead>
        <tr>
          <th>ENSO phase</th>
          <th className="num">Seasons</th>
          <th className="num">With a dry spell</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.enso}>
            <td><i className="onset-dot" style={{ background: ensoColor(r.enso) }} /> {r.enso}</td>
            <td className="num">{r.n}</td>
            <td className="num">{r.with} ({Math.round((r.with / r.n) * 100)}%)</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function pointText(s: SpellPointSeries, seasonShort: string, complete: boolean): string {
  if (!s.place.monitored) return `No regular ${seasonShort} rains here (outside the season's rains, or the rains start in under half of ${s.base}), so dry spells are not tracked.`;
  if (!s.started) return `The rains have not started here yet this ${seasonShort}, so there is no dry spell to count.`;
  const start = s.place.continuing
    ? `The rains are usually already under way when ${seasonShort} starts.`
    : s.onset_pos != null && s.onset_pos >= 0
      ? `The rains started ${s.dekads[s.onset_pos]}.`
      : "The rains started before the season.";
  let text = `${start} Longest run of dry dekads ${complete ? "this season" : "so far"}: ${runText(s.longest)}`;
  text += s.longest >= s.spell_dekads ? " (a dry spell)." : ".";
  if (s.rarity_pct != null) text += ` ${s.rarity_pct}% of ${s.base} seasons had a run at least as long${complete ? "" : " by this point"}.`;
  if (!complete) text += s.now > 0 ? ` The latest ${s.now === 1 ? "dekad was" : `${s.now} dekads were`} dry.` : "";
  return text;
}

function areaText(s: SpellAreaSeries, seasonShort: string, complete: boolean): string {
  const st = s.stats;
  if (!st) return `No regular ${seasonShort} rains in ${s.place.name}.`;
  if (st.spell_pct == null) return `The rains have not started yet in ${s.place.name}.`;
  let text = `${complete ? "" : "So far "}${st.spell_pct}% of the part of ${s.place.name} where the rains ${complete ? "had" : "have"} started ${complete ? "had" : "has had"} a dry spell, against ${pct(st.normal_spell_pct)} in an average season, ${pct(st.spell_pct_by_enso["El Niño"])} in El Niño and ${pct(st.spell_pct_by_enso["La Niña"])} in La Niña seasons${complete ? "" : " by this point"}.`;
  if (!complete && st.spell_now_pct != null) text += ` ${st.spell_now_pct}% is in one now.`;
  text += " The chart shows the share in a dry spell at each dekad.";
  return text;
}
