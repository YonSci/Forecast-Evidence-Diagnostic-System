// Amharic interface text (አማርኛ). Every key of en.tsx; numbers, units and
// product names (CHIRPS, NMME, ONI, SPI-3) stay as they are.
// Wording to be reviewed by a native-speaking climate specialist.
import type { ChangeItem } from "../api/changes";
import type { Messages } from "./en";
import { AM_MONTHS, months, regionName } from "./format";

const CAT: Record<number, string> = { [-1]: "በጣም ደረቁ ሲሶ", 0: "መደበኛ አካባቢ", 1: "በጣም እርጥቡ ሲሶ" };
const CATEGORY: Record<string, string> = {
  strong_dry_signal: "ጠንካራ የድርቅ ምልክት",
  weak_dry_signal: "ደካማ የድርቅ ምልክት",
  dry_signal: "የድርቅ ምልክት",
  neutral: "ገለልተኛ",
  mixed: "የተደባለቀ",
  weak_wet_signal: "ደካማ የእርጥበት ምልክት",
  wet_signal: "የእርጥበት ምልክት",
  strong_wet_signal: "ጠንካራ የእርጥበት ምልክት",
};
const PHASE: Record<string, string> = { "El Niño": "ኤል ኒኞ", "La Niña": "ላ ኒና", Neutral: "ገለልተኛ" };
const STRENGTH: Record<string, string> = { weak: "ደካማ", moderate: "መካከለኛ", strong: "ጠንካራ", "very strong": "በጣም ጠንካራ" };
const STAGE: Record<string, string> = {
  "ENSO-neutral": "ገለልተኛ ኤንሶ",
  Emerging: "እየታየ ያለ",
  Onset: "በመጀመር ላይ",
  Growing: "እየጠነከረ",
  "Near peak": "ጫፍ አካባቢ",
  Decaying: "እየደከመ",
  "Just ended": "አሁን ያበቃ",
};
const SEASON: Record<string, string> = { Bega: "በጋ", Belg: "በልግ", Kiremt: "ክረምት" };
const NOAA: Record<string, string> = {
  "El Niño Watch": "የኤል ኒኞ ክትትል",
  "El Niño Advisory": "የኤል ኒኞ ማሳሰቢያ",
  "Final El Niño Advisory": "የመጨረሻ የኤል ኒኞ ማሳሰቢያ",
  "La Niña Watch": "የላ ኒና ክትትል",
  "La Niña Advisory": "የላ ኒና ማሳሰቢያ",
  "Final La Niña Advisory": "የመጨረሻ የላ ኒና ማሳሰቢያ",
  "Not Active": "ንቁ አይደለም",
};

