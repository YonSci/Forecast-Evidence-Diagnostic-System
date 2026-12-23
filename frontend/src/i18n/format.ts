// Dates, month names and region names in the interface language. No
// imports, so the message files can use these too.
export type Lang = "en" | "am";

export const AM_MONTHS = ["ጃንዋሪ", "ፌብሩዋሪ", "ማርች", "ኤፕሪል", "ሜይ", "ጁን", "ጁላይ", "ኦገስት", "ሴፕቴምበር", "ኦክቶበር", "ኖቬምበር", "ዲሴምበር"];
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_RE = new RegExp(`\\b(${EN_MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\b`, "g");

/** English month names and abbreviations in a server label ("1–10 Dec 2026") in the current language. */
export function months(text: string, l: Lang): string {
  if (l === "en") return text;
  return text.replace(MONTH_RE, (m) => AM_MONTHS[EN_MONTHS.findIndex((x) => x.startsWith(m.slice(0, 3)))]);
}

/** Today's date, written out in the current language. */
export function longDate(l: Lang, d: Date = new Date()): string {
  return l === "am"
    ? `${AM_MONTHS[d.getMonth()]} ${d.getDate()} ቀን ${d.getFullYear()}`
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** Date and time ("23 Dec, 10:19") in the current language. */
export function dateTime(d: Date, l: Lang, withYear = false): string {
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (l === "am") return `${AM_MONTHS[d.getMonth()]} ${d.getDate()}${withYear ? ` ${d.getFullYear()}` : ""}፣ ${hm}`;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }).format(d);
}

const AM_REGIONS: Record<string, string> = {
  Ethiopia: "ኢትዮጵያ",
  Tigray: "ትግራይ",
  Afar: "አፋር",
  Amhara: "አማራ",
  Oromia: "ኦሮሚያ",
  Somali: "ሶማሌ",
  "Benishangul-Gumuz": "ቤኒሻንጉል ጉሙዝ",
  Gambela: "ጋምቤላ",
  Harari: "ሐረሪ",
  "Addis Ababa": "አዲስ አበባ",
  "Dire Dawa": "ድሬዳዋ",
  Sidama: "ሲዳማ",
  "South West Ethiopia": "ደቡብ ምዕራብ ኢትዮጵያ",
  "Central Ethiopia": "ማዕከላዊ ኢትዮጵያ",
  "South Ethiopia": "ደቡብ ኢትዮጵያ",
};

/** A region's name (as the server gives it) in the current language. */
export function regionName(name: string | null | undefined, l: Lang): string {
  if (!name) return "";
  return l === "am" ? AM_REGIONS[name] ?? name : name;
}
