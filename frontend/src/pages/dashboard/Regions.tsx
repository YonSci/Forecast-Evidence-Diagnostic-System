import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { IodPhaseKey, OutlookPhaseKey } from "../../api/rainfall";
import type { RegionDetail, RegionRow, RegionsSummary } from "../../api/regions";
import type { SpiPoint } from "../../api/drought";
import { addMonths } from "../../api/drought";
import { monthLabel } from "../../api/outlook";
import { RegionMap } from "../../components/regions/RegionMap";
import type { RegionValue } from "../../components/regions/RegionMap";
import { RegionYearsChart } from "../../components/regions/RegionCharts";
import { SpiLegend, SpiPointChart } from "../../components/drought/DroughtCharts";
import { LikelyLegend, TercileBar } from "../../components/outlook/RainfallOutlook";
import { BinnedLegend } from "../../components/maps/BinnedLegend";
import { Callout } from "../../components/ui/Callout";
import { ControlBar } from "../../components/ui/ControlBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { Verdict } from "../../components/ui/Verdict";
import type { DecisionRecord } from "../../api/decision";
import { LEVEL_NAME } from "../../api/decision";
import { useMsgs } from "../../i18n";
import { decide } from "../../i18n/tabs/decide";
import { binIndex } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { OUTLOOK_SCALE, RAIN_PCT_SCALE, SKILL_SCALE, SPI_CLASSES, SPI_SCALE } from "../../lib/rainScales";
import { favouredOf, likelyText } from "../../lib/rainOutlook";
import { CAT_NAME, FLAG_TEXT, basisText, callFlag, cameText, chanceNow } from "../../lib/favouredCalls";
import { signed } from "../../lib/oceanFormat";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import type { OnsetArea, OnsetOverview } from "../../api/onset";
import type { SpellArea, SpellOverview } from "../../api/drySpells";
import { DRY_SHARE_SCALE, onsetClass, onsetColor, onsetLegend, onsetSentence, onsetWhen, seasonComplete, spellSentence } from "../../lib/seasonNow";
import { ShareLink } from "../../components/ui/ShareLink";
import { SEASON_KIREMT } from "../../hooks/useSeasonParams";
import { oneOf, regionOrNull, useUrlState } from "../../hooks/useUrlState";

type Metric = "drought" | "onset" | "dry_spells" | "outlook" | "el_nino" | "la_nina" | "iod_pos" | "iod_neg" | "skill" | "ocean";
const METRIC = oneOf<Metric>(["drought", "onset", "dry_spells", "outlook", "el_nino", "la_nina", "iod_pos", "iod_neg", "skill", "ocean"], "drought");
const IOD_METRIC = { iod_pos: "positive", iod_neg: "negative" } as const;
const PHASE_LABEL: Partial<Record<Metric, string>> = { el_nino: "El Niño", la_nina: "La Niña", iod_pos: "positive-IOD", iod_neg: "negative-IOD" };
const SORT = oneOf(["value", "name"] as const, "value");
const METRICS: { key: Metric; label: string }[] = [
  { key: "drought", label: "Drought now" },
  { key: "onset", label: "Onset" },
  { key: "dry_spells", label: "Dry spells" },
  { key: "outlook", label: "Outlook" },
  { key: "el_nino", label: "In El Niño seasons" },
  { key: "la_nina", label: "In La Niña seasons" },
  { key: "iod_pos", label: "In positive-IOD seasons" },
  { key: "iod_neg", label: "In negative-IOD seasons" },
  { key: "skill", label: "Past skill" },
  { key: "ocean", label: "Which ocean" },
];
const CLEAR_HEX = "#f3f1ea";
// Which ocean leads in a region: categorical slots 1 and 2 (validated light and dark), a mid gray for about
// equal, and the pale "no better" fill for neither.
type Leader = NonNullable<RegionRow["season"]["oceans"]>["leader"];
const OCEAN_HEX: Record<Leader, string> = { enso: "#2a78d6", iod: "#eb6834", close: "#a3a9b2", neither: CLEAR_HEX };
const OCEAN_LABEL: Record<Leader, string> = {
  enso: "ENSO has the better record",
  iod: "IOD has the better record",
  close: "About equal",
  neither: "Neither has shown skill",
};
const pctS = (x: number) => `${signed(x * 100, 0)}%`;

/** "ENSO +24%, IOD −6%". */
function oceansText(o: NonNullable<RegionRow["season"]["oceans"]>): string {
  return `ENSO ${pctS(o.enso)}, IOD ${pctS(o.iod)}`;
}

