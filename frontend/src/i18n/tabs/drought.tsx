// Drought monitor tab (pages/dashboard/DroughtMonitor.tsx) and its charts
// (components/drought/DroughtCharts.tsx).
import type { ReactNode } from "react";
import { months } from "../format";
import type { Shape } from "../index";

const ord = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const am_ = (t: string) => months(t, "am");

/** The source line the server sends, in Amharic where it is the known one. */
const AM_SOURCE: Record<string, string> = {
  "CHIRPS v3.0 monthly (UCSB Climate Hazards Center), 0.25°; SPI against 1991–2020":
    "CHIRPS v3.0 ወርሃዊ (UCSB Climate Hazards Center)፣ 0.25°፤ SPI ከ1991–2020 ጋር ሲነጻጸር",
  "CHIRPS v3.0": "CHIRPS v3.0",
};

/** The WMO SPI classes (lib/rainScales SPI_CLASSES names). */
const AM_CLASS: Record<string, string> = {
  "Extremely dry": "እጅግ ከባድ ደረቅ",
  "Severely dry": "ከባድ ደረቅ",
  "Moderately dry": "መጠነኛ ደረቅ",
  "Near normal": "መደበኛ አካባቢ",
  "Moderately wet": "መጠነኛ እርጥብ",
  "Very wet": "በጣም እርጥብ",
  "Extremely wet": "እጅግ በጣም እርጥብ",
};

