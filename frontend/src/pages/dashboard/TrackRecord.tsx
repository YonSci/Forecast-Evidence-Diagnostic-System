import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { SEASON_KIREMT } from "../../hooks/useSeasonParams";
import { oneOf, regionCode, useUrlState } from "../../hooks/useUrlState";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { FrozenRecord, NmmeTrack as NmmeTrackData, RoniCheck as RoniData, TrackArea, TrackAreaDetail, TrackOverview, TrackSummary, TrackVersion } from "../../api/trackRecord";
import { VERSION_LABEL } from "../../api/trackRecord";
import type { GridResponse, OverlayInfo } from "../../api/types";
import type { NmmeRecord as OceanRecord, RecordIndex } from "../../api/nmmeRecord";
import { NmmeRecord, NmmeRecordText } from "../../components/outlook/NmmeRecord";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { BinnedLegend } from "../../components/maps/BinnedLegend";
import { TrackStrip } from "../../components/outlook/TrackStrip";
import { NmmeTrack } from "../../components/outlook/NmmeTrack";
import { FrozenOutlooks } from "../../components/outlook/FrozenOutlooks";
import { RoniCheck } from "../../components/outlook/RoniCheck";
import { ReliabilityCard } from "../../components/outlook/ReliabilityCard";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import { SKILL_SCALE } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";
import { DataProblemsNote } from "../../components/status/DataProblemsNote";
import { StatTile } from "../../components/ui/StatTile";
import { ControlBar } from "../../components/ui/ControlBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { SectionNav } from "../../components/ui/SectionNav";
import { Verdict } from "../../components/ui/Verdict";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { evidence } from "../../i18n/tabs/evidence";

const VERSIONS: TrackVersion[] = ["beforehand", "knowing"];
const VERSION = oneOf(VERSIONS, "beforehand");
const OF = oneOf(["rain", "ocean"] as const, "rain");
const INDEXES: RecordIndex[] = ["dmi", "nino34"];
const INDEX = oneOf(INDEXES, "dmi");
const LEADS = ["1", "2", "3", "4", "5", "6", "7"] as const;
const LEAD = oneOf(LEADS, "3");
const PHRASE: Record<TrackVersion, string> = { beforehand: "with the ENSO odds a month before", knowing: "knowing the ENSO phase" };

function rpssText(v: number | null | undefined): string {
  return v == null ? "–" : `${signed(v * 100, 0)}%`;
}

function ofText(k: number, n: number): string {
  return n ? `${k} of ${n} (${Math.round((k / n) * 100)}%)` : "–";
}

/** "11 of 33 times (33%)". */
function timesText(k: number, n: number): string {
  return n ? `${k} of ${n} times (${Math.round((k / n) * 100)}%)` : "never (no such calls)";
}


/**
 * Track record, in two views. "rain": how the ENSO rainfall outlook would
 * have done in every past Belg, Kiremt and Bega, with the ENSO odds known a
 * month before the season and knowing the phase it had, for Ethiopia, each
 * region and each cell. "ocean": how NMME's own IOD and Niño 3.4 forecasts
 * compared with what came, run by run since 2018 (NmmeRecord).
 */
