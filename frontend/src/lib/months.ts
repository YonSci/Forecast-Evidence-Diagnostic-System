const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11" -> "Nov 2026" (or "Nov '26" when short). */
export function formatMonth(ym: string, short = false): string {
  const [y, m] = ym.split("-");
  const name = MONTHS[Number(m) - 1] ?? m;
  return short ? `${name} '${y.slice(2)}` : `${name} ${y}`;
}

/** "2026-12-09" -> "9 Dec 2026". */
export function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`;
}