function colorOf(v: number | null, scale: BinScale): string | null {
  if (v == null) return null;
  const i = binIndex(v, scale);
  return i === scale.clearBin ? CLEAR_HEX : scale.colors[i];
}

/** "−16% (8 of 9 below normal)" for one phase. */
function phaseText(r: RegionRow, k: OutlookPhaseKey): string {
  const a = r.season.anom_pct[k];
  const p = r.season.by_phase[k];
  if (a == null || !p.n) return "–";
  return `${signed(a, 0)}% (${p.below} of ${p.n} below normal)`;
}

/** The same for an IOD phase: "+125% (0 of 5 below normal)". */
function iodText(r: RegionRow, k: IodPhaseKey): string {
  const a = r.season.iod.anom_pct[k];
  const p = r.season.iod.by_phase[k];
  if (a == null || !p.n) return "–";
  return `${signed(a, 0)}% (${p.below} of ${p.n} below normal)`;
}

function spiClass(v: number | null): string {
  return v == null ? "dry season" : SPI_CLASSES[binIndex(v, SPI_SCALE)].name.toLowerCase();
}

/** Signed "most likely" value for OUTLOOK_SCALE: −p below, +p above, 0 near, null if none >= 40 % or a tie. */
function likelyValue(o: RegionRow["season"]["outlook"]): number | null {
  if (!o) return null;
  const f = favouredOf(o);
  return f.key == null ? null : f.key === "below" ? -o.below : f.key === "above" ? o.above : 0;
}

/** The latest season's onset and dry spells, by region pcode (null while loading or unavailable). */
interface SeasonNow {
  onset: OnsetOverview | null;
  spells: SpellOverview | null;
  onsetBy: Map<string, OnsetArea>;
  spellBy: Map<string, SpellArea>;
  /** "Kiremt 2026". */
  label: string;
}

function metricValue(r: RegionRow, m: Metric, now: SeasonNow): { value: number | null; color: string | null; text: string } {
  const se = r.season;
  switch (m) {
    case "onset": {
      const o = now.onset;
      const st = now.onsetBy.get(r.pcode)?.stats ?? null;
      if (!o) return { value: null, color: null, text: "Onset not available" };
      if (!st) return { value: null, color: null, text: `${now.label}: ${onsetSentence(null, o, se.normal_mm != null)}` };
      const c = onsetClass(st, o);
      // Sort value: dekads late; under half started counts as latest.
      const value = st.half_anom ?? (c === "under_half_late" ? 99 : st.half_pos != null ? 0 : -99);
      return { value, color: onsetColor(c, seasonComplete(o)), text: `${now.label}: ${onsetSentence(st, o)}` };
    }
    case "dry_spells": {
      const sp = now.spells;
      const st = now.spellBy.get(r.pcode)?.stats ?? null;
      if (!sp) return { value: null, color: null, text: "Dry spells not available" };
      const v = st?.spell_pct ?? null;
      return { value: v, color: colorOf(v, DRY_SHARE_SCALE), text: `${now.label}: ${spellSentence(st, sp)}` };
    }
    case "drought": {
      const v = r.drought.spi3;
      return {
        value: v,
        color: colorOf(v, SPI_SCALE),
        text: v == null ? "Dry season: SPI-3 not assessed" : `SPI-3 ${signed(v, 2)} (${spiClass(v)}); ${r.drought.pct_in_drought ?? 0}% of the area in drought`,
      };
    }
    case "outlook": {
      const o = se.driven.outlook;
      const v = likelyValue(o);
      return {
        value: o ? o.below : null,
        color: o && se.normal_mm != null ? (v == null ? CLEAR_HEX : colorOf(v, OUTLOOK_SCALE)) : null,
        text: o
          ? `Below ${Math.round(o.below)}% · near ${Math.round(o.near)}% · above ${Math.round(o.above)}%: ${likelyText(o)}`
          : "No NMME forecast for this season yet",
      };
    }
    case "el_nino":
    case "la_nina": {
      const v = se.anom_pct[m];
      return { value: v, color: colorOf(v, RAIN_PCT_SCALE), text: phaseText(r, m) };
    }
    case "ocean": {
      const o = se.oceans;
      if (!o || se.normal_mm == null) return { value: null, color: null, text: "Too few seasons" };
      return {
        value: Math.max(o.enso, o.iod) * 100,
        color: OCEAN_HEX[o.leader],
        text: `${OCEAN_LABEL[o.leader]}: past skill here ${oceansText(o)} (${o.n} seasons)`,
      };
    }
    case "iod_pos":
    case "iod_neg": {
      const k = IOD_METRIC[m];
      const v = se.iod.anom_pct[k];
      return { value: v, color: colorOf(v, RAIN_PCT_SCALE), text: iodText(r, k) };
    }
    case "skill": {
      const v = se.skill ? se.skill.rpss * 100 : null;
      return {
        value: v,
        color: colorOf(v, SKILL_SCALE),
        text: se.skill
          ? `RPSS ${signed(v!, 0)}%${se.skill.hit_pct != null ? `; the favoured category came in ${se.skill.hit_pct}% of ${se.skill.hit_n} El Niño / La Niña seasons` : ""}`
          : "Too few seasons",
      };
    }
  }
}

