import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { OnsetArea, OnsetAreaStats, OnsetOverview, OnsetPointSeries, OnsetSeries, OnsetStatus } from "../../api/onset";
import { isPointSeries, ONSET_STATUSES, posLabel } from "../../api/onset";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { OnsetByEnsoTable, OnsetHistory, OnsetRainChart, OnsetSpreadChart } from "../../components/season/OnsetCharts";
import { Callout } from "../../components/ui/Callout";
import { ramp, renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { ONSET_HEX } from "../../lib/rainScales";
import { dekadText } from "../../api/seasonProgress";
import { CsvGroup, DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";

type Layer = "status" | "date" | "usual";
const LAYER = oneOf<Layer>(["status", "date", "usual"], "status");

const STATUS_NAME: Record<OnsetStatus, string> = {
  early: "Early (more than a dekad)",
  normal: "About on time (within a dekad)",
  late: "Late (more than a dekad)",
  late_waiting: "Not started yet, already late",
  failed: "No onset this season",
  pending: "Possible start, not yet confirmed",
  waiting: "Not started yet, not due",
  continuing: "Rains usually under way when the season starts",
};

const STATUS_SCALE: BinScale = {
  edges: ONSET_STATUSES.slice(1).map((_, k) => k + 0.5),
  colors: ONSET_STATUSES.map((s) => ONSET_HEX[s]),
  signed: false,
};

// Date layers: one bin per onset dekad (position −1 … S−1), then the
// not-started and the rains-under-way cells.
const NOT_STARTED = 98;
const CONTINUING = 99;
const DATE_RAMP = ["#ffffcc", "#a1dab4", "#41b6c4", "#2c7fb8", "#253494"];

function dateScale(S: number): BinScale {
  const colors = ramp(DATE_RAMP, S + 1);
  return {
    edges: [...Array.from({ length: S + 1 }, (_, k) => k - 0.5), 98.5],
    colors: [...colors, ONSET_HEX.waiting, ONSET_HEX.continuing],
    signed: false,
  };
}

function pct(v: number | null | undefined): string {
  return v == null ? "–" : `${v}%`;
}

function dekadsText(a: number): string {
  const n = Math.abs(a);
  return `${n % 1 ? n.toFixed(1) : n} dekad${n === 1 ? "" : "s"}`;
}

function lateShare(st: OnsetAreaStats): number {
  return (st.shares_pct.late ?? 0) + (st.shares_pct.late_waiting ?? 0) + (st.shares_pct.failed ?? 0);
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rain-stat">
      <div className="rain-stat-value">{value}</div>
      <div className="rain-stat-label">{label}</div>
    </div>
  );
}

/**
 * Season onset: when the rains started this Belg, Kiremt or Bega at every
 * location, against the usual date, from CHIRPS dekads with the FEWS NET
 * start-of-season rule; the share of each region where they have started,
 * one place's dekads, and the onset in every year by ENSO phase.
 */
export function Onset() {
  // All kept in the address, so a link (e.g. from an alerts-feed entry) opens this view.
  const [season, setSeason] = useUrlState("season", SEASON_OR_NULL); // null = the current one
  const [year, setYear] = useUrlState("year", YEAR_OR_NULL); // null = the latest
  const [layer, setLayer] = useUrlState("layer", LAYER);
  const [place, setPlace] = useUrlPlace();

  const ov = useFetch<OnsetOverview>("/api/rainfall/onset", { season: season ?? undefined, year: year == null ? undefined : String(year) });
  const p = ov.data;
  const ser = useFetch<OnsetSeries>(p ? "/api/rainfall/onset/series" : null, p
    ? { season: p.season, year: String(p.year), region: place.region, lat: place.lat?.toFixed(3), lon: place.lon?.toFixed(3) }
    : undefined);
  const sRaw = ser.data && p && ser.data.season === p.season && ser.data.year === p.year ? ser.data : null;
  const s = useMemo(() => named(sRaw, place.name), [sRaw, place.name]);
  const S = p ? p.n_dekads - 2 : 0;
  const complete = p ? p.reached >= p.n_dekads : false;

  const overlay: OverlayInfo | null = useMemo(() => {
    if (!p) return null;
    let vals = p.status;
    let scale = STATUS_SCALE;
    if (layer !== "status") {
      const src = layer === "date" ? p.onset : p.usual;
      vals = p.status.map((row, i) =>
        row.map((st, j) => {
          if (st == null) return null;
          if (ONSET_STATUSES[st] === "continuing") return CONTINUING;
          const v = src[i][j];
          return v == null ? (layer === "date" ? NOT_STARTED : null) : Math.floor(v);
        }),
      );
      scale = dateScale(S);
    }
    return { available: true, url: renderRaster(vals, p.lats, p.lons, p.bounds, scale, 10), bounds: p.bounds, unit: "" };
  }, [p, layer, S]);
  const grid: GridResponse | null = useMemo(() => (p ? { lats: p.lats, lons: p.lons, values: p.status, unit: "" } : null), [p]);
  const hover = useCallback(
    (v: number, i: number, j: number) => {
      if (!p) return null;
      const st = ONSET_STATUSES[v];
      const o = p.onset[i][j];
      const u = p.usual[i][j];
      const usual = u == null ? "" : ` (usually ${posLabel(p, u)})`;
      switch (st) {
        case "continuing":
          return "Rains usually already under way when the season starts";
        case "early":
        case "normal":
        case "late": {
          const a = o != null && u != null ? o - Math.floor(u) : 0;
          return `Started ${posLabel(p, o)}${a ? `, ${dekadsText(a)} ${a < 0 ? "early" : "late"}` : ""}${usual}`;
        }
        case "failed":
          return `No onset this season${usual}`;
        case "pending":
          return `Possible start in the latest dekads${usual}`;
        default:
          return `Not started yet${usual}`;
      }
    },
    [p],
  );

  const seasonShort = p ? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    () => [...(p?.regions ?? [])].sort((a, b) => (b.stats ? lateShare(b.stats) : -1) - (a.stats ? lateShare(a.stats) : -1)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });
  const legend = ONSET_STATUSES.filter((x) => !complete || !["pending", "waiting", "late_waiting"].includes(x));

  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>Season onset</h2>
          <p className="sub">
            When the rains started this season at every location, against the usual date, with the share of each region where they have
            started, false starts and dry dekads after the start, and how early or late the rains came in past El Niño, La Niña and neutral
            seasons. From CHIRPS 10-day rainfall, updated every dekad.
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
              name="onset-dekads"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label="Dekads"
              what="where the rains had started, dekad by dekad"
            />
            <DownloadCsv
              plain
              name="onset-years"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label="Years"
              what="the onset in every year since 1981"
            />
            <DownloadCsv plain name="onset-regions" params={{ season, year }} label="Regions" what="every region's onset" />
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
          <label htmlFor="onset-year">Year</label>
          <select id="onset-year" className="control-select" value={p?.year ?? ""} onChange={(ev) => setYear(Number(ev.target.value))} disabled={!p}>
            {[...(p?.years ?? [])].reverse().map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle" role="group" aria-label="Map shows">
            <button className={layer === "status" ? "active" : ""} aria-pressed={layer === "status"} onClick={() => setLayer("status")}>Early / late</button>
            <button className={layer === "date" ? "active" : ""} aria-pressed={layer === "date"} onClick={() => setLayer("date")}>Start date</button>
            <button className={layer === "usual" ? "active" : ""} aria-pressed={layer === "usual"} onClick={() => setLayer("usual")}>Usual start</button>
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <PlaceSearch onPick={(t) => setPlace({ lat: t.lat, lon: t.lon, name: t.name })} />
        </div>
      </div>

      {ov.error ? (
        <div className="card map-empty-card">
          <p>{ov.error.includes("404") ? "No dekadal rainfall for that season and year." : `Could not load the onset (${ov.error}).`}</p>
        </div>
      ) : !p ? (
        <p className="hint">Loading the season onset…</p>
      ) : (
        <>
          <div className="rain-summary">
            <div className="rain-summary-text">
              <b>{seasonShort} {p.year}</b>, data to {p.through} ({p.reached} of {p.n_dekads} dekads
              {prelimDekads > 0 && `, the last ${prelimDekads === 1 ? "one" : prelimDekads} preliminary`})
              {e ? (
                <>
                  : the rains {complete ? "started" : "have started"} over <b>{e.started_pct}%</b> of the area with a regular {seasonShort} onset
                  {e.half_label ? (
                    <>, reaching half of it by <b>{e.half_label}</b></>
                  ) : (
                    <>, under half of it{complete ? "" : " so far"}</>
                  )}
                  {e.usual_half_label && <> against {e.usual_half_label} usually</>}. Early over {pct(e.shares_pct.early)}, about on time over{" "}
                  {pct(e.shares_pct.normal)}, late over {pct(e.shares_pct.late)}
                  {!complete && <>; not started and already late over {pct(e.shares_pct.late_waiting)}</>}
                  {complete && !!e.shares_pct.failed && <>; no onset at all over {pct(e.shares_pct.failed)}</>}.
                  {e.continuing_pct != null && e.continuing_pct > 0 && (
                    <span className="hint">
                      {" "}Over {e.continuing_pct}% of Ethiopia&apos;s {seasonShort} rainy area the rains are usually already under way when the season
                      starts, so there is no onset to date there.
                    </span>
                  )}
                </>
              ) : (
                ": no area with a regular onset this season."
              )}
              {p.enso && p.enso !== "Neutral" && <> ENSO this season: <b>{p.enso}</b>.</>}
              {ov.loading && <span className="hint"> Updating…</span>}
            </div>
            {e && (
              <div className="rain-stats">
                <Tile value={`${e.started_pct}%`} label={`of the onset area where the rains ${complete ? "started" : "have started"}`} />
                <Tile
                  value={e.half_label ?? "not yet"}
                  label={`half the area started${e.half_anom ? ` (${dekadsText(e.half_anom)} ${e.half_anom < 0 ? "early" : "late"})` : e.half_anom === 0 ? " (on time)" : ""}; usually ${e.usual_half_label ?? "–"}`}
                />
                <Tile value={pct(e.shares_pct.early)} label="started early (over a dekad before the usual date)" />
                <Tile value={`${lateShare(e)}%`} label={complete ? "late or no onset" : "late, or not started and already late"} />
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
                {layer === "status" ? (
                  <div className="prob-legend onset-legend">
                    {legend.map((x) => (
                      <span key={x}><i style={{ background: ONSET_HEX[x] }} /> {STATUS_NAME[x]}</span>
                    ))}
                  </div>
                ) : (
                  <DateLegend p={p} S={S} showNotStarted={layer === "date"} />
                )}
              </div>
              <p className="hint" style={{ marginTop: 6 }}>
                Hover for the start date; click a location for its dekads. Onset: {p.rule.charAt(0).toLowerCase() + p.rule.slice(1)}, searched from{" "}
                {p.pre_dekad} to {p.search_last}; usual date: the {p.base} median. Blank: sea, outside the {seasonShort} rains (under{" "}
                {p.min_clim_mm} mm a season) or no regular onset (the rule met in under half of {p.base}).
              </p>
            </div>

            <div className="card season-detail">
              <div className="card-head">
                <h3>{s ? s.place.name : "Ethiopia"}: {s?.place.kind === "point" ? "rain by dekad" : "where the rains have started"}</h3>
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
              ) : isPointSeries(s) ? (
                <>
                  <p className="season-place-text">{pointText(s, seasonShort, complete)}</p>
                  <OnsetRainChart s={s} />
                  {s.place.has_onset && (
                    <>
                      <h4 className="onset-subhead">Start date in every {seasonShort} since {s.years[0]}</h4>
                      <OnsetHistory s={s} />
                      <OnsetByEnsoTable rows={s.by_enso} what="Start" />
                    </>
                  )}
                </>
              ) : (
                <>
                  <p className="season-place-text">{areaText(s.stats, s.place.name, seasonShort, complete)}</p>
                  {s.stats ? (
                    <>
                      <OnsetSpreadChart s={s} />
                      <h4 className="onset-subhead">Dekad the rains reached half the area, every {seasonShort} since {s.years[0]}</h4>
                      <OnsetHistory s={s} />
                      <OnsetByEnsoTable rows={s.by_enso} what="Half the area started" />
                    </>
                  ) : null}
                </>
              )}
            </div>
          </div>

          <div className="card-head" style={{ marginTop: 24 }}>
            <h3>All regions, {seasonShort} {p.year}</h3>
            <span className="hint">Latest first · shares of each region&apos;s onset area · click a region for its chart</span>
          </div>
          <div className="table-scroll">
            <table className="regions-table">
              <thead>
                <tr>
                  <th>Region</th>
                  <th className="num">Onset area</th>
                  <th className="num">Started</th>
                  <th>Half started by</th>
                  <th>Usually</th>
                  <th className="num">Early</th>
                  <th className="num">On time</th>
                  <th className="num">Late</th>
                  {!complete && <th className="num">Not started, late</th>}
                  {complete && <th className="num">No onset</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r: OnsetArea) => (
                  <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                    <td>
                      <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{r.name}</button>
                      {r.small && <span className="hint"> · small</span>}
                    </td>
                    {r.stats ? (
                      <>
                        <td className="num" title="% of the region's rainy-season area with a regular onset">{pct(r.stats.onset_area_pct)}</td>
                        <td className="num">{r.stats.started_pct}%</td>
                        <td>{r.stats.half_label ?? <span className="hint">not yet</span>}</td>
                        <td>{r.stats.usual_half_label ?? "–"}</td>
                        <td className="num">{pct(r.stats.shares_pct.early)}</td>
                        <td className="num">{pct(r.stats.shares_pct.normal)}</td>
                        <td className="num">{pct(r.stats.shares_pct.late)}</td>
                        <td className="num">{pct(complete ? r.stats.shares_pct.failed : r.stats.shares_pct.late_waiting)}</td>
                      </>
                    ) : (
                      <td colSpan={8} className="hint">No regular {seasonShort} onset</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Callout title="Reading the onset.">
            The onset here is a rainfall rule, not a planting date: local practice and soils decide when farmers plant, and one rule cannot
            fit both the highlands and the lowlands. Dekads are 10 days, so a start one dekad off the usual date is within normal spread. A
            start found in the latest dekads is provisional until the dekads after it are out, and the newest ones are CHIRPS{" "}
            <i>preliminary</i> estimates. See the <Link to="/dashboard/season">Season so far</Link> tab for the rainfall totals and the{" "}
            <Link to="/dashboard/enso-rainfall">ENSO &amp; Rainfall</Link> tab for ENSO&apos;s effect on the season&apos;s totals.
          </Callout>
          <p className="hint">
            Source: {p.source}. Final dekads to {dekadText(p.last_final_dekad)}
            {p.last_dekad !== p.last_final_dekad && `; preliminary dekads to ${dekadText(p.last_dekad)} from the Climate Hazards Center`}. Region figures
            count the cells with a regular onset; the &quot;half started by&quot; date is the first dekad by which the rains had started over half
            of them.
          </p>
        </>
      )}
    </div>
  );
}

function DateLegend({ p, S, showNotStarted }: { p: OnsetOverview; S: number; showNotStarted: boolean }) {
  const colors = ramp(DATE_RAMP, S + 1);
  return (
    <div className="binned-legend" aria-label="Color scale">
      <div className="binned-legend-title">{showNotStarted ? `Dekad the rains started, ${p.year}` : `Usual start dekad (${p.base} median)`}</div>
      <div className="binned-legend-row">
        {colors.map((c, k) => {
          const label = posLabel(p, k - 1);
          return (
            <div key={k} className="binned-legend-cell" title={k === 0 ? `${label} (before the season)` : label}>
              <span className="binned-legend-swatch" style={{ background: c }} />
              <span className="binned-legend-tick onset-date-tick">{k === 0 ? "before" : label.startsWith("1–") ? label.split(" ")[1] : ""}</span>
            </div>
          );
        })}
      </div>
      <div className="prob-legend onset-legend" style={{ marginTop: 6 }}>
        {showNotStarted && <span><i style={{ background: ONSET_HEX.waiting }} /> Not started</span>}
        <span><i style={{ background: ONSET_HEX.continuing }} /> {STATUS_NAME.continuing}</span>
      </div>
    </div>
  );
}

function pointText(s: OnsetPointSeries, seasonShort: string, complete: boolean): string {
  if (!s.place.rainy_season) return `${seasonShort} is not a rainy season here (under ${s.min_clim_mm} mm normally).`;
  if (s.place.continuing) return `Here the rains are usually already under way when ${seasonShort} starts (${s.pre_dekad} or earlier), so there is no onset to date.`;
  if (!s.place.has_onset) return `No regular ${seasonShort} onset here: the rule is met in under half of ${s.base}.`;
  const usual = s.usual_label ? ` The usual start is ${s.usual_label}.` : "";
  const dry = s.onset_pos != null
    ? ` ${s.dry.length} dry dekad${s.dry.length === 1 ? "" : "s"} (under ${s.dry_mm} mm) since the start${s.dry_normal != null ? `, against ${s.dry_normal} on average over the same stretch` : ""}.`
    : "";
  const fs = s.false_starts.length ? ` ${s.false_starts.length === 1 ? "One false start" : `${s.false_starts.length} false starts`} before it.` : "";
  if (s.onset_pos != null) {
    const a = s.anom;
    const when = a == null || Math.abs(a) <= s.tolerance_dekads ? "about on time" : `${dekadsText(a)} ${a < 0 ? "early" : "late"}`;
    return `The rains started ${s.onset_label}${s.onset_pos < 0 ? " (before the season)" : ""}, ${when}.${usual}${fs}${dry}`;
  }
  if (s.pending_pos != null) return `A possible start in ${posLabel(s, s.pending_pos)}, to be confirmed by the next dekads.${usual}${fs}`;
  return `${complete ? "No onset this season." : "The rains have not started yet."}${usual}${fs}`;
}

function areaText(st: OnsetAreaStats | null, name: string, seasonShort: string, complete: boolean): string {
  if (!st) return `No part of ${name} has a regular ${seasonShort} onset.`;
  const half = st.half_label
    ? `half of it by ${st.half_label}${st.usual_half_label ? ` (usually ${st.usual_half_label})` : ""}`
    : `under half of it${complete ? "" : " so far"}${st.usual_half_label ? ` (usually half by ${st.usual_half_label})` : ""}`;
  return `The rains ${complete ? "started" : "have started"} over ${st.started_pct}% of ${name}'s onset area (${pct(st.onset_area_pct)} of its ${seasonShort} rainy area), ${half}.`;
}