const en = {
  title: "Drought monitor",
  lead: "Where Ethiopia is drier or wetter than normal by the Standardized Precipitation Index, for any month and timescale since 1981.",
  verdict: (scale: number, month: string, d1: number, w1: number) =>
    `SPI-${scale}, ${month}: ${d1}% of Ethiopia's rainy area is in drought and ${w1}% unusually wet.`,
  kDrier: "Drier",
  kWetter: "Wetter",
  kEven: "Even",
  secMap: (month: string) => `The map for ${month}`,
  navMap: "Map",
  navHistory: "Over time",
  navWorst: "Worst droughts",
  navPoint: "One place",
  intro:
    "Where Ethiopia is drier or wetter than normal, measured by the Standardized Precipitation Index (SPI) from CHIRPS satellite rainfall. An SPI of −1 means about a 1-in-6 dry spell for that place and time of year; −2 about 1-in-40. Pick a timescale and any month since 1981, compare it with past droughts, and click the map or find a town for a location's history.",
  scaleHelp: {
    1: "one month: short dry spells",
    3: "three months: soil moisture and crops",
    4: "four months: a whole Belg (to May) or Kiremt (to September)",
    6: "six months: pasture, rivers and reservoirs",
    12: "twelve months: groundwater and long droughts",
  } as Record<number, string>,
  csvLabel: (k: number) => `Download SPI-${k} (CSV)`,
  csvWhat: (k: number) => `Ethiopia's monthly SPI-${k} since 1981`,
  timescale: "Timescale",
  month: "Month",
  prevMonth: "Previous month",
  nextMonth: "Next month",
  monthOfYear: "Month of the year",
  monthName: (name: string) => name,
  jumpTo: "Jump to",
  shortcuts: "Shortcuts",
  latestMonth: "Latest month",
  lastBelg: "Last Belg (SPI-4 to May)",
  lastKiremt: "Last Kiremt (SPI-4 to Sep)",
  lastBega: "Last Bega (SPI-3 to Dec)",
  noSpi: (k: number, month: string) => `No SPI-${k} for ${month}: it needs ${k} months of data.`,
  loadFailed: (err: string) => `Could not load the drought map (${err}).`,
  loadingMap: "Loading the drought map…",
  summaryHead: (month: string, k: number) => `${month}, SPI-${k}`,
  summaryWindow: (window: string, base: string) => ` (rainfall over ${window} against ${base})`,
  summaryShare: (d1: number, rank: string): ReactNode => (
    <>
      : <b>{d1}%</b> of Ethiopia&apos;s rainy area in drought
      {rank}.
    </>
  ),
  summaryDry: ": most of Ethiopia is in its dry season at this timescale, so there is no country summary.",
  summaryEnso: (phase: string): ReactNode => (
    <>
      {" "}ENSO at the time: <b>{phase}</b>.
    </>
  ),
  /** ", the 3rd-largest for October in 46 years" near the top or bottom; nothing in between. */
  rank: (rank: number, of: number, monthName: string) =>
    rank === 1
      ? `, the largest for ${monthName} in ${of} years`
      : rank <= 10
        ? `, the ${ord(rank)}-largest for ${monthName} in ${of} years`
        : rank > of - 10
          ? `, less than in most years for ${monthName} (${ord(rank)} of ${of})`
          : "",
  tileDrought: "in drought (SPI ≤ −1)",
  tileSevere: "severe or worse (≤ −1.5) / extreme (≤ −2)",
  tileWet: "unusually wet (SPI ≥ +1)",
  tileMean: (assessed: number) => `average SPI; assessed over ${assessed}% of Ethiopia`,
  mapLabel: "Anomaly map",
  noMap: "No map for this month.",
  mapHint: (mm: number) =>
    `Hover for the SPI; click a location for its history below. Blank: sea, or the dry season there (under ${mm} mm a month normally falls over the window).`,
  historyTitle: "How much of Ethiopia was in drought, month by month",
  periodShown: "Period shown",
  since1981: "Since 1981",
  last10: "Last 10 years",
  notAvailable: (err: string) => `Not available (${err}).`,
  historyHint: (k: number) =>
    `Share of the part of Ethiopia in its rainy season at SPI-${k} with SPI ≤ −1 (up) or ≥ +1 (down). In a typical month about 16% is at each. Gaps: most of the country in its dry season. The band along the top marks NOAA El Niño and La Niña episodes. Click a month to map it.`,
  worstTitle: (k: number) => `Worst droughts on record (SPI-${k})`,
  worstHint: "The months with the most area in drought, one per 12 months",
  pointTitle: (k: number, place: string) => `SPI-${k} at ${place}`,
  latLon: (lat: string, lon: string) => `${lat}°N, ${lon}°E`,
  locationHistory: "A location's history",
  clear: "Clear",
  pointPrompt: "Click the map, or find a town above, to see the SPI at that location for every month since 1981.",
  noSpiThere: "No SPI there: sea, outside the map, or too dry all year at this timescale.",
  normalHere: "Normal rainfall here (mm per month, Jan–Dec): ",
  outsideEthiopia: ". This point is outside Ethiopia.",
  readingTitle: "Reading the SPI.",
  reading:
    "The SPI compares rainfall with what is normal for that place and time of year, so a dry spell in a dry region counts as much as one in a wet region. It measures rainfall only, not temperature, soil or crop conditions, and CHIRPS can miss very local rain. Use it with field reports, the Ethiopian Meteorology Institute's bulletins and FEWS NET.",
  source: (src: string, liveFrom: string | null) =>
    `Source: ${src}. SPI by a gamma fit at each 0.25° cell for each calendar month (McKee et al. 1993; WMO 2012), zero totals following Stagge et al. (2015).${liveFrom ? ` Months from ${liveFrom} were added automatically from the IRI Data Library.` : ""} CHIRPS for a month usually appears in the third week of the next month.`,
  sourceName: (s: string) => s,
  // Charts
  spiClass: (name: string) => name,
  spiRange: (range: string) => range,
  spiClasses: "SPI classes",
  legendBlank: "No colour: dry season there (too little rain normally to judge)",
  historySummary: (k: number, from: string, to: string, last: { pct: number; month: string } | null, peak: { pct: number; month: string } | null) =>
    `Share of Ethiopia in drought (SPI-${k} at or below −1) each month, ${from} to ${to}${last ? `: ${last.pct}% in ${last.month}` : ""}${peak ? `; the most was ${peak.pct}% in ${peak.month}` : ""}. Bars above the line show the share unusually wet.`,
  historyNone: "No drought index for this period.",
  tipWindow: (k: number, window: string) => `SPI-${k}: ${window}`,
  tipDrySeason: "Mostly dry season: not assessed",
  tipInDrought: "In drought (≤ −1): ",
  tipSevere: (sev: number | null, ext: number | null) => `Severe or worse: ${sev}% · extreme: ${ext}%`,
  tipWet: (w: number | null) => `Unusually wet (≥ +1): ${w}%`,
  tipAssessed: (a: number | null) => `Assessed: ${a}% of Ethiopia`,
  tipEnso: (phase: string) => `ENSO: ${phase}`,
  legExtreme: "Extreme",
  legSevere: "Severe",
  legModerate: "Moderate drought (up)",
  legModeratelyWet: "Moderately",
  legVeryWet: "Very",
  legExtremelyWet: "Extremely wet (down)",
  legLaNina: "La Niña (top band)",
  pointSummary: (k: number, from: string, to: string, last: string, lastMonth: string, cls: string, lo: string, loMonth: string, hi: string, hiMonth: string) =>
    `SPI-${k} here, ${from} to ${to}: ${last} in ${lastMonth} (${cls.toLowerCase()}); lowest ${lo} in ${loMonth}, highest ${hi} in ${hiMonth}. −1 or below is drought.`,
  pointNone: "No SPI values here for this period (a dry season).",
  tipPointDry: "Dry season: not assessed",
  tipPoint: (v: string, cls: string) => `SPI ${v}: ${cls}`,
  thPeak: "Peak month",
  thRainOver: "Rain over",
  thInDrought: "In drought",
  thSevere: "Severe+",
  thExtreme: "Extreme",
  thWidespread: (pct: number) => `Widespread (≥${pct}%)`,
  thEnso: "ENSO",
  showOnMap: "Show on the map",
  oneMonth: "1 month",
  nMonths: (n: number, from: string, to: string) => `${n} months (${from} – ${to})`,
  date: (t: string) => t,
};

