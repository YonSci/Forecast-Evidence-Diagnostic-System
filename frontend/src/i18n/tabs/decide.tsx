// The Decide group's own page text (pages/dashboard/Decisions.tsx,
// Regions.tsx, Alerts.tsx): headers, summaries, verdict wording, section
// names and buttons. The figures and sentences the server builds (the
// headline, alert titles, region names) stay in English.
import type { Shape } from "../index";

const andEn = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const andAm = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join("፣ ")} እና ${xs[xs.length - 1]}`);

const en = {
  // Decisions
  decTitle: "Decisions",
  decSummary: "What the evidence means for preparedness in Ethiopia or one region: where to look, what to consider doing, and by when.",
  assessed: (d: string) => `Assessed ${d}`,
  rainTo: (d: string) => `Rain to ${d}`,
  rainPrelim: (final: string) => `(preliminary; final to ${final})`,
  spiTo: (d: string) => `SPI to ${d}`,
  ensoMeta: (status: string, issued: string | null) => `ENSO: ${status}${issued ? ` (NOAA, ${issued})` : ""}`,
  nmmeRun: (run: string) => `NMME run ${run}`,
  nextReview: (d: string, what: string) => `Next review ${d} (${what})`,
  overdue: "Overdue",
  overdueText: (what: string, expected: string) => `${what}, expected ${expected}, not yet received`,
  policyBrief: "Policy brief",
  advisories: "Sector advisories",
  bulletin: "Printable bulletin",
  copyBrief: "Copy brief text",
  copied: "Copied",
  downloadActions: "Download actions (CSV)",
  area: "Area",
  openHere: "Open on this area next time",
  secActions: "Actions to consider",
  moreTriggered: (n: number) => `${n} more triggered action${n === 1 ? "" : "s"}`,
  secChanges: "What has changed",
  secPriorities: "Priority regions",
  secSignals: "Signals: seen, now and next",
  secExposure: "People and assets exposed",
  secConfidence: "Confidence and evidence gaps",
  navActions: "Actions",
  navChanges: "Changes",
  navPriorities: "Priority regions",
  navSignals: "Signals",
  navExposure: "Exposure",
  navConfidence: "Confidence",

  // Regions
  regTitle: "Regions",
  regSummary: "Each region's drought, onset, dry spells, ENSO and IOD record and coming-season odds; click a region for its history.",
  mostConcern: (names: string[]) => `Most concern: ${andEn(names)}.`,
  noConcern: "No region has a dry-stress signal at this assessment.",
  whyDecisions: "Why, in Decisions →",

  // Alerts
  alTitle: "Alerts",
  alSummary: "Every change in ENSO, the IOD, the outlooks and this season's rain, newest first, for Ethiopia or one region.",
  latest: (date: string, title: string) => `Latest, ${date}: ${title}`,
  noAlerts: "No alerts in the period covered.",
  copyFeed: "Copy feed link",
  openFeed: "Open feed",
  show: "Show",
};

const am: Shape<typeof en> = {
  decTitle: "ውሳኔዎች",
  decSummary: "ማስረጃው ለኢትዮጵያ ወይም ለአንድ ክልል ዝግጁነት ምን ማለት እንደሆነ፦ የት መመልከት፣ ምን ማድረግ እንደሚታሰብ እና እስከ መቼ።",
  assessed: (d) => `የተገመገመው ${d}`,
  rainTo: (d) => `ዝናብ እስከ ${d}`,
  rainPrelim: (final) => `(ቅድመ መረጃ፤ የመጨረሻው እስከ ${final})`,
  spiTo: (d) => `SPI እስከ ${d}`,
  ensoMeta: (status, issued) => `ENSO፦ ${status}${issued ? ` (NOAA፣ ${issued})` : ""}`,
  nmmeRun: (run) => `የNMME ሩጫ ${run}`,
  nextReview: (d, what) => `ቀጣይ ግምገማ ${d} (${what})`,
  overdue: "ዘግይቷል",
  overdueText: (what, expected) => `${what}፣ በ${expected} ይጠበቅ ነበር፣ ገና አልደረሰም`,
  policyBrief: "የፖሊሲ ማጠቃለያ",
  advisories: "የዘርፍ ምክሮች",
  bulletin: "የሚታተም ቡለቲን",
  copyBrief: "የማጠቃለያውን ጽሑፍ ቅዳ",
  copied: "ተቀድቷል",
  downloadActions: "እርምጃዎቹን አውርድ (CSV)",
  area: "አካባቢ",
  openHere: "በሚቀጥለው ጊዜ በዚህ አካባቢ ክፈት",
  secActions: "ሊታሰቡ የሚገባቸው እርምጃዎች",
  moreTriggered: (n) => `ሌሎች ${n} የተቀሰቀሱ እርምጃዎች`,
  secChanges: "ምን ተቀየረ",
  secPriorities: "ቅድሚያ የሚሰጣቸው ክልሎች",
  secSignals: "ምልክቶች፦ የታየው፣ አሁን እና ቀጣይ",
  secExposure: "ተጋላጭ ሰዎችና ሀብቶች",
  secConfidence: "እምነትና የማስረጃ ክፍተቶች",
  navActions: "እርምጃዎች",
  navChanges: "ለውጦች",
  navPriorities: "ቅድሚያ ክልሎች",
  navSignals: "ምልክቶች",
  navExposure: "ተጋላጭነት",
  navConfidence: "እምነት",

  regTitle: "ክልሎች",
  regSummary: "የእያንዳንዱ ክልል ድርቅ፣ የዝናብ መጀመሪያ፣ ደረቅ ጊዜያት፣ የENSO እና IOD ታሪክ እና የመጪው ወቅት ዕድሎች፤ ታሪኩን ለማየት ክልል ይጫኑ።",
  mostConcern: (names) => `ከፍተኛ ትኩረት፦ ${andAm(names)}።`,
  noConcern: "በዚህ ግምገማ የደረቅ ጫና ምልክት ያለው ክልል የለም።",
  whyDecisions: "ምክንያቱ፣ በውሳኔዎች →",

  alTitle: "ማንቂያዎች",
  alSummary: "በENSO፣ በIOD፣ በትንበያዎች እና በዚህ ወቅት ዝናብ ያለ እያንዳንዱ ለውጥ፣ አዲሱ መጀመሪያ፣ ለኢትዮጵያ ወይም ለአንድ ክልል።",
  latest: (date, title) => `የቅርቡ፣ ${date}፦ ${title}`,
  noAlerts: "በተሸፈነው ጊዜ ማንቂያ የለም።",
  copyFeed: "የፊድ ሊንኩን ቅዳ",
  openFeed: "ፊዱን ክፈት",
  show: "አሳይ",
};

export const decide = { en, am };
