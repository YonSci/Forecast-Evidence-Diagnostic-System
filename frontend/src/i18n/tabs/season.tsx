// Season so far tab (pages/dashboard/SeasonProgress.tsx) and its chart
// (components/season/SeasonProgressChart.tsx).
import type { ReactNode } from "react";
import { months } from "../format";
import type { Shape } from "../index";
import type { Verdict } from "../../lib/reliability";
import { REL_CHART_EN } from "../../lib/reliabilityText";
import type { RelChartText } from "../../lib/reliabilityText";

const ord = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const CAT_AM: Record<string, string> = { below: "ከመደበኛ በታች", near: "በመደበኛ አካባቢ", above: "ከመደበኛ በላይ" };
const am_ = (t: string) => months(t, "am");

/** What the page summary needs, worked out on the page. */
export interface SummaryArgs {
  season: string;
  year: number;
  period: string;
  reached: number;
  nDekads: number;
  prelim: number;
  e: {
    complete: boolean;
    mm: number | null;
    pct: number | null;
    normal: number | null;
    tercile: string;
    rank: string | null;
    projected: number | null;
    remaining: number | null;
  } | null;
  end: { median: number | null; p10: number | null; p90: number | null; odds: string } | null;
  enso: string | null;
}

const en = {
  title: "Season so far",
  lead: "How much rain has fallen so far this season against normal for the same stretch, for Ethiopia, each region and any place.",
  verdictSoFar: (season: string, year: number, through: string, place: string, pct: number, cat: string | null) =>
    `${season} ${year} to ${through}, ${place}: ${pct}% of normal so far${cat ? `, ${cat}` : ""}.`,
  verdictDone: (season: string, year: number, place: string, pct: number, cat: string | null) =>
    `${season} ${year}, ${place}: ${pct}% of normal${cat ? `, ${cat}` : ""}.`,
  navEnding: "Past calls of the ending",
  intro:
    "How the current rainy season is going: rainfall since the season began against what normally falls by this point, at every location, for each region and for Ethiopia, updated every 10 days from CHIRPS satellite rainfall, with the past seasons that started the same way and how they ended.",
  bulletin: "Rainfall bulletin (print / PDF)",
  csvDekads: "Dekads",
  csvDekadsWhat: "this area's running totals, dekad by dekad",
  csvRegions: "Regions",
  csvRegionsWhat: "every region's season so far",
  layerPct: "% of normal",
  layerTercile: "Below / near / above",
  layerEnd: "Likely end",
  noData: "No dekadal rainfall for that season and year.",
  loadFailed: (err: string) => `Could not load the season so far (${err}).`,
  loadingPage: "Loading the season so far…",
  rank: (wet: boolean, n: number, of: number, complete: boolean) =>
    `the ${n === 1 ? "" : `${ord(n)}-`}${wet ? "wettest" : "driest"} ${complete ? "season" : "start"} in ${of} years`,
  odds: (cats: string[], v: number) =>
    cats.length > 1 ? `${v}% chance each of ending ${cats.join(" or ")} normal` : `${v}% chance of ending ${cats[0]} normal`,
  noSkill: "at this point of the season the method has done no better than climatology here",
  skill: (rpss: string) => `past skill at this point: RPSS ${rpss} (1 = perfect, 0 = no better than climatology)`,
  endHow: (median: number | null, p10: number | null, p90: number | null, odds: string): ReactNode => (
    <>
      <b>How the season may end:</b> most likely at <b>{median}%</b> of normal ({p10}–{p90}% in 8 of 10 scenarios), a {odds}.
    </>
  ),
  endScenarios: (n: number, season: string, nSame: number, enso: string | null, skill: string) =>
    `Scenarios: the rain so far plus the rest of each of the ${n} past ${season} seasons, weighted towards the ${nSame} ${enso ?? "same-phase"} seasons; ${skill}.`,
  endCellNoSkill: " · no skill",
  endCell: (cats: string[], v: number) => `${cats.join(" / ")} ${v}%`,
  summary: (a: SummaryArgs): ReactNode => (
    <>
      <b>
        {a.season} {a.year}, {a.period}
      </b>{" "}
      ({a.reached} of {a.nDekads} dekads{a.prelim > 0 && `, the last ${a.prelim === 1 ? "one" : a.prelim} preliminary`})
      {a.e ? (
        <>
          : Ethiopia&apos;s rainy-season areas {a.e.complete ? "had" : "have had"} <b>{a.e.mm} mm</b>, <b>{a.e.pct}%</b> of the {a.e.normal} mm{" "}
          {a.e.complete ? "of a normal season" : "that normally falls by now"} — <b>{a.e.tercile}</b>
          {a.e.rank && <>, {a.e.rank}</>}.
          {!a.e.complete && a.end ? (
            <>
              {" "}Most likely end: <b>{a.end.median}%</b> of normal ({a.end.p10}–{a.end.p90}% in 8 of 10 scenarios), a <b>{a.end.odds}</b>.
            </>
          ) : (
            !a.e.complete &&
            a.e.projected != null && (
              <>
                {" "}If the rest of the season brings its normal {a.e.remaining} mm, it ends at about <b>{a.e.projected}%</b> of normal.
              </>
            )
          )}
        </>
      ) : (
        ": too early in the season for an Ethiopia figure."
      )}
      {a.enso && (
        <>
          {" "}ENSO this season: <b>{a.enso}</b>.
        </>
      )}
    </>
  ),
  period: (first: string, through: string) => `${first.split("–")[0]} ${first.split(" ")[1]} to ${through.split("–")[1]}`,
  tileOfNormal: (complete: boolean, mm: number | null, normal: number | null) => `of normal ${complete ? "for the season" : "to date"} (${mm} of ${normal} mm)`,
  tileRankValue: (r: number, of: number) => `${r} of ${of}`,
  tileRank: (complete: boolean) => `rank from the driest ${complete ? "season" : "start"} since 1981`,
  tileSeasonNormal: "the season's normal total",
  tileLikelyEnd: (p10: number | null, p90: number | null, odds: string) => `likely end of season (${p10}–${p90}%); ${odds}`,
  tileIfNormal: "at the end, if the rest of the season is normal",
  tileReached: "reached",
  tileNeeded: (pct: number | null) => `still needed for a normal season${pct != null ? ` (${pct}% of the rest's normal)` : ""}`,
  hoverEnd: (end: string, med: string | null, so: string | null) => `End: ${end}${med != null ? `, likely ${med}%` : ""}${so != null ? ` · so far ${so}%` : ""}`,
  hoverNone: "no category favoured",
  hoverBelow: (p: number) => `below normal favoured (${p}%)`,
  hoverAbove: (p: number) => `above normal favoured (${p}%)`,
  hoverNear: "near normal favoured",
  gridUnit: "% vs normal",
  noMap: "No map for this season.",
  endLegendNote: (enso: string | null, skillPct: number | null) =>
    `From the rain so far and the rest of past seasons, weighted towards ${enso ?? "same-phase"} years. On past seasons the method beats climatology at this point over ${skillPct}% of the rainy area.`,
  pctLegend: (base: string) => `Rainfall so far vs normal for the same dekads (${base}), %; within ±10% pale`,
  mapHint: (season: string, minClim: number, minToDate: number) =>
    `Hover for the % vs normal; click a location for its running total. Blank: sea, outside the ${season} rains (under ${minClim} mm a season), or under ${minToDate} mm normally by now.`,
  detailTitle: (name: string) => `${name}: rain since the season began`,
  noRainThere: "No rainfall data there.",
  notRainy: (season: string, minClim: number) => `${season} is not a rainy season here (under ${minClim} mm normally).`,
  placeText: (mm: number | null, complete: boolean, pct: number | null, tercile: string, rank: number, of: number): ReactNode => (
    <>
      {mm} mm {complete ? "in the season" : "so far"}, <b>{pct}%</b> of normal ({tercile}; {rank} of {of} from the driest).
    </>
  ),
  placeNeeds: (more: number, pct: number | null, rest: number | null) =>
    ` A normal season needs ${more} mm more${pct != null ? ` (${pct}% of the rest's normal ${rest} mm).` : `, but only ${rest} mm normally falls in the rest of the season.`}`,
  seasonOver: "This season is over: pick the current year to see one under way.",
  allRegions: (season: string, year: number) => `All regions, ${season} ${year} so far`,
  driestFirst: "Driest first · click a region for its chart",
  thSoFar: "So far",
  thNormal: "Normal by now",
  thPct: "% of normal",
  thTercile: "Tercile",
  thRank: "Rank (driest = 1)",
  thLikely: "Likely end",
  thEnd: "End of season",
  notRainyArea: (season: string) => `Not a ${season} rainy area`,
  readingTitle: "Reading the season so far.",
  reading: (drought: ReactNode, enso: ReactNode): ReactNode => (
    <>
      A season&apos;s start says only part of how it ends: compare the spread of outcomes above before drawing conclusions, and remember that a
      dry start in a region whose rains peak late can still recover. The latest dekads are CHIRPS <i>preliminary</i> estimates (fewer rain-gauge
      reports), replaced by final data about three weeks after each month ends. See the {drought} for longer-term dryness and the {enso} for the
      odds ahead.
    </>
  ),
  droughtLink: "Drought Monitor",
  ensoLink: "ENSO Outlook",
  source: (src: string, final: string, live: string | null, prelim: string | null, season: string) =>
    `Source: ${src}. Final dekads to ${final}${live ? ` (from ${live} added automatically from the IRI Data Library)` : ""}${prelim ? `; preliminary dekads to ${prelim} from the Climate Hazards Center, averaged from 0.05° to 0.25°` : ""}. Area figures average the cells where ${season} is a rainy season. Terciles and ranks compare the same dekads of every year since 1981.`,
  // Chart
  chartSummary: (a: { season: string; year: number; place: string; now: number | null; through: string; normalNow: number | null; third: "dry" | "wet" | "mid" | null; seasonNormal: number; end: { mm: number; lo: number; hi: number } | null }) =>
    `${a.season} ${a.year} rain so far in ${a.place}${a.now != null ? ` to ${a.through}: ${a.now} mm against a normal of ${a.normalNow ?? 0} mm by then${a.normalNow ? ` (${Math.round((100 * a.now) / a.normalNow)}%)` : ""}${a.third ? `, in the ${a.third === "dry" ? "driest" : a.third === "wet" ? "wettest" : "middle"} third` : ""}` : ": no dekads yet"}. A whole season normally brings ${a.seasonNormal} mm.${a.end ? ` Likely end: about ${a.end.mm} mm (10–90% range ${a.end.lo}–${a.end.hi} mm).` : ""}`,
  tipPeriod: (from: string, to: string) => `${from} – ${to}`,
  tipOfNormal: (p: number) => `, ${p}% of normal`,
  tipPrelim: " (preliminary)",
  tipLikely: "Likely by then:",
  tipScenarios: (a: number, b: number) => `(${a}–${b} in 8 of 10 scenarios)`,
  tipNormal: "Normal:",
  tipMiddle: (a: number, b: number) => ` · middle third ${a}–${b}`,
  tipRecord: (a: number, b: number) => `Record: ${a}–${b} mm`,
  legPrelim: " (dashed: preliminary)",
  legNormal: (base: string) => `Normal (${base})`,
  legNear: "Near normal (middle third)",
  legRange: "Driest to wettest since 1981",
  legAnalogs: "Closest past seasons",
  legFan: "Likely rest of the season (8 in 10 scenarios; dotted: median)",
  outcomesLead: (n: number, season: string, now: string, by: string): ReactNode => (
    <>
      Of the <b>{n}</b> past {season} seasons that were <b>{now}</b> by {by}, how they ended:
    </>
  ),
  outcomesCounts: (b: number, n: number, a: number) => `${b} below, ${n} near and ${a} above normal at the season's end (terciles of 1991–2020).`,
  thClosest: "Closest past seasons",
  thPctNow: "% of normal by now",
  thAtEnd: "at the end",
  thEnded: "ended",
  // Are the end-of-season chances honest? (EndReliabilityCard)
  relTitle: "Are the end-of-season chances honest?",
  relStage: { early: "Early", middle: "Middle", late: "Late" } as Record<"early" | "middle" | "late", string>,
  relStageGroup: "Point in the season",
  relAfter: (k0: number, k1: number, L: number) => `after ${k0 === k1 ? k0 : `${k0}–${k1}`} of ${L} dekads`,
  relNow: "now",
  relLead: (season: string, first: number, last: number, regions: number, after: string) =>
    `Every chance the end-of-season outlook gave in past ${season} seasons, ${first}–${last} (each category, Ethiopia and ${regions} regions, ${after}), each season left out of its own odds, grouped by size: when it said about X%, did that category come about X% of the time?`,
  relFav: (min: number, mean: number, came: number, lo: number | null, hi: number | null, v: Verdict): ReactNode => (
    <>
      When it gave a category {min}% or more (on average {mean}%), that category came <b>{came}%</b> of the time
      {lo != null && <> (90% range {lo}–{hi}%)</>}:{" "}
      {v === "sure" ? <>too sure; read those chances as nearer {came}%.</> : v === "timid" ? <>too timid: the category came more often than it said.</> : v === "right" ? <>about right.</> : <>too few seasons to tell.</>}
    </>
  ),
  relRanges:
    "The ranges come from resampling whole seasons, as Ethiopia, the regions and the dekads of one season share its rain, so they are wider than the count of chances suggests.",
  relFigures: "The figures",
  relFiguresLabel: "The end-of-season chances grouped by size",
  relTh: { given: "Chance given", n: "Chances", seasons: "Seasons", mean: "Average", came: "Came", range: "90% range", verdict: "Verdict" },
  relVerdict: { right: "about right", sure: "too sure", timid: "too timid", few: "too few seasons to tell" } as Record<Verdict, string>,
  relCsvWhat: "the end-of-season chances grouped by size, against how often each came",
  relLoading: "Loading the past seasons…",
  relFailed: (err: string) => `Could not load the past seasons (${err}).`,
  relChart: { ...REL_CHART_EN, summary: (label, points) => `Reliability of the end-of-season chances, ${label}: ${points.join("; ")}.` } as RelChartText,
  endHonest: (after: string, min: number, mean: number, came: number, v: string) =>
    `In past seasons ${after}, its chances of ${min}% or more (on average ${mean}%) came true ${came}% of the time: ${v}.`,
  date: (t: string) => t,
};

const am: Shape<typeof en> = {
  title: "ወቅቱ እስካሁን",
  lead: "በዚህ ወቅት እስካሁን ምን ያህል ዝናብ እንደዘነበ ከተመሳሳዩ ጊዜ መደበኛ ጋር ሲነጻጸር፣ ለኢትዮጵያ፣ ለእያንዳንዱ ክልል እና ለማንኛውም ቦታ።",
  verdictSoFar: (season, year, through, place, pct, cat) =>
    `${season} ${year} እስከ ${through}፣ ${place}፦ እስካሁን ከመደበኛው ${pct}%${cat ? `፣ ${cat}` : ""}።`,
  verdictDone: (season, year, place, pct, cat) => `${season} ${year}፣ ${place}፦ ከመደበኛው ${pct}%${cat ? `፣ ${cat}` : ""}።`,
  navEnding: "ያለፉ የመጨረሻ ግምቶች",
  intro:
    "አሁን ያለው የዝናብ ወቅት እንዴት እየሄደ ነው፦ ወቅቱ ከጀመረ ወዲህ የዘነበው ዝናብ እስከዚህ ጊዜ ድረስ በመደበኛ ሁኔታ ከሚዘንበው ጋር ሲነጻጸር፣ በእያንዳንዱ ቦታ፣ ለእያንዳንዱ ክልልና ለኢትዮጵያ፣ ከCHIRPS የሳተላይት ዝናብ መረጃ በየአሥር ቀኑ የሚዘመን፤ በተመሳሳይ ሁኔታ የጀመሩ ያለፉ ወቅቶችና እንዴት እንዳበቁም ጭምር።",
  bulletin: "የዝናብ መግለጫ (ለኅትመት / PDF)",
  csvDekads: "አሥር ቀናት",
  csvDekadsWhat: "የዚህን አካባቢ ድምር ዝናብ በየአሥር ቀኑ",
  csvRegions: "ክልሎች",
  csvRegionsWhat: "የሁሉንም ክልሎች ወቅት እስካሁን",
  layerPct: "ከመደበኛው %",
  layerTercile: "በታች / አካባቢ / በላይ",
  layerEnd: "ሊሆን የሚችል ፍጻሜ",
  noData: "ለዚያ ወቅትና ዓመት የአሥር ቀን የዝናብ መረጃ የለም።",
  loadFailed: (err) => `ወቅቱን እስካሁን መጫን አልተቻለም (${err})።`,
  loadingPage: "ወቅቱ እስካሁን በመጫን ላይ…",
  rank: (wet, n, of, complete) => `በ${of} ዓመታት ውስጥ ${n === 1 ? "" : `${n}ኛው `}${wet ? "በጣም እርጥብ" : "በጣም ደረቅ"} ${complete ? "ወቅት" : "አጀማመር"}`,
  odds: (cats, v) =>
    cats.length > 1
      ? `${cats.map((c) => CAT_AM[c] ?? c).join(" ወይም ")} የማብቃት ዕድል፣ እያንዳንዳቸው ${v}%`
      : `${CAT_AM[cats[0]] ?? cats[0]} የማብቃት ዕድል ${v}%`,
  noSkill: "በዚህ የወቅቱ ደረጃ ዘዴው እዚህ ከአየር ንብረት አማካይ የተሻለ ውጤት አላሳየም",
  skill: (rpss) => `በዚህ ደረጃ ያለፈ ብቃት፦ RPSS ${rpss} (1 = ፍጹም፣ 0 = ከአየር ንብረት አማካይ የተሻለ አይደለም)`,
  endHow: (median, p10, p90, odds) => (
    <>
      <b>ወቅቱ እንዴት ሊያበቃ ይችላል፦</b> በከፍተኛ ዕድል ከመደበኛው <b>{median}%</b> ላይ (ከ10 ሁኔታዎች በ8ቱ {p10}–{p90}%)፤ {odds}።
    </>
  ),
  endScenarios: (n, season, nSame, enso, skill) =>
    `ሁኔታዎቹ፦ እስካሁን የዘነበው ዝናብ ከእያንዳንዱ ያለፉ ${n} የ${season} ወቅቶች ቀሪ ክፍል ጋር ተደምሮ፣ ወደ ${nSame} ${enso ? `የ${enso}` : "ተመሳሳይ ደረጃ ያላቸው"} ወቅቶች ክብደት ተሰጥቶ፤ ${skill}።`,
  endCellNoSkill: " · ብቃት የለውም",
  endCell: (cats, v) => `${cats.map((c) => CAT_AM[c] ?? c).join(" / ")} ${v}%`,
  summary: (a) => (
    <>
      <b>
        {a.season} {a.year}፣ {a.period}
      </b>{" "}
      (ከ{a.nDekads} አሥር ቀናት {a.reached}{a.prelim > 0 && `፤ የመጨረሻዎቹ ${a.prelim} ቅድመ መረጃ`})
      {a.e ? (
        <>
          ፦ የኢትዮጵያ የዝናብ ወቅት አካባቢዎች <b>{a.e.mm} ሚሜ</b> {a.e.complete ? "አግኝተዋል" : "እስካሁን አግኝተዋል"}፤ ይህም{" "}
          {a.e.complete ? "ከመደበኛ ወቅት" : "እስከ አሁን በመደበኛ ሁኔታ ከሚዘንበው"} {a.e.normal} ሚሜ <b>{a.e.pct}%</b> ነው — <b>{a.e.tercile}</b>
          {a.e.rank && <>፣ {a.e.rank}</>}።
          {!a.e.complete && a.end ? (
            <>
              {" "}በከፍተኛ ዕድል የሚያበቃው፦ ከመደበኛው <b>{a.end.median}%</b> (ከ10 ሁኔታዎች በ8ቱ {a.end.p10}–{a.end.p90}%)፤ <b>{a.end.odds}</b>።
            </>
          ) : (
            !a.e.complete &&
            a.e.projected != null && (
              <>
                {" "}የወቅቱ ቀሪ ክፍል መደበኛውን {a.e.remaining} ሚሜ ካመጣ፣ ወቅቱ ከመደበኛው <b>{a.e.projected}%</b> ገደማ ላይ ያበቃል።
              </>
            )
          )}
        </>
      ) : (
        "፦ ለኢትዮጵያ አሃዝ ለመስጠት ወቅቱ ገና ነው።"
      )}
      {a.enso && (
        <>
          {" "}በዚህ ወቅት ኤንሶ፦ <b>{a.enso}</b>።
        </>
      )}
    </>
  ),
  period: (first, through) => `ከ${am_(`${first.split("–")[0]} ${first.split(" ")[1]}`)} እስከ ${am_(through.split("–")[1])}`,
  tileOfNormal: (complete, mm, normal) => `ከመደበኛው ${complete ? "ለወቅቱ" : "እስካሁን"} (${mm} ከ${normal} ሚሜ)`,
  tileRankValue: (r, of) => `ከ${of} ${r}ኛ`,
  tileRank: (complete) => `ከ1981 ወዲህ ከደረቁ ${complete ? "ወቅት" : "አጀማመር"} ጀምሮ ያለው ደረጃ`,
  tileSeasonNormal: "የወቅቱ መደበኛ ድምር",
  tileLikelyEnd: (p10, p90, odds) => `ሊሆን የሚችል የወቅቱ ፍጻሜ (${p10}–${p90}%)፤ ${odds}`,
  tileIfNormal: "የወቅቱ ቀሪ ክፍል መደበኛ ከሆነ በመጨረሻ",
  tileReached: "ደርሷል",
  tileNeeded: (pct) => `ለመደበኛ ወቅት አሁንም የሚያስፈልግ${pct != null ? ` (ከቀሪው መደበኛ ${pct}%)` : ""}`,
  hoverEnd: (end, med, so) => `ፍጻሜ፦ ${end}${med != null ? `፣ ሊሆን የሚችል ${med}%` : ""}${so != null ? ` · እስካሁን ${so}%` : ""}`,
  hoverNone: "የተመረጠ ምድብ የለም",
  hoverBelow: (p) => `ከመደበኛ በታች ይጠበቃል (${p}%)`,
  hoverAbove: (p) => `ከመደበኛ በላይ ይጠበቃል (${p}%)`,
  hoverNear: "መደበኛ አካባቢ ይጠበቃል",
  gridUnit: "% ከመደበኛው አንጻር",
  noMap: "ለዚህ ወቅት ካርታ የለም።",
  endLegendNote: (enso, skillPct) =>
    `እስካሁን ከዘነበው ዝናብና ከያለፉ ወቅቶች ቀሪ ክፍል፣ ወደ ${enso ? `የ${enso}` : "ተመሳሳይ ደረጃ ያላቸው"} ዓመታት ክብደት ተሰጥቶ። ባለፉ ወቅቶች ዘዴው በዚህ ደረጃ ከዝናባማው አካባቢ ${skillPct}% ላይ ከአየር ንብረት አማካይ የተሻለ ውጤት አሳይቷል።`,
  pctLegend: (base) => `እስካሁን የዘነበው ዝናብ ለተመሳሳይ አሥር ቀናት ከመደበኛው (${base}) አንጻር፣ %፤ በ±10% ውስጥ ያለው ፈዛዛ`,
  mapHint: (season, minClim, minToDate) =>
    `ከመደበኛው አንጻር ያለውን % ለማየት ጠቋሚውን ያሳርፉ፤ የአንድን ቦታ ድምር ዝናብ ለማየት ይጫኑ። ባዶ፦ ባሕር፣ ከ${season} ዝናብ ውጪ (በወቅት ከ${minClim} ሚሜ በታች)፣ ወይም እስካሁን በመደበኛ ሁኔታ ከ${minToDate} ሚሜ በታች።`,
  detailTitle: (name) => `${name}፦ ወቅቱ ከጀመረ ወዲህ የዘነበው`,
  noRainThere: "እዚያ የዝናብ መረጃ የለም።",
  notRainy: (season, minClim) => `${season} እዚህ የዝናብ ወቅት አይደለም (በመደበኛ ሁኔታ ከ${minClim} ሚሜ በታች)።`,
  placeText: (mm, complete, pct, tercile, rank, of) => (
    <>
      {complete ? "በወቅቱ" : "እስካሁን"} {mm} ሚሜ፣ ከመደበኛው <b>{pct}%</b> ({tercile}፤ ከደረቁ ጀምሮ ከ{of} {rank}ኛ)።
    </>
  ),
  placeNeeds: (more, pct, rest) =>
    ` መደበኛ ወቅት እንዲሆን ተጨማሪ ${more} ሚሜ ያስፈልጋል${pct != null ? ` (ከቀሪው ወቅት መደበኛ ${rest} ሚሜ ${pct}%)።` : `፣ ነገር ግን በቀሪው ወቅት በመደበኛ ሁኔታ የሚዘንበው ${rest} ሚሜ ብቻ ነው።`}`,
  seasonOver: "ይህ ወቅት አብቅቷል፦ በሂደት ላይ ያለውን ለማየት የአሁኑን ዓመት ይምረጡ።",
  allRegions: (season, year) => `ሁሉም ክልሎች፣ ${season} ${year} እስካሁን`,
  driestFirst: "ደረቁ መጀመሪያ · ሠንጠረዡን ለማየት ክልል ይጫኑ",
  thSoFar: "እስካሁን",
  thNormal: "እስካሁን መደበኛ",
  thPct: "ከመደበኛው %",
  thTercile: "ሲሶ",
  thRank: "ደረጃ (በጣም ደረቅ = 1)",
  thLikely: "ሊሆን የሚችል ፍጻሜ",
  thEnd: "የወቅቱ መጨረሻ",
  notRainyArea: (season) => `የ${season} ዝናብ አካባቢ አይደለም`,
  readingTitle: "ወቅቱን እስካሁን እንዴት ማንበብ እንደሚቻል።",
  reading: (drought, enso) => (
    <>
      የአንድ ወቅት አጀማመር የሚያበቃበትን በከፊል ብቻ ይናገራል፦ ድምዳሜ ላይ ከመድረስዎ በፊት ከላይ ያሉትን የውጤቶች ስርጭት ያነጻጽሩ፤ ዝናቡ ዘግይቶ በሚበረታበት ክልል
      ደረቅ አጀማመር አሁንም ሊያገግም እንደሚችልም ያስታውሱ። የቅርብ ጊዜዎቹ አሥር ቀናት የCHIRPS <i>ቅድመ</i> ግምቶች ናቸው (ጥቂት የዝናብ መለኪያ ሪፖርቶች)፤ እያንዳንዱ ወር ካበቃ
      ከሦስት ሳምንት ገደማ በኋላ በመጨረሻ መረጃ ይተካሉ። ለረጅም ጊዜ ድርቅ {drought}ን፣ ለሚመጣው ዕድል ደግሞ {enso}ን ይመልከቱ።
    </>
  ),
  droughtLink: "የድርቅ ክትትል",
  ensoLink: "የኤንሶ ትንበያ",
  source: (src, final, live, prelim, season) =>
    `ምንጭ፦ ${src}። የመጨረሻ አሥር ቀናት እስከ ${am_(final)}${live ? ` (ከ${am_(live)} ጀምሮ ከIRI Data Library በራስ-ሰር የተጨመሩ)` : ""}${prelim ? `፤ ቅድመ አሥር ቀናት እስከ ${am_(prelim)} ከClimate Hazards Center፣ ከ0.05° ወደ 0.25° በአማካይ የተቀየሩ` : ""}። የአካባቢ አሃዞች ${season} የዝናብ ወቅት የሆነባቸውን ሴሎች አማካይ ናቸው። ሲሶዎችና ደረጃዎች ከ1981 ወዲህ የእያንዳንዱን ዓመት ተመሳሳይ አሥር ቀናት ያነጻጽራሉ።`,
  chartSummary: (a) =>
    `${a.season} ${a.year} በ${a.place} እስካሁን የዘነበው${a.now != null ? ` እስከ ${am_(a.through)}፦ ${a.now} ሚሜ፣ እስከዚያ ድረስ ከሚጠበቀው መደበኛ ${a.normalNow ?? 0} ሚሜ ጋር ሲነጻጸር${a.normalNow ? ` (${Math.round((100 * a.now) / a.normalNow)}%)` : ""}${a.third ? `፣ በ${a.third === "dry" ? "በጣም ደረቁ" : a.third === "wet" ? "በጣም እርጥቡ" : "መካከለኛው"} ሲሶ ውስጥ` : ""}` : "፦ ገና አሥር ቀናት የሉም"}። ሙሉ ወቅት በመደበኛ ሁኔታ ${a.seasonNormal} ሚሜ ያመጣል።${a.end ? ` ሊሆን የሚችል ፍጻሜ፦ ወደ ${a.end.mm} ሚሜ ገደማ (የ10–90% ክልል ${a.end.lo}–${a.end.hi} ሚሜ)።` : ""}`,
  tipPeriod: (from, to) => `${am_(from)} – ${am_(to)}`,
  tipOfNormal: (p) => `፣ ከመደበኛው ${p}%`,
  tipPrelim: " (ቅድመ መረጃ)",
  tipLikely: "እስከዚያ ሊሆን የሚችል፦",
  tipScenarios: (a, b) => `(ከ10 ሁኔታዎች በ8ቱ ${a}–${b})`,
  tipNormal: "መደበኛ፦",
  tipMiddle: (a, b) => ` · መካከለኛው ሲሶ ${a}–${b}`,
  tipRecord: (a, b) => `ከተመዘገቡት፦ ${a}–${b} ሚሜ`,
  legPrelim: " (ሰረዝ፦ ቅድመ መረጃ)",
  legNormal: (base) => `መደበኛ (${base})`,
  legNear: "መደበኛ አካባቢ (መካከለኛው ሲሶ)",
  legRange: "ከ1981 ወዲህ ከደረቁ እስከ እርጥቡ",
  legAnalogs: "በጣም ተመሳሳይ ያለፉ ወቅቶች",
  legFan: "ሊሆን የሚችል የወቅቱ ቀሪ ክፍል (ከ10 ሁኔታዎች 8ቱ፤ ነጠብጣብ፦ መካከለኛ)",
  outcomesLead: (n, season, now, by) => (
    <>
      እስከ {am_(by)} ድረስ <b>{now}</b> ከነበሩት ያለፉ <b>{n}</b> የ{season} ወቅቶች፣ እንዴት እንዳበቁ፦
    </>
  ),
  outcomesCounts: (b, n, a) => `በወቅቱ መጨረሻ ${b} ከመደበኛ በታች፣ ${n} መደበኛ አካባቢ፣ ${a} ከመደበኛ በላይ (የ1991–2020 ሲሶዎች)።`,
  thClosest: "በጣም ተመሳሳይ ያለፉ ወቅቶች",
  thPctNow: "እስካሁን ከመደበኛው %",
  thAtEnd: "በመጨረሻ",
  thEnded: "ያበቃው",
  relTitle: "የወቅት መጨረሻ ዕድሎቹ ትክክል ናቸው?",
  relStage: { early: "መጀመሪያ", middle: "አጋማሽ", late: "መጨረሻ" },
  relStageGroup: "የወቅቱ ደረጃ",
  relAfter: (k0, k1, L) => `ከ${L} አሥር ቀናት ${k0 === k1 ? k0 : `${k0}–${k1}`} በኋላ`,
  relNow: "አሁን",
  relLead: (season, first, last, regions, after) =>
    `የወቅት መጨረሻ ትንበያው ባለፉት የ${season} ወቅቶች (${first}–${last}፤ እያንዳንዱ ምድብ፣ ኢትዮጵያና ${regions} ክልሎች፣ ${after}) የሰጣቸው ዕድሎች በሙሉ፣ እያንዳንዱ ወቅት ከራሱ ዕድል ተገልሎ፣ በመጠናቸው ተመድበዋል፦ X% ገደማ ሲል፣ ያ ምድብ X% ገደማ ጊዜ ተከስቷል?`,
  relFav: (min, mean, came, lo, hi, v) => (
    <>
      ለአንድ ምድብ {min}% ወይም ከዚያ በላይ ዕድል ሲሰጥ (በአማካይ {mean}%)፣ ያ ምድብ <b>{came}%</b> ጊዜ ተከስቷል
      {lo != null && <> (90% ክልል {lo}–{hi}%)</>}፦{" "}
      {v === "sure" ? <>ከልክ በላይ እርግጠኛ፤ እነዚህን ዕድሎች ወደ {came}% የቀረቡ አድርገው ያንብቡ።</> : v === "timid" ? <>ከልክ በላይ ጠንቃቃ፦ ምድቡ ከተናገረው በላይ ተከስቷል።</> : v === "right" ? <>ትክክል ገደማ።</> : <>ለመወሰን በቂ ወቅቶች የሉም።</>}
    </>
  ),
  relRanges:
    "ክልሎቹ የተገኙት ሙሉ ወቅቶችን ደግሞ ደጋግሞ በመምረጥ ነው፤ ኢትዮጵያ፣ ክልሎቹና የአንድ ወቅት አሥር ቀናት ያንኑ ዝናብ ስለሚጋሩ፣ ከዕድሎቹ ብዛት ከሚጠበቀው በላይ ሰፊ ናቸው።",
  relFigures: "አሃዞቹ",
  relFiguresLabel: "የወቅት መጨረሻ ዕድሎች በመጠን ተመድበው",
  relTh: { given: "የተሰጠ ዕድል", n: "ዕድሎች", seasons: "ወቅቶች", mean: "አማካይ", came: "ተከስቷል", range: "90% ክልል", verdict: "ፍርድ" },
  relVerdict: { right: "ትክክል ገደማ", sure: "ከልክ በላይ እርግጠኛ", timid: "ከልክ በላይ ጠንቃቃ", few: "ለመወሰን በቂ ወቅቶች የሉም" },
  relCsvWhat: "የወቅት መጨረሻ ዕድሎች በመጠን ተመድበው፣ እያንዳንዳቸው ምን ያህል ጊዜ እንደተከሰቱ",
  relLoading: "ያለፉት ወቅቶች በመጫን ላይ…",
  relFailed: (err) => `ያለፉትን ወቅቶች መጫን አልተቻለም (${err})።`,
  relChart: {
    summary: (label, points) => `የወቅት መጨረሻ ዕድሎች አስተማማኝነት፣ ${label}፦ ${points.join("፤ ")}።`,
    point: (given, came, range, v) => `${given}% ገደማ ሲሰጥ ${came}% ተከስቷል${range == null ? "" : ` (90% ክልል ${range})፣ ${v}`}`,
    xLabel: "የተሰጠው ዕድል (የቡድኑ አማካይ)",
    tipTitle: (lo, hi) => `የ${lo}–${hi}% ዕድሎች`,
    tipGiven: (n, seasons, mean) => `${n} ተሰጥተዋል፣ በ${seasons} ወቅቶች · አማካይ ${mean}%`,
    tipCame: (came, range) => (
      <>ያ ምድብ <strong>{came}%</strong> ጊዜ ተከስቷል{range != null && <> (90% ክልል {range})</>}</>
    ),
    verdicts: { right: "ትክክል ገደማ", sure: "ከልክ በላይ እርግጠኛ", timid: "ከልክ በላይ ጠንቃቃ", few: "ለመወሰን በቂ ወቅቶች የሉም" },
    legGroup: "የዕድሎች ቡድን",
    legFew: "ከ5 ያነሱ ወቅቶች",
    legRange: "የተከሰተበት ድግግሞሽ 90% ክልል",
    legDiagonal: "ዕድሎቹ ያሉትን ማለታቸው",
    legThird: "ሲሶ (መረጃ የለውም)",
  },
  endHonest: (after, min, mean, came, v) => `ባለፉት ወቅቶች ${after}፣ የ${min}% ወይም ከዚያ በላይ ዕድሎቹ (በአማካይ ${mean}%) ${came}% ጊዜ ተከስተዋል፦ ${v}።`,
  date: (t) => am_(t),
};

export const season = { en, am };