export function TrackRecord() {
  const [of, setOf] = useUrlState("of", OF);
  const [season, setSeason] = useUrlState("season", SEASON_KIREMT);
  const [region, setRegion] = useUrlState("region", regionCode);
  const [version, setVersion] = useUrlState("known", VERSION);
  const [index, setIndex] = useUrlState("index", INDEX);
  const [lead, setLead] = useUrlState("lead", LEAD);
  const rain = of === "rain";
  const t = useMsgs(evidence);
  const c0 = useMsgs(common);

  const oc = useFetch<OceanRecord>(rain ? null : "/api/drivers/nmme-record", { index, season });
  const rec = oc.data && oc.data.index === index && oc.data.season === season ? oc.data : null;
  const ov = useFetch<TrackOverview>(rain ? "/api/rainfall/track-record" : null, { season });
  const o = ov.data && ov.data.season === season ? ov.data : null;
  const det = useFetch<TrackAreaDetail>(rain ? "/api/rainfall/track-record/area" : null, { season, region });
  const d = det.data && det.data.season === season && det.data.pcode === region ? det.data : null;
  const nmq = useFetch<NmmeTrackData>(rain ? "/api/rainfall/track-record/nmme" : null, { season, region });
  const nm = nmq.data && nmq.data.season === season && nmq.data.pcode === region ? nmq.data : null;
  const frq = useFetch<FrozenRecord>(rain ? "/api/rainfall/track-record/frozen" : null);
  const rq = useFetch<RoniData>(rain ? "/api/rainfall/track-record/roni" : null);

  const overlay: OverlayInfo | null = useMemo(
    () => (o ? { available: true, url: renderRaster(o.rpss[version], o.lats, o.lons, o.bounds, SKILL_SCALE, 10), bounds: o.bounds, unit: "%" } : null),
    [o, version],
  );
  const grid: GridResponse | null = useMemo(() => (o ? { lats: o.lats, lons: o.lons, values: o.rpss[version], unit: "%" } : null), [o, version]);
  const seasonShort = RAIN_SEASONS.find((x) => x.key === season)!.short;
  const sum: TrackSummary | null = d?.summary[version] ?? null;
  const other: TrackSummary | null = d?.summary[version === "beforehand" ? "knowing" : "beforehand"] ?? null;
  const rows = useMemo(
    () => [...(o?.areas.slice(1) ?? [])].sort((a, b) => Number(a.small) - Number(b.small) || (b.beforehand?.rpss ?? -9) - (a.beforehand?.rpss ?? -9)),
    [o],
  );

  const seasonLabel = RAIN_SEASONS.find((x) => x.key === season)!.label;
  const areaName = region === "ET" ? "Ethiopia" : (o?.areas.find((a) => a.pcode === region)?.name ?? region);
  const knownText = version === "beforehand" ? t.knownBefore : t.knownPhase;

  const seasonField = (
    <div className="control-field sst-control-narrow">
      <label>Season</label>
      <div className="scope-toggle" role="group" aria-label="Season">
        {RAIN_SEASONS.map((x) => (
          <button key={x.key} className={season === x.key ? "active" : ""} aria-pressed={season === x.key} onClick={() => setSeason(x.key)}>
            {x.label}
          </button>
        ))}
      </div>
    </div>
  );

  const readingNote = o && (
    <Callout title="Reading the track record.">
      Each season is &quot;forecast&quot; from all the others: the season itself is left out of the odds, so it cannot score
      itself. That test is strict where ENSO&apos;s pull is weak: leaving a season out tips the odds away from what it brought, so
      the few calls made there tend to miss. Read a skill near zero or below as &quot;no useful ENSO signal here&quot;, not as a
      forecast that points the wrong way. With the ENSO odds a month before, the outlook can only be as good as that ENSO forecast;
      here it comes from the latest ONI and its trend (fitted on every other year since 1951), because NMME&apos;s archived
      forecasts only go back to 2018 (see <button type="button" className="link-btn" onClick={() => setOf("ocean")}>NMME&apos;s
      own record</button>; its archived ENSO and IOD odds are scored on the seasons they cover)
      {nm?.areas[0].enso_nmme && nm.areas[0].enso_before ? (
        <>
          . On those {nm.areas[0].enso_nmme.n} {seasonShort}s NMME&apos;s ENSO odds scored {rpssText(nm.areas[0].enso_nmme.rpss)} for
          Ethiopia, against {rpssText(nm.areas[0].enso_before.rpss)} with this stand-in.
        </>
      ) : "."}{" "}
      Categories: {o.base} terciles of each area&apos;s seasonal total; odds pulled
      towards a third each with the weight of {o.prior_years} seasons, as in the live outlook.
    </Callout>
  );

  return (
    <div className="tabpanel">
      <PageHeader
        title={t.trTitle}
        summary={rain ? t.trSummaryRain : t.trSummaryOcean}
        actions={
          <>
            <ShareLink />
            {rain ? (
              <>
                <Link to={`/dashboard/enso-rainfall?season=${season}`} className="btn">This season&apos;s outlook</Link>
                <DownloadCsv name="track-record" params={{ season, region }} label="Download record (CSV)" what="this area's season-by-season record" />
              </>
            ) : (
              <>
                <Link to="/dashboard/enso-outlook" className="btn">The latest NMME outlook</Link>
                <DownloadCsv name="nmme-record" params={{ index }} label="Download forecasts (CSV)" what="every archived NMME forecast with what came" />
              </>
            )}
          </>
        }
        howTo={
          rain ? (
            <>
              <p>
                How the ENSO rainfall outlook would have done in every past season since 1981: the chances it gave of a below-, near- or
                above-normal season next to what fell, for Ethiopia, each region and each location. Scored twice: with only the ENSO odds
                known a month before the season, and knowing the ENSO phase the season had. Further down, the seasons since 2018 scored with
                NMME&apos;s archived ENSO and Indian Ocean Dipole odds.
              </p>
              {readingNote}
            </>
          ) : (
            <p>
              How NMME&apos;s forecasts of the ocean drivers did: every monthly run since April 2018, its Indian Ocean Dipole or Niño 3.4
              forecast for the next seven 3-month seasons next to what came, and for every Belg, Kiremt and Bega the chances it gave
              one to three months before the season began.
            </p>
          )
        }
      />

      <div className="view-switch scope-toggle" role="group" aria-label={t.recordOf}>
        {(["rain", "ocean"] as const).map((k) => (
          <button key={k} className={of === k ? "active" : ""} aria-pressed={of === k} onClick={() => setOf(k)}>
            {k === "rain" ? t.viewRain : t.viewOcean}
          </button>
        ))}
      </div>

      {rain ? (
        <>
          <DataProblemsNote tab="Track record" />
          <ControlBar className="sst-controls" summary={`${seasonLabel} · ${areaName} · ${version === "beforehand" ? "Odds a month before" : "The actual phase"}`}>
            {seasonField}
            <div className="control-field sst-control-narrow">
              <label htmlFor="track-area">Area</label>
              <select id="track-area" className="control-select" value={region} onChange={(ev) => setRegion(ev.target.value)}>
                <option value="ET">Ethiopia</option>
                {[...(o?.areas.slice(1) ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((a) => (
                  <option key={a.pcode} value={a.pcode}>{a.name}</option>
                ))}
              </select>
            </div>
            <div className="control-field sst-control-narrow">
              <label>ENSO known</label>
              <div className="scope-toggle" role="group" aria-label="ENSO known">
                {VERSIONS.map((v) => (
                  <button key={v} className={version === v ? "active" : ""} aria-pressed={version === v} onClick={() => setVersion(v)}>
                    {v === "beforehand" ? "Odds a month before" : "The actual phase"}
                  </button>
                ))}
              </div>
            </div>
          </ControlBar>

          {ov.error ? (
            <div className="card map-empty-card"><p>Could not load the track record ({ov.error}).</p></div>
          ) : !o ? (
            <>
              <Verdict loading />
              <p className="hint">Loading the track record…</p>
            </>
          ) : (
            <>
              {d && sum ? (
                <Verdict
                  kicker={sum.rpss != null && sum.rpss > 0 ? t.better : t.noBetter}
                  detail={
                    <p>
                      When it favoured below normal, below normal came {timesText(sum.below_hits, sum.below_calls)}. Skill score {rpssText(sum.rpss)}
                      {other && <> ({rpssText(other.rpss)} {version === "beforehand" ? "knowing the phase" : "with the odds a month before"})</>}.
                      {d.minor && <> {seasonShort} is a minor season here.</>}
                      {d.small && <> A small region: its numbers come from one or two grid cells.</>}
                      {version === "beforehand" && (
                        <>
                          {" "}The ENSO odds on {o.issue.issued}, from the ONI to {o.issue.oni_season}, named the season&apos;s ENSO phase right in{" "}
                          {o.enso_record.right} of {o.enso_record.n} {seasonShort}s ({o.enso_record.active_right} of the {o.enso_record.active_n} El Niño
                          and La Niña ones).
                        </>
                      )}
                    </p>
                  }
                >
                  {t.trVerdict(d.name, `${c0.seasonShort[season]} ${o.first_year}–${o.last_year}`, knownText, sum.hits, sum.calls)}
                </Verdict>
              ) : det.error ? (
                <p className="hint">{det.error}</p>
              ) : (
                <Verdict loading />
              )}

              {sum && (
                <div className="rain-stats rain-stats-gap">
                  <StatTile value={rpssText(d?.summary.beforehand?.rpss)} label="skill, ENSO odds a month before (RPSS; 0 = no better than a third each)" />
                  <StatTile value={rpssText(d?.summary.knowing?.rpss)} label="skill, knowing the ENSO phase (the best case)" />
                  <StatTile value={sum.hit_pct != null ? `${sum.hit_pct}%` : "–"} label={`favoured category came (${sum.hits} of ${sum.calls}; chance about 33%)`} />
                  <StatTile value={sum.below_calls ? `${sum.below_hits} of ${sum.below_calls}` : "–"} label="below-normal warnings that came true" />
                </div>
              )}

              <SectionNav
                items={[
                  { id: "tr-seasons", label: t.navSeasons },
                  { id: "tr-skill", label: t.navSkill },
                  { id: "tr-regions", label: t.navRegions },
                  { id: "tr-nmme", label: t.navNmme },
                  { id: "tr-issued", label: t.navIssued },
                  { id: "tr-roni", label: t.navRoni },
                ]}
              />

              <Section id="tr-seasons" title={`${d?.name ?? "…"}: every ${seasonShort} since ${o.first_year}`} hint={`${VERSION_LABEL[version]} · hover a year for the odds`}>
                <div className="card">
                  {det.error ? <p className="hint">{det.error}</p> : d ? <TrackStrip d={d} version={version} /> : <p className="hint">Loading…</p>}
                </div>
              </Section>

              <Section id="tr-skill" title={`Skill at each location, ${PHRASE[version]}`}>
                <div className="season-top">
                  <div>
                    <AnomalyLeafletMap
                      showRegions
                      overlay={overlay}
                      grid={grid}
                      height={480}
                      hideLegend
                      hoverFormat={(v) => `Skill (RPSS) ${signed(v, 0)}% · ${v > 0 ? "better than" : "no better than"} always a third each`}
                      emptyReason="No map for this season."
                    />
                    <div className="leaflet-map-card map-legend-gap">
                      <BinnedLegend scale={SKILL_SCALE} title={`Skill at each location, ${PHRASE[version]} (RPSS, %)`} format={(v) => `${signed(v, 0)}%`} />
                    </div>
                    <p className="hint map-note">
                      Gray: no better than always forecasting a third each. Blank: sea or outside the {seasonShort} rains.
                    </p>
                  </div>
                  <ReliabilityCard key={season} o={o} version={version} seasonShort={seasonShort} />
                </div>
              </Section>

              <Section id="tr-regions" title={`All regions, ${seasonShort}`}
                hint="Most skilful first, with the ENSO odds a month before (small regions last) · click a region for its seasons">
                <div className="table-scroll" tabIndex={0} role="region" aria-label={`Table of all regions, ${seasonShort}, scrolls sideways`}>
                  <table className="regions-table sticky-first">
                    <thead>
                      <tr>
                        <th>Region</th>
                        <th className="num">Skill, odds a month before</th>
                        <th className="num">Skill, knowing the phase</th>
                        <th className="num">Favoured came (odds before)</th>
                        <th className="num">Below-normal warnings came (odds before)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[o.areas[0], ...rows].map((a: TrackArea) => (
                        <tr key={a.pcode} className={a.pcode === region ? "selected" : undefined} onClick={() => setRegion(a.pcode)}>
                          <td>
                            <button type="button" className="link-btn" aria-current={a.pcode === region ? "true" : undefined} onClick={() => setRegion(a.pcode)}>{a.name}</button>
                            {a.small && <span className="hint"> · small</span>}
                            {a.minor && <span className="hint"> · minor season</span>}
                          </td>
                          <td className="num"><b>{rpssText(a.beforehand?.rpss)}</b></td>
                          <td className="num">{rpssText(a.knowing?.rpss)}</td>
                          <td className="num">{a.beforehand ? ofText(a.beforehand.hits, a.beforehand.calls) : "–"}</td>
                          <td className="num">{a.beforehand ? ofText(a.beforehand.below_hits, a.beforehand.below_calls) : "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>

              <div id="tr-nmme" className="ui-anchor" tabIndex={-1}>
                {nmq.error ? (
                  <p className="hint">The record with NMME&apos;s odds is not available ({nmq.error}).</p>
                ) : nm ? (
                  <NmmeTrack key={season} d={nm} seasonShort={seasonShort} onArea={setRegion} />
                ) : (
                  <p className="hint">Loading the record with NMME&apos;s odds…</p>
                )}
              </div>

              <div id="tr-issued" className="ui-anchor" tabIndex={-1}>
                {frq.error ? (
                  <p className="hint">The outlooks as issued are not available ({frq.error}).</p>
                ) : frq.data ? (
                  <FrozenOutlooks d={frq.data} />
                ) : null}
              </div>

              <div id="tr-roni" className="ui-anchor" tabIndex={-1}>
                {rq.error ? (
                  <p className="hint">The ONI and RONI comparison is not available ({rq.error}).</p>
                ) : rq.data ? (
                  <RoniCheck d={rq.data} season={season} />
                ) : (
                  <p className="hint">Loading the ONI and RONI comparison…</p>
                )}
              </div>

              <p className="hint source-note">Source: {o.source}; ENSO phases and ONI: NOAA CPC.</p>
            </>
          )}
        </>
      ) : (
        <>
          <ControlBar className="sst-controls" summary={`${seasonLabel} · ${index === "dmi" ? "IOD (DMI)" : "ENSO (Niño 3.4)"} · ${lead} mo`}>
            {seasonField}
            <div className="control-field sst-control-narrow">
              <label>Ocean driver</label>
              <div className="scope-toggle" role="group" aria-label="Ocean driver">
                {INDEXES.map((k) => (
                  <button key={k} className={index === k ? "active" : ""} aria-pressed={index === k} onClick={() => setIndex(k)}>
                    {k === "dmi" ? "IOD (DMI)" : "ENSO (Niño 3.4)"}
                  </button>
                ))}
              </div>
            </div>
            <div className="control-field sst-control-narrow">
              <label htmlFor="record-lead">Chart lead</label>
              <select id="record-lead" className="control-select" value={lead} onChange={(ev) => setLead(ev.target.value as (typeof LEADS)[number])}>
                {LEADS.map((l) => (
                  <option key={l} value={l}>{l} month{l === "1" ? "" : "s"} ahead</option>
                ))}
              </select>
            </div>
          </ControlBar>

          {oc.error ? (
            <div className="card map-empty-card"><p>Could not load NMME&apos;s record ({oc.error}).</p></div>
          ) : !rec ? (
            <>
              <Verdict loading />
              <p className="hint">Loading NMME&apos;s record…</p>
            </>
          ) : (
            <>
              <Verdict kicker={rec.label} detail={<p><NmmeRecordText d={rec} /></p>}>
                {t.trOcean(rec.short, rec.short_range?.phase_right_pct ?? "–", rec.long_range?.phase_right_pct ?? "–")}
              </Verdict>
              <NmmeRecord d={rec} lead={Number(lead)} hideSummary />
            </>
          )}
        </>
      )}
    </div>
  );
}
