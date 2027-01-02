// Amharic interface text (አማርኛ). Every key of en.tsx; numbers, units and
// product names (CHIRPS, NMME, ONI, SPI-3) stay as they are.
// Wording to be reviewed by a native-speaking climate specialist.
import type { ChangeItem } from "../api/changes";
import type { Messages } from "./en";
import { AM_MONTHS, months, regionName } from "./format";

const CAT: Record<number, string> = { [-1]: "በጣም ደረቁ ሲሶ", 0: "መደበኛ አካባቢ", 1: "በጣም እርጥቡ ሲሶ" };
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

const IOD: Record<string, string> = { positive: "አዎንታዊ", negative: "አሉታዊ", neutral: "ገለልተኛ" };
const sign2 = (v: number | undefined) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`);
const EN_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11" -> "ኖቬምበር 2026". */
const ym = (s: string | undefined) => (s ? months(`${EN_ABBR[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`, "am") : "—");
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
    case "dmi":
      return {
        title: `አዲስ የDMI ወር፦ ${ym(i.month)}`,
        text:
          `DMI በ${ym(i.month)} ${sign2(i.now)} °C ሆኗል፤ በ${ym(i.previous_month)} ${sign2(i.before)} °C ነበር።` +
          (i.event ? ` ከ${ym(i.event.start)} ጀምሮ ${IOD[i.event.phase]} IOD ላይ ነው።` : ""),
      };
    case "iod_start":
      return {
        title: `${IOD[i.phase ?? ""] ?? ""} IOD ጀምሯል`,
        text: `DMI ከ${ym(i.month)} ጀምሮ ለሁለት ተከታታይ ወራት ${i.phase === "positive" ? "+0.4 °C ወይም ከዚያ በላይ" : "−0.4 °C ወይም ከዚያ በታች"} ሆኗል።`,
      };
    case "iod_end":
      return {
        title: `${IOD[i.phase ?? ""] ?? ""} IOD አብቅቷል`,
        text: `DMI በ${ym(i.month)} ወደ ±0.4 °C ውስጥ ተመልሷል፤ ከፍተኛው በ${ym(i.peak_month)} ${sign2(i.peak)} °C ነበር።`,
      };
    case "iod_odds": {
      const [sname, syear] = (i.season_name ?? "").split(" ");
      const up = (i.now ?? 0) > (i.before ?? 0);
      return {
        title: `NMME፦ ለ${SEASON[sname] ?? sname} ${syear} ${IOD[i.phase ?? ""] ?? ""} IOD የመሆን ዕድል ወደ ${i.now}% ${up ? "ከፍ አለ" : "ዝቅ አለ"}`,
        text: `በ${ym(i.previous_run)} ሩጫ ${i.before}% ነበር፤ የNMME አማካይ DMI ${sign2(i.dmi)} °C (ከአንድ ሩጫ በፊት ${sign2(i.dmi_before)} °C)።`,
      };
    }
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
  siteName: "የውቅያኖስ ትንበያ ማስረጃና ምርመራ ሥርዓት",
  overview: "መግቢያ",
  dashboard: "ዳሽቦርድ",
  dashboardSections: "የዳሽቦርዱ ክፍሎች",
  englishOnly: "የዚህ ገጽ ዝርዝር መረጃ ለጊዜው በእንግሊዝኛ ብቻ ነው።",
  tabMenu: (group: string) => `${group}፦ ሁሉም የዳሽቦርዱ ክፍሎች`,

  // Shared page pieces (components/ui)
  howToRead: "ይህን እንዴት ማንበብ እንደሚቻል",
  verdict: "በአጭሩ",
  asOf: (date: string) => `መረጃው እስከ ${date}`,
  loadingVerdict: "ማጠቃለያው በመጫን ላይ…",
  onThisPage: "በዚህ ገጽ",
  moreOptions: "ተጨማሪ ምርጫዎች",
  moreOptionsChanged: (n: number) => `${n} ተቀይሯል`,
  options: "ምርጫዎች",
  closeOptions: "ጨርስ",

  // Dashboard groups and tabs
  groupDecide: "ውሳኔ",
  groupEvidence: "የትንበያ ማስረጃ",
  groupSeason: "የወቅት ክትትል",
  groupReference: "ማጣቀሻ",
  tab_decisions: "ውሳኔዎች",
  tab_regions: "ክልሎች",
  tab_alerts: "ማስጠንቀቂያዎች",
  tab_drivers: "የውቅያኖስ አንቀሳቃሾች",
  "tab_enso-outlook": "የኤንሶና የIOD ትንበያ",
  "tab_enso-rainfall": "ኤንሶና ዝናብ",
  tab_matrix: "የክረምት 2026 ጉዳይ ጥናት",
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
  homeTitle: "ውቅያኖሶቹ የኢትዮጵያን ዝናብ እንዴት እንደሚቀርጹ ይመልከቱ",
  homeLede:
    "የኤል ኒኞ፣ የላ ኒናና የሕንድ ውቅያኖስ ቀጥታ ምልክቶች ወደ ዝናብ ዕድል፣ የወቅት ክትትልና ለእያንዳንዱ የኢትዮጵያ ክልል የስጋት ደረጃ ተለውጠው አዲስ መረጃ ሲመጣ ይዘምናሉ።",
  openDashboard: "ዳሽቦርዱን ክፈት",
  openBriefing: "የኤንሶ መግለጫ",
  navLabel: "የመነሻ ገጹ ክፍሎች",
  navExplore: "ያስሱ",
  navRecord: "ያለፈ ትክክለኛነት",
  navChanges: "የተለወጠው",
  navHow: "እንዴት እንደሚሠራ",
  snapLabel: "ውቅያኖሱ አሁን",
  snapEnso: "ኤንሶ አሁን",
  snapEnsoSub: (oni, season, stage) => `ONI ${oni} °C፣ ${season} · ${stage}`,
  snapNoaa: "NOAA",
  snapNoaaSub: (issued) => `የወጣው ${issued}`,
  snapIod: "የሕንድ ውቅያኖስ",
  iodPhase: (p) => ({ "Positive IOD": "አዎንታዊ IOD", "Negative IOD": "አሉታዊ IOD", Neutral: "ገለልተኛ IOD" })[p] ?? p,
  snapIodSub: (dmi, month) => `DMI ${dmi} °C፣ ${month}`,
  snapNext: (season) => `ቀጣይ፦ ${season}`,
  snapNextSub: (run) => `ከ${run} የNMME ትንበያ የተገኘ ዕድል`,
  ensoOdds: (phase, pct) => `${phase} ${pct}`,
  chartTitle: (pacific) => (pacific ? "ኒኞ 3.4፦ የታየውና የተተነበየው" : "የሕንድ ውቅያኖስ ዳይፖል፦ የታየውና የተተነበየው"),
  chartToggle: "ውቅያኖሱን አሳይ",
  chartPacific: "ፓሲፊክ",
  chartIndian: "የሕንድ ውቅያኖስ",
  chartObserved: "የታየው",
  chartForecast: "የNMME አማካይ",
  chartModels: "የሞዴሎቹ ክልል",
  chartWarm: (pacific) => (pacific ? "ኤል ኒኞ" : "አዎንታዊ IOD"),
  chartCool: (pacific) => (pacific ? "ላ ኒና" : "አሉታዊ IOD"),
  chartSummary: (index, value, month, end, endMonth) =>
    `${index} በ${month} ${value} °C ነበር${end != null ? `፤ የNMME አማካይ እስከ ${endMonth} ${end} °C ይጠብቃል` : ""}።`,
  chartReadout: (month, value, observed, lo, hi) =>
    observed ? `${month}፦ ${value} °C የታየ` : `${month}፦ ${value} °C የNMME አማካይ${lo != null ? ` (ሞዴሎቹ ከ${lo} እስከ ${hi})` : ""}`,
  chartHint: "እያንዳንዱን ወር ለማንበብ ጠቋሚውን ያንቀሳቅሱ፣ ወይም ገበታውን መርጠው ← → ይጠቀሙ።",
  chartRun: (run, base) => `የ${run} የNMME ትንበያ · ከ${base} አንጻር ያለ ልዩነት`,
  exKicker: "ያስሱ",
  exTitle: "እዚህ የሚሠሩ አራት ነገሮች፣ ከዛሬው አሃዝ ጋር",
  exTabs: "ገጽታዎች",
  exTab_outlook: "ትንበያውን ያንብቡ",
  exTab_season: "ወቅቱን ይከታተሉ",
  exTab_decide: "ምን እንደሚደረግ ይወስኑ",
  exTab_reports: "መግለጫ ያጋሩ",
  exText_outlook: "የሚቀጥለው ወቅት ደረቅ፣ መደበኛ ወይም እርጥብ የመሆን ዕድል፣ እና ምን ያህል እንደሚታመን።",
  exText_season: "እስካሁን የዘነበው፣ የዝናብ መጀመሪያ፣ ደረቅ ጊዜያትና ድርቅ፣ በየአሥር ቀኑ የሚዘመኑ።",
  exText_decide: "የኢትዮጵያ የስጋት ደረጃ፣ እና መጀመሪያ ትኩረት የሚያስፈልጋቸው ክልሎች።",
  exText_reports: "ለኅትመት ዝግጁ መግለጫዎች፣ እያንዳንዳቸው ከጀርባቸው ካለው መረጃ ጋር።",
  exLink_outlook: "ትንበያውን ክፈት",
  exLink_season: "ወቅቱ እስካሁንን ክፈት",
  exLink_decide: "ውሳኔዎችን ክፈት",
  exLink_reports: "የዝናብ መግለጫውን ክፈት",
  outlookFor: (season, year) => `${season} ${year}፣ የኢትዮጵያ አማካይ ዝናብ`,
  catBelow: "ከመደበኛ በታች",
  catNear: "መደበኛ አካባቢ",
  catAbove: "ከመደበኛ በላይ",
  outlookFav: (cat) => `በብዛት የሚጠበቀው፦ ${cat}`,
  outlookTie: (a, b) => `እኩል፦ ${a} እና ${b}`,
  outlookEven: "ተመራጭ ምድብ የለም",
  outlookThird: "እያንዳንዳቸው አንድ ሲሶ",
  useful_some: "የተረጋገጠ ብቃት አለው",
  useful_conditional: "እንደ ሁኔታ ብቻ፦ የቅድሚያ ብቃቱ ደካማ",
  useful_none: "የተረጋገጠ ብቃት የለውም",
  useful_unknown: "ብቃቱ አይታወቅም",
  tilesFor: (season, year, through) => `${season} ${year}፣ እስከ ${through}`,
  tileRain: "እስካሁን የዘነበው",
  tileRainSub: "ከመደበኛው",
  tileOnset: "የዘገየ ወይም ያልጀመረ ዝናብ",
  tileOnsetSub: "ከመጀመሪያ አካባቢው",
  tileDry: "በደረቅ ጊዜ የተጎዳ",
  tileDrySub: (usual) => `ከአካባቢው፤ በዚህ ጊዜ በተለምዶ ${usual}`,
  tileDrought: "በድርቅ ውስጥ",
  tileDroughtSub: (month) => `ከኢትዮጵያ (SPI-3 ≤ −1)፣ ${month}`,
  decideNow: (season, year) => `ኢትዮጵያ፣ ${season} ${year}`,
  decideSignals: (n) => `${n} የደረቅ ጫና ምልክት${n === 1 ? "" : "ዎች"} ተሟልተዋል`,
  decideTop: "መጀመሪያ የሚታዩ ክልሎች",
  level_high: "ከፍተኛ ስጋት",
  level_elevated: "ከፍ ያለ ስጋት",
  level_watch: "ክትትል",
  level_none: "የደረቅ ጫና ምልክት የለም",
  linkBriefing: "የኤንሶ መግለጫ",
  linkBulletin: "የዝናብ መግለጫ",
  linkAdvisory: "የዘርፍ ምክር",
  linkPolicy: "የፖሊሲ ማጠቃለያ",
  repBriefingText: "ስለ ኤል ኒኞ፣ ላ ኒናና የሕንድ ውቅያኖስ በአንድ ገጽ።",
  repBulletinText: "የወቅቱ ዝናብ፣ መጀመሪያና ደረቅ ጊዜያት፣ በየክልሉ።",
  repAdvisoryText: "ምልክቶቹ ለእያንዳንዱ ዘርፍ ምን ማለት እንደሆኑ።",
  repPolicyText: "ውሳኔዎቹና ከጀርባቸው ያለው ማስረጃ፣ ለኃላፊዎች።",
  trKicker: "ያለፈ ትክክለኛነት",
  trTitle: "ትንበያው ምን ያህል ውጤታማ ነበር",
  trScope: (season, first, last) =>
    `${season}፣ የኢትዮጵያ አማካይ ዝናብ፣ ከ${first} እስከ ${last} ያሉ ሁሉም ወቅቶች፣ እያንዳንዱ ያለራሱ ዓመት የተተነበየ።`,
  trKnowing: "የኤንሶን ሁኔታ እያወቀ ያለው ብቃት",
  trBefore: "ወቅቱ ከመጀመሩ አንድ ወር በፊት ያለው ብቃት",
  trWarnings: "እውን የሆኑ የከመደበኛ በታች ማስጠንቀቂያዎች",
  trOf: (a, b) => `ከ${b} ${a}`,
  trZero: "ብቃቱ የደረጃ ዕድል ብቃት ውጤት (RPSS) ነው፦ 0% ማለት ለእያንዳንዱ አንድ ሲሶ ከመስጠት የተሻለ አይደለም።",
  trLink: "ሙሉውን ያለፈ ትክክለኛነት ይመልከቱ",
  ctaTitle: "ወቅቱን እየሄደ ሲሄድ ይከታተሉ",
  ctaText: "ካርታዎች፣ ክልሎች፣ ውሳኔዎችና መግለጫዎች፣ በእያንዳንዱ አዲስ አሥር ቀን የሚታደሱ።",
  methodKicker: "እንዴት እንደሚሠራ",
  methodTitle: "አራት ደረጃዎች፣ አዲስ መረጃ ሲመጣ የሚታደሱ",
  step1Title: "ውቅያኖሶችን መከታተል",
  step1Text: "የNOAA የውቅያኖስ መለኪያዎችና የኤንሶ ማሳሰቢያዎች ልክ እንደወጡ ይወሰዳሉ።",
  step2Title: "ሞዴሎቹን ማንበብ",
  step2Text: "እያንዳንዱ የNMME ትንበያ የኤል ኒኞ፣ ገለልተኛ ወይም ላ ኒና፣ እንዲሁም የእያንዳንዱ የIOD ሁኔታ ዕድል ይሆናል።",
  step3Title: "ወደ ዝናብ መተርጎም",
  step3Text: "ከ1981 ወዲህ ያሉ ወቅቶች እነዚያን ዕድሎች በእያንዳንዱ ቦታ ወደ ዝናብ ዕድል ይለውጣሉ።",
  step4Title: "ወቅቱን መከታተል",
  step4Text: "እያንዳንዱ አዲስ የCHIRPS አሥር ቀን እስካሁን የዘነበውን፣ የዝናብ መጀመሪያን፣ ደረቅ ጊዜያትንና ድርቅን ያዘምናል።",
  factLang: "እንግሊዝኛና አማርኛ",
  factOffline: "ያለ ኢንተርኔት ይሠራል፤ እንደ መተግበሪያ ይጫናል",
  factLinks: "እያንዳንዱ ዕይታ ሊጋራ የሚችል ሊንክ ነው",
  factApi: "ክፍት API እና የCSV ማውረጃዎች",
  footAbout:
    "በኢትዮጵያ ለአየር ንብረት አገልግሎቶች፣ ለቅድመ ማስጠንቀቂያ፣ ለግብርና፣ ለውሃና ለምግብ ዋስትና ውሳኔዎች የተገነባ። የምርምር ደረጃ ምርመራዎች ናቸው እንጂ ይፋዊ የወቅት ትንበያ አይደሉም፦ ከኢትዮጵያ ሜቲዎሮሎጂ ኢንስቲትዩትና ከICPAC ትንበያዎች ጋር አብረው ይጠቀሙ።",
  footSources: "ዋና ምንጮች",
  footCoverage: "ሽፋን",
  footEthiopia: "ኢትዮጵያና ክልሎቿ",
  footSeasons: "የበልግ፣ የክረምትና የበጋ ወቅቶች",
  footOceans: "የፓሲፊክና የሕንድ ውቅያኖስ አንቀሳቃሾች",
  footDocs: "API እና ሰነዶች",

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
  chIod: (month) => `IOD፣ ${months(month, "am")}`,
  chIodPhase: (phase, since) => `${IOD[phase] ?? phase} IOD${since ? ` ከ${months(since, "am")} ጀምሮ` : ""}`,
  chDmi: (v, before, prevMonth) => `DMI ${v} °C${before != null ? `፤ በ${months(prevMonth ?? "", "am")} ${before}` : ""}`,
  worse: "የባሰ",
  better: "የተሻለ",
  news: "ዜና",
  chNone: "ካለፈው አሥር ቀን ወዲህ ገደቡን ያለፈ አካባቢ የለም።",
  chMore: (n) => `እና ${n} ሌሎች አነስተኛ ለውጦች። `,
  chRules: (r) =>
    `የሚዘረዘሩት፦ እስካሁን የዘነበው ወደ ሌላ የ1991–2020 ሲሶ ሲገባ (ከወቅቱ ${r.min_dekads}ኛ አሥር ቀን ጀምሮ)፣ ዝናቡ ከመጀመሪያ አካባቢው ከግማሽ በላይ ወይም በ${r.onset_step} ነጥብ ተጨማሪ ላይ ሲጀምር፣ ዝናብ ከጀመረበት አካባቢ በደረቅ ጊዜ ውስጥ ያለው ድርሻ ${r.spell_share_pct}%ን ሲያልፍ ወይም በ${r.spell_step} ነጥብ ሲለወጥ፣ በድርቅ ውስጥ ያለው አካባቢ (SPI-3 ≤ −1) ግማሹን ሲያልፍ ወይም በ${r.drought_step} ነጥብ ሲለወጥ፣ አዲስ የONI ወቅት፣ የNOAA ማስጠንቀቂያ ወይም የDMI ወር ሲወጣ፣ አዎንታዊ ወይም አሉታዊ IOD ሲጀምር ወይም ሲያበቃ፣ ወይም NMME ለሚመጣ ወቅት የሰጠው የIOD ዕድል ከቀደመው ሩጫ በ${r.iod_odds_step} ነጥብ ሲለወጥ ነው። ሁለቱም ወገኖች የዛሬውን መረጃ ይጠቀማሉ። `,
  allAlerts: "ሁሉም ማስጠንቀቂያዎች",
  periodNew: "አዲስ",
  periodVs: (a, b) => `${months(a, "am")} ከ${months(b, "am")} ጋር`,

  // Briefing
  briefBack: "← የኤንሶ ትንበያ",
  briefPrint: "አትም / እንደ PDF አስቀምጥ",
  briefKicker: "የኤንሶና የIOD መግለጫ · ኢትዮጵያ",
  briefStatus: "የኤል ኒኞ / ላ ኒና ሁኔታ",
  briefNow: "አሁን",
  briefOcean: "ውቅያኖስና ከባቢ አየር",
  briefOutlook: "ለኢትዮጵያ ወቅቶች ትንበያ",
  briefIod: "የሕንድ ውቅያኖስ ዳይፖል (IOD)",
  briefIodNow: (dmi, month, phase) =>
    `DMI በ${months(month, "am")} ${dmi} °C${phase == null ? "" : `፦ ${phase === "neutral" ? "በ±0.4 °C ውስጥ፣ ገለልተኛ IOD" : `${IOD[phase] ?? phase} IOD`}`}።`,
  briefIodEvent: (phase, start, peak, peakMonth) =>
    `ከ${months(start, "am")} ጀምሮ ${IOD[phase] ?? phase} IOD ላይ ነው፤ እስካሁን ከፍተኛው በ${months(peakMonth, "am")} ${peak} °C ነበር።`,
  briefIodOdds: (run) => `NMME ለሚመጡት ወቅቶች የሰጠው የአሉታዊ፣ ገለልተኛ ወይም አዎንታዊ IOD ዕድል (የ${months(run, "am")} ሩጫ)፦`,
  briefIodNote:
    "IOD በይበልጥ የሚመለከተው የደቡብና ደቡብ ምሥራቅ የበጋ (ኦክቶበር–ዲሴምበር) ዝናብን ነው፤ አዎንታዊ IOD እርጥብ፣ አሉታዊ IOD ደግሞ ደረቅ በጋ የማምጣት ዝንባሌ አለው።",
  briefFoot: (today) =>
    `ኤንሶ የደረቅ ወይም የእርጥብ ወቅት ዕድልን እንጂ ውጤቱን አይወስንም፤ የአካባቢ ሁኔታዎች ከኢትዮጵያ አማካይ ሊለዩ ይችላሉ። ከኢትዮጵያ ሜቲዎሮሎጂ ኢንስቲትዩትና ከICPAC ይፋዊ ትንበያዎች ጋር አብረው ይጠቀሙ። ምንጮች፦ NOAA CPC (ONI፣ ሳምንታዊ ኒኞ 3.4፣ DMI፣ የኤንሶ ውይይት፣ SOI፣ OLR፣ የንግድ ነፋሳት፣ የሙቀት ክምችት፣ NMME)፣ CHIRPS v3.0 ዝናብ። በውቅያኖስ ትንበያ ማስረጃና ምርመራ ሥርዓት ከቀጥታ መረጃ በ${today} የተዘጋጀ።`,
  phase_neutral: "ገለልተኛ ኤንሶ",
  phase: (phase, strength) => `${strength ? (STRENGTH[strength] ?? strength) + " " : ""}${PHASE[phase] ?? phase}`,
  stage: (label) => STAGE[label] ?? label,
  noaaStatus: (s) => NOAA[s] ?? s,
  seasonName: (s) => SEASON[s] ?? s,
  chItem: item,
};
