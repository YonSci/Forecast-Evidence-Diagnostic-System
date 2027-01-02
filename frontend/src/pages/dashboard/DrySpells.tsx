import { useCallback, useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { named } from "../../lib/towns";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_OR_NULL, YEAR_OR_NULL } from "../../hooks/useSeasonParams";
import { oneOf, useUrlPlace, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { SpellArea, SpellAreaSeries, SpellAreaStats, SpellOverview, SpellPointSeries, SpellSeries } from "../../api/drySpells";
import { isSpellPoint } from "../../api/drySpells";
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
import { months, regionName, useLang, useMsgs, type Lang } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { spells as msgs } from "../../i18n/tabs/spells";
import { StatTile } from "../../components/ui/StatTile";
import { Verdict } from "../../components/ui/Verdict";
import { PlaceSelect, SeasonTabLayout, SeasonYearFields } from "../../components/season/SeasonTabLayout";
import { tabLink } from "../../lib/tabMemory";

type Layer = "longest" | "now" | "rarity";
const LAYER = oneOf<Layer>(["longest", "now", "rarity"], "longest");

type M = ReturnType<typeof useMsgs<typeof msgs.en>>;

const CLASSES: { code: number; color: string; label: (m: M, now: boolean) => string }[] = [
  { code: -1, color: SPELL_HEX.not_started, label: (m) => m.clsNotStarted },
  { code: 0, color: SPELL_HEX.none, label: (m, now) => (now ? m.clsNowNotDry : m.clsNoDry) },
  { code: 1, color: SPELL_HEX.one, label: (m) => m.clsOne },
  { code: 2, color: SPELL_HEX.two, label: (m) => m.clsTwo },
  { code: 3, color: SPELL_HEX.three, label: (m) => m.clsThree },
];
const RARITY: { key: string; color: string; label: (m: M) => string }[] = [
  { key: "not_started", color: SPELL_HEX.not_started, label: (m) => m.clsNotStarted },
  { key: "none", color: SPELL_HEX.none, label: (m) => m.clsNoDry },
  { key: "rare", color: RARITY_SCALE.colors[2], label: (m) => m.rarRare },
  { key: "unusual", color: RARITY_SCALE.colors[3], label: (m) => m.rarUnusual },
  { key: "common", color: RARITY_SCALE.colors[4], label: (m) => m.rarCommon },
];

function pct(v: number | null | undefined): string {
  return v == null ? "–" : `${v}%`;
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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();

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
      if (lg < 0) return m.hoverNotStarted;
      const now = p.now[i][j] ?? 0;
      const r = p.rarity[i][j];
      const parts = [m.hoverLongest(m.runMore(lg))];
      if (!complete) parts.push(now > 0 ? m.hoverNow(m.runMore(now)) : m.hoverLatestNotDry);
      if (r != null) parts.push(m.hoverRarity(r, p.base));
      return parts.join(" · ");
    },
    [p, complete, m],
  );

  const seasonShort = p ? c.seasonShort[p.season] ?? RAIN_SEASONS.find((x) => x.key === p.season)!.short : "";
  const through = p ? months(p.through, lang) : "";
  const e = p?.ethiopia.stats ?? null;
  const prelimDekads = p && p.prelim_from != null ? p.reached - p.prelim_from : 0;
  const rows = useMemo(
    // Small regions (one or two cells, so all-or-nothing shares) after the rest.
    () => [...(p?.regions ?? [])].sort((a, b) => Number(!!a.small) - Number(!!b.small) || (b.stats?.spell_pct ?? -1) - (a.stats?.spell_pct ?? -1)),
    [p],
  );
  const pick = (code: string) => setPlace(code === "ET" ? {} : { region: code });

  // The verdict speaks for the chosen region, or for Ethiopia (a clicked point has the place card).
  const vArea = p && place.region ? p.regions.find((r) => r.pcode === place.region) ?? null : null;
  const vStats = vArea ? vArea.stats : e;
  const vName = vArea ? regionName(vArea.name, lang) : c.ethiopia;
  const vSpell = vStats?.spell_pct ?? null;
  const vNormal = vStats?.normal_spell_pct ?? null;
  const vMore = vSpell != null && vNormal != null ? Math.sign(vSpell - vNormal) : null;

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
              name="dry-spells-dekads"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label={m.csvDekads}
              what={m.csvDekadsWhat}
            />
            <DownloadCsv
              plain
              name="dry-spells-years"
              params={{ season, year, region: place.region, lat: place.lat, lon: place.lon }}
              label={m.csvYears}
              what={m.csvYearsWhat}
            />
            <DownloadCsv plain name="dry-spells-regions" params={{ season, year }} label={m.csvRegions} what={m.csvRegionsWhat} />
          </CsvGroup>
        </>
      }
      howTo={
        p ? (
          <>
            <p>{m.intro}</p>
            <Callout title={m.readingTitle}>
              {m.reading(p.wet_normal_mm, <Link to={tabLink("onset")}>{m.onsetLink}</Link>, <Link to={tabLink("season")}>{m.seasonLink}</Link>)}
            </Callout>
          </>
        ) : (
          <p>{m.intro}</p>
        )
      }
      verdict={
        ov.error ? null : !p ? (
          <Verdict loading />
        ) : (
          <Verdict
            tone={vMore === 1 ? "dry" : "neutral"}
            kicker={vMore == null ? undefined : vMore > 0 ? m.kMore : vMore < 0 ? m.kFewer : m.kSame}
            detail={
              <p>
                {m.summary({
                  season: seasonShort,
                  year: p.year,
                  through,
                  reached: p.reached,
                  nDekads: p.n_dekads,
                  prelim: prelimDekads,
                  complete,
                  e:
                    e && e.spell_pct != null
                      ? {
                          spell: e.spell_pct,
                          normal: e.normal_spell_pct,
                          rank: e.rank_widest != null && e.rank_widest <= 10 ? e.rank_widest : null,
                          of: e.of,
                          now: pct(e.spell_now_pct),
                          dryNow: pct(e.dry_now_pct),
                        }
                      : null,
                  enso: p.enso && p.enso !== "Neutral" ? c.enso(p.enso) : null,
                })}
                {!complete && !p.last_counts && <span className="hint">{m.lastNotCount(p.wet_normal_mm)}</span>}
                {ov.loading && <span className="hint"> {c.updating}</span>}
              </p>
            }
          >
            {vSpell != null
              ? complete
                ? m.verdictDone(seasonShort, p.year, vName, vSpell, vNormal)
                : m.verdictSoFar(seasonShort, p.year, through, vName, vSpell, vNormal)
              : `${vName}: ${m.noRegular(seasonShort)}.`}
          </Verdict>
        )
      }
      controlsSummary={p ? `${c.seasonLabel[p.season] ?? p.season} ${p.year} · ${s ? regionName(s.place.name, lang) : vName}` : undefined}
      controls={
        <>
          <SeasonYearFields
            idPrefix="spell"
            current={p?.season}
            year={p?.year}
            years={p?.years ?? []}
            onSeason={(k) => { setSeason(k); setYear(null); }}
            onYear={setYear}
          />
          <div className="control-field sst-control-narrow">
            <label>{c.mapShows}</label>
            <div className="scope-toggle" role="group" aria-label={c.mapShows}>
              <button className={layer === "longest" ? "active" : ""} aria-pressed={layer === "longest"} onClick={() => setLayer("longest")}>{m.layerLongest}</button>
              <button className={layer === "now" ? "active" : ""} aria-pressed={layer === "now"} onClick={() => setLayer("now")} disabled={complete} title={complete ? m.seasonOver : undefined}>{m.layerNow}</button>
              <button className={layer === "rarity" ? "active" : ""} aria-pressed={layer === "rarity"} onClick={() => setLayer("rarity")}>{m.layerRarity}</button>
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
        p && e && e.spell_pct != null && (
          <>
            <StatTile value={`${e.spell_pct}%`} label={m.tileHad(complete)} />
            <StatTile value={pct(e.normal_spell_pct)} label={m.tileAverage(p.base, complete)} />
            <StatTile value={pct(e.spell_pct_by_enso["El Niño"])} label={m.tileElNino(complete)} />
            {!complete ? (
              <StatTile value={pct(e.spell_now_pct)} label={m.tileNow} />
            ) : (
              <StatTile value={pct(e.spell_pct_by_enso["La Niña"])} label={m.tileLaNina} />
            )}
          </>
        )
      }
      sections={
        !p
          ? []
          : [
              {
                id: "spells-map",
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
                        <div className="binned-legend-title">
                          {layer === "longest" ? m.legLongest : layer === "now" ? m.legNow(through) : m.legRarity(p.base)}
                        </div>
                        <div className="prob-legend onset-legend">
                          {layer === "rarity"
                            ? RARITY.map((x) => <span key={x.key}><i style={{ background: x.color }} /> {x.label(m)}</span>)
                            : CLASSES.map((x) => <span key={x.code}><i style={{ background: x.color }} /> {x.label(m, layer === "now")}</span>)}
                        </div>
                      </div>
                      <p className="hint map-note">
                        {m.mapHint(m.rule({ rule: p.rule, dryFraction: p.dry_fraction, wetMm: p.wet_normal_mm, spell: p.spell_dekads, base: p.base }), seasonShort)}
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
                      ) : isSpellPoint(s) ? (
                        <>
                          <p className="season-place-text">{pointText(m, s, seasonShort, complete, lang)}</p>
                          {s.place.monitored && (
                            <>
                              <SpellRainChart s={s} />
                              <h4 className="onset-subhead">{m.histPoint(seasonShort, s.years[0])}</h4>
                              <SpellHistory s={s} />
                              <SpellByEnso rows={s.by_enso} />
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="season-place-text">{areaText(m, s, seasonShort, complete, lang)}</p>
                          {s.stats && (
                            <>
                              <SpellAreaChart s={s} />
                              <h4 className="onset-subhead">{m.histArea(seasonShort, s.years[0])}</h4>
                              <SpellHistory s={s} />
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                id: "spells-regions",
                nav: c.navRegions,
                title: m.allRegions(seasonShort, p.year),
                hint: m.tableHint(complete),
                body: (
                  <div className="table-scroll" tabIndex={0} role="region" aria-label={c.tableOf(m.allRegions(seasonShort, p.year))}>
                    <table className="regions-table sticky-first">
                      <thead>
                        <tr>
                          <th>{c.region}</th>
                          <th className="num">{m.thStarted}</th>
                          <th className="num">{m.thHad}</th>
                          <th className="num">{m.thAverage(complete)}</th>
                          <th className="num">{m.thElNino}</th>
                          <th className="num">{m.thLaNina}</th>
                          {!complete && <th className="num">{m.thNow}</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r: SpellArea) => (
                          <tr key={r.pcode} className={r.pcode === place.region ? "selected" : undefined} onClick={() => pick(r.pcode)}>
                            <td>
                              <button type="button" className="link-btn" aria-current={r.pcode === place.region ? "true" : undefined} onClick={() => pick(r.pcode)}>{regionName(r.name, lang)}</button>
                              {r.small && <span className="hint"> · {c.small}</span>}
                              {r.minor && <span className="hint"> · {c.minorSeason}</span>}
                            </td>
                            {r.stats ? (
                              <RegionCells st={r.stats} complete={complete} />
                            ) : (
                              <td colSpan={complete ? 5 : 6} className="hint">{m.noRegular(seasonShort)}</td>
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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  if (!rows.length) return null;
  return (
    <table className="regions-table">
      <thead>
        <tr>
          <th>{m.thEnso}</th>
          <th className="num">{m.thSeasons}</th>
          <th className="num">{m.thWith}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.enso}>
            <td><i className="onset-dot" style={{ background: ensoColor(r.enso) }} /> {c.enso(r.enso)}</td>
            <td className="num">{r.n}</td>
            <td className="num">{r.with} ({Math.round((r.with / r.n) * 100)}%)</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function pointText(m: M, s: SpellPointSeries, seasonShort: string, complete: boolean, lang: Lang): string {
  return m.pointText({
    monitored: s.place.monitored,
    started: s.started,
    continuing: s.place.continuing,
    onset: s.onset_pos != null && s.onset_pos >= 0 ? months(s.dekads[s.onset_pos], lang) : null,
    season: seasonShort,
    base: s.base,
    longest: s.longest,
    isSpell: s.longest >= s.spell_dekads,
    rarity: s.rarity_pct,
    now: s.now,
    complete,
  });
}

function areaText(m: M, s: SpellAreaSeries, seasonShort: string, complete: boolean, lang: Lang): string {
  const st = s.stats;
  return m.areaText({
    place: regionName(s.place.name, lang),
    season: seasonShort,
    complete,
    st: st && {
      spell_pct: st.spell_pct,
      normal_spell_pct: st.normal_spell_pct,
      spell_now_pct: st.spell_now_pct,
      el_nino: st.spell_pct_by_enso["El Niño"],
      la_nina: st.spell_pct_by_enso["La Niña"],
    },
  });
}