/** Larger = more notable, for sorting by the map value. */
function sortKey(r: RegionRow, m: Metric, now: SeasonNow): number {
  const v = metricValue(r, m, now).value;
  if (v == null) return -Infinity;
  return m === "drought" ? -v : m === "el_nino" || m === "la_nina" || m === "iod_pos" || m === "iod_neg" ? Math.abs(v) : v;
}

const DECISION_PARAMS = { region: "ET" };

/** The top concern level in the decision record and the regions at it, in the server's order. */
function ConcernVerdict({ dec }: { dec: { data: DecisionRecord | null; loading: boolean; error: string | null } }) {
  const t = useMsgs(decide);
  const d = dec.data;
  if (dec.error && !d) return null;
  if (!d) return <Verdict loading />;
  const topLevel = d.priorities[0]?.level ?? "none";
  const names = topLevel === "none" ? [] : d.priorities.filter((p) => p.level === topLevel).map((p) => p.name);
  return (
    <Verdict
      tone={topLevel === "none" ? "neutral" : "dry"}
      kicker={LEVEL_NAME[topLevel]}
      asOf={d.assessment.generated_label}
      detail={
        <>
          <span>{d.rank}</span>
          <Link to="/dashboard/decisions">{t.whyDecisions}</Link>
        </>
      }
    >
      {names.length ? t.mostConcern(names) : t.noConcern}
    </Verdict>
  );
}

