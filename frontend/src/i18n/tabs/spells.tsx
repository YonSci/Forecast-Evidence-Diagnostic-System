// Dry spells tab (pages/dashboard/DrySpells.tsx) and its charts
// (components/season/SpellCharts.tsx).
import type { ReactNode } from "react";
import type { Shape } from "../index";

const ordEn = (n: number) => {
  const t = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${t}`;
};
/** "2 dekads" / "3 dekads" / "none". */
const runEn = (n: number) => (n <= 0 ? "none" : n >= 3 ? `${n} dekads` : `${n} dekad${n === 1 ? "" : "s"}`);
const runAm = (n: number) => (n <= 0 ? "የለም" : n === 1 ? "1 አሥር ቀን" : `${n} አሥር ቀናት`);
const pctS = (v: number | null | undefined) => (v == null ? "–" : `${v}%`);

/** What the page summary needs, worked out on the page. */
export interface SummaryArgs {
  season: string;
  year: number;
  through: string;
  reached: number;
  nDekads: number;
  prelim: number;
  complete: boolean;
  /** Ethiopia's figures, or null before the rains have started. */
  e: { spell: number; normal: number | null; rank: number | null; of: number; now: string; dryNow: string } | null;
  enso: string | null;
}

/** A location's sentence under the detail heading. */
export interface PointArgs {
  monitored: boolean;
  started: boolean;
  continuing: boolean;
  /** The dekad the rains started, or null if they started before the season. */
  onset: string | null;
  season: string;
  base: string;
  longest: number;
  isSpell: boolean;
  rarity: number | null;
  now: number;
  complete: boolean;
}

/** An area's figures, for its sentence. */
export interface AreaArgs {
  place: string;
  season: string;
  complete: boolean;
  st: {
    spell_pct: number | null;
    normal_spell_pct: number | null;
    spell_now_pct: number | null;
    el_nino: number | null;
    la_nina: number | null;
  } | null;
}

/** The server's rule, and the numbers in it, for the map hint. */
export interface RuleArgs {
  rule: string;
  dryFraction: number;
  wetMm: number;
  spell: number;
  base: string;
}

const en = {
  title: "Dry spells",
  lead: "Where the rains, once started, have broken into dry spells, against 1991–2020 and past El Niño and La Niña seasons.",
  verdictSoFar: (season: string, year: number, through: string, place: string, spell: number, normal: number | null) =>
    `${season} ${year} to ${through}, ${place}: ${spell}% of the area has had a dry spell${normal != null ? `, against ${normal}% in an average ${season} by now` : ""}.`,
  verdictDone: (season: string, year: number, place: string, spell: number, normal: number | null) =>
    `${season} ${year}, ${place}: ${spell}% of the area had a dry spell${normal != null ? `, against ${normal}% in an average ${season}` : ""}.`,
  kMore: "More than usual",
  kFewer: "Fewer than usual",
  kSame: "As usual",
  intro:
    "Breaks in the rains after they have started: dekads (10 days) with under half their normal rain, and spells of two or more in a row, at every location and for each region, against an average season and past El Niño and La Niña seasons. From CHIRPS 10-day rainfall, updated every dekad.",
  bulletin: "Rainfall bulletin (print / PDF)",
  csvDekads: "Dekads",
  csvDekadsWhat: "dry spells, dekad by dekad",
  csvYears: "Years",
  csvYearsWhat: "dry spells in every year since 1981",
  csvRegions: "Regions",
  csvRegionsWhat: "every region's dry spells",
  layerLongest: "Longest so far",
  layerNow: "Dry now",
  layerRarity: "How unusual",
  seasonOver: "The season is over",
  noData: "No dekadal rainfall for that season and year.",
  loadFailed: (err: string) => `Could not load the dry spells (${err}).`,
  loadingPage: "Loading the dry spells…",
  run: runEn,
  /** A run, with "or more" on the top class (3 stands for 3 or more). */
  runMore: (n: number) => `${runEn(n)}${n >= 3 ? " or more" : ""}`,
  // Map legend classes
  clsNotStarted: "Rains not started",
  clsNowNotDry: "Latest dekad not dry",
  clsNoDry: "No dry dekad",
  clsOne: "1 dry dekad",
  clsTwo: "2 in a row (a dry spell)",
  clsThree: "3 or more in a row",
  rarRare: "Rare: under 10% of seasons",
  rarUnusual: "Unusual: 10–33%",
  rarCommon: "Common: 33% or more",
  legLongest: "Longest run of dry dekads so far",
  legNow: (through: string) => `Run of dry dekads going on at ${through}`,
  legRarity: (base: string) => `How many ${base} seasons had a run as long by this point`,
  // Map hover
  hoverNotStarted: "The rains have not started here yet",
  hoverLongest: (run: string) => `Longest run of dry dekads: ${run}`,
  hoverNow: (run: string) => `now: ${run}`,
  hoverLatestNotDry: "latest dekad not dry",
  hoverRarity: (r: number, base: string) => `${r}% of ${base} seasons had one as long`,
  noMap: "No map for this season.",
  rule: (a: RuleArgs) => a.rule,
  mapHint: (rule: string, season: string) =>
    `Hover for the numbers; click a location for its dekads. ${rule} Counted from the dekad after the rains started (Season onset tab); where the rains are usually already under way when the season starts, from its first dekad. Blank: sea, outside the ${season} rains or no regular onset.`,
  // Summary and tiles
  summary: (a: SummaryArgs): ReactNode => (
    <>
      <b>{a.season} {a.year}</b>, data to {a.through} ({a.reached} of {a.nDekads} dekads
      {a.prelim > 0 && `, the last ${a.prelim === 1 ? "one" : a.prelim} preliminary`})
      {a.e ? (
        <>
          : {a.complete ? "" : "so far "}<b>{a.e.spell}%</b> of the area where the rains {a.complete ? "had started" : "have started"}{" "}
          {a.complete ? "had" : "has had"} a dry spell (two or more dekads in a row with under half their normal rain), against{" "}
          {a.e.normal}% in an average season{a.complete ? "" : " by this point"}
          {a.e.rank != null && (
            <>, the {a.e.rank === 1 ? "" : `${ordEn(a.e.rank)}-`}most widespread in {a.e.of} years</>
          )}
          .{!a.complete && <> <b>{a.e.now}</b> is in one now and {a.e.dryNow} had a dry latest dekad.</>}
        </>
      ) : (
        ": the rains have not started yet over the area where they usually start."
      )}
      {a.enso && <> ENSO this season: <b>{a.enso}</b>.</>}
    </>
  ),
  lastNotCount: (mm: number) => ` The latest dekad normally brings under ${mm} mm almost everywhere, so it does not count.`,
  tileHad: (complete: boolean) => `of the started area ${complete ? "had" : "has had"} a dry spell`,
  tileAverage: (base: string, complete: boolean) => `in an average season (${base})${complete ? "" : " by now"}`,
  tileElNino: (complete: boolean) => `on average in El Niño seasons${complete ? "" : " by now"}`,
  tileNow: "in a dry spell now",
  tileLaNina: "on average in La Niña seasons",
  // Detail card
  detailTitle: (name: string, point: boolean) => `${name}: ${point ? "rain by dekad" : "share in a dry spell"}`,
  noRainThere: "No rainfall data there.",
  pointText: (a: PointArgs) => {
    if (!a.monitored) return `No regular ${a.season} rains here (outside the season's rains, or the rains start in under half of ${a.base}), so dry spells are not tracked.`;
    if (!a.started) return `The rains have not started here yet this ${a.season}, so there is no dry spell to count.`;
    const start = a.continuing
      ? `The rains are usually already under way when ${a.season} starts.`
      : a.onset != null
        ? `The rains started ${a.onset}.`
        : "The rains started before the season.";
    let text = `${start} Longest run of dry dekads ${a.complete ? "this season" : "so far"}: ${runEn(a.longest)}`;
    text += a.isSpell ? " (a dry spell)." : ".";
    if (a.rarity != null) text += ` ${a.rarity}% of ${a.base} seasons had a run at least as long${a.complete ? "" : " by this point"}.`;
    if (!a.complete) text += a.now > 0 ? ` The latest ${a.now === 1 ? "dekad was" : `${a.now} dekads were`} dry.` : "";
    return text;
  },
  areaText: (a: AreaArgs) => {
    const st = a.st;
    if (!st) return `No regular ${a.season} rains in ${a.place}.`;
    if (st.spell_pct == null) return `The rains have not started yet in ${a.place}.`;
    let text = `${a.complete ? "" : "So far "}${st.spell_pct}% of the part of ${a.place} where the rains ${a.complete ? "had" : "have"} started ${a.complete ? "had" : "has had"} a dry spell, against ${pctS(st.normal_spell_pct)} in an average season, ${pctS(st.el_nino)} in El Niño and ${pctS(st.la_nina)} in La Niña seasons${a.complete ? "" : " by this point"}.`;
    if (!a.complete && st.spell_now_pct != null) text += ` ${st.spell_now_pct}% is in one now.`;
    text += " The chart shows the share in a dry spell at each dekad.";
    return text;
  },
  histPoint: (season: string, from: number) => `Longest run of dry dekads, every ${season} since ${from}`,
  histArea: (season: string, from: number) => `Share of the started area with a dry spell, every ${season} since ${from}`,
  thEnso: "ENSO phase",
  thSeasons: "Seasons",
  thWith: "With a dry spell",
  // Regions table
  allRegions: (season: string, year: number) => `All regions, ${season} ${year}`,
  tableHint: (complete: boolean) =>
    `Most widespread first (small regions last) · shares of the part of each region where the rains ${complete ? "had" : "have"} started · click a region for its chart`,
  thStarted: "Rains started",
  thHad: "Had a dry spell",
  thAverage: (complete: boolean) => `Average${complete ? "" : " by now"}`,
  thElNino: "El Niño average",
  thLaNina: "La Niña average",
  thNow: "In one now",
  noRegular: (season: string) => `No ${season} rains with a regular start`,
  // Callout and source
  readingTitle: "Reading dry spells.",
  reading: (wetMm: number, onset: ReactNode, season: ReactNode): ReactNode => (
    <>
      A dekad is 10 days, so this finds breaks of about three weeks or more; shorter dry spells within a dekad, which can still hurt a
      crop at flowering, do not show. &quot;Dry&quot; is measured against each place&apos;s own normal, so a dry dekad in the wet
      highlands may still bring more rain than a normal one in the lowlands. Dekads that normally bring under {wetMm} mm,
      mostly at the start and end of the season, are left out, as dry ones there are expected. The newest dekads are CHIRPS{" "}
      <i>preliminary</i> estimates. See {onset} for when the rains started and{" "}
      {season} for the rainfall totals.
    </>
  ),
  onsetLink: "Season onset",
  seasonLink: "Season so far",
  source: (src: string, final: string, prelim: string | null) =>
    `Source: ${src}. Final dekads to ${final}${prelim ? `; preliminary dekads to ${prelim} from the Climate Hazards Center` : ""}. Region figures are area-weighted over the cells where the rains had started; El Niño and La Niña averages are over the complete seasons of each phase since 1981.`,
  // Charts
  mm: "mm",
  sep: ": ",
  rainSummary: (a: { season: string; year: number; place: string; through: string; continuing: boolean; onset: string | null; started: boolean; longest: number; normalLongest: number | null; now: number }) =>
    `Rain each dekad of the ${a.season} ${a.year} season in ${a.place}, through ${a.through}. ${a.continuing ? "Rains are usually already under way when the season starts." : a.onset ? `The rains started in ${a.onset}.` : "The rains have not started."} ${a.started ? `Longest dry spell so far: ${a.longest} dekad${a.longest === 1 ? "" : "s"}${a.normalLongest != null ? `, against a usual ${a.normalLongest}` : ""}${a.now > 0 ? `; dry for the last ${a.now}` : ""}.` : ""}`,
  barSpell: "spell",
  barDry: "dry",
  startLabel: "start",
  tipRain: (year: number, rain: number | null): ReactNode => (
    <>
      {year}: <b>{rain ?? "–"} mm</b>
    </>
  ),
  tipPrelim: " (preliminary)",
  tipNormal: (normal: number, half: number | null) => `Normal: ${normal} mm${half != null ? ` · dry under ${half} mm` : ""}`,
  tipStarted: "The rains started",
  tipDry: "Dry dekad",
  tipPartSpell: ", part of a dry spell",
  tipNotCounted: (mm: number) => `Normally under ${mm} mm: not counted`,
  tipBefore: "Before the rains started: not counted",
  legYear: (year: number, prelim: boolean) => `${year} (pale: not counted${prelim ? " or preliminary" : ""})`,
  legDry: "Dry dekad (under half the normal)",
  legSpell: (n: number) => `Dry spell (${n}+ in a row)`,
  legNormal: (base: string) => `Normal (${base})`,
  legDryLine: "Dry line (half the normal)",
  average: (base: string) => `Average ${base}`,
  elNinoSeasons: "El Niño seasons",
  laNinaSeasons: "La Niña seasons",
  areaSummary: (a: { place: string; season: string; year: number; last: { now: number | null; label: string; normal: number | null } | null; spell: number | null; normalSpell: number | null }) =>
    `Share of ${a.place} in a dry spell, dekad by dekad, ${a.season} ${a.year}.${a.last ? ` ${a.last.now}% in ${a.last.label}, against an average of ${a.last.normal ?? "–"}%.` : ""}${a.spell != null ? ` ${a.spell}% has had a dry spell this season${a.normalSpell != null ? `, against a usual ${a.normalSpell}%` : ""}.` : ""}`,
  tipShare: "Share of the started area in a dry spell",
  histSummary: (a: { point: boolean; from: number; to: number; place: string; peak: { v: number | null; year: number } | null; mine: { v: number; done: boolean } | null; year: number }) =>
    `${a.point ? "Longest dry spell, in dekads," : "Share of the area with a dry spell"} in each season from ${a.from} to ${a.to} in ${a.place}.${a.peak ? ` Highest: ${a.peak.v}${a.point ? "" : "%"} in ${a.peak.year}.` : ""}${a.mine ? ` ${a.year}: ${a.mine.v}${a.point ? "" : "%"}${a.mine.done ? "" : " so far"}.` : ""}`,
  tipSoFar: " (so far)",
  tipNoStart: "Rains did not start",
  tipLongest: (run: string) => `Longest run of dry dekads: ${run}`,
  tipShareHad: (v: number | null) => `${v ?? "–"}% of the started area had a dry spell`,
  tipEnso: (phase: string) => `ENSO: ${phase}`,
  histLegend: (point: boolean, year: number) =>
    `${point ? "Bars: longest run of dry dekads (dekads)" : "Bars: % of the started area with a dry spell"}; outlined: ${year}`,
};

