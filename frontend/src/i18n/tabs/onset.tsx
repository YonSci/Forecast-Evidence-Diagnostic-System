// Season onset tab (pages/dashboard/Onset.tsx) and its charts
// (components/season/OnsetCharts.tsx). Dekad labels ("1–10 Jun") arrive
// already in the interface language (months() on the page).
import type { ReactNode } from "react";
import type { Shape } from "../index";

/** "1 dekad", "2.5 dekads" for a signed offset. */
const dkEn = (a: number) => {
  const n = Math.abs(a);
  return `${n % 1 ? n.toFixed(1) : n} dekad${n === 1 ? "" : "s"}`;
};
const dkAm = (a: number) => {
  const n = Math.abs(a);
  return `${n % 1 ? n.toFixed(1) : n} አሥር ${n === 1 ? "ቀን" : "ቀናት"}`;
};

/** What the page summary needs, worked out on the page. */
export interface SummaryArgs {
  season: string;
  year: number;
  through: string;
  reached: number;
  nDekads: number;
  prelim: number;
  complete: boolean;
  e: {
    started: number;
    half: string | null;
    usualHalf: string | null;
    early: string;
    normal: string;
    late: string;
    lateWaiting: string;
    failed: string;
    anyFailed: boolean;
    continuing: number | null;
  } | null;
  enso: string | null;
}

/** One location's onset text. */
export interface PointArgs {
  season: string;
  rainy: boolean;
  minClim: number;
  continuing: boolean;
  preDekad: string;
  hasOnset: boolean;
  base: string;
  usual: string | null;
  started: boolean;
  onset: string | null;
  before: boolean;
  anom: number | null;
  tolerance: number;
  dry: number;
  dryMm: number;
  dryNormal: number | null;
  falseStarts: number;
  pending: string | null;
  complete: boolean;
}

/** An area's onset text; st null where the area has no regular onset. */
export interface AreaArgs {
  name: string;
  season: string;
  complete: boolean;
  st: { started: number; area: string; half: string | null; usualHalf: string | null } | null;
}