export function Regions() {
  // All kept in the address, so a shared link opens this view.
  const [season, setSeason] = useUrlState("season", SEASON_KIREMT);
  const [metric, setMetric] = useUrlState("layer", METRIC);
  const [sortBy, setSortBy] = useUrlState("sort", SORT);
  const [picked, setPicked] = useUrlState("region", regionOrNull);

  const sum = useFetch<RegionsSummary>("/api/rainfall/regions", { season });
  const s = sum.data && sum.data.season === season ? sum.data : null;

  // Default selection: the region with most of its area in drought now.
  const selected = picked ?? (s ? [...s.regions].filter((r) => !r.small).sort((a, b) => (b.drought.pct_in_drought ?? -1) - (a.drought.pct_in_drought ?? -1))[0]?.pcode ?? null : null);
  const det = useFetch<RegionDetail>(selected ? `/api/rainfall/regions/${selected}` : null, { season });
  const d = det.data && det.data.pcode === selected && det.data.season === season ? det.data : null;
  const row = s?.regions.find((r) => r.pcode === selected) ?? null;

  // The latest season's onset and dry spells (the outlook is for the next one).
  const on = useFetch<OnsetOverview>("/api/rainfall/onset", { season });
  const ds = useFetch<SpellOverview>("/api/rainfall/dry-spells", { season });
  // The regions of most concern come from the decision record (the server ranks them).
  const dec = useFetch<DecisionRecord>("/api/decision", DECISION_PARAMS);
  const t = useMsgs(decide);
  const now = useMemo<SeasonNow>(() => {
    const onset = on.data && on.data.season === season ? on.data : null;
    const spells = ds.data && ds.data.season === season ? ds.data : null;
    const year = onset?.year ?? spells?.year;
    return {
      onset,
      spells,
      onsetBy: new Map((onset?.regions ?? []).map((x) => [x.pcode, x])),
      spellBy: new Map((spells?.regions ?? []).map((x) => [x.pcode, x])),
      label: `${RAIN_SEASONS.find((x) => x.key === season)!.short}${year ? ` ${year}` : ""}`,
    };
  }, [on.data, ds.data, season]);

  const values = useMemo(() => {
    const out: Record<string, RegionValue> = {};
    for (const r of s?.regions ?? []) {
      const v = metricValue(r, metric, now);
      out[r.pcode] = { color: v.color, text: v.text, faint: metric !== "drought" && r.season.minor };
    }
    return out;
  }, [s, metric, now]);

  const rows = useMemo(() => {
    const list = [...(s?.regions ?? [])];
    return sortBy === "name" ? list.sort((a, b) => a.name.localeCompare(b.name)) : list.sort((a, b) => sortKey(b, metric, now) - sortKey(a, metric, now));
  }, [s, metric, sortBy, now]);

  const seasonShort = RAIN_SEASONS.find((x) => x.key === season)!.short;
  // The outlook follows the ocean with the better record for the season.
  const dn = s?.driver_nmme ?? null;
  const iodCount = s && (metric === "iod_pos" || metric === "iod_neg")
    ? Math.max(0, ...s.regions.map((r) => r.season.iod.by_phase[IOD_METRIC[metric]].n))
    : 0;
  const otherLeads = s ? s.regions.filter((r) => r.season.normal_mm != null && (r.season.oceans?.leader === (s.driver === "iod" ? "enso" : "iod"))).length : 0;
  const drvName = s?.driver === "iod" ? "IOD" : "ENSO";
  const target = dn ? `${seasonShort} ${dn.year}` : `next ${seasonShort}`;
  const spiPoint: SpiPoint | null = d
    ? { scale: 3, lat: 0, lon: 0, in_ethiopia: true, months: d.spi3.months, spi: d.spi3.values, mean_monthly_mm: [] }
    : null;
  const lastSpi = d ? d.spi3.months[d.spi3.months.length - 1] : "";

  const legend =
    metric === "drought" ? (
      <SpiLegend />
    ) : metric === "onset" ? (
      <>
        <div className="binned-legend-title">When the rains had started over half of each region&apos;s onset area, against the usual date</div>
        <div className="prob-legend onset-legend">
          {onsetLegend(now.onset ? seasonComplete(now.onset) : true).map((x) => <span key={x.label}><i style={{ background: x.color }} /> {x.label}</span>)}
          <span><i style={{ background: "transparent" }} /> No regular onset</span>
        </div>
      </>
    ) : metric === "dry_spells" ? (
      <BinnedLegend scale={DRY_SHARE_SCALE} title="Share of the area where the rains started that has had a dry spell (2+ dry dekads in a row)" format={(v) => `${v}%`} />
    ) : metric === "outlook" ? (
      <LikelyLegend />
    ) : metric === "ocean" ? (
      <>
        <div className="binned-legend-title">Which ocean has the better past skill (RPSS) for each region&apos;s own {seasonShort} rainfall</div>
        <div className="prob-legend">
          {(Object.keys(OCEAN_HEX) as Leader[]).map((k) => (
            <span key={k}><i style={{ background: OCEAN_HEX[k], border: k === "neither" ? "1px solid var(--border)" : undefined }} /> {OCEAN_LABEL[k]}</span>
          ))}
        </div>
      </>
    ) : metric === "skill" ? (
      <BinnedLegend scale={SKILL_SCALE} title="Past skill: RPSS vs always forecasting 1/3 each (%); gray = no better" format={(v) => `${signed(v, 0)}%`} />
    ) : (
      <BinnedLegend scale={RAIN_PCT_SCALE} title={`Average ${seasonShort} rainfall in past ${PHASE_LABEL[metric] ?? ""} seasons vs normal (%); within ±10% pale`} format={(v) => `${signed(v, 0)}%`} />
    );

  return (
    <div className="tabpanel">
      <PageHeader
        title={t.regTitle}
        summary={t.regSummary}
        actions={
          <>
            <ShareLink />
            <DownloadCsv name="regions" params={{ season }} label="Download table (CSV)" what="every region's figures for this season, with the latest onset and dry spells" />
          </>
        }
        howTo={
          <>
            <p>
              Ethiopia region by region: how dry it is now, when the latest season&apos;s rains started and how many dry spells broke them,
              what El Niño, La Niña and the Indian Ocean Dipole have meant for each region&apos;s Belg, Kiremt and Bega rains, and the odds for the coming season.
              Click a region on the map or in the table for its year-by-year record.
            </p>
            <Callout title="Reading the regional figures.">
              Each figure is an average over the region&apos;s area, so a region can be in drought in one part and wet in another: open the{" "}
              <Link to="/dashboard/drought">Drought Monitor</Link> and the <Link to="/dashboard/enso-rainfall">ENSO &amp; Rainfall</Link> maps
              (which show the region outlines) for the detail. Harari, Addis Ababa and Dire Dawa are smaller than one 0.25° grid cell,
              so their numbers mostly describe the surrounding area. The onset and dry spells are for the latest {seasonShort} (the
              current one while it is under way), the outlook for the next one. Past skill is an upper bound (it knows the phase the season
              had); &ldquo;past calls like it&rdquo; counts how often the region&apos;s past calls of the category favoured now came, scored
              as the live outlook is made where the record allows. Use them with the official outlooks.
            </Callout>
          </>
        }
      />

      <ConcernVerdict dec={dec} />

      <ControlBar className="sst-controls" summary={`${RAIN_SEASONS.find((x) => x.key === season)!.label} · ${METRICS.find((x) => x.key === metric)!.label}`}>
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
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle" role="group" aria-label="Map shows">
            {METRICS.map((m) => (
              <button key={m.key} className={metric === m.key ? "active" : ""} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </ControlBar>

      {sum.error ? (
        <p className="hint">The regional summaries are not available right now ({sum.error}).</p>
      ) : !s ? (
        <p className="hint">Loading the regions…</p>
      ) : (
        <>
          <p className="rain-summary-text">
            {metric === "drought" && <>SPI-3 for <b>{monthLabel(s.drought_month)}</b> (rainfall over the last three months against {s.base}).</>}
            {metric === "outlook" &&
              (dn ? (
                <>
                  Chance of a below-, near- or above-normal <b>{target}</b> for each region&apos;s average rainfall, from the NMME {drvName} odds
                  (run of {monthLabel(dn.run)}) and past seasons of each phase
                  {s.driver === "iod" ? <>: the IOD has the better record for the {seasonShort} (<Link to={`/dashboard/enso-outlook?season=${season}`}>why</Link>)</> : null}.
                </>
              ) : (
                <>NMME does not reach {seasonShort} yet; pick Belg or Kiremt, or see the odds by ENSO phase in the table.</>
              ))}
            {(metric === "el_nino" || metric === "la_nina") && <>Each region&apos;s average {seasonShort} rainfall in past {metric === "el_nino" ? "El Niño" : "La Niña"} seasons (1981 on), against its {s.base} normal.</>}
            {(metric === "iod_pos" || metric === "iod_neg") && (
              <>
                Each region&apos;s average {seasonShort} rainfall in past {PHASE_LABEL[metric]} seasons (season-mean DMI{" "}
                {metric === "iod_pos" ? "+0.4 °C or more" : "−0.4 °C or less"}, 1982 on: {iodCount} seasons), against its {s.base} normal.
                {metric === "iod_pos" && season === "ond" && " Every positive-IOD Bega since 1982 was also an El Niño year, so the two signals overlap."}
                {season === "belg" && " The IOD usually forms in June–August, so it seldom matters for the Belg."}
              </>
            )}
            {metric === "skill" && <>How well the ENSO phase alone would have foretold each region&apos;s {seasonShort} in past years (leave-one-out, knowing the phase: an upper bound).</>}
            {metric === "ocean" && (
              <>
                Which ocean has done better for each region&apos;s own {seasonShort} rainfall: its past skill (leave-one-out RPSS, knowing the
                phase, 1982 on) from ENSO alone and from the IOD alone. <b>Shown, not used:</b> every region&apos;s outlook follows the national
                choice ({s.driver === "iod" ? "the IOD" : "ENSO"}
                {s.driver === "enso" && season === "belg" ? ", as neither ocean has a national record for the Belg" : ""})
                {otherLeads > 0
                  ? <>, because a region&apos;s preferred ocean held up in only {s.ocean_stability.agree} of {s.ocean_stability.n} regions between the
                      earlier and later halves of the record, so the {otherLeads} region{otherLeads === 1 ? "" : "s"} where the other ocean leads may
                      not stay that way.</>
                  : <>, which leads or is about equal wherever either ocean has shown skill.</>}{" "}
                Where neither has shown skill, plan on local conditions and the official outlooks.{" "}
                <Link to={`/dashboard/enso-outlook?season=${season}`}>National comparison</Link>.
              </>
            )}
            {metric === "onset" &&
              (now.onset ? (
                <>
                  When the <b>{now.label}</b> rains started in each region: the dekad by which they had started over half the part of the region with a
                  regular onset, against the usual ({now.onset.base}) date{seasonComplete(now.onset) ? "" : `, with dekads to ${now.onset.through}`}. From
                  CHIRPS dekads, as on the <Link to={onsetHref(season, now.onset.year)}>Season onset</Link> tab.
                </>
              ) : on.error ? (
                <>The onset is not available right now ({on.error}).</>
              ) : (
                <>Loading the onset…</>
              ))}
            {metric === "dry_spells" &&
              (now.spells ? (
                <>
                  How much of each region has had a dry spell in <b>{now.label}</b>: two or more dekads in a row with under half the normal rain since the
                  rains started{seasonComplete(now.spells) ? "" : `, with dekads to ${now.spells.through}`}. As on the{" "}
                  <Link to={spellsHref(season, now.spells.year)}>Dry spells</Link> tab.
                </>
              ) : ds.error ? (
                <>Dry spells are not available right now ({ds.error}).</>
              ) : (
                <>Loading the dry spells…</>
              ))}
            {metric !== "drought" && " Faint: a minor season there (under a quarter of the region gets its rains then)."}
          </p>

          <div className="regions-top">
            <div>
              <RegionMap values={values} selected={selected} onSelect={setPicked} version={`${season}|${metric}|${s.drought_month}`} label={`Ethiopia's regions coloured by ${METRICS.find((m) => m.key === metric)!.label.toLowerCase()}, ${seasonShort}`} />
              <div className="leaflet-map-card region-legend">{legend}</div>
            </div>

            <div className="card region-detail">
              {!row ? (
                <p className="hint">Click a region.</p>
              ) : (
                <>
                  <div className="region-detail-head">
                    <h3>{row.name}</h3>
                    <span className="hint">{row.area_km2.toLocaleString()} km²{row.small && " · small: from one or two 0.25° grid cells"}</span>
                    <Link to={`/bulletin?region=${row.pcode}`} className="btn bulletin-link" target="_blank" rel="noopener">
                      Bulletin for {row.name} (print / PDF)
                    </Link>
                  </div>
                  <ul className="region-facts">
                    <li>
                      <b>Now ({monthLabel(row.drought.month)}):</b>{" "}
                      {row.drought.spi3 == null ? "dry season, SPI-3 not assessed" : <>SPI-3 {signed(row.drought.spi3, 2)}, {spiClass(row.drought.spi3)}; {row.drought.pct_in_drought}% of the area in drought</>}
                      {row.drought.spi12 != null && <>; 12-month SPI {signed(row.drought.spi12, 2)}</>}.
                    </li>
                    {now.onset && (
                      <li>
                        <b>{now.label} onset:</b> {onsetSentence(now.onsetBy.get(row.pcode)?.stats ?? null, now.onset, row.season.normal_mm != null)}.{" "}
                        <Link to={onsetHref(season, now.onset.year, row.pcode)} className="fig-link">Season onset</Link>
                      </li>
                    )}
                    {now.spells && (
                      <li>
                        <b>{now.label} dry spells:</b> {spellSentence(now.spellBy.get(row.pcode)?.stats ?? null, now.spells)}.{" "}
                        <Link to={spellsHref(season, now.spells.year, row.pcode)} className="fig-link">Dry spells</Link>
                      </li>
                    )}
                    {row.season.normal_mm == null ? (
                      <li>{seasonShort} is not a rainy season here.</li>
                    ) : (
                      <>
                        <li>
                          <b>{seasonShort} in El Niño years:</b> {phaseText(row, "el_nino")}; <b>La Niña:</b> {phaseText(row, "la_nina")}
                          {row.season.minor && <span className="hint"> (a minor season here)</span>}.
                        </li>
                        <li>
                          <b>{seasonShort} in positive-IOD years:</b> {iodText(row, "positive")}; <b>negative IOD:</b> {iodText(row, "negative")}
                          <span className="hint"> (1982 on)</span>.
                        </li>
                        {row.season.driven.outlook && (
                          <li>
                            <b>{target}{s.driver === "iod" ? " (IOD-based)" : ""}:</b> {likelyText(row.season.driven.outlook)}
                            {row.season.driven.skill && (
                              <span className="hint">
                                {" "}· past skill {signed(row.season.driven.skill.rpss * 100, 0)}%{row.season.driven.skill.rpss < 0.05 ? " (weak)" : ""}
                              </span>
                            )}
                            <TercileBar t={row.season.driven.outlook} compact />
                          </li>
                        )}
                        {row.season.driven.outlook && s.calls_basis && <CallsLine dv={row.season.driven} basis={s.calls_basis} seasonShort={seasonShort} href={`/dashboard/track-record?season=${season}&region=${row.pcode}`} />}
                        {row.season.oceans && (
                          <li>
                            <b>Which ocean here:</b> {OCEAN_LABEL[row.season.oceans.leader]}{" "}
                            <span className="hint">
                              (past skill {oceansText(row.season.oceans)}, {row.season.oceans.n} seasons; the outlook follows the national choice)
                            </span>
                          </li>
                        )}
                      </>
                    )}
                  </ul>
                  {det.error ? (
                    <p className="hint">{det.error}</p>
                  ) : !d ? (
                    <p className="hint">Loading…</p>
                  ) : (
                    <>
                      {d.years.length > 0 && (
                        <>
                          <div className="region-chart-title">{seasonShort} rainfall every year vs normal</div>
                          <RegionYearsChart key={d.season} detail={d} />
                        </>
                      )}
                      {spiPoint && (
                        <>
                          <div className="region-chart-title">SPI-3, region average, last 10 years</div>
                          <SpiPointChart point={spiPoint} from={addMonths(lastSpi, -119)} selected={lastSpi} />
                        </>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          <Section
            id="reg-table"
            className="region-table-section"
            title="All regions"
            actions={
              <div className="scope-toggle" role="group" aria-label="Sort the table">
                <button className={sortBy === "value" ? "active" : ""} aria-pressed={sortBy === "value"} onClick={() => setSortBy("value")}>Sort by map value</button>
                <button className={sortBy === "name" ? "active" : ""} aria-pressed={sortBy === "name"} onClick={() => setSortBy("name")}>A–Z</button>
              </div>
            }
          >
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Table of all regions, scrolls sideways">
            <table className="regions-table sticky-first">
              <thead>
                <tr>
                  <th>Region</th>
                  <th>Now: SPI-3</th>
                  <th className="num">In drought</th>
                  {!on.error && <th>{now.label} onset: half started by</th>}
                  {!ds.error && <th className="num">Had a dry spell</th>}
                  <th className="num">{seasonShort} normal</th>
                  <th>{seasonShort} in El Niño years</th>
                  <th>in La Niña years</th>
                  <th>{target}{s.driver === "iod" ? " (IOD-based)" : ""}: below / near / above</th>
                  <th className="num">Past skill{s.driver === "iod" ? " (IOD)" : ""}</th>
                  {s.calls_basis && <th className="num">Past calls like it came</th>}
                  <th>Which ocean here</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.pcode} className={r.pcode === selected ? "selected" : undefined} onClick={() => setPicked(r.pcode)}>
                    <td>
                      <button type="button" className="link-btn" aria-current={r.pcode === selected ? "true" : undefined} onClick={() => setPicked(r.pcode)}>{r.name}</button>
                      {r.small && <span className="hint"> · small</span>}
                    </td>
                    <td>
                      {r.drought.spi3 == null ? (
                        <span className="hint">dry season</span>
                      ) : (
                        <>
                          <i className="spi-dot" style={{ background: SPI_SCALE.colors[binIndex(r.drought.spi3, SPI_SCALE)] }} /> {signed(r.drought.spi3, 2)}{" "}
                          <span className="hint">{spiClass(r.drought.spi3)}</span>
                        </>
                      )}
                    </td>
                    <td className="num">{r.drought.pct_in_drought == null ? "–" : `${r.drought.pct_in_drought}%`}</td>
                    {!on.error && <OnsetCell o={now.onset} st={now.onsetBy.get(r.pcode)?.stats ?? null} />}
                    {!ds.error && <SpellCell sp={now.spells} st={now.spellBy.get(r.pcode)?.stats ?? null} />}
                    <td className="num">
                      {r.season.normal_mm == null ? <span className="hint">no rainy season</span> : `${r.season.normal_mm} mm`}
                      {r.season.minor && r.season.normal_mm != null && <span className="hint"> · minor</span>}
                    </td>
                    <td>{r.season.normal_mm == null ? "–" : phaseText(r, "el_nino")}</td>
                    <td>{r.season.normal_mm == null ? "–" : phaseText(r, "la_nina")}</td>
                    <td className="col-odds">
                      {r.season.driven.outlook && r.season.normal_mm != null ? <TercileBar t={r.season.driven.outlook} compact /> : <span className="hint">–</span>}
                    </td>
                    <td className="num">
                      {r.season.driven.skill ? (
                        <span className={r.season.driven.skill.rpss < 0.05 ? "hint" : undefined}>{signed(r.season.driven.skill.rpss * 100, 0)}%</span>
                      ) : (
                        "–"
                      )}
                    </td>
                    {s.calls_basis && <CallsCell dv={r.season.driven} rainy={r.season.normal_mm != null} />}
                    <td className="col-nowrap">
                      {r.season.oceans && r.season.normal_mm != null ? (
                        <>
                          <i className="spi-dot" style={{ background: r.season.oceans.leader === "neither" ? "transparent" : OCEAN_HEX[r.season.oceans.leader], border: "1px solid var(--border)" }} />{" "}
                          {(["enso", "iod"] as const).map((k, i) => {
                            const o = r.season.oceans!;
                            const lead = o.leader === k;
                            return (
                              <span key={k} className={lead ? undefined : "hint"}>
                                {i ? " · " : ""}
                                {lead ? <b>{k.toUpperCase()} {pctS(o[k])}</b> : `${k.toUpperCase()} ${pctS(o[k])}`}
                              </span>
                            );
                          })}
                          {r.season.oceans.leader === "close" && <span className="hint"> (about equal)</span>}
                          {r.season.oceans.leader === "neither" && <span className="hint"> (neither)</span>}
                        </>
                      ) : (
                        <span className="hint">–</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </Section>

          <p className="hint source-note">
            Regions: {s.boundaries} (<a href={s.boundaries_url ?? "#"} target="_blank" rel="noreferrer">HDX</a>).
            {s.excluded.length > 0 && ` The area OCHA marks as ${s.excluded.map((e) => e.name.toLowerCase()).join(", ")} (${s.excluded.map((e) => `${e.area_km2.toLocaleString()} km²`).join(", ")}) is shown outlined and left out of the summaries.`}{" "}
            Rainfall: {s.source}.
          </p>
        </>
      )}
    </div>
  );
}

/** Under a region's live outlook: how often its past calls of the category favoured now came. */
function CallsLine({ dv, basis, seasonShort, href }: { dv: RegionRow["season"]["driven"]; basis: NonNullable<RegionsSummary["calls_basis"]>; seasonShort: string; href: string }) {
  if (dv.favoured_tie) {
    return <li><b>Past calls here:</b> <span className="hint">the top two chances tie, so there is no single call to check.</span></li>;
  }
  const rec = dv.calls?.now;
  const p = chanceNow(dv);
  if (dv.favoured == null || !rec || p == null) return null;
  const name = CAT_NAME[dv.favoured];
  const flag = callFlag(rec, p);
  const warn = flag === "less" || flag === "unsure";
  return (
    <li>
      <b>Past {name} calls here:</b> the outlook gives {name} {Math.round(p)}% now; such calls {cameText(rec)}
      {rec.calls > 0 && (
        <>
          {" "}–{" "}
          {warn ? (
            <span className="calls-flag"><span aria-hidden="true">⚠ </span>{FLAG_TEXT[flag]}</span>
          ) : (
            FLAG_TEXT[flag]
          )}
        </>
      )}
      . <span className="hint">({basisText(basis, seasonShort)}.)</span>{" "}
      <Link to={href} className="fig-link">Track record</Link>
    </li>
  );
}

/** "7/13" (past calls of the favoured category that came), flagged when they came less often than chance or than the chance given now. */
function CallsCell({ dv, rainy }: { dv: RegionRow["season"]["driven"]; rainy: boolean }) {
  const rec = dv.calls?.now;
  const p = chanceNow(dv);
  if (!rainy || !dv.outlook) return <td className="num hint">–</td>;
  if (dv.favoured_tie) return <td className="num hint">tie</td>;
  if (dv.favoured == null || !rec || p == null) return <td className="num hint">no call</td>;
  const flag = callFlag(rec, p);
  const warn = flag === "less" || flag === "unsure";
  const title = `Past ${CAT_NAME[dv.favoured]} calls ${cameText(rec)}${rec.calls ? `: ${FLAG_TEXT[flag]}` : ""}`;
  return (
    <td className="num col-nowrap" title={title}>
      {rec.calls ? `${rec.hits}/${rec.calls}` : "0/0"}
      {warn ? (
        <span className="calls-flag"> ⚠ {flag === "less" ? "below chance" : "too sure"}</span>
      ) : flag === "few" ? (
        <span className="hint"> few</span>
      ) : (
        <span className="hint"> {rec.pct}%</span>
      )}
    </td>
  );
}

function onsetHref(season: string, year: number, region?: string): string {
  return `/dashboard/onset?season=${season}&year=${year}${region ? `&region=${region}` : ""}`;
}

function spellsHref(season: string, year: number, region?: string): string {
  return `/dashboard/dry-spells?season=${season}&year=${year}${region ? `&region=${region}` : ""}`;
}

function OnsetCell({ o, st }: { o: OnsetOverview | null; st: OnsetArea["stats"] }) {
  if (!o) return <td className="hint">…</td>;
  if (!st) return <td className="hint">no regular onset</td>;
  const dot = <i className="spi-dot" style={{ background: onsetColor(onsetClass(st, o), seasonComplete(o)) }} />;
  return st.half_label ? (
    <td>
      {dot} {st.half_label} <span className="hint">{onsetWhen(st, o.tolerance_dekads)}</span>
    </td>
  ) : (
    <td>
      {dot} <span className="hint">under half ({st.started_pct}% started)</span>
    </td>
  );
}

function SpellCell({ sp, st }: { sp: SpellOverview | null; st: SpellArea["stats"] }) {
  if (!sp) return <td className="num hint">…</td>;
  if (!st || st.spell_pct == null) return <td className="num hint">–</td>;
  return (
    <td className="num">
      {st.spell_pct}%{st.normal_spell_pct != null && <span className="hint"> · avg {st.normal_spell_pct}%</span>}
    </td>
  );
}