const am: Shape<typeof en> = {
  title: "ደረቅ ጊዜያት",
  lead: "ዝናቡ ከጀመረ በኋላ በደረቅ ጊዜያት የተቋረጠበት፣ ከ1991–2020 እና ከቀደሙት የኤል ኒኞ እና የላ ኒና ወቅቶች ጋር ሲነጻጸር።",
  verdictSoFar: (season, year, through, place, spell, normal) =>
    `${season} ${year} እስከ ${through}፣ ${place}፦ ከአካባቢው ${spell}% ደረቅ ጊዜ አጋጥሞታል${normal != null ? `፤ በአማካይ ${season} እስከዚህ ጊዜ ${normal}%` : ""}።`,
  verdictDone: (season, year, place, spell, normal) =>
    `${season} ${year}፣ ${place}፦ ከአካባቢው ${spell}% ደረቅ ጊዜ አጋጥሞት ነበር${normal != null ? `፤ በአማካይ ${season} ${normal}%` : ""}።`,
  kMore: "ከወትሮው የበዛ",
  kFewer: "ከወትሮው ያነሰ",
  kSame: "እንደ ወትሮው",
  intro:
    "ዝናቡ ከጀመረ በኋላ የሚከሰቱ የዝናብ መቋረጦች፦ ከመደበኛ ዝናባቸው ግማሽ በታች ያገኙ አሥር ቀናት (10 ቀናት)፣ እና በተከታታይ ሁለት ወይም ከዚያ በላይ የሆኑ ደረቅ ጊዜያት፣ በእያንዳንዱ ቦታና ለእያንዳንዱ ክልል፣ ከአማካይ ወቅትና ካለፉ የኤል ኒኞና የላ ኒና ወቅቶች ጋር ሲነጻጸሩ። ከCHIRPS የአሥር ቀን የዝናብ መረጃ፣ በየአሥር ቀኑ የሚዘመን።",
  bulletin: "የዝናብ መግለጫ (ለኅትመት / PDF)",
  csvDekads: "አሥር ቀናት",
  csvDekadsWhat: "ደረቅ ጊዜያትን በየአሥር ቀኑ",
  csvYears: "ዓመታት",
  csvYearsWhat: "ከ1981 ወዲህ በእያንዳንዱ ዓመት የነበሩ ደረቅ ጊዜያትን",
  csvRegions: "ክልሎች",
  csvRegionsWhat: "የሁሉንም ክልሎች ደረቅ ጊዜያት",
  layerLongest: "እስካሁን ረጅሙ",
  layerNow: "አሁን ደረቅ",
  layerRarity: "ምን ያህል ያልተለመደ",
  seasonOver: "ወቅቱ አብቅቷል",
  noData: "ለዚያ ወቅትና ዓመት የአሥር ቀን የዝናብ መረጃ የለም።",
  loadFailed: (err) => `ደረቅ ጊዜያቱን መጫን አልተቻለም (${err})።`,
  loadingPage: "ደረቅ ጊዜያቱ በመጫን ላይ…",
  run: runAm,
  runMore: (n) => `${runAm(n)}${n >= 3 ? " ወይም ከዚያ በላይ" : ""}`,
  clsNotStarted: "ዝናቡ አልጀመረም",
  clsNowNotDry: "የመጨረሻው አሥር ቀን ደረቅ አይደለም",
  clsNoDry: "ደረቅ አሥር ቀን የለም",
  clsOne: "1 ደረቅ አሥር ቀን",
  clsTwo: "2 በተከታታይ (ደረቅ ጊዜ)",
  clsThree: "3 ወይም ከዚያ በላይ በተከታታይ",
  rarRare: "ብርቅ፦ ከወቅቶች ከ10% በታች",
  rarUnusual: "ያልተለመደ፦ 10–33%",
  rarCommon: "የተለመደ፦ 33% ወይም ከዚያ በላይ",
  legLongest: "እስካሁን ረጅሙ ተከታታይ ደረቅ አሥር ቀናት",
  legNow: (through) => `በ${through} ላይ እየቀጠሉ ያሉ ተከታታይ ደረቅ አሥር ቀናት`,
  legRarity: (base) => `እስከዚህ ጊዜ ድረስ ይህን ያህል ረጅም ተከታታይ ደረቅ አሥር ቀናት የነበራቸው የ${base} ወቅቶች ድርሻ`,
  hoverNotStarted: "ዝናቡ እዚህ ገና አልጀመረም",
  hoverLongest: (run) => `ረጅሙ ተከታታይ ደረቅ አሥር ቀናት፦ ${run}`,
  hoverNow: (run) => `አሁን፦ ${run}`,
  hoverLatestNotDry: "የመጨረሻው አሥር ቀን ደረቅ አልነበረም",
  hoverRarity: (r, base) => `ከ${base} ወቅቶች ${r}% ይህን ያህል ረጅም ነበራቸው`,
  noMap: "ለዚህ ወቅት ካርታ የለም።",
  rule: (a) =>
    `ደረቅ አሥር ቀን፦ ዝናቡ ከጀመረ በኋላ፣ በመደበኛ ሁኔታ ቢያንስ ${a.wetMm} ሚሜ በሚያመጣ አሥር ቀን ውስጥ ከመደበኛ ዝናቡ (${a.base}) ${a.dryFraction === 0.5 ? "ግማሽ" : `${Math.round(a.dryFraction * 100)}%`} በታች ሲዘንብ። ደረቅ ጊዜ፦ በተከታታይ ${a.spell} ወይም ከዚያ በላይ ደረቅ አሥር ቀናት።`,
  mapHint: (rule, season) =>
    `ቁጥሮቹን ለማየት ጠቋሚውን ያሳርፉ፤ የአንድን ቦታ አሥር ቀናት ለማየት ይጫኑ። ${rule} የሚቆጠረው ዝናቡ ከጀመረበት ቀጣይ አሥር ቀን ጀምሮ ነው (የዝናብ መጀመሪያ ገጽ)፤ ወቅቱ ሲጀምር ዝናቡ አብዛኛውን ጊዜ ቀድሞ በሚጀምርበት ቦታ ደግሞ ከወቅቱ የመጀመሪያው አሥር ቀን ጀምሮ። ባዶ፦ ባሕር፣ ከ${season} ዝናብ ውጪ፣ ወይም መደበኛ የዝናብ መጀመሪያ የሌለው።`,
  summary: (a) => (
    <>
      <b>{a.season} {a.year}</b>፣ መረጃ እስከ {a.through} (ከ{a.nDekads} አሥር ቀናት {a.reached}
      {a.prelim > 0 && `፤ የመጨረሻዎቹ ${a.prelim} ቅድመ መረጃ`})
      {a.e ? (
        <>
          ፦ {a.complete ? "" : "እስካሁን "}ዝናቡ ከጀመረበት አካባቢ <b>{a.e.spell}%</b> ደረቅ ጊዜ {a.complete ? "ገጥሞት ነበር" : "ገጥሞታል"} (በተከታታይ
          ሁለት ወይም ከዚያ በላይ አሥር ቀናት ከመደበኛ ዝናባቸው ግማሽ በታች)፤ በአማካይ ወቅት{a.complete ? "" : " እስከዚህ ጊዜ"} ከሚታየው {a.e.normal}% ጋር
          ሲነጻጸር
          {a.e.rank != null && (
            <>፤ በ{a.e.of} ዓመታት ውስጥ {a.e.rank === 1 ? "" : `${a.e.rank}ኛው `}በጣም የተስፋፋው</>
          )}
          ።{!a.complete && <> አሁን <b>{a.e.now}</b> በደረቅ ጊዜ ውስጥ ነው፤ {a.e.dryNow} ደግሞ የመጨረሻው አሥር ቀን ደረቅ ነበር።</>}
        </>
      ) : (
        "፦ ዝናቡ አብዛኛውን ጊዜ በሚጀምርበት አካባቢ እስካሁን አልጀመረም።"
      )}
      {a.enso && <> በዚህ ወቅት ኤንሶ፦ <b>{a.enso}</b>።</>}
    </>
  ),
  lastNotCount: (mm) => ` የመጨረሻው አሥር ቀን በመደበኛ ሁኔታ በሁሉም ቦታ ማለት ይቻላል ከ${mm} ሚሜ በታች ስለሚያመጣ አይቆጠርም።`,
  tileHad: (complete) => `ዝናቡ ከጀመረበት አካባቢ ደረቅ ጊዜ ${complete ? "ገጥሞት የነበረው" : "የገጠመው"}`,
  tileAverage: (base, complete) => `በአማካይ ወቅት (${base})${complete ? "" : " እስከ አሁን"}`,
  tileElNino: (complete) => `በኤል ኒኞ ወቅቶች በአማካይ${complete ? "" : " እስከ አሁን"}`,
  tileNow: "አሁን በደረቅ ጊዜ ውስጥ",
  tileLaNina: "በላ ኒና ወቅቶች በአማካይ",
  detailTitle: (name, point) => `${name}፦ ${point ? "ዝናብ በየአሥር ቀኑ" : "በደረቅ ጊዜ ውስጥ ያለው ድርሻ"}`,
  noRainThere: "እዚያ የዝናብ መረጃ የለም።",
  pointText: (a) => {
    if (!a.monitored) return `እዚህ መደበኛ የ${a.season} ዝናብ የለም (ከወቅቱ ዝናብ ውጪ ነው፣ ወይም ዝናቡ በ${a.base} ውስጥ ከግማሽ ባነሱ ዓመታት ብቻ ይጀምራል)፣ ስለዚህ ደረቅ ጊዜያት ክትትል አይደረግባቸውም።`;
    if (!a.started) return `በዚህ ${a.season} ዝናቡ እዚህ ገና አልጀመረም፣ ስለዚህ የሚቆጠር ደረቅ ጊዜ የለም።`;
    const start = a.continuing
      ? `${a.season} ሲጀምር ዝናቡ አብዛኛውን ጊዜ ቀድሞ ጀምሮ ይገኛል።`
      : a.onset != null
        ? `ዝናቡ የጀመረው ${a.onset} ነው።`
        : "ዝናቡ የጀመረው ከወቅቱ በፊት ነው።";
    let text = `${start} ${a.complete ? "በዚህ ወቅት" : "እስካሁን"} ረጅሙ ተከታታይ ደረቅ አሥር ቀናት፦ ${runAm(a.longest)}`;
    text += a.isSpell ? " (ደረቅ ጊዜ)።" : "።";
    if (a.rarity != null) text += ` ከ${a.base} ወቅቶች ${a.rarity}% ${a.complete ? "" : "እስከዚህ ጊዜ ድረስ "}ቢያንስ ይህን ያህል ረጅም ተከታታይ ደረቅ አሥር ቀናት ነበራቸው።`;
    if (!a.complete) text += a.now > 0 ? ` ${a.now === 1 ? "የመጨረሻው አሥር ቀን ደረቅ ነበር" : `የመጨረሻዎቹ ${a.now} አሥር ቀናት ደረቅ ነበሩ`}።` : "";
    return text;
  },
  areaText: (a) => {
    const st = a.st;
    if (!st) return `በ${a.place} መደበኛ የ${a.season} ዝናብ የለም።`;
    if (st.spell_pct == null) return `በ${a.place} ዝናቡ ገና አልጀመረም።`;
    let text = `${a.complete ? "" : "እስካሁን "}ዝናቡ ከጀመረበት የ${a.place} ክፍል ${st.spell_pct}% ደረቅ ጊዜ ${a.complete ? "ገጥሞት ነበር" : "ገጥሞታል"}፤ ${a.complete ? "" : "እስከዚህ ጊዜ ድረስ "}በአማካይ ወቅት ከ${pctS(st.normal_spell_pct)}፣ በኤል ኒኞ ከ${pctS(st.el_nino)}፣ በላ ኒና ወቅቶች ደግሞ ከ${pctS(st.la_nina)} ጋር ሲነጻጸር።`;
    if (!a.complete && st.spell_now_pct != null) text += ` ${st.spell_now_pct}% አሁን በደረቅ ጊዜ ውስጥ ነው።`;
    text += " ገበታው በእያንዳንዱ አሥር ቀን በደረቅ ጊዜ ውስጥ ያለውን ድርሻ ያሳያል።";
    return text;
  },
  histPoint: (season, from) => `ረጅሙ ተከታታይ ደረቅ አሥር ቀናት፣ ከ${from} ወዲህ በእያንዳንዱ ${season}`,
  histArea: (season, from) => `ዝናቡ ከጀመረበት አካባቢ ደረቅ ጊዜ የገጠመው ድርሻ፣ ከ${from} ወዲህ በእያንዳንዱ ${season}`,
  thEnso: "የኤንሶ ደረጃ",
  thSeasons: "ወቅቶች",
  thWith: "ደረቅ ጊዜ የገጠማቸው",
  allRegions: (season, year) => `ሁሉም ክልሎች፣ ${season} ${year}`,
  tableHint: (_complete) =>
    "በጣም የተስፋፋው መጀመሪያ (አነስተኛ ክልሎች መጨረሻ) · ዝናቡ ከጀመረበት የእያንዳንዱ ክልል ክፍል ድርሻዎች · ገበታውን ለማየት ክልል ይጫኑ",
  thStarted: "ዝናቡ የጀመረበት",
  thHad: "ደረቅ ጊዜ የገጠመው",
  thAverage: (complete) => `አማካይ${complete ? "" : " እስከ አሁን"}`,
  thElNino: "የኤል ኒኞ አማካይ",
  thLaNina: "የላ ኒና አማካይ",
  thNow: "አሁን በደረቅ ጊዜ ውስጥ",
  noRegular: (season) => `መደበኛ አጀማመር ያለው የ${season} ዝናብ የለም`,
  readingTitle: "ደረቅ ጊዜያትን እንዴት ማንበብ እንደሚቻል።",
  reading: (wetMm, onset, season) => (
    <>
      አንድ አሥር ቀን 10 ቀናት ስለሆነ፣ ይህ የሚያገኘው ሦስት ሳምንት ገደማ ወይም ከዚያ በላይ የሚቆዩ የዝናብ መቋረጦችን ነው፤ በአንድ አሥር ቀን ውስጥ ያሉ አጫጭር ደረቅ
      ጊዜያት፣ ሰብልን በአበባ ወቅት ሊጎዱ ቢችሉም፣ አይታዩም። «ደረቅ» የሚለካው ከእያንዳንዱ ቦታ የራሱ መደበኛ ጋር ስለሆነ፣ በእርጥቡ ደጋ ያለ ደረቅ አሥር ቀን
      በቆላው ካለ መደበኛ አሥር ቀን የበለጠ ዝናብ ሊያመጣ ይችላል። በመደበኛ ሁኔታ ከ{wetMm} ሚሜ በታች የሚያመጡ አሥር ቀናት፣ በአብዛኛው በወቅቱ መጀመሪያና
      መጨረሻ ያሉት፣ አይቆጠሩም፤ እዚያ ደረቅ መሆናቸው የሚጠበቅ ነውና። አዲሶቹ አሥር ቀናት የCHIRPS <i>ቅድመ</i> ግምቶች ናቸው። ዝናቡ መቼ እንደጀመረ ለማየት{" "}
      {onset}ን፣ ለዝናብ ድምሮች ደግሞ {season}ን ይመልከቱ።
    </>
  ),
  onsetLink: "የዝናብ መጀመሪያ",
  seasonLink: "ወቅቱ እስካሁን",
  source: (src, final, prelim) =>
    `ምንጭ፦ ${src}። የመጨረሻ አሥር ቀናት እስከ ${final}${prelim ? `፤ ቅድመ አሥር ቀናት እስከ ${prelim} ከClimate Hazards Center` : ""}። የክልል አሃዞች ዝናቡ የጀመረባቸውን ሴሎች በስፋታቸው መጠን ያማክላሉ፤ የኤል ኒኞና የላ ኒና አማካዮች ከ1981 ወዲህ በእያንዳንዱ ደረጃ ሙሉ ወቅቶች ላይ የተሰሉ ናቸው።`,
  mm: "ሚሜ",
  sep: "፦ ",
  rainSummary: (a) =>
    `በ${a.place} የ${a.season} ${a.year} ወቅት የእያንዳንዱ አሥር ቀን ዝናብ፣ እስከ ${a.through}። ${a.continuing ? "ወቅቱ ሲጀምር ዝናቡ አብዛኛውን ጊዜ ቀድሞ ጀምሮ ይገኛል።" : a.onset ? `ዝናቡ የጀመረው ${a.onset} ነው።` : "ዝናቡ ገና አልጀመረም።"} ${a.started ? `እስካሁን ረጅሙ ደረቅ ጊዜ፦ ${runAm(a.longest)}${a.normalLongest != null ? `፣ ከተለመደው ${a.normalLongest} ጋር ሲነጻጸር` : ""}${a.now > 0 ? `፤ የመጨረሻዎቹ ${a.now} ደረቅ ነበሩ` : ""}።` : ""}`,
  barSpell: "ጊዜ",
  barDry: "ደረቅ",
  startLabel: "መጀመሪያ",
  tipRain: (year, rain) => (
    <>
      {year}፦ <b>{rain ?? "–"} ሚሜ</b>
    </>
  ),
  tipPrelim: " (ቅድመ መረጃ)",
  tipNormal: (normal, half) => `መደበኛ፦ ${normal} ሚሜ${half != null ? ` · ከ${half} ሚሜ በታች ደረቅ` : ""}`,
  tipStarted: "ዝናቡ ጀመረ",
  tipDry: "ደረቅ አሥር ቀን",
  tipPartSpell: "፣ የደረቅ ጊዜ አካል",
  tipNotCounted: (mm) => `በመደበኛ ሁኔታ ከ${mm} ሚሜ በታች፦ አይቆጠርም`,
  tipBefore: "ዝናቡ ከመጀመሩ በፊት፦ አይቆጠርም",
  legYear: (year, prelim) => `${year} (ፈዛዛ፦ የማይቆጠር${prelim ? " ወይም ቅድመ መረጃ" : ""})`,
  legDry: "ደረቅ አሥር ቀን (ከመደበኛው ግማሽ በታች)",
  legSpell: (n) => `ደረቅ ጊዜ (${n}+ በተከታታይ)`,
  legNormal: (base) => `መደበኛ (${base})`,
  legDryLine: "የደረቅ መስመር (የመደበኛው ግማሽ)",
  average: (base) => `አማካይ ${base}`,
  elNinoSeasons: "የኤል ኒኞ ወቅቶች",
  laNinaSeasons: "የላ ኒና ወቅቶች",
  areaSummary: (a) =>
    `የ${a.season} ${a.year} በደረቅ ጊዜ ውስጥ ያለው የ${a.place} ድርሻ፣ በየአሥር ቀኑ።${a.last ? ` በ${a.last.label} ${a.last.now}%፣ ከአማካዩ ${a.last.normal ?? "–"}% ጋር ሲነጻጸር።` : ""}${a.spell != null ? ` በዚህ ወቅት ${a.spell}% ደረቅ ጊዜ ገጥሞታል${a.normalSpell != null ? `፣ ከተለመደው ${a.normalSpell}% ጋር ሲነጻጸር` : ""}።` : ""}`,
  tipShare: "ዝናቡ ከጀመረበት አካባቢ በደረቅ ጊዜ ውስጥ ያለው ድርሻ",
  histSummary: (a) =>
    `${a.point ? "ረጅሙ ደረቅ ጊዜ በአሥር ቀናት" : "ደረቅ ጊዜ የገጠመው የአካባቢው ድርሻ"}፣ በ${a.place} ከ${a.from} እስከ ${a.to} በእያንዳንዱ ወቅት።${a.peak ? ` ከፍተኛው፦ በ${a.peak.year} ${a.peak.v}${a.point ? "" : "%"}።` : ""}${a.mine ? ` ${a.year}፦ ${a.mine.v}${a.point ? "" : "%"}${a.mine.done ? "" : " እስካሁን"}።` : ""}`,
  tipSoFar: " (እስካሁን)",
  tipNoStart: "ዝናቡ አልጀመረም",
  tipLongest: (run) => `ረጅሙ ተከታታይ ደረቅ አሥር ቀናት፦ ${run}`,
  tipShareHad: (v) => `ዝናቡ ከጀመረበት አካባቢ ${v ?? "–"}% ደረቅ ጊዜ ገጥሞታል`,
  tipEnso: (phase) => `ኤንሶ፦ ${phase}`,
  histLegend: (point, year) =>
    `${point ? "አምዶች፦ ረጅሙ ተከታታይ ደረቅ አሥር ቀናት (በአሥር ቀናት)" : "አምዶች፦ ዝናቡ ከጀመረበት አካባቢ ደረቅ ጊዜ የገጠመው %"}፤ የተከበበው፦ ${year}`,
};

export const spells = { en, am };
