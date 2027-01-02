// The Evidence group's own page text (pages/dashboard/OceanicDrivers.tsx,
// EnsoOutlook.tsx, EnsoRainfall.tsx, TrackRecord.tsx) and the Kiremt 2026
// case study (EvidenceMatrix.tsx): headers, summaries, verdict wording,
// section and menu names. The charts, tables and the sentences the server
// builds stay in English. Phase names come from the API in English; the
// Amharic side names them with common.enso where it builds the sentence.
import type { Shape } from "../index";

const enso = (p: string) => ({ "El Niño": "ኤል ኒኞ", "La Niña": "ላ ኒና", Neutral: "ገለልተኛ" })[p] ?? p;
const iodAm = (p: string) => ({ "Positive IOD": "አዎንታዊ IOD", "Negative IOD": "አሉታዊ IOD" })[p] ?? p;

const en = {
  // Oceanic drivers
  drvTitle: "Oceanic drivers (observed)",
  drvSummary: "The measured state of El Niño, La Niña and the Indian Ocean Dipole, from NOAA, re-checked by the server itself.",
  drvEnso: (phase: string, strength: string | null, value: string, period: string, seasons: number) =>
    phase === "Neutral"
      ? `ENSO-neutral: Niño 3.4 ${value} °C (${period}).`
      : `${phase}${strength ? `, ${strength}` : ""}: Niño 3.4 ${value} °C (${period}), ${seasons} season${seasons === 1 ? "" : "s"} past the threshold.`,
  drvIod: (phase: string, value: string, period: string) => ` ${phase === "Neutral" ? "IOD neutral" : phase}: DMI ${value} °C (${period}).`,
  drvAlert: (status: string, issued: string) => `NOAA: ${status}, issued ${issued}.`,
  drvNow: "The ocean now",
  drvEvent: "This event against past events",
  drvMaps: "SST maps: this year against past events",
  drvHistory: "History",
  drvHistoryHint: "Past El Niño and La Niña years, what followed them, and every index month by month",
  drvData: "Data",
  drvDataOpen: "Latest values, the last 12 months and sources",
  navNow: "Now",
  navEvent: "This event vs past",
  navMaps: "SST maps",
  navHistory: "History",
  navData: "Data",

  // ENSO & IOD outlook
  outTitle: "ENSO & Indian Ocean outlook",
  outSummary: "Where the forecast models expect El Niño, La Niña and the Indian Ocean Dipole to go, and what that could mean for the rains.",
  outLikely: (season: string, phase: string, pct: string) => `${season}: ${phase} most likely (${pct}).`,
  outNoSignal: (season: string) => `${season}: no clear ENSO signal; no phase reaches 50%.`,
  outStrong: (pct: number) => ` Chance of a strong (±1.5 °C) event: ${pct}%.`,
  outOdds: (la: string, ne: string, el: string) => `La Niña ${la} · neutral ${ne} · El Niño ${el}`,
  outRun: (run: string, n: number, lead: number) => `NMME run of ${run}, ${n} models, forecast ${lead} months ahead.`,
  outPartial: (covered: string) => `Covers ${covered} only: the rest of the season is beyond NMME's 9-month range.`,
  outLikelyKicker: "Most likely",
  outNoSignalKicker: "No clear signal",
  briefing: "One-page ENSO briefing (print / PDF)",
  navModels: "Model outlook",
  navRain: "Rainfall outlook",
  navIod: "Indian Ocean",
  navAtmos: "Atmosphere",
  navSub: "Below the surface",
  navHov: "Along the equator",
  navHow: "How ENSO works",

  // ENSO & rainfall
  rainTitle: "ENSO & rainfall (observed)",
  rainSummary: "How Ethiopia's rains went in past El Niño, La Niña and neutral seasons since 1981, place by place, from observed CHIRPS rainfall.",
  rainVerdict: (what: string, pct: number, below: number, above: number, n: number) =>
    `${what}: the Ethiopia average was ${pct === 0 ? "at normal" : `${Math.abs(pct)}% ${pct < 0 ? "below" : "above"} normal`}; below normal in ${below} of ${n} years, above in ${above}.`,
  rainArea: (below: number, above: number) => `Of the rainy area, ${below}% was mostly below normal and ${above}% mostly above.`,
  rainDrier: "Mostly drier",
  rainWetter: "Mostly wetter",
  rainMixed: "Mixed",
  showing: "Showing",
  seasons: "Seasons",
  ethAverage: "Ethiopia average",
  thisLocation: "this location",
  backToFilter: "Back to the ENSO / IOD filter",
  backToEthiopia: "Back to the Ethiopia average",
  onTheMap: "on the map now",

  // Track record
  trTitle: "Outlook track record",
  trSummaryRain: "How the ENSO rainfall outlook would have done in every past season since 1981, for Ethiopia, each region and each place.",
  trSummaryOcean: "How NMME's forecasts of the Indian Ocean Dipole and Niño 3.4 compared with what came, run by run since April 2018.",
  recordOf: "Record of",
  viewRain: "Rainfall outlook",
  viewOcean: "NMME ocean forecasts",
  trVerdict: (name: string, season: string, known: string, hits: number, calls: number) =>
    calls
      ? `${name}, ${season}: ${known}, the favoured category came ${hits} of ${calls} times (${Math.round((hits / calls) * 100)}%), against about a third by chance.`
      : `${name}, ${season}: ${known}, the outlook never favoured a category.`,
  knownBefore: "with the ENSO odds a month before",
  knownPhase: "knowing the ENSO phase",
  better: "Better than chance",
  noBetter: "No better than chance",
  trOcean: (what: string, near: number | string, far: number | string) =>
    `One to three months ahead NMME named the ${what} phase right ${near}% of the time; four to seven months ahead, ${far}%.`,
  navSeasons: "Every season",
  navSkill: "Skill map",
  navRegions: "All regions",
  navNmme: "With NMME's odds",
  navIssued: "As issued",
  navRoni: "ONI vs RONI",

  // Kiremt 2026 case study (the evidence matrix)
  mxTitle: "Kiremt 2026 case study: the evidence matrix",
  mxSummary: "How the May 2026 NMME and June 2026 CFSv2 evidence for June–September 2026 was scored side by side. It is not refreshed.",
};

