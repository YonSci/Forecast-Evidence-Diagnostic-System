// Formatting helpers for the observed ocean-driver page (dates are UTC
// year-months like "2026-11"; anomalies are °C with an explicit sign).

export function monthLabel(ym: string, style: "long" | "short" = "long"): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", { month: style, year: "numeric", timeZone: "UTC" });
}

export function dayLabel(isoDate: string): string {
  return new Date(isoDate + "T00:00:00Z").toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function localDateTime(iso?: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "+1.23" / "−0.40" / "0.00" (true minus sign; never "−0.00"). */
export function signed(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return "—";
  const r = Number(v.toFixed(digits));
  if (r === 0) return (0).toFixed(digits);
  return `${r > 0 ? "+" : "−"}${Math.abs(r).toFixed(digits)}`;
}

/** A chance for people to read: "48%", but "over 99%" (short: ">99%") rather than a rounded 100%, which reads as certain,
 * and "under 1%" (short: "<1%") rather than 0%. */
export function chancePct(p: number, short = false): string {
  if (p > 99) return short ? ">99%" : "over 99%";
  if (p < 1) return short ? "<1%" : "under 1%";
  return `${Math.round(p)}%`;
}