const en = {
  title: "Season onset",
  lead: "When the rains started this season at every place, against the usual date, and where they are late or have not yet come.",
  verdict: (season: string, year: number, place: string, started: number, complete: boolean, half: string | null, usual: string | null, anom: number | null) =>
    `${season} ${year}, ${place}: the rains ${complete ? "started" : "have started"} over ${started}% of the area` +
    (half
      ? `; half of it by ${half}${anom ? `, ${dkEn(anom)} ${anom < 0 ? "earlier" : "later"} than usual (${usual ?? "–"})` : anom === 0 ? ", as usual" : ""}`
      : usual
        ? `; half of it usually by ${usual}`
        : "") +
    ".",
  kEarly: "Early",
  kOnTime: "On time",
  kLate: "Late",
  kNotYet: "Not yet half",
  intro:
    "When the rains started this season at every location, against the usual date, with the share of each region where they have started, false starts and dry dekads after the start, and how early or late the rains came in past El Niño, La Niña and neutral seasons. From CHIRPS 10-day rainfall, updated every dekad.",
  bulletin: "Rainfall bulletin (print / PDF)",
  csvDekads: "Dekads",
  csvDekadsWhat: "where the rains had started, dekad by dekad",
  csvYears: "Years",
  csvYearsWhat: "the onset in every year since 1981",
  csvRegions: "Regions",
  csvRegionsWhat: "every region's onset",
  layerStatus: "Early / late",
  layerDate: "Start date",
  layerUsual: "Usual start",
  status: {
    early: "Early (more than a dekad)",
    normal: "About on time (within a dekad)",
    late: "Late (more than a dekad)",
    late_waiting: "Not started yet, already late",
    failed: "No onset this season",
    pending: "Possible start, not yet confirmed",
    waiting: "Not started yet, not due",
    continuing: "Rains usually under way when the season starts",
  } as Record<string, string>,
  // Map hover
  usualParen: (label: string) => ` (usually ${label})`,
  hoverContinuing: "Rains usually already under way when the season starts",
  hoverStarted: (label: string, a: number, usual: string) => `Started ${label}${a ? `, ${dkEn(a)} ${a < 0 ? "early" : "late"}` : ""}${usual}`,
  hoverFailed: (usual: string) => `No onset this season${usual}`,
  hoverPending: (usual: string) => `Possible start in the latest dekads${usual}`,
  hoverWaiting: (usual: string) => `Not started yet${usual}`,
  noData: "No dekadal rainfall for that season and year.",
  loadFailed: (err: string) => `Could not load the onset (${err}).`,
  loadingPage: "Loading the season onset…",
  summary: (a: SummaryArgs): ReactNode => (
    <>
      <b>{a.season} {a.year}</b>, data to {a.through} ({a.reached} of {a.nDekads} dekads
      {a.prelim > 0 && `, the last ${a.prelim === 1 ? "one" : a.prelim} preliminary`})
      {a.e ? (
        <>
          : the rains {a.complete ? "started" : "have started"} over <b>{a.e.started}%</b> of the area with a regular {a.season} onset
          {a.e.half ? (
            <>, reaching half of it by <b>{a.e.half}</b></>
          ) : (
            <>, under half of it{a.complete ? "" : " so far"}</>
          )}
          {a.e.usualHalf && <> against {a.e.usualHalf} usually</>}. Early over {a.e.early}, about on time over{" "}
          {a.e.normal}, late over {a.e.late}
          {!a.complete && <>; not started and already late over {a.e.lateWaiting}</>}
          {a.complete && a.e.anyFailed && <>; no onset at all over {a.e.failed}</>}.
          {a.e.continuing != null && a.e.continuing > 0 && (
            <span className="hint">
              {" "}Over {a.e.continuing}% of Ethiopia&apos;s {a.season} rainy area the rains are usually already under way when the season
              starts, so there is no onset to date there.
            </span>
          )}
        </>
      ) : (
        ": no area with a regular onset this season."
      )}
      {a.enso && <> ENSO this season: <b>{a.enso}</b>.</>}
    </>
  ),
  // Stat tiles
  tileStarted: (complete: boolean) => `of the onset area where the rains ${complete ? "started" : "have started"}`,
  notYet: "not yet",
  tileHalf: (anom: number | null, usual: string | null) =>
    `half the area started${anom ? ` (${dkEn(anom)} ${anom < 0 ? "early" : "late"})` : anom === 0 ? " (on time)" : ""}; usually ${usual ?? "–"}`,
  tileEarly: "started early (over a dekad before the usual date)",
  tileLate: (complete: boolean): string => (complete ? "late or no onset" : "late, or not started and already late"),
  noMap: "No map for this season.",
  rule: (server: string, _onsetMm: number, _followMm: number) => server.charAt(0).toLowerCase() + server.slice(1),
  mapHint: (rule: string, from: string, to: string, base: string, season: string, minClim: number) =>
    `Hover for the start date; click a location for its dekads. Onset: ${rule}, searched from ${from} to ${to}; usual date: the ${base} median. Blank: sea, outside the ${season} rains (under ${minClim} mm a season) or no regular onset (the rule met in under half of ${base}).`,
  // Date legend
  legDateTitle: (year: number) => `Dekad the rains started, ${year}`,
  legUsualTitle: (base: string) => `Usual start dekad (${base} median)`,
  beforeSeason: " (before the season)",
  before: "before",
  notStarted: "Not started",
  // Place detail
  detailTitle: (name: string, point: boolean) => `${name}: ${point ? "rain by dekad" : "where the rains have started"}`,
  noRainThere: "No rainfall data there.",
  pointText: (a: PointArgs): string => {
    if (!a.rainy) return `${a.season} is not a rainy season here (under ${a.minClim} mm normally).`;
    if (a.continuing) return `Here the rains are usually already under way when ${a.season} starts (${a.preDekad} or earlier), so there is no onset to date.`;
    if (!a.hasOnset) return `No regular ${a.season} onset here: the rule is met in under half of ${a.base}.`;
    const usual = a.usual ? ` The usual start is ${a.usual}.` : "";
    const dry = a.started
      ? ` ${a.dry} dry dekad${a.dry === 1 ? "" : "s"} (under ${a.dryMm} mm) since the start${a.dryNormal != null ? `, against ${a.dryNormal} on average over the same stretch` : ""}.`
      : "";
    const fs = a.falseStarts ? ` ${a.falseStarts === 1 ? "One false start" : `${a.falseStarts} false starts`} before it.` : "";
    if (a.started) {
      const when = a.anom == null || Math.abs(a.anom) <= a.tolerance ? "about on time" : `${dkEn(a.anom)} ${a.anom < 0 ? "early" : "late"}`;
      return `The rains started ${a.onset}${a.before ? " (before the season)" : ""}, ${when}.${usual}${fs}${dry}`;
    }
    if (a.pending != null) return `A possible start in ${a.pending}, to be confirmed by the next dekads.${usual}${fs}`;
    return `${a.complete ? "No onset this season." : "The rains have not started yet."}${usual}${fs}`;
  },
  areaText: (a: AreaArgs): string => {
    const st = a.st;
    if (!st) return `No part of ${a.name} has a regular ${a.season} onset.`;
    const half = st.half
      ? `half of it by ${st.half}${st.usualHalf ? ` (usually ${st.usualHalf})` : ""}`
      : `under half of it${a.complete ? "" : " so far"}${st.usualHalf ? ` (usually half by ${st.usualHalf})` : ""}`;
    return `The rains ${a.complete ? "started" : "have started"} over ${st.started}% of ${a.name}'s onset area (${st.area} of its ${a.season} rainy area), ${half}.`;
  },
  pointHistory: (season: string, from: number) => `Start date in every ${season} since ${from}`,
  areaHistory: (season: string, from: number) => `Dekad the rains reached half the area, every ${season} since ${from}`,
  byEnsoStart: "Start",
  byEnsoHalf: "Half the area started",
  // Regions table
  allRegions: (season: string, year: number) => `All regions, ${season} ${year}`,
  regionsHint: "Latest first · shares of each region's onset area · click a region for its chart",
  thOnsetArea: "Onset area",
  thStarted: "Started",
  thHalfBy: "Half started by",
  thUsually: "Usually",
  thEarly: "Early",
  thOnTime: "On time",
  thLate: "Late",
  thNotStartedLate: "Not started, late",
  thNoOnset: "No onset",
  onsetAreaTitle: "% of the region's rainy-season area with a regular onset",
  noRegular: (season: string) => `No regular ${season} onset`,
  readingTitle: "Reading the onset.",
  reading: (seasonLink: ReactNode, ensoLink: ReactNode): ReactNode => (
    <>
      The onset here is a rainfall rule, not a planting date: local practice and soils decide when farmers plant, and one rule cannot
      fit both the highlands and the lowlands. Dekads are 10 days, so a start one dekad off the usual date is within normal spread. A
      start found in the latest dekads is provisional until the dekads after it are out, and the newest ones are CHIRPS{" "}
      <i>preliminary</i> estimates. See the {seasonLink} tab for the rainfall totals and the{" "}
      {ensoLink} tab for ENSO&apos;s effect on the season&apos;s totals.
    </>
  ),
  seasonLink: "Season so far",
  ensoLink: "ENSO & Rainfall",
  source: (src: string, final: string, prelim: string | null) =>
    `Source: ${src}. Final dekads to ${final}${prelim ? `; preliminary dekads to ${prelim} from the Climate Hazards Center` : ""}. Region figures count the cells with a regular onset; the "half started by" date is the first dekad by which the rains had started over half of them.`,
  // Charts
  flagDry: "dry",
  flagFalse: "false start",
  rainSummary: (a: { season: string; year: number; place: string; through: string; onset: string | null; usual: string | null; falseStarts: number; dry: number; got: { rain: number; normal: number } | null }) =>
    `Rain each dekad of the ${a.season} ${a.year} season in ${a.place}, through ${a.through}. ${a.onset ? `The rains started in ${a.onset}` : "The rains have not started"}${a.usual ? `; they usually start in ${a.usual}` : ""}.${a.falseStarts ? ` False starts: ${a.falseStarts}.` : ""}${a.dry ? ` Dry dekads after the onset: ${a.dry}.` : ""}${a.got ? ` Rain so far ${a.got.rain} mm against a normal of ${a.got.normal} mm.` : ""}`,
  refUsual: "usual",
  refStart: "start",
  refHalf: "half",
  tipPrelim: " (preliminary)",
  tipNormal: "Normal:",
  tipStarted: "The rains started",
  tipUsual: (base: string) => `Usual start (${base} median)`,
  tipFalse: (mm: number) => `False start: under ${mm} mm in the next two dekads`,
  tipPending: "Possible start: waiting for the next dekads",
  tipDry: (mm: number) => `Dry dekad (under ${mm} mm) after the start`,
  legPaler: " (paler: preliminary)",
  legNormal: (base: string) => `Normal (${base})`,
  legThreshold: (mm: number) => `Onset threshold (${mm} mm)`,
  spreadSummary: (a: { place: string; season: string; year: number; last: { v: number | null; by: string; normal: number | null } | null; st: { half: string | null; usual: string | null } | null }) =>
    `Share of ${a.place}'s onset area where the ${a.season} ${a.year} rains had started, dekad by dekad.${a.last ? ` ${a.last.v}% by ${a.last.by}, against an average of ${a.last.normal ?? "–"}% by then.` : ""}${a.st ? ` Half the area ${a.st.half ? `had started by ${a.st.half}` : "has not started yet"}${a.st.usual ? `; usually by ${a.st.usual}` : ""}.` : ""}`,
  tipStartedBy: (by: string) => `Started by ${by}`,
  tipOfArea: " of the area",
  tipMayRise: " (may still rise)",
  tipAverage: (base: string) => `Average (${base}):`,
  tipSince: (a: number, b: number) => `Since 1981: ${a}–${b}%`,
  legDashedRise: " (dashed: can still rise)",
  legAverage: (base: string) => `Average (${base})`,
  legLowHigh: "Lowest to highest since 1981",
  tickNone: "none",
  historySummary: (y0: number, y1: number, place: string, usual: string | null, groups: { enso: string; median: string | null; n: number }[]) =>
    `Onset dekad in each year from ${y0} to ${y1} in ${place}${usual != null ? `; usually ${usual}` : ""}. ${groups.map((b) => `${b.enso} years: middle onset ${b.median ?? "none"} (${b.n} years)`).join("; ")}.`,
  tipNoOnset: "No onset",
  tipStartedAt: (point: boolean, label: string) => `${point ? "Started" : "Half the area started by"} ${label}`,
  tipSoFar: " (so far)",
  tipEnso: "ENSO:",
  legNoOnset: "× no onset",
  legUsualMedian: (base: string) => `Usual (${base} median)`,
  byEnsoHead: (what: string) => `${what}, by ENSO phase`,
  thSeasons: "seasons",
  thEarlyLc: "early",
  thAboutUsual: "about usual",
  thLateNone: "late or none",
  thMedian: "median",
  noOnsetCell: "no onset",
};

