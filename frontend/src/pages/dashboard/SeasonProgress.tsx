import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { EndOutlook, ProgressArea, ProgressSeries, ProgressStats, SeasonEndReliability, SeasonProgress as Progress } from "../../api/seasonProgress";
import { dekadText, stageAt } from "../../api/seasonProgress";
import { EndReliabilityCard } from "../../components/season/EndReliabilityCard";
import { verdict } from "../../lib/reliability";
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
import { CsvGroup, DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";
import { months, regionName, useLang, useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { season as msgs } from "../../i18n/tabs/season";
import { StatTile } from "../../components/ui/StatTile";
import { Verdict } from "../../components/ui/Verdict";
import { PlaceSelect, SeasonTabLayout, SeasonYearFields } from "../../components/season/SeasonTabLayout";
import { tabLink } from "../../lib/tabMemory";

type Layer = "pct" | "tercile" | "end";
const LAYER = oneOf<Layer>(["pct", "tercile", "end"], "pct");
const TERCILE_SCALE: BinScale = { edges: [-0.5, 0.5], colors: [DRY_HEX, OUTLOOK_NEAR_HEX, WET_HEX], signed: true };
const TERCILE_HEX: Record<string, string> = { "-1": DRY_HEX, "0": OUTLOOK_NEAR_HEX, "1": WET_HEX };

type M = ReturnType<typeof useMsgs<typeof msgs.en>>;

/** "the 2nd-driest start in 46 years" near either end; otherwise nothing. */
function rankText(m: M, st: ProgressStats): string | null {
  const wet = st.of - st.rank_driest + 1;
  if (st.rank_driest <= 5) return m.rank(false, st.rank_driest, st.of, st.complete);
  if (wet <= 5) return m.rank(true, wet, st.of, st.complete);
  return null;
}

const CATS = ["below", "near", "above"] as const;
const CAT_KEY: Record<string, string> = { "-1": "below", "0": "near", "1": "above" };

/** The categories with the top chance (more than one on a tie), and that chance. */
function topOf(e: EndOutlook): { cats: (typeof CATS)[number][]; v: number } {
  const v = Math.max(...CATS.map((k) => e.probs[k]));
  return { cats: CATS.filter((k) => Math.round(e.probs[k]) === Math.round(v)), v };
}

/** "96% chance of ending above normal" for the most likely category; on a
 *  tie for the top, "40% chance each of ending near or above normal". */
function oddsText(m: M, e: EndOutlook): string {
  const t = topOf(e);
  return m.odds([...t.cats], t.v);
}

/** "In past seasons after 7–8 of 9 dekads, its chances of 40% or more … came true 92% of the time: about right." */
function honestText(m: M, r: SeasonEndReliability | null, reached: number): string | null {
  const st = r ? stageAt(r, reached) : null;
  const f = st?.favoured;
  if (!r || !st || !f || f.mean_pct == null || f.observed_pct == null) return null;
  const v = verdict(f);
  if (v === "few") return null;
  return m.endHonest(m.relAfter(st.from_dekad, st.to_dekad, r.n_dekads), r.likely_min_pct, f.mean_pct, f.observed_pct, m.relVerdict[v]);
}

function skillText(m: M, rpss: number | null): string {
  if (rpss == null) return "";
  if (rpss < 0.05) return m.noSkill;
  return m.skill(signed(rpss, 2));
}

/** The end-of-season odds for one place: bar, likely range and skill. */
function EndBox({ e, n, nSame, enso, seasonShort, honest }: { e: EndOutlook; n: number; nSame: number; enso: string | null; seasonShort: string; honest: string | null }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  return (
    <div className="season-outcomes">
      <p>{m.endHow(e.median_pct, e.p10_pct, e.p90_pct, oddsText(m, e))}</p>
      <TercileBar t={e.probs} />
      <p className="hint">{m.endScenarios(n, seasonShort, nSame, enso ? c.enso(enso) : null, skillText(m, e.rpss))}</p>
      {honest && <p className="hint">{honest}</p>}
    </div>
  );
}


function EndCell({ o }: { o: EndOutlook }) {
  const m = useMsgs(msgs);
  const { cats, v } = topOf(o);
  const k = cats.length === 1 ? cats[0] : null; // no single colour on a tie
  const hex = k === "below" ? DRY_HEX : k === "above" ? WET_HEX : k === "near" ? OUTLOOK_NEAR_HEX : null;
  return (
    <>
      {hex && <i className="season-cat-dot" style={{ background: hex }} />} {m.endCell([...cats], v)}
      {o.rpss != null && o.rpss < 0.05 && <span className="hint">{m.endCellNoSkill}</span>}
    </>
  );
}

function CatCell({ c }: { c: number | null | undefined }) {
  const cm = useMsgs(common);
  if (c == null) return <span className="hint">–</span>;
  return (
    <>
      <i className="season-cat-dot" style={{ background: TERCILE_HEX[String(c)] }} /> {cm.tercile[String(c)]}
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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();

  const ov = useFetch<Progress>("/api/rainfall/season-progress", { season: season ?? undefined, year: year == null ? undefined : String(year) });
  const p = ov.data;
  // How honest the end-of-season chances were in past seasons (only while one is under way).
  const relF = useFetch<SeasonEndReliability>(p?.end ? "/api/rainfall/season-end/reliability" : null, p?.end ? { season: p.season } : undefined);
  const rel = relF.data && p && relF.data.season === p.season ? relF.data : null;
  const honest = p ? honestText(m, rel, p.reached) : null;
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
      const end = lk == null ? m.hoverNone : lk < 0 ? m.hoverBelow(-lk) : lk > 0 ? m.hoverAbove(lk) : m.hoverNear;
      return m.hoverEnd(end, med != null ? signed(med, 0) : null, so != null ? signed(so, 0) : null);
    },
    [p, m],
  );
  // Hover shows the % vs normal on either layer.
  const grid: GridResponse | null = useMemo(() => (p ? { lats: p.lats, lons: p.lons, values: p.anom_pct, unit: m.gridUnit } : null), [p, m.gridUnit]);

  const seasonShort = p ? c.seasonShort[p.season] ?? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const e = p?.ethiopia.stats ?? null;
  const endE = p?.end?.areas[0] ?? null;
  const endOf = (r: ProgressArea) => (p?.end ? p.end.areas[1 + p.regions.indexOf(r)] ?? null : null);
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    () => [...(p?.regions ?? [])].sort((a, b) => (a.stats?.anom_pct ?? 1e9) - (b.stats?.anom_pct ?? 1e9)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });

  // The verdict speaks for the chosen region, or for Ethiopia (a clicked point has the place card).
  const vArea = p && place.region ? p.regions.find((r) => r.pcode === place.region) ?? null : null;
  const vStats = vArea ? vArea.stats : e;
  const vName = vArea ? regionName(vArea.name, lang) : c.ethiopia;
  const vTone = vStats?.category === -1 ? "dry" : vStats?.category === 1 ? "wet" : "neutral";
  const vCat = vStats?.category == null ? null : c.tercile[String(vStats.category)];

  const summaryText = p && (
    <>
      {m.summary({
        season: seasonShort,
        year: p.year,
        period: m.period(p.dekads[0], p.through),
        reached: p.reached,
        nDekads: p.n_dekads,
        prelim: prelimDekads,
        e: e
          ? {
              complete: e.complete,
              mm: e.mm,
              pct: e.pct_of_normal,
              normal: e.normal_mm,
              tercile: c.tercile[String(e.category)],
              rank: rankText(m, e),
              projected: e.projected_pct_of_normal ?? null,
              remaining: e.remaining_normal_mm ?? null,
            }
          : null,
        end: endE ? { median: endE.median_pct, p10: endE.p10_pct, p90: endE.p90_pct, odds: oddsText(m, endE) } : null,
        enso: p.enso && p.enso !== "Neutral" ? c.enso(p.enso) : null,
      })}
      {ov.loading && <span className="hint"> {c.updating}</span>}
    </>
  );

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
              name="season-so-far"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label={m.csvDekads}
              what={m.csvDekadsWhat}
            />
            <DownloadCsv plain name="season-regions" params={{ season, year }} label={m.csvRegions} what={m.csvRegionsWhat} />
          </CsvGroup>
        </>
      }
      howTo={
        <>
          <p>{m.intro}</p>
          <Callout title={m.readingTitle}>
            {m.reading(<Link to={tabLink("drought")}>{m.droughtLink}</Link>, <Link to="/dashboard/enso-outlook">{m.ensoLink}</Link>)}
          </Callout>
        </>
      }
      problemsTab="Season so far"
      verdict={
        ov.error ? null : !p ? (
          <Verdict loading />
        ) : (
          <Verdict tone={vTone} kicker={vStats?.category == null ? undefined : c.catName[CAT_KEY[String(vStats.category)]]} detail={<p>{summaryText}</p>}>
            {vStats
              ? vStats.complete
                ? m.verdictDone(seasonShort, p.year, vName, vStats.pct_of_normal, vCat)
                : m.verdictSoFar(seasonShort, p.year, months(p.through, lang), vName, vStats.pct_of_normal, vCat)
              : `${vName}: ${m.notRainyArea(seasonShort)}.`}
          </Verdict>
        )
      }
      controlsSummary={p ? `${c.seasonLabel[p.season] ?? p.season} ${p.year} · ${s ? regionName(s.place.name, lang) : vName}` : undefined}
      controls={
        <>
          <SeasonYearFields
            idPrefix="season"
            current={p?.season}
            year={p?.year}
            years={p?.years ?? []}
            onSeason={(k) => { setSeason(k); setYear(null); }}
            onYear={setYear}
          />
          <div className="control-field sst-control-narrow">
            <label>{c.mapShows}</label>
            <div className="scope-toggle" role="group" aria-label={c.mapShows}>
              <button className={layer === "pct" ? "active" : ""} aria-pressed={layer === "pct"} onClick={() => setLayer("pct")}>{m.layerPct}</button>
              <button className={layer === "tercile" ? "active" : ""} aria-pressed={layer === "tercile"} onClick={() => setLayer("tercile")}>{m.layerTercile}</button>
              {p?.end && <button className={layer === "end" ? "active" : ""} aria-pressed={layer === "end"} onClick={() => setLayer("end")}>{m.layerEnd}</button>}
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
            <StatTile value={`${e.pct_of_normal}%`} label={m.tileOfNormal(e.complete, e.mm, e.normal_mm)} swatch={e.category == null ? undefined : TERCILE_HEX[String(e.category)]} />
            <StatTile value={m.tileRankValue(e.rank_driest, e.of)} label={m.tileRank(e.complete)} />
            {e.complete ? (
              <StatTile value={`${e.season_normal_mm} mm`} label={m.tileSeasonNormal} />
            ) : (
              <>
                {endE ? (
                  <StatTile value={`${endE.median_pct}%`} label={m.tileLikelyEnd(endE.p10_pct, endE.p90_pct, oddsText(m, endE))} />
                ) : (
                  <StatTile value={`${e.projected_pct_of_normal}%`} label={m.tileIfNormal} />
                )}
                <StatTile
                  value={e.needed_for_normal_mm ? `${e.needed_for_normal_mm} mm` : m.tileReached}
                  label={e.needed_for_normal_mm ? m.tileNeeded(e.needed_for_normal_pct ?? null) : m.tileSeasonNormal}
                />
              </>
            )}
          </>
        )
      }
      sections={
        !p
          ? []
          : [
              {
                id: "season-map",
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
                        signedValues
                        hoverFormat={endLayer ? endHover : undefined}
                        onMapClick={(lat, lon) => setPlace({ lat, lon })}
                        marker={place.lat != null && place.lon != null ? [place.lat, place.lon] : null}
                        emptyReason={m.noMap}
                      />
                      <div className="leaflet-map-card map-legend-gap">
                        {endLayer ? (
                          <>
                            <LikelyLegend />
                            <p className="hint legend-note">{m.endLegendNote(p.end!.enso ? c.enso(p.end!.enso) : null, p.end!.skill_area_pct)}</p>
                          </>
                        ) : layer === "pct" ? (
                          <BinnedLegend scale={RAIN_PCT_SCALE} title={m.pctLegend(p.base)} format={(v) => `${signed(v, 0)}%`} />
                        ) : (
                          <TercileLegend />
                        )}
                      </div>
                      <p className="hint map-note">{m.mapHint(seasonShort, p.min_clim_mm, p.min_to_date_mm)}</p>
                    </div>

                    <div className="card season-detail">
                      <div className="card-head">
                        <h3>{m.detailTitle(s ? regionName(s.place.name, lang) : c.ethiopia)}</h3>
                        <PlaceSelect regions={p.regions} place={place} onPick={pick} />
                      </div>
                      {ser.error ? (
                        <p className="hint">{ser.error.includes("404") ? m.noRainThere : ser.error}</p>
                      ) : !s ? (
                        <p className="hint">{c.loading}</p>
                      ) : (
                        <>
                          {s.place.kind === "point" && !s.place.rainy_season && (
                            <p className="hint">{m.notRainy(seasonShort, p.min_clim_mm)}</p>
                          )}
                          {s.stats && (
                            <p className="season-place-text">
                              {m.placeText(s.stats.mm, s.stats.complete, s.stats.pct_of_normal, c.tercile[String(s.stats.category)], s.stats.rank_driest, s.stats.of)}
                              {!s.stats.complete && !!s.stats.needed_for_normal_mm &&
                                m.placeNeeds(s.stats.needed_for_normal_mm, s.stats.needed_for_normal_pct ?? null, s.stats.remaining_normal_mm ?? null)}
                            </p>
                          )}
                          <SeasonProgressChart s={s} />
                          {s.end && <EndBox e={s.end} n={s.end.n_past} nSame={s.end.n_same_phase} enso={s.end.enso} seasonShort={seasonShort} honest={honest} />}
                          {s.outcomes && <SeasonOutcomes o={s.outcomes} seasonShort={seasonShort} through={s.through} />}
                          {s.stats?.complete && <p className="hint">{m.seasonOver}</p>}
                        </>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                id: "season-regions",
                nav: c.navRegions,
                title: m.allRegions(seasonShort, p.year),
                hint: m.driestFirst,
                body: (
                  <div className="table-scroll" tabIndex={0} role="region" aria-label={c.tableOf(m.allRegions(seasonShort, p.year))}>
                    <table className="regions-table sticky-first">
                      <thead>
                        <tr>
                          <th>{c.region}</th>
                          <th className="num">{m.thSoFar}</th>
                          <th className="num">{m.thNormal}</th>
                          <th className="num">{m.thPct}</th>
                          <th>{m.thTercile}</th>
                          <th className="num">{m.thRank}</th>
                          {!e?.complete && <th className="num">{m.thLikely}</th>}
                          {!e?.complete && <th>{m.thEnd}</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r: ProgressArea) => (
                          <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                            <td>
                              <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{regionName(r.name, lang)}</button>
                              {r.small && <span className="hint"> · {c.small}</span>}
                              {r.minor && r.stats && <span className="hint"> · {c.minorSeason}</span>}
                            </td>
                            {r.stats ? (
                              <>
                                <td className="num">{r.stats.mm} mm</td>
                                <td className="num">{r.stats.normal_mm} mm</td>
                                <td className="num">{r.stats.pct_of_normal}%</td>
                                <td><CatCell c={r.stats.category} /></td>
                                <td className="num">{m.tileRankValue(r.stats.rank_driest, r.stats.of)}</td>
                                {!e?.complete && <td className="num">{endOf(r)?.median_pct ?? r.stats.projected_pct_of_normal ?? "–"}%</td>}
                                {!e?.complete && <td>{endOf(r) ? <EndCell o={endOf(r)!} /> : <span className="hint">–</span>}</td>}
                              </>
                            ) : (
                              <td colSpan={e?.complete ? 5 : 7} className="hint">{m.notRainyArea(seasonShort)}</td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ),
              },
              ...(p.end
                ? [
                    {
                      id: "season-ending",
                      nav: m.navEnding,
                      body: rel ? (
                        <EndReliabilityCard r={rel} reached={p.reached} seasonShort={seasonShort} />
                      ) : relF.error ? (
                        <p className="hint">{m.relFailed(relF.error)}</p>
                      ) : (
                        <p className="hint">{m.relLoading}</p>
                      ),
                    },
                  ]
                : []),
            ]
      }
      source={
        p &&
        m.source(
          p.source,
          dekadText(p.last_final_dekad),
          p.live_from ? dekadText(p.live_from) : null,
          p.last_dekad !== p.last_final_dekad ? dekadText(p.last_dekad) : null,
          seasonShort,
        )
      }
    />
  );
}