const sign = (v: number | undefined) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`);
const was = (b: number | undefined) => `ከአሥር ቀን በፊት ${b}% ነበር።`;

function item(i: ChangeItem): { title: string; text: string } | null {
  const area = regionName(i.area, "am");
  const now = `${i.now}%`;
  switch (i.kind) {
    case "rain_tercile": {
      const worse = i.direction === "worse";
      return {
        title: `እስካሁን የዘነበው ከ${CAT[i.cat_before ?? 0]} ወደ ${CAT[i.cat_now ?? 0]} ${worse ? "ወረደ" : "ከፍ አለ"} — ${area}`,
        text: `እስከ ${months(i.through ?? "", "am")} ድረስ ከመደበኛው ${now}፤ ${was(i.before)}`,
      };
    }
    case "onset_half":
    case "onset_step":
      return {
        title:
          i.kind === "onset_half"
            ? `ዝናቡ ከ${area} የመጀመሪያ አካባቢ ከግማሽ በላይ ላይ ጀምሯል`
            : `ዝናቡ በ${area} የመጀመሪያ አካባቢ በ${(i.now ?? 0) - (i.before ?? 0)} ነጥብ ተጨማሪ ላይ ጀምሯል`,
        text: `ዝናቡ ብዙውን ጊዜ ከሚጀምርበት አካባቢ ${now} ላይ ጀምሯል፤ ${was(i.before)}`,
      };
    case "spell_up":
    case "spell_down":
    case "spell_more":
    case "spell_less":
      return {
        title:
          i.kind === "spell_up"
            ? `ከ${area} አንድ ሲሶ ወይም ከዚያ በላይ አሁን በደረቅ ጊዜ ውስጥ ነው`
            : i.kind === "spell_more"
              ? `ደረቅ ጊዜው እየተስፋፋ ነው — ${area}`
              : `ደረቅ ጊዜው እየቀለለ ነው — ${area}`,
        text: `እስከ ${months(i.through ?? "", "am")} ድረስ ዝናብ ከጀመረበት አካባቢ ${now} በደረቅ ጊዜ ውስጥ ነበር፤ ${was(i.before)}`,
      };
    case "drought_enter":
    case "drought_leave":
    case "drought_more":
    case "drought_less":
      return {
        title: {
          drought_enter: `${area} ወደ ድርቅ እየገባ ነው`,
          drought_leave: `${area} ከድርቅ እየወጣ ነው`,
          drought_more: `ድርቁ እየተስፋፋ ነው — ${area}`,
          drought_less: `ድርቁ እየቀለለ ነው — ${area}`,
        }[i.kind],
        text: `በ${months(i.month ?? "", "am")} ከአካባቢው ${now} SPI-3 −1 ወይም ከዚያ በታች ነበር፤ በ${months(i.previous_month ?? "", "am")} ${i.before}%።`,
      };
    case "oni":
      return {
        title: `አዲስ የONI ወቅት፦ ${i.season}`,
        text:
          `ONI በ${i.season} ${sign(i.now)} °C ሆኗል፤ በ${i.previous_season} ${sign(i.before)} °C ነበር።` +
          (i.stage_label ? ` ደረጃ፦ ${STAGE[i.stage_label] ?? i.stage_label}።` : ""),
      };
    case "noaa": {
      const d = i.issued ? new Date(`${i.issued}T00:00:00Z`) : null;
      return {
        title: `NOAA፦ ${NOAA[i.status ?? ""] ?? i.status}`,
        text: `የNOAA የኤንሶ ማስጠንቀቂያ ሁኔታ${d ? `፣ ${AM_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ቀን ${d.getUTCFullYear()} የወጣ` : ""}።`,
      };
    }
    default:
      return null;
  }
}

export const am: Messages = {
  // Shell
  skipToContent: "ወደ ይዘቱ ዝለል",
  loading: "በመጫን ላይ…",
  themeToggle: "የቀለም ገጽታ ቀይር",
  langLabel: "ቋንቋ",
  comma: "፣ ",
  semi: "፤ ",
  langOther: "English",
  langOtherName: "ወደ እንግሊዝኛ ቀይር",
  installApp: "መተግበሪያውን ጫን",
  siteName: "የትንበያ ማስረጃና ምርመራ ሥርዓት",
  overview: "መግቢያ",
  dashboard: "ዳሽቦርድ",
  dashboardSections: "የዳሽቦርዱ ክፍሎች",
  englishOnly: "የዚህ ገጽ ዝርዝር መረጃ ለጊዜው በእንግሊዝኛ ብቻ ነው።",

  // Dashboard groups and tabs
  groupDecide: "ውሳኔ",
  groupEvidence: "የትንበያ ማስረጃ",
  groupSeason: "የወቅት ክትትል",
  groupReference: "ማጣቀሻ",
  tab_decisions: "ውሳኔዎች",
  tab_regions: "ክልሎች",
  tab_alerts: "ማስጠንቀቂያዎች",
  tab_anomaly: "ከመደበኛ ልዩነት",
  tab_atmospheric: "ከባቢ አየር",
  tab_oceanic: "ውቅያኖስ",
  tab_drivers: "የውቅያኖስ አንቀሳቃሾች",
  "tab_enso-outlook": "የኤንሶ ትንበያ",
  "tab_enso-rainfall": "ኤንሶና ዝናብ",
  tab_matrix: "የማስረጃ ሰንጠረዥ",
  "tab_track-record": "ያለፈ ትክክለኛነት",
  tab_season: "ወቅቱ እስካሁን",
  tab_onset: "የዝናብ መጀመሪያ",
  "tab_dry-spells": "ደረቅ ጊዜያት",
  tab_drought: "የድርቅ ክትትል",
  tab_maps: "ካርታዎችና ምርመራዎች",
  tab_methodology: "ዘዴና መረጃ",

  // Page loading
  pageFailedTitle: "ይህ ገጽ ሊከፈት አልቻለም",
  pageFailedOffline: "ከመስመር ውጭ ነዎት፤ ይህ ገጽም በዚህ መሣሪያ ላይ ገና አልተቀመጠም። አንድ ጊዜ ከኢንተርኔት ጋር ሲከፍቱት ከዚያ በኋላ ያለ ኢንተርኔት ይሠራል።",
  pageFailedNet: "የገጹ ከፊል መውረድ አልቻለም። ግንኙነቱን አረጋግጠው እንደገና ይሞክሩ።",
  tryAgain: "እንደገና ሞክር",

  // Offline and server bars
  offline: "ከመስመር ውጭ ነዎት።",
  serverBack: "አገልጋዩ ተመልሷል።",
  serverNotAnswering: "አገልጋዩ ምላሽ እየሰጠ አይደለም።",
  showingSaved: (when) => `በ${when} የተቀመጠ መረጃ እየታየ ነው።`,
  offlinePages: "ቀደም ብለው የከፈቷቸው ገጾች ይገኛሉ፤ ሌሎቹ ግንኙነት ያስፈልጋቸዋል።",
  loadLatest: "የቅርብ ጊዜውን ጫን",
  waking: "አገልጋዩ በመነሳት ላይ ነው…",
  wakingWhy: "ለተወሰነ ጊዜ ጥቅም ላይ ካልዋለ ይተኛል፤ ለመንቃት አንድ ደቂቃ ያህል ይወስዳል።",
  wakingSaved: (when) => `እስከዚያው በ${when} የተቀመጠ መረጃ እየታየ ነው።`,
  wakingFills: "ምላሽ ሲሰጥ ገጹ ይሞላል።",
  wakingLong: "ከወትሮው በላይ እየቆየ ነው።",
  seconds: (n) => `${n} ሰከንድ`,
  newerIn: "አዲስ መረጃ ደርሷል፦",
  newerRuns: (through) => `የዝናብ መረጃው አሁን እስከ ${months(through, "am")} ድረስ ነው።`,
  reloadPage: "ገጹን እንደገና ጫን",
  justStarted: "አገልጋዩ አሁን ገና ተነስቷል",
  justStartedChecking: "አዲስ መረጃ እየፈለገ ነው፤ ይህ ጥቂት ደቂቃዎች ይወስዳል።",
  justStartedThrough: (through) => `እስከዚያው የሚታየው ከመተግበሪያው ጋር የተቀመጠው የዝናብ መረጃ ሲሆን እስከ ${months(through, "am")} ድረስ ነው።`,
  justStartedSome: "እስከዚያው አንዳንድ አሃዞች ከመተግበሪያው ጋር ከተቀመጠው ቅጂ ሊሆኑ ይችላሉ።",

  // Home
  homeEyebrow: "ክረምት / ሰኔ–መስከረም 2026 · ኢትዮጵያና ታላቁ የአፍሪካ ቀንድ",
  homeTitle: "የትንበያ ማስረጃና ምርመራ ሥርዓት",
  homeLede:
    "የዝናብ ካርታ “ትንበያው ምን ያሳያል?” ለሚለው ጥያቄ መልስ ይሰጣል። ይህ መድረክ ደግሞ ከሥሩ ያለውን ከባዱን ጥያቄ ይመልሳል፦ ያ ምልክት ያንቀሳቅሱታል በሚባሉት ከባቢ አየርና ውቅያኖስ በአካላዊ ሁኔታ ይደገፋል ወይስ በደካማ ማስረጃ ላይ የቆመ ነው?",
  openDashboard: "ዳሽቦርዱን ክፈት",
  howBuilt: "ማስረጃው እንዴት እንደሚገነባ",
  snapInit: "የትንበያ መነሻ",
  snapInitV: "ሜይ / ጁን / ጁላይ 2026",
  snapSeason: "ወቅት",
  snapSeasonV: "ክረምት / ሰኔ–መስከረም 2026",
  snapCoverage: "ሽፋን",
  snapCoverageV: "ኢትዮጵያና ታላቁ የአፍሪካ ቀንድ",
  snapSignal: "የተቀናጀ ምልክት",
  category: (c) => CATEGORY[c] ?? c.replace(/_/g, " "),
  whyKicker: "ይህ ለምን አስፈለገ",
  whyTitle: "አንድ የትንበያ ካርታ ብቻውን በቂ ማስረጃ አይደለም",
  whySub: (
    <>
      እንደ NMME ያሉ የስብስብ አማካይ ወቅታዊ ትንበያዎች አንድ የዝናብ ልዩነት ካርታ ይሰጣሉ። ብቻቸውን ሲታዩ ምልክቱ በላይኛው የአየር ንብርብር
      ነፋሳት፣ በእርጥበት ዝውውርና በውቅያኖስ ሙቀት በተመሳሳይ አቅጣጫ መደገፉን ወይም ደካማ የስብስብ አማካይ ውጤት መሆኑን አይናገሩም። ይህ ሥርዓት{" "}
      <b>ትንበያው የሚያሳየውን</b> <b>በአካላዊ ሁኔታ ከሚደግፈው</b> ይለያል፤ ሁለቱንም ግልጽና ተከታትሎ ማረጋገጥ በሚቻል አንድ የማስረጃ ዱካ
      ውስጥ ይመዝናል።
    </>
  ),
  pAnomalyTitle: "የልዩነት ማስረጃ",
  pAnomalyText:
    "የCPC NMME የስብስብ አማካይ ትንበያ ራሱ የሚለው፦ ከሞዴሉ የራሱ የአየር ንብረት አማካይ አንጻር የዝናብና የገጽ ሙቀት ልዩነቶች፣ በሦስት እውነተኛ የትንበያ መነሻ ዙሮች።",
  pAnomalyTag: "ቀጥተኛ የትንበያ ምልክት",
  pAtmosTitle: "የከባቢ አየር ማስረጃ",
  pAtmosText:
    "የአየር ዝውውሩ ከዚያ ምልክት ጋር በእንቅስቃሴ ደረጃ የሚጣጣም መሆኑ፦ የትሮፒካል ምሥራቃዊ ጄት ጥንካሬ፣ በ850 hPa የእርጥበት ፍሰትና መሰብሰብ፣ ቀጥ ያለ የአየር እንቅስቃሴ እና የላይኛው የአየር ንብርብር መበተን።",
  pAtmosTag: "የእንቅስቃሴ ተጣጣሚነት ፍተሻ",
  pOceanTitle: "የውቅያኖስ ማስረጃ",
  pOceanText:
    "የውቅያኖስ አንቀሳቃሾች ተወካዮች — ከNMME የሙቀት መስክ የተገነቡ እንደ ኒኞ3.4 ያለ ምልክትና እንደ ሕንድ ውቅያኖስ ዳይፖል ያለ የሙቀት ልዩነት — ከዝናብ ትንበያው ጋር አንድ አቅጣጫ ማመልከታቸው።",
  pOceanTag: "የውቅያኖስ ተጽዕኖ ተጣጣሚነት ፍተሻ",
  methodKicker: "ዘዴው፣ በአራት ደረጃዎች",
  methodTitle: "ከጥሬ የትንበያ መስኮች ወደ አንድ የተቀናጀ ምልክት",
  step1Title: "ልዩነቱን ማንበብ",
  step1Text: "የስብስብ አማካይ NMME መስኮችን አውጥቶ የዝናብ መጠንን ወደ ሚሜ/ቀን፣ ሚሜ/ወር እና የወቅት ድምር መለወጥ።",
  step2Title: "ከባቢ አየሩን መገምገም",
  step2Text: "የTEJ ጥንካሬን፣ የእርጥበት ፍሰትን፣ ኦሜጋንና መበተንን ደረቅን የሚደግፍ፣ እርጥብን የሚደግፍ ወይም ገለልተኛ ብሎ መመደብ።",
  step3Title: "ውቅያኖሱን መገምገም",
  step3Text: "ከNMME የሙቀት መስክ የኒኞ3.4ና የIOD ዓይነት ተወካዮችን መገንባትና የአንቀሳቃሾቹን ሁኔታ መመደብ።",
  step4Title: "ማቀናጀትና ክብደት መስጠት",
  step4Text: "እያንዳንዱን ምርመራ በጊዜና በወቅት ክብደት ወዳለው አንድ የማስረጃ ሰንጠረዥ ማቀናጀት።",
  footAbout:
    "ለአየር ንብረት አገልግሎቶች፣ ለቅድመ ማስጠንቀቂያ፣ ለግብርና፣ ለውሃ ሀብትና ለምግብ ዋስትና ውሳኔ ድጋፍ የተገነባ። የምርምር ደረጃ ምርመራዎች ናቸው — ይፋዊ የወቅት ትንበያ አይደለም።",
  footSources: "ዋና ምንጮች",
  footCoverage: "ሽፋን",
  footEthiopia: "ኢትዮጵያ",
  footHorn: "ታላቁ የአፍሪካ ቀንድ",
  footSeason: "ክረምት / ሰኔ–መስከረም 2026",

  // What changed
  chKicker: "የተለወጠው",
  chTitle: "ከመጨረሻው ዝመና ወዲህ",
  chDekad: (now, prelim, before) => `የCHIRPS አሥር ቀናት ${months(now, "am")}${prelim ? " (ቅድመ መረጃ)" : ""} ከ${months(before, "am")} ጋር ሲነጻጸር`,
  chSeason: (season, year, k) => ` · ${SEASON[season] ?? season} ${year}፣ ${k}ኛው አሥር ቀን`,
  chLoadFailed: "የቅርብ ጊዜ ለውጦቹን መጫን አልተቻለም።",
  chWaking: "አገልጋዩ በመነሳት ላይ ነው…",
  chStripLabel: "ኢትዮጵያ አሁንና ከዚህ በፊት",
  chRain: "እስካሁን የዘነበው",
  chOfNormal: (p) => `ከመደበኛው ${p}`,
  cat_m1: CAT[-1],
  cat_0: CAT[0],
  cat_1: CAT[1],
  chDekadEarlier: (p) => `ከአሥር ቀን በፊት ${p}`,
  chStarted: "ዝናብ የጀመረበት",
  chOfOnset: (p) => `ከመጀመሪያ አካባቢው ${p}`,
  chSpell: "በደረቅ ጊዜ ውስጥ",
  chDrought: (month) => `በድርቅ ውስጥ፣ ${months(month, "am")}`,
  chInMonth: (p, month) => `በ${months(month, "am")} ${p}`,
  chEnso: (season) => `ኤንሶ፣ ${season}`,
  chOni: (v, before, prevSeason) => `ONI ${v} °C${before != null ? `፤ በ${prevSeason} ${before}` : ""}`,
  worse: "የባሰ",
  better: "የተሻለ",
  news: "ዜና",
  chNone: "ካለፈው አሥር ቀን ወዲህ ገደቡን ያለፈ አካባቢ የለም።",
  chMore: (n) => `እና ${n} ሌሎች አነስተኛ ለውጦች። `,
  chRules: (r) =>
    `የሚዘረዘሩት፦ እስካሁን የዘነበው ወደ ሌላ የ1991–2020 ሲሶ ሲገባ (ከወቅቱ ${r.min_dekads}ኛ አሥር ቀን ጀምሮ)፣ ዝናቡ ከመጀመሪያ አካባቢው ከግማሽ በላይ ወይም በ${r.onset_step} ነጥብ ተጨማሪ ላይ ሲጀምር፣ ዝናብ ከጀመረበት አካባቢ በደረቅ ጊዜ ውስጥ ያለው ድርሻ ${r.spell_share_pct}%ን ሲያልፍ ወይም በ${r.spell_step} ነጥብ ሲለወጥ፣ በድርቅ ውስጥ ያለው አካባቢ (SPI-3 ≤ −1) ግማሹን ሲያልፍ ወይም በ${r.drought_step} ነጥብ ሲለወጥ፣ ወይም አዲስ የONI ወቅት ወይም የNOAA ማስጠንቀቂያ ሲወጣ ነው። ሁለቱም ወገኖች የዛሬውን መረጃ ይጠቀማሉ። `,
  allAlerts: "ሁሉም ማስጠንቀቂያዎች",
  periodNew: "አዲስ",
  periodVs: (a, b) => `${months(a, "am")} ከ${months(b, "am")} ጋር`,

  // Briefing
  briefBack: "← የኤንሶ ትንበያ",
  briefPrint: "አትም / እንደ PDF አስቀምጥ",
  briefKicker: "የኤንሶ መግለጫ · ኢትዮጵያ",
  briefStatus: "የኤል ኒኞ / ላ ኒና ሁኔታ",
  briefNow: "አሁን",
  briefOcean: "ውቅያኖስና ከባቢ አየር",
  briefOutlook: "ለኢትዮጵያ ወቅቶች ትንበያ",
  briefFoot: (today) =>
    `ኤንሶ የደረቅ ወይም የእርጥብ ወቅት ዕድልን እንጂ ውጤቱን አይወስንም፤ የአካባቢ ሁኔታዎች ከኢትዮጵያ አማካይ ሊለዩ ይችላሉ። ከኢትዮጵያ ሜቲዎሮሎጂ ኢንስቲትዩትና ከICPAC ይፋዊ ትንበያዎች ጋር አብረው ይጠቀሙ። ምንጮች፦ NOAA CPC (ONI፣ ሳምንታዊ ኒኞ 3.4፣ የኤንሶ ውይይት፣ SOI፣ OLR፣ የንግድ ነፋሳት፣ የሙቀት ክምችት፣ NMME)፣ CHIRPS v2.0 ዝናብ። በትንበያ ማስረጃና ምርመራ ሥርዓት ከቀጥታ መረጃ በ${today} የተዘጋጀ።`,
  phase_neutral: "ገለልተኛ ኤንሶ",
  phase: (phase, strength) => `${strength ? (STRENGTH[strength] ?? strength) + " " : ""}${PHASE[phase] ?? phase}`,
  stage: (label) => STAGE[label] ?? label,
  seasonName: (s) => SEASON[s] ?? s,
  chItem: item,
};