const am: Shape<typeof en> = {
  title: "የድርቅ ክትትል",
  lead: "ኢትዮጵያ ከመደበኛው የደረቀችበት ወይም የረጠበችበት፣ በደረጃውን የጠበቀ የዝናብ መለኪያ (SPI)፣ ከ1981 ወዲህ ለማንኛውም ወርና የጊዜ ርዝመት።",
  verdict: (scale, month, d1, w1) => `SPI-${scale}፣ ${month}፦ ከኢትዮጵያ ዝናባማ አካባቢ ${d1}% በድርቅ ውስጥ፣ ${w1}% ከወትሮው የተለየ እርጥብ ነው።`,
  kDrier: "የደረቀ",
  kWetter: "የረጠበ",
  kEven: "እኩል",
  secMap: (month) => `የ${month} ካርታ`,
  navMap: "ካርታ",
  navHistory: "በጊዜ ሂደት",
  navWorst: "የከፉ ድርቆች",
  navPoint: "አንድ ቦታ",
  intro:
    "ኢትዮጵያ ከመደበኛው የደረቀችበት ወይም የረጠበችበት ቦታ፣ ከCHIRPS የሳተላይት ዝናብ መረጃ በተሰላው የዝናብ መጠን መለኪያ (SPI)። SPI −1 ማለት ለዚያ ቦታና የዓመቱ ጊዜ ከ6 ዓመት አንድ ጊዜ ገደማ የሚያጋጥም ደረቅ ጊዜ ነው፤ −2 ደግሞ ከ40 ዓመት አንድ ጊዜ ገደማ። የጊዜ ርዝመትና ከ1981 ወዲህ ያለ ማንኛውንም ወር ይምረጡ፣ ካለፉ ድርቆች ጋር ያነጻጽሩ፤ የአንድን ቦታ ታሪክ ለማየት ካርታው ላይ ይጫኑ ወይም ከተማ ይፈልጉ።",
  scaleHelp: {
    1: "አንድ ወር፦ አጭር ደረቅ ጊዜያት",
    3: "ሦስት ወር፦ የአፈር እርጥበትና ሰብሎች",
    4: "አራት ወር፦ ሙሉ በልግ (እስከ ሜይ) ወይም ክረምት (እስከ ሴፕቴምበር)",
    6: "ስድስት ወር፦ የግጦሽ መሬት፣ ወንዞችና ግድቦች",
    12: "አሥራ ሁለት ወር፦ የከርሰ ምድር ውሃና ረጅም ድርቆች",
  },
  csvLabel: (k) => `SPI-${k} አውርድ (CSV)`,
  csvWhat: (k) => `ከ1981 ወዲህ የኢትዮጵያን ወርሃዊ SPI-${k}`,
  timescale: "የጊዜ ርዝመት",
  month: "ወር",
  prevMonth: "ያለፈው ወር",
  nextMonth: "የሚቀጥለው ወር",
  monthOfYear: "የዓመቱ ወር",
  monthName: (name) => am_(name),
  jumpTo: "በቀጥታ ወደ",
  shortcuts: "አቋራጮች",
  latestMonth: "የቅርብ ጊዜው ወር",
  lastBelg: "ያለፈው በልግ (SPI-4፣ ሜይ)",
  lastKiremt: "ያለፈው ክረምት (SPI-4፣ ሴፕቴምበር)",
  lastBega: "ያለፈው በጋ (SPI-3፣ ዲሴምበር)",
  noSpi: (k, month) => `ለ${am_(month)} SPI-${k} የለም፦ የ${k} ወር መረጃ ያስፈልገዋል።`,
  loadFailed: (err) => `የድርቅ ካርታውን መጫን አልተቻለም (${err})።`,
  loadingMap: "የድርቅ ካርታው በመጫን ላይ…",
  summaryHead: (month, k) => `${am_(month)}፣ SPI-${k}`,
  summaryWindow: (window, base) => ` (በ${am_(window)} የዘነበው ዝናብ ከ${base} ጋር ሲነጻጸር)`,
  summaryShare: (d1, rank) => (
    <>
      ፦ ከኢትዮጵያ የዝናብ አካባቢ <b>{d1}%</b> በድርቅ ውስጥ ነው
      {rank}።
    </>
  ),
  summaryDry: "፦ በዚህ የጊዜ ርዝመት አብዛኛው የኢትዮጵያ ክፍል በደረቅ ወቅቱ ላይ ስለሆነ የአገር አቀፍ ማጠቃለያ የለም።",
  summaryEnso: (phase) => (
    <>
      {" "}በወቅቱ ኤንሶ፦ <b>{phase}</b>።
    </>
  ),
  rank: (rank, of, monthName) =>
    rank === 1
      ? `፤ በ${of} ዓመታት ውስጥ ለ${monthName} ከፍተኛው`
      : rank <= 10
        ? `፤ በ${of} ዓመታት ውስጥ ለ${monthName} ${rank}ኛው ከፍተኛ`
        : rank > of - 10
          ? `፤ ለ${monthName} ከአብዛኞቹ ዓመታት ያነሰ (ከ${of} ${rank}ኛ)`
          : "",
  tileDrought: "በድርቅ ውስጥ (SPI ≤ −1)",
  tileSevere: "ከባድ ወይም የባሰ (≤ −1.5) / እጅግ ከባድ (≤ −2)",
  tileWet: "ከወትሮው የተለየ እርጥብ (SPI ≥ +1)",
  tileMean: (assessed) => `አማካይ SPI፤ ከኢትዮጵያ ${assessed}% ላይ የተገመገመ`,
  mapLabel: "የSPI ካርታ",
  noMap: "ለዚህ ወር ካርታ የለም።",
  mapHint: (mm) =>
    `SPIን ለማየት ጠቋሚውን ያሳርፉ፤ የአንድን ቦታ ታሪክ ከታች ለማየት ይጫኑ። ባዶ፦ ባሕር፣ ወይም እዚያ ደረቅ ወቅት (በጊዜው ውስጥ በመደበኛ ሁኔታ በወር ከ${mm} ሚሜ በታች ይዘንባል)።`,
  historyTitle: "ከኢትዮጵያ ምን ያህሉ በድርቅ ውስጥ ነበር፣ በየወሩ",
  periodShown: "የሚታየው ጊዜ",
  since1981: "ከ1981 ወዲህ",
  last10: "ያለፉት 10 ዓመታት",
  notAvailable: (err) => `አይገኝም (${err})።`,
  historyHint: (k) =>
    `በSPI-${k} የዝናብ ወቅቱ ላይ ካለው የኢትዮጵያ ክፍል SPI ≤ −1 (ወደ ላይ) ወይም ≥ +1 (ወደ ታች) የሆነው የአካባቢው ድርሻ። በተለመደ ወር በእያንዳንዱ 16% ገደማ ይሆናል። ክፍተቶች፦ አብዛኛው የአገሪቱ ክፍል በደረቅ ወቅቱ ላይ ነው። ከላይ ያለው ሰንበር የNOAA የኤል ኒኞና የላ ኒና ክስተቶችን ያሳያል። በካርታ ለማየት ወር ይጫኑ።`,
  worstTitle: (k) => `ከተመዘገቡት እጅግ የከፉ ድርቆች (SPI-${k})`,
  worstHint: "ብዙ አካባቢ በድርቅ ውስጥ የነበረባቸው ወራት፣ በ12 ወር አንድ",
  pointTitle: (k, place) => `SPI-${k} በ${place}`,
  latLon: (lat, lon) => `${lat}°ሰ፣ ${lon}°ም`,
  locationHistory: "የአንድ ቦታ ታሪክ",
  clear: "አጽዳ",
  pointPrompt: "ከ1981 ወዲህ ለእያንዳንዱ ወር በዚያ ቦታ ያለውን SPI ለማየት ካርታው ላይ ይጫኑ፣ ወይም ከላይ ከተማ ይፈልጉ።",
  noSpiThere: "እዚያ SPI የለም፦ ባሕር፣ ከካርታው ውጪ፣ ወይም በዚህ የጊዜ ርዝመት ዓመቱን ሙሉ በጣም ደረቅ።",
  normalHere: "እዚህ ያለው መደበኛ ዝናብ (ሚሜ በወር፣ ጃንዋሪ–ዲሴምበር)፦ ",
  outsideEthiopia: "። ይህ ቦታ ከኢትዮጵያ ውጪ ነው።",
  readingTitle: "SPIን እንዴት ማንበብ እንደሚቻል።",
  reading:
    "SPI ዝናቡን ለዚያ ቦታና የዓመቱ ጊዜ መደበኛ ከሆነው ጋር ያነጻጽራል፤ ስለዚህ በደረቅ ክልል ያለ ደረቅ ጊዜ በእርጥብ ክልል ካለው እኩል ይቆጠራል። የሚለካው ዝናብን ብቻ ነው እንጂ ሙቀትን፣ የአፈርን ወይም የሰብልን ሁኔታ አይደለም፤ CHIRPS በጣም አካባቢያዊ ዝናብን ሊያመልጠው ይችላል። ከመስክ ሪፖርቶች፣ ከኢትዮጵያ ሜቲዎሮሎጂ ኢንስቲትዩት መግለጫዎችና ከFEWS NET ጋር አብረው ይጠቀሙበት።",
  source: (src, liveFrom) =>
    `ምንጭ፦ ${src}። SPI በእያንዳንዱ 0.25° ሴል ለእያንዳንዱ የቀን መቁጠሪያ ወር በጋማ ስርጭት የተሰላ (McKee et al. 1993፤ WMO 2012)፣ ዜሮ ድምሮች Stagge et al. (2015)ን ተከትለው።${liveFrom ? ` ከ${am_(liveFrom)} ጀምሮ ያሉት ወራት ከIRI Data Library በራስ-ሰር ተጨምረዋል።` : ""} የአንድ ወር CHIRPS መረጃ ብዙውን ጊዜ በሚቀጥለው ወር ሦስተኛ ሳምንት ይወጣል።`,
  sourceName: (s) => AM_SOURCE[s] ?? s,
  spiClass: (name) => AM_CLASS[name] ?? name,
  spiRange: (range) => range.replace(/^(.+) to (.+)$/, "ከ$1 እስከ $2"),
  spiClasses: "የSPI ደረጃዎች",
  legendBlank: "ቀለም የለም፦ እዚያ ደረቅ ወቅት ነው (ለመገምገም በመደበኛ ሁኔታ በጣም ትንሽ ዝናብ)",
  historySummary: (k, from, to, last, peak) =>
    `በየወሩ በድርቅ ውስጥ ያለው የኢትዮጵያ ድርሻ (SPI-${k} −1 ወይም ከዚያ በታች)፣ ከ${am_(from)} እስከ ${am_(to)}${last ? `፦ በ${am_(last.month)} ${last.pct}%` : ""}${peak ? `፤ ከፍተኛው በ${am_(peak.month)} ${peak.pct}% ነበር` : ""}። ከመስመሩ በታች ያሉት ከወትሮው የተለየ እርጥብ የሆነውን ድርሻ ያሳያሉ።`,
  historyNone: "ለዚህ ጊዜ የድርቅ መለኪያ የለም።",
  tipWindow: (k, window) => `SPI-${k}፦ ${am_(window)}`,
  tipDrySeason: "በአብዛኛው ደረቅ ወቅት፦ አልተገመገመም",
  tipInDrought: "በድርቅ ውስጥ (≤ −1)፦ ",
  tipSevere: (sev, ext) => `ከባድ ወይም የባሰ፦ ${sev}% · እጅግ ከባድ፦ ${ext}%`,
  tipWet: (w) => `ከወትሮው የተለየ እርጥብ (≥ +1)፦ ${w}%`,
  tipAssessed: (a) => `የተገመገመ፦ ከኢትዮጵያ ${a}%`,
  tipEnso: (phase) => `ኤንሶ፦ ${phase}`,
  legExtreme: "እጅግ ከባድ",
  legSevere: "ከባድ",
  legModerate: "መጠነኛ ድርቅ (ወደ ላይ)",
  legModeratelyWet: "መጠነኛ",
  legVeryWet: "በጣም",
  legExtremelyWet: "እጅግ በጣም እርጥብ (ወደ ታች)",
  legLaNina: "ላ ኒና (ከላይ ያለው ሰንበር)",
  pointSummary: (k, from, to, last, lastMonth, cls, lo, loMonth, hi, hiMonth) =>
    `እዚህ ያለው SPI-${k}፣ ከ${am_(from)} እስከ ${am_(to)}፦ በ${am_(lastMonth)} ${last} (${cls})፤ ዝቅተኛው በ${am_(loMonth)} ${lo}፣ ከፍተኛው በ${am_(hiMonth)} ${hi}። −1 ወይም ከዚያ በታች ድርቅ ነው።`,
  pointNone: "ለዚህ ጊዜ እዚህ የSPI እሴቶች የሉም (ደረቅ ወቅት)።",
  tipPointDry: "ደረቅ ወቅት፦ አልተገመገመም",
  tipPoint: (v, cls) => `SPI ${v}፦ ${cls}`,
  thPeak: "ከፍተኛው ወር",
  thRainOver: "የዝናብ ጊዜ",
  thInDrought: "በድርቅ ውስጥ",
  thSevere: "ከባድ+",
  thExtreme: "እጅግ ከባድ",
  thWidespread: (pct) => `የተስፋፋ (≥${pct}%)`,
  thEnso: "ኤንሶ",
  showOnMap: "በካርታው ላይ አሳይ",
  oneMonth: "1 ወር",
  nMonths: (n, from, to) => `${n} ወራት (${am_(from)} – ${am_(to)})`,
  date: (t) => am_(t),
};

export const drought = { en, am };
