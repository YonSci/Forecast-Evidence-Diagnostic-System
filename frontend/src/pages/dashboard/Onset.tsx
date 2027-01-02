import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { OnsetArea, OnsetAreaStats, OnsetOverview, OnsetPointSeries, OnsetSeries } from "../../api/onset";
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
import { months, regionName, useLang, useMsgs } from "../../i18n";
import type { Lang } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { onset as msgs } from "../../i18n/tabs/onset";
import { StatTile } from "../../components/ui/StatTile";
import { Verdict } from "../../components/ui/Verdict";
import { PlaceSelect, SeasonTabLayout, SeasonYearFields } from "../../components/season/SeasonTabLayout";
import { tabLink } from "../../lib/tabMemory";

type M = ReturnType<typeof useMsgs<typeof msgs.en>>;

type Layer = "status" | "date" | "usual";
const LAYER = oneOf<Layer>(["status", "date", "usual"], "status");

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

function lateShare(st: OnsetAreaStats): number {
  return (st.shares_pct.late ?? 0) + (st.shares_pct.late_waiting ?? 0) + (st.shares_pct.failed ?? 0);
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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
  const L = (t: string | null) => (t == null ? null : months(t, lang));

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
      const usual = u == null ? "" : m.usualParen(months(posLabel(p, u), lang));
      switch (st) {
        case "continuing":
          return m.hoverContinuing;
        case "early":
        case "normal":
        case "late": {
          const a = o != null && u != null ? o - Math.floor(u) : 0;
          return m.hoverStarted(months(posLabel(p, o), lang), a, usual);
        }
        case "failed":
          return m.hoverFailed(usual);
        case "pending":
          return m.hoverPending(usual);
        default:
          return m.hoverWaiting(usual);
      }
    },
    [p, m, lang],
  );

  const seasonShort = p ? c.seasonShort[p.season] ?? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    () => [...(p?.regions ?? [])].sort((a, b) => (b.stats ? lateShare(b.stats) : -1) - (a.stats ? lateShare(a.stats) : -1)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });
  const legend = ONSET_STATUSES.filter((x) => !complete || !["pending", "waiting", "late_waiting"].includes(x));

  // The verdict speaks for the chosen region, or for Ethiopia (a clicked point has the place card).
  const vArea = p && place.region ? p.regions.find((r) => r.pcode === place.region) ?? null : null;
  const vStats = vArea ? vArea.stats : e;
  const vName = vArea ? regionName(vArea.name, lang) : c.ethiopia;
  const vAnom = vStats?.half_label ? vStats.half_anom : null;

  return (
    <SeasonTabLayout
      title={m.title}
      summary={m.lead}
      actions={
        <>
          <ShareLink />
          <Link to={`/bulletin${place.region ? `?region=${place.region}` : ""}`} className="btn" target="_blank" rel="noopener">
            {m.bulletin}
          </Link>
          <CsvGroup>
            <DownloadCsv
              plain
              name="onset-dekads"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label={m.csvDekads}
              what={m.csvDekadsWhat}
            />
            <DownloadCsv
              plain
              name="onset-years"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label={m.csvYears}
              what={m.csvYearsWhat}
            />
            <DownloadCsv plain name="onset-regions" params={{ season, year }} label={m.csvRegions} what={m.csvRegionsWhat} />
          </CsvGroup>
        </>
      }
      howTo={
        <>
          <p>{m.intro}</p>
          <Callout title={m.readingTitle}>
            {m.reading(<Link to={tabLink("season")}>{m.seasonLink}</Link>, <Link to="/dashboard/enso-rainfall">{m.ensoLink}</Link>)}
          </Callout>
        </>
      }
      verdict={
        ov.error ? null : !p ? (
          <Verdict loading />
        ) : (
          <Verdict
            tone={vAnom != null && vAnom > 0 ? "dry" : "neutral"}
            kicker={!vStats ? undefined : !vStats.half_label ? m.kNotYet : vAnom == null || vAnom === 0 ? m.kOnTime : vAnom < 0 ? m.kEarly : m.kLate}
            detail={
              <p>
                {m.summary({
                  season: seasonShort,
                  year: p.year,
                  through: months(p.through, lang),
                  reached: p.reached,
                  nDekads: p.n_dekads,
                  prelim: prelimDekads,
                  complete,
                  e: e
                    ? {
                        started: e.started_pct,
                        half: L(e.half_label),
                        usualHalf: L(e.usual_half_label),
                        early: pct(e.shares_pct.early),
                        normal: pct(e.shares_pct.normal),
                        late: pct(e.shares_pct.late),
                        lateWaiting: pct(e.shares_pct.late_waiting),
                        failed: pct(e.shares_pct.failed),
                        anyFailed: !!e.shares_pct.failed,
                        continuing: e.continuing_pct,
                      }
                    : null,
                  enso: p.enso && p.enso !== "Neutral" ? c.enso(p.enso) : null,
                })}
                {ov.loading && <span className="hint"> {c.updating}</span>}
              </p>
            }
          >
            {vStats
              ? m.verdict(seasonShort, p.year, vName, vStats.started_pct, complete, L(vStats.half_label), L(vStats.usual_half_label), vAnom)
              : `${vName}: ${m.noRegular(seasonShort)}.`}
          </Verdict>
        )
      }
      controlsSummary={p ? `${c.seasonLabel[p.season] ?? p.season} ${p.year} · ${s ? regionName(s.place.name, lang) : vName}` : undefined}
      controls={
        <>
          <SeasonYearFields
            idPrefix="onset"
            current={p?.season}
            year={p?.year}
            years={p?.years ?? []}
            onSeason={(k) => { setSeason(k); setYear(null); }}
            onYear={setYear}
          />
          <div className="control-field sst-control-narrow">
            <label>{c.mapShows}</label>
            <div className="scope-toggle" role="group" aria-label={c.mapShows}>
              <button className={layer === "status" ? "active" : ""} aria-pressed={layer === "status"} onClick={() => setLayer("status")}>{m.layerStatus}</button>
              <button className={layer === "date" ? "active" : ""} aria-pressed={layer === "date"} onClick={() => setLayer("date")}>{m.layerDate}</button>
              <button className={layer === "usual" ? "active" : ""} aria-pressed={layer === "usual"} onClick={() => setLayer("usual")}>{m.layerUsual}</button>
            </div>
          </div>
          <div className="control-field sst-control-narrow">
            <PlaceSearch onPick={(t) => setPlace({ lat: t.lat, lon: t.lon, name: t.name })} />
          </div>
        </>
      }
      status={
        ov.error ? (
          <div className="card map-empty-card">
            <p>{ov.error.includes("404") ? m.noData : m.loadFailed(ov.error)}</p>
          </div>
        ) : !p ? (
          <p className="hint">{m.loadingPage}</p>
        ) : undefined
      }
      tilesNote={vArea ? c.tilesEthiopia : undefined}
      tiles={
        e && (
          <>
            <StatTile value={`${e.started_pct}%`} label={m.tileStarted(complete)} />
            <StatTile value={L(e.half_label) ?? m.notYet} label={m.tileHalf(e.half_anom, L(e.usual_half_label))} />
            <StatTile value={pct(e.shares_pct.early)} label={m.tileEarly} />
            <StatTile value={`${lateShare(e)}%`} label={m.tileLate(complete)} />
          </>
        )
      }
      sections={
        !p
          ? []
          : [
              {
                id: "onset-map",
                nav: c.navMapPlace,
                title: c.mapAndPlace,
                body: (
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
                        emptyReason={m.noMap}
                      />
                      <div className="leaflet-map-card map-legend-gap">
                        {layer === "status" ? (
                          <div className="prob-legend onset-legend">
                            {legend.map((x) => (
                              <span key={x}><i style={{ background: ONSET_HEX[x] }} /> {m.status[x]}</span>
                            ))}
                          </div>
                        ) : (
                          <DateLegend p={p} S={S} showNotStarted={layer === "date"} />
                        )}
                      </div>
                      <p className="hint map-note">
                        {m.mapHint(m.rule(p.rule, p.onset_mm, p.follow_mm), months(p.pre_dekad, lang), months(p.search_last, lang), p.base, seasonShort, p.min_clim_mm)}
                      </p>
                    </div>

                    <div className="card season-detail">
                      <div className="card-head">
                        <h3>{m.detailTitle(s ? regionName(s.place.name, lang) : c.ethiopia, s?.place.kind === "point")}</h3>
                        <PlaceSelect regions={p.regions} place={place} onPick={pick} />
                      </div>
                      {ser.error ? (
                        <p className="hint">{ser.error.includes("404") ? m.noRainThere : ser.error}</p>
                      ) : !s ? (
                        <p className="hint">{c.loading}</p>
                      ) : isPointSeries(s) ? (
                        <>
                          <p className="season-place-text">{pointText(m, lang, s, seasonShort, complete)}</p>
                          <OnsetRainChart s={s} />
                          {s.place.has_onset && (
                            <>
                              <h4 className="onset-subhead">{m.pointHistory(seasonShort, s.years[0])}</h4>
                              <OnsetHistory s={s} />
                              <OnsetByEnsoTable rows={s.by_enso} what={m.byEnsoStart} />
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="season-place-text">{areaText(m, lang, s.stats, regionName(s.place.name, lang), seasonShort, complete)}</p>
                          {s.stats ? (
                            <>
                              <OnsetSpreadChart s={s} />
                              <h4 className="onset-subhead">{m.areaHistory(seasonShort, s.years[0])}</h4>
                              <OnsetHistory s={s} />
                              <OnsetByEnsoTable rows={s.by_enso} what={m.byEnsoHalf} />
                            </>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                id: "onset-regions",
                nav: c.navRegions,
                title: m.allRegions(seasonShort, p.year),
                hint: m.regionsHint,
                body: (
                  <div className="table-scroll" tabIndex={0} role="region" aria-label={c.tableOf(m.allRegions(seasonShort, p.year))}>
                    <table className="regions-table sticky-first">
                      <thead>
                        <tr>
                          <th>{c.region}</th>
                          <th className="num">{m.thOnsetArea}</th>
                          <th className="num">{m.thStarted}</th>
                          <th>{m.thHalfBy}</th>
                          <th>{m.thUsually}</th>
                          <th className="num">{m.thEarly}</th>
                          <th className="num">{m.thOnTime}</th>
                          <th className="num">{m.thLate}</th>
                          {!complete && <th className="num">{m.thNotStartedLate}</th>}
                          {complete && <th className="num">{m.thNoOnset}</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r: OnsetArea) => (
                          <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                            <td>
                              <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{regionName(r.name, lang)}</button>
                              {r.small && <span className="hint"> · {c.small}</span>}
                            </td>
                            {r.stats ? (
                              <>
                                <td className="num" title={m.onsetAreaTitle}>{pct(r.stats.onset_area_pct)}</td>
                                <td className="num">{r.stats.started_pct}%</td>
                                <td>{L(r.stats.half_label) ?? <span className="hint">{m.notYet}</span>}</td>
                                <td>{L(r.stats.usual_half_label) ?? "–"}</td>
                                <td className="num">{pct(r.stats.shares_pct.early)}</td>
                                <td className="num">{pct(r.stats.shares_pct.normal)}</td>
                                <td className="num">{pct(r.stats.shares_pct.late)}</td>
                                <td className="num">{pct(complete ? r.stats.shares_pct.failed : r.stats.shares_pct.late_waiting)}</td>
                              </>
                            ) : (
                              <td colSpan={8} className="hint">{m.noRegular(seasonShort)}</td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ),
              },
            ]
      }
      source={
        p &&
        m.source(
          p.source,
          months(dekadText(p.last_final_dekad), lang),
          p.last_dekad !== p.last_final_dekad ? months(dekadText(p.last_dekad), lang) : null,
        )
      }
    />
  );
}

function DateLegend({ p, S, showNotStarted }: { p: OnsetOverview; S: number; showNotStarted: boolean }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
  const colors = ramp(DATE_RAMP, S + 1);
  return (
    <div className="binned-legend" aria-label={c.colorScale}>
      <div className="binned-legend-title">{showNotStarted ? m.legDateTitle(p.year) : m.legUsualTitle(p.base)}</div>
      <div className="binned-legend-row">
        {colors.map((col, k) => {
          const raw = posLabel(p, k - 1);
          const label = months(raw, lang);
          return (
            <div key={k} className="binned-legend-cell" title={k === 0 ? `${label}${m.beforeSeason}` : label}>
              <span className="binned-legend-swatch" style={{ background: col }} />
              <span className="binned-legend-tick onset-date-tick">{k === 0 ? m.before : raw.startsWith("1–") ? months(raw.split(" ")[1], lang) : ""}</span>
            </div>
          );
        })}
      </div>
      <div className="prob-legend onset-legend legend-note">
        {showNotStarted && <span><i style={{ background: ONSET_HEX.waiting }} /> {m.notStarted}</span>}
        <span><i style={{ background: ONSET_HEX.continuing }} /> {m.status.continuing}</span>
      </div>
    </div>
  );
}

function pointText(m: M, lang: Lang, s: OnsetPointSeries, seasonShort: string, complete: boolean): string {
  const L = (t: string | null) => (t == null ? null : months(t, lang));
  return m.pointText({
    season: seasonShort,
    rainy: s.place.rainy_season,
    minClim: s.min_clim_mm,
    continuing: s.place.continuing,
    preDekad: months(s.pre_dekad, lang),
    hasOnset: s.place.has_onset,
    base: s.base,
    usual: L(s.usual_label),
    started: s.onset_pos != null,
    onset: L(s.onset_label),
    before: s.onset_pos != null && s.onset_pos < 0,
    anom: s.anom,
    tolerance: s.tolerance_dekads,
    dry: s.dry.length,
    dryMm: s.dry_mm,
    dryNormal: s.dry_normal,
    falseStarts: s.false_starts.length,
    pending: s.pending_pos != null ? months(posLabel(s, s.pending_pos), lang) : null,
    complete,
  });
}

function areaText(m: M, lang: Lang, st: OnsetAreaStats | null, name: string, seasonShort: string, complete: boolean): string {
  const L = (t: string | null) => (t == null ? null : months(t, lang));
  return m.areaText({
    name,
    season: seasonShort,
    complete,
    st: st ? { started: st.started_pct, area: pct(st.onset_area_pct), half: L(st.half_label), usualHalf: L(st.usual_half_label) } : null,
  });
}