const am: Shape<typeof en> = {
  title: "የወቅቱ የዝናብ መጀመሪያ",
  lead: "በዚህ ወቅት ዝናቡ በየቦታው መቼ እንደጀመረ ከተለመደው ቀን ጋር ሲነጻጸር፣ እና የዘገየበት ወይም ገና ያልመጣበት።",
  verdict: (season, year, place, started, complete, half, usual, anom) =>
    `${season} ${year}፣ ${place}፦ ዝናቡ በ${started}% አካባቢ ${complete ? "ጀምሮ ነበር" : "ጀምሯል"}` +
    (half
      ? `፤ ግማሹ እስከ ${half}${anom ? `፣ ከተለመደው (${usual ?? "–"}) ${dkAm(anom)} ${anom < 0 ? "ቀደም ብሎ" : "ዘግይቶ"}` : anom === 0 ? "፣ እንደተለመደው" : ""}`
      : usual
        ? `፤ ግማሹ በተለምዶ እስከ ${usual}`
        : "") +
    "።",
  kEarly: "ቀደም ብሎ",
  kOnTime: "በጊዜው",
  kLate: "ዘግይቶ",
  kNotYet: "ግማሹ ገና",
  intro:
    "በዚህ ወቅት ዝናቡ በእያንዳንዱ ቦታ መቼ እንደጀመረ ከተለመደው ቀን ጋር ሲነጻጸር፣ ዝናቡ የጀመረበት የእያንዳንዱ ክልል ድርሻ፣ የውሸት ጅማሬዎችና ከጅማሬው በኋላ ያሉ ደረቅ አሥር ቀናት፣ እንዲሁም ባለፉ የኤል ኒኞ፣ የላ ኒና እና ገለልተኛ ወቅቶች ዝናቡ ምን ያህል ቀደም ብሎ ወይም ዘግይቶ እንደመጣ። ከCHIRPS የአሥር ቀን የዝናብ መረጃ፣ በየአሥር ቀኑ የሚዘመን።",
  bulletin: "የዝናብ መግለጫ (ለኅትመት / PDF)",
  csvDekads: "አሥር ቀናት",
  csvDekadsWhat: "ዝናቡ የጀመረበትን አካባቢ በየአሥር ቀኑ",
  csvYears: "ዓመታት",
  csvYearsWhat: "ከ1981 ወዲህ በእያንዳንዱ ዓመት የዝናቡን መጀመሪያ",
  csvRegions: "ክልሎች",
  csvRegionsWhat: "የሁሉንም ክልሎች የዝናብ መጀመሪያ",
  layerStatus: "ቀደም ያለ / የዘገየ",
  layerDate: "የጀመረበት ቀን",
  layerUsual: "የተለመደው መጀመሪያ",
  status: {
    early: "ቀደም ያለ (ከአንድ አሥር ቀን በላይ)",
    normal: "በጊዜው ገደማ (በአንድ አሥር ቀን ውስጥ)",
    late: "የዘገየ (ከአንድ አሥር ቀን በላይ)",
    late_waiting: "ገና አልጀመረም፣ ጊዜው አልፏል",
    failed: "በዚህ ወቅት የዝናብ መጀመሪያ የለም",
    pending: "ሊሆን የሚችል ጅማሬ፣ ገና ያልተረጋገጠ",
    waiting: "ገና አልጀመረም፣ ጊዜው አልደረሰም",
    continuing: "ወቅቱ ሲጀምር ዝናቡ በተለምዶ ቀድሞ የጀመረ",
  },
  usualParen: (label) => ` (በተለምዶ ${label})`,
  hoverContinuing: "ወቅቱ ሲጀምር ዝናቡ በተለምዶ ቀድሞ ይጀምራል",
  hoverStarted: (label, a, usual) => `የጀመረው ${label}${a ? `፣ ${dkAm(a)} ${a < 0 ? "ቀደም ብሎ" : "ዘግይቶ"}` : ""}${usual}`,
  hoverFailed: (usual) => `በዚህ ወቅት የዝናብ መጀመሪያ የለም${usual}`,
  hoverPending: (usual) => `በቅርብ አሥር ቀናት ሊሆን የሚችል ጅማሬ${usual}`,
  hoverWaiting: (usual) => `ገና አልጀመረም${usual}`,
  noData: "ለዚያ ወቅትና ዓመት የአሥር ቀን የዝናብ መረጃ የለም።",
  loadFailed: (err) => `የዝናብ መጀመሪያውን መጫን አልተቻለም (${err})።`,
  loadingPage: "የወቅቱ የዝናብ መጀመሪያ በመጫን ላይ…",
  summary: (a) => (
    <>
      <b>{a.season} {a.year}</b>፣ መረጃ እስከ {a.through} (ከ{a.nDekads} አሥር ቀናት {a.reached}
      {a.prelim > 0 && (a.prelim === 1 ? "፤ የመጨረሻው ቅድመ መረጃ" : `፤ የመጨረሻዎቹ ${a.prelim} ቅድመ መረጃ`)})
      {a.e ? (
        <>
          ፦ ዝናቡ መደበኛ የ{a.season} የዝናብ መጀመሪያ ካለው አካባቢ <b>{a.e.started}%</b> ላይ {a.complete ? "ጀመረ" : "ጀምሯል"}
          {a.e.half ? (
            <>፤ በ<b>{a.e.half}</b> ግማሹን ሸፍኗል</>
          ) : (
            <>፤ {a.complete ? "" : "እስካሁን "}ከግማሹ በታች ሸፍኗል</>
          )}
          {a.e.usualHalf && <> (በተለምዶ በ{a.e.usualHalf})</>}። ከአካባቢው {a.e.early} ላይ ቀደም ብሎ፣ {a.e.normal} ላይ በጊዜው ገደማ፣{" "}
          {a.e.late} ላይ ዘግይቶ ጀምሯል
          {!a.complete && <>፤ {a.e.lateWaiting} ላይ ገና አልጀመረም፣ ጊዜውም አልፏል</>}
          {a.complete && a.e.anyFailed && <>፤ {a.e.failed} ላይ ጨርሶ አልጀመረም</>}።
          {a.e.continuing != null && a.e.continuing > 0 && (
            <span className="hint">
              {" "}ከኢትዮጵያ የ{a.season} የዝናብ አካባቢ {a.e.continuing}% ላይ ወቅቱ ሲጀምር ዝናቡ በተለምዶ ቀድሞ የጀመረ ስለሆነ፣ እዚያ እስካሁን የሚለካ የዝናብ
              መጀመሪያ የለም።
            </span>
          )}
        </>
      ) : (
        "፦ በዚህ ወቅት መደበኛ የዝናብ መጀመሪያ ያለው አካባቢ የለም።"
      )}
      {a.enso && <> በዚህ ወቅት ኤንሶ፦ <b>{a.enso}</b>።</>}
    </>
  ),
  tileStarted: () => "ዝናቡ የጀመረበት የመጀመሪያ አካባቢ ድርሻ",
  notYet: "ገና",
  tileHalf: (anom, usual) =>
    `የአካባቢው ግማሽ የጀመረበት${anom ? ` (${dkAm(anom)} ${anom < 0 ? "ቀደም ብሎ" : "ዘግይቶ"})` : anom === 0 ? " (በጊዜው)" : ""}፤ በተለምዶ ${usual ?? "–"}`,
  tileEarly: "ቀደም ብሎ የጀመረበት (ከተለመደው ቀን ከአንድ አሥር ቀን በላይ ቀድሞ)",
  tileLate: (complete) => (complete ? "የዘገየ ወይም የዝናብ መጀመሪያ የሌለበት" : "የዘገየ፣ ወይም ገና ያልጀመረና ጊዜው ያለፈበት"),
  noMap: "ለዚህ ወቅት ካርታ የለም።",
  rule: (_server, onsetMm, followMm) =>
    `ቢያንስ ${onsetMm} ሚሜ ያገኘና በሚቀጥሉት ሁለት አሥር ቀናት ቢያንስ ${followMm} ሚሜ የተከተለው የመጀመሪያው አሥር ቀን (የFEWS NET የወቅት መጀመሪያ ደንብ)`,
  mapHint: (rule, from, to, base, season, minClim) =>
    `የጀመረበትን ቀን ለማየት ጠቋሚውን ያሳርፉ፤ የአንድን ቦታ አሥር ቀናት ለማየት ይጫኑ። የዝናብ መጀመሪያ፦ ${rule}፣ ከ${from} እስከ ${to} የተፈለገ፤ የተለመደው ቀን፦ የ${base} መካከለኛ። ባዶ፦ ባሕር፣ ከ${season} ዝናብ ውጪ (በወቅት ከ${minClim} ሚሜ በታች)፣ ወይም መደበኛ የዝናብ መጀመሪያ የሌለበት (ደንቡ የተሟላው ከ${base} ዓመታት ከግማሽ ባነሱት)።`,
  legDateTitle: (year) => `ዝናቡ የጀመረበት አሥር ቀን፣ ${year}`,
  legUsualTitle: (base) => `የተለመደው የመጀመሪያ አሥር ቀን (የ${base} መካከለኛ)`,
  beforeSeason: " (ከወቅቱ በፊት)",
  before: "በፊት",
  notStarted: "ያልጀመረ",
  detailTitle: (name, point) => `${name}፦ ${point ? "ዝናብ በየአሥር ቀኑ" : "ዝናቡ የጀመረበት"}`,
  noRainThere: "እዚያ የዝናብ መረጃ የለም።",
  pointText: (a) => {
    if (!a.rainy) return `${a.season} እዚህ የዝናብ ወቅት አይደለም (በመደበኛ ሁኔታ ከ${a.minClim} ሚሜ በታች)።`;
    if (a.continuing) return `እዚህ ${a.season} ሲጀምር (${a.preDekad} ወይም ከዚያ በፊት) ዝናቡ በተለምዶ ቀድሞ የጀመረ ነው፤ ስለዚህ እስካሁን የሚለካ የዝናብ መጀመሪያ የለም።`;
    if (!a.hasOnset) return `እዚህ መደበኛ የ${a.season} የዝናብ መጀመሪያ የለም፦ ደንቡ የሚሟላው ከ${a.base} ዓመታት ከግማሽ ባነሱት ብቻ ነው።`;
    const usual = a.usual ? ` የተለመደው መጀመሪያ ${a.usual} ነው።` : "";
    const dry = a.started
      ? ` ዝናቡ ከጀመረ ወዲህ ደረቅ አሥር ቀናት (ከ${a.dryMm} ሚሜ በታች)፦ ${a.dry}${a.dryNormal != null ? `፤ በተመሳሳይ ጊዜ አማካዩ ${a.dryNormal}` : ""}።`
      : "";
    const fs = a.falseStarts ? (a.falseStarts === 1 ? " ከዚያ በፊት አንድ የውሸት ጅማሬ ነበረ።" : ` ከዚያ በፊት ${a.falseStarts} የውሸት ጅማሬዎች ነበሩ።`) : "";
    if (a.started) {
      const when = a.anom == null || Math.abs(a.anom) <= a.tolerance ? "በጊዜው ገደማ" : `${dkAm(a.anom)} ${a.anom < 0 ? "ቀደም ብሎ" : "ዘግይቶ"}`;
      return `ዝናቡ በ${a.onset}${a.before ? " (ከወቅቱ በፊት)" : ""} ጀመረ፣ ${when}።${usual}${fs}${dry}`;
    }
    if (a.pending != null) return `በ${a.pending} ሊሆን የሚችል ጅማሬ አለ፤ በሚቀጥሉት አሥር ቀናት ይረጋገጣል።${usual}${fs}`;
    return `${a.complete ? "በዚህ ወቅት የዝናብ መጀመሪያ አልታየም።" : "ዝናቡ ገና አልጀመረም።"}${usual}${fs}`;
  },
  areaText: (a) => {
    const st = a.st;
    if (!st) return `በ${a.name} መደበኛ የ${a.season} የዝናብ መጀመሪያ ያለው አካባቢ የለም።`;
    const half = st.half
      ? `በ${st.half} ግማሹን ሸፍኗል${st.usualHalf ? ` (በተለምዶ በ${st.usualHalf})` : ""}`
      : `${a.complete ? "" : "እስካሁን "}ከግማሹ በታች ሸፍኗል${st.usualHalf ? ` (በተለምዶ ግማሹ በ${st.usualHalf})` : ""}`;
    return `ዝናቡ ከ${a.name} የመጀመሪያ አካባቢ (ከ${a.season} የዝናብ አካባቢው ${st.area}) ${st.started}% ላይ ${a.complete ? "ጀመረ" : "ጀምሯል"}፤ ${half}።`;
  },
  pointHistory: (season, from) => `ከ${from} ወዲህ በእያንዳንዱ ${season} ዝናቡ የጀመረበት ጊዜ`,
  areaHistory: (season, from) => `ከ${from} ወዲህ በእያንዳንዱ ${season} ዝናቡ የአካባቢውን ግማሽ የሸፈነበት አሥር ቀን`,
  byEnsoStart: "መጀመሪያ",
  byEnsoHalf: "የአካባቢው ግማሽ የጀመረበት",
  allRegions: (season, year) => `ሁሉም ክልሎች፣ ${season} ${year}`,
  regionsHint: "የዘገዩት መጀመሪያ · የእያንዳንዱ ክልል የመጀመሪያ አካባቢ ድርሻ · ገበታውን ለማየት ክልል ይጫኑ",
  thOnsetArea: "የመጀመሪያ አካባቢ",
  thStarted: "የጀመረበት",
  thHalfBy: "ግማሹ የጀመረበት",
  thUsually: "በተለምዶ",
  thEarly: "ቀደም ያለ",
  thOnTime: "በጊዜው",
  thLate: "የዘገየ",
  thNotStartedLate: "ያልጀመረ፣ የዘገየ",
  thNoOnset: "ያልጀመረ",
  onsetAreaTitle: "መደበኛ የዝናብ መጀመሪያ ያለው የክልሉ የዝናብ ወቅት አካባቢ %",
  noRegular: (season) => `መደበኛ የ${season} የዝናብ መጀመሪያ የለም`,
  readingTitle: "የዝናብ መጀመሪያውን እንዴት ማንበብ እንደሚቻል።",
  reading: (seasonLink, ensoLink) => (
    <>
      እዚህ ያለው የዝናብ መጀመሪያ የዝናብ ደንብ እንጂ የመዝሪያ ቀን አይደለም፦ አርሶ አደሮች መቼ እንደሚዘሩ የሚወስኑት የአካባቢው ልምድና አፈሩ ናቸው፤ አንድ ደንብ ደጋውንም
      ቆላውንም ሊስማማ አይችልም። አንድ አሥር ቀን 10 ቀናት ስለሆነ፣ ከተለመደው ቀን በአንድ አሥር ቀን የራቀ ጅማሬ በመደበኛ ልዩነት ውስጥ ነው። በቅርብ አሥር ቀናት
      የተገኘ ጅማሬ ከእሱ በኋላ ያሉት አሥር ቀናት እስኪወጡ ጊዜያዊ ነው፤ አዲሶቹም የCHIRPS <i>ቅድመ</i> ግምቶች ናቸው። ለዝናብ ድምሮች የ{seasonLink} ገጽን፣ ኤንሶ በወቅቱ
      ድምሮች ላይ ላለው ተጽዕኖ ደግሞ የ{ensoLink} ገጽን ይመልከቱ።
    </>
  ),
  seasonLink: "ወቅቱ እስካሁን",
  ensoLink: "ኤንሶ እና ዝናብ",
  source: (src, final, prelim) =>
    `ምንጭ፦ ${src}። የመጨረሻ አሥር ቀናት እስከ ${final}${prelim ? `፤ ቅድመ አሥር ቀናት እስከ ${prelim} ከClimate Hazards Center` : ""}። የክልል አሃዞች መደበኛ የዝናብ መጀመሪያ ያላቸውን ሴሎች ይቆጥራሉ፤ "ግማሹ የጀመረበት" ቀን ዝናቡ ከሴሎቹ ግማሽ በላይ ላይ የጀመረበት የመጀመሪያው አሥር ቀን ነው።`,
  flagDry: "ደረቅ",
  flagFalse: "የውሸት ጅማሬ",
  rainSummary: (a) =>
    `በ${a.place} የ${a.season} ${a.year} ወቅት በየአሥር ቀኑ የዘነበው ዝናብ፣ እስከ ${a.through}። ${a.onset ? `ዝናቡ በ${a.onset} ጀመረ` : "ዝናቡ ገና አልጀመረም"}${a.usual ? `፤ በተለምዶ በ${a.usual} ይጀምራል` : ""}።${a.falseStarts ? ` የውሸት ጅማሬዎች፦ ${a.falseStarts}።` : ""}${a.dry ? ` ከጅማሬው በኋላ ደረቅ አሥር ቀናት፦ ${a.dry}።` : ""}${a.got ? ` እስካሁን የዘነበው ${a.got.rain} ሚሜ፣ ከመደበኛው ${a.got.normal} ሚሜ ጋር ሲነጻጸር።` : ""}`,
  refUsual: "የተለመደ",
  refStart: "ጅማሬ",
  refHalf: "ግማሽ",
  tipPrelim: " (ቅድመ መረጃ)",
  tipNormal: "መደበኛ፦",
  tipStarted: "ዝናቡ ጀመረ",
  tipUsual: (base) => `የተለመደው መጀመሪያ (የ${base} መካከለኛ)`,
  tipFalse: (mm) => `የውሸት ጅማሬ፦ በሚቀጥሉት ሁለት አሥር ቀናት ከ${mm} ሚሜ በታች`,
  tipPending: "ሊሆን የሚችል ጅማሬ፦ የሚቀጥሉትን አሥር ቀናት በመጠበቅ ላይ",
  tipDry: (mm) => `ከጅማሬው በኋላ ደረቅ አሥር ቀን (ከ${mm} ሚሜ በታች)`,
  legPaler: " (ፈዛዛ፦ ቅድመ መረጃ)",
  legNormal: (base) => `መደበኛ (${base})`,
  legThreshold: (mm) => `የመጀመሪያ ወሰን (${mm} ሚሜ)`,
  spreadSummary: (a) =>
    `የ${a.season} ${a.year} ዝናብ የጀመረበት የ${a.place} የመጀመሪያ አካባቢ ድርሻ፣ በየአሥር ቀኑ።${a.last ? ` እስከ ${a.last.by} ${a.last.v}%፣ እስከዚያ ድረስ ካለው አማካይ ${a.last.normal ?? "–"}% ጋር ሲነጻጸር።` : ""}${a.st ? ` የአካባቢው ግማሽ ${a.st.half ? `እስከ ${a.st.half} ጀምሯል` : "ገና አልጀመረም"}${a.st.usual ? `፤ በተለምዶ እስከ ${a.st.usual}` : ""}።` : ""}`,
  tipStartedBy: (by) => `እስከ ${by} የጀመረበት`,
  tipOfArea: " ከአካባቢው",
  tipMayRise: " (አሁንም ሊጨምር ይችላል)",
  tipAverage: (base) => `አማካይ (${base})፦`,
  tipSince: (a, b) => `ከ1981 ወዲህ፦ ${a}–${b}%`,
  legDashedRise: " (ሰረዝ፦ አሁንም ሊጨምር ይችላል)",
  legAverage: (base) => `አማካይ (${base})`,
  legLowHigh: "ከ1981 ወዲህ ከዝቅተኛው እስከ ከፍተኛው",
  tickNone: "የለም",
  historySummary: (y0, y1, place, usual, groups) =>
    `በ${place} ከ${y0} እስከ ${y1} በእያንዳንዱ ዓመት የዝናብ መጀመሪያ አሥር ቀን${usual != null ? `፤ በተለምዶ ${usual}` : ""}። ${groups.map((b) => `የ${b.enso} ዓመታት፦ መካከለኛ መጀመሪያ ${b.median ?? "የለም"} (${b.n} ዓመታት)`).join("፤ ")}።`,
  tipNoOnset: "የዝናብ መጀመሪያ የለም",
  tipStartedAt: (point, label) => `${point ? "የጀመረው" : "የአካባቢው ግማሽ የጀመረው እስከ"} ${label}`,
  tipSoFar: " (እስካሁን)",
  tipEnso: "ኤንሶ፦",
  legNoOnset: "× የዝናብ መጀመሪያ የለም",
  legUsualMedian: (base) => `የተለመደ (የ${base} መካከለኛ)`,
  byEnsoHead: (what) => `${what}፣ በኤንሶ ደረጃ`,
  thSeasons: "ወቅቶች",
  thEarlyLc: "ቀደም ያለ",
  thAboutUsual: "በተለመደው ገደማ",
  thLateNone: "የዘገየ ወይም የሌለ",
  thMedian: "መካከለኛ",
  noOnsetCell: "የዝናብ መጀመሪያ የለም",
};

export const onset = { en, am };