const am: Shape<typeof en> = {
  drvTitle: "የውቅያኖስ አንቀሳቃሾች (የተለካ)",
  drvSummary: "የኤል ኒኞ፣ የላ ኒና እና የሕንድ ውቅያኖስ ዳይፖል የተለካ ሁኔታ፣ ከNOAA፣ በአገልጋዩ ራሱ እንደገና የሚፈተሽ።",
  drvEnso: (phase, strength, value, period, seasons) =>
    phase === "Neutral"
      ? `ENSO ገለልተኛ፦ ኒኞ 3.4 ${value} °C (${period})።`
      : `${enso(phase)}${strength ? `፣ ${strength}` : ""}፦ ኒኞ 3.4 ${value} °C (${period})፣ ከወሰኑ በላይ ${seasons} ወቅት።`,
  drvIod: (phase, value, period) => ` ${phase === "Neutral" ? "IOD ገለልተኛ" : iodAm(phase)}፦ DMI ${value} °C (${period})።`,
  drvAlert: (status, issued) => `NOAA፦ ${status}፣ የወጣው ${issued}።`,
  drvNow: "ውቅያኖሱ አሁን",
  drvEvent: "ይህ ክስተት ከቀደሙት ክስተቶች ጋር",
  drvMaps: "የባሕር ወለል ሙቀት ካርታዎች፦ ዘንድሮ ከቀደሙት ክስተቶች ጋር",
  drvHistory: "ታሪክ",
  drvHistoryHint: "ያለፉት የኤል ኒኞ እና የላ ኒና ዓመታት፣ ከእነሱ በኋላ የመጣው እና እያንዳንዱ መለኪያ በየወሩ",
  drvData: "መረጃ",
  drvDataOpen: "የቅርብ እሴቶች፣ ያለፉት 12 ወራት እና ምንጮች",
  navNow: "አሁን",
  navEvent: "ይህ ክስተት ከቀደሙት ጋር",
  navMaps: "የሙቀት ካርታዎች",
  navHistory: "ታሪክ",
  navData: "መረጃ",

  outTitle: "የENSO እና የሕንድ ውቅያኖስ ትንበያ",
  outSummary: "የትንበያ ሞዴሎች ኤል ኒኞ፣ ላ ኒና እና የሕንድ ውቅያኖስ ዳይፖል ወዴት ይሄዳሉ ብለው እንደሚጠብቁ፣ እና ለዝናቡ ምን ማለት እንደሚችል።",
  outLikely: (season, phase, pct) => `${season}፦ ${enso(phase)} በብዛት ይጠበቃል (${pct})።`,
  outNoSignal: (season) => `${season}፦ ግልጽ የENSO ምልክት የለም፤ 50% የሚደርስ ደረጃ የለም።`,
  outStrong: (pct) => ` የጠንካራ (±1.5 °C) ክስተት ዕድል፦ ${pct}%።`,
  outOdds: (la, ne, el) => `ላ ኒና ${la} · ገለልተኛ ${ne} · ኤል ኒኞ ${el}`,
  outRun: (run, n, lead) => `የ${run} የNMME ሩጫ፣ ${n} ሞዴሎች፣ ${lead} ወራት አስቀድሞ የተተነበየ።`,
  outPartial: (covered) => `የሚሸፍነው ${covered} ብቻ ነው፦ የቀረው የወቅቱ ክፍል ከNMME የ9 ወር ክልል በላይ ነው።`,
  outLikelyKicker: "በብዛት የሚጠበቀው",
  outNoSignalKicker: "ግልጽ ምልክት የለም",
  briefing: "ባለ አንድ ገጽ የENSO ማጠቃለያ (ለህትመት / PDF)",
  navModels: "የሞዴሎች ትንበያ",
  navRain: "የዝናብ ትንበያ",
  navIod: "የሕንድ ውቅያኖስ",
  navAtmos: "ከባቢ አየር",
  navSub: "ከወለሉ በታች",
  navHov: "በወገብ መስመሩ",
  navHow: "ENSO እንዴት ይሠራል",

  rainTitle: "ENSO እና ዝናብ (የተለካ)",
  rainSummary: "ከ1981 ወዲህ በነበሩ የኤል ኒኞ፣ የላ ኒና እና ገለልተኛ ወቅቶች የኢትዮጵያ ዝናብ እንዴት እንደነበር፣ በየቦታው፣ ከተለካው የCHIRPS ዝናብ።",
  rainVerdict: (what, pct, below, above, n) =>
    `${what}፦ የኢትዮጵያ አማካይ ${pct === 0 ? "በመደበኛው ላይ ነበር" : `ከመደበኛው ${Math.abs(pct)}% ${pct < 0 ? "በታች" : "በላይ"} ነበር`}፤ ከ${n} ዓመታት ${below}ቱ ከመደበኛ በታች፣ ${above}ቱ ከመደበኛ በላይ።`,
  rainArea: (below, above) => `ዝናባማ ከሆነው አካባቢ ${below}% በአብዛኛው ከመደበኛ በታች፣ ${above}% በአብዛኛው ከመደበኛ በላይ ነበር።`,
  rainDrier: "በአብዛኛው ደረቅ",
  rainWetter: "በአብዛኛው እርጥብ",
  rainMixed: "የተደባለቀ",
  showing: "የሚታየው",
  seasons: "ወቅቶች",
  ethAverage: "የኢትዮጵያ አማካይ",
  thisLocation: "ይህ ቦታ",
  backToFilter: "ወደ ENSO / IOD ማጣሪያው ተመለስ",
  backToEthiopia: "ወደ ኢትዮጵያ አማካይ ተመለስ",
  onTheMap: "አሁን ካርታው ላይ",

  trTitle: "የትንበያው ያለፈ አፈጻጸም",
  trSummaryRain: "የENSO የዝናብ ትንበያ ከ1981 ወዲህ በእያንዳንዱ ያለፈ ወቅት እንዴት ይሠራ እንደነበር፣ ለኢትዮጵያ፣ ለእያንዳንዱ ክልል እና ቦታ።",
  trSummaryOcean: "የNMME የሕንድ ውቅያኖስ ዳይፖል እና የኒኞ 3.4 ትንበያዎች ከሚያዝያ 2018 ወዲህ በየሩጫው ከመጣው ጋር ሲነጻጸሩ።",
  recordOf: "የማን አፈጻጸም",
  viewRain: "የዝናብ ትንበያ",
  viewOcean: "የNMME የውቅያኖስ ትንበያዎች",
  trVerdict: (name, season, known, hits, calls) =>
    calls
      ? `${name}፣ ${season}፦ ${known}፣ የተመረጠው ምድብ ከ${calls} ጊዜ ${hits} ጊዜ (${Math.round((hits / calls) * 100)}%) መጥቷል፤ በአጋጣሚ ከሦስት አንድ ገደማ ነው።`
      : `${name}፣ ${season}፦ ${known}፣ ትንበያው አንድም ምድብ አልመረጠም።`,
  knownBefore: "ከወቅቱ አንድ ወር በፊት በነበሩት የENSO ዕድሎች",
  knownPhase: "የENSO ደረጃውን በማወቅ",
  better: "ከአጋጣሚ የተሻለ",
  noBetter: "ከአጋጣሚ የተሻለ አይደለም",
  trOcean: (what, near, far) => `ከአንድ እስከ ሦስት ወራት አስቀድሞ NMME የ${what} ደረጃውን ${near}% ጊዜ በትክክል ሰይሟል፤ ከአራት እስከ ሰባት ወራት አስቀድሞ ${far}%።`,
  navSeasons: "እያንዳንዱ ወቅት",
  navSkill: "የብቃት ካርታ",
  navRegions: "ሁሉም ክልሎች",
  navNmme: "በNMME ዕድሎች",
  navIssued: "እንደወጣው",
  navRoni: "ONI እና RONI",

  mxTitle: "የክረምት 2026 ጉዳይ ጥናት፦ የማስረጃ ሰንጠረዡ",
  mxSummary: "ለሰኔ–መስከረም 2026 የግንቦት 2026 NMME እና የሰኔ 2026 CFSv2 ማስረጃዎች ጎን ለጎን እንዴት እንደተመዘኑ። አይታደስም።",
};

export const evidence = { en, am };
