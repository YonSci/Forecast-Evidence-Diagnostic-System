// Combining the ENSO- or IOD-phase rainfall odds of GET /api/rainfall/outlook
// (backend/app/services/rainfall/outlook.py) with chances of each phase.
export type Tercile = { below: number; near: number; above: number };

/** A category must reach this chance (%) to be called "favoured". */
export const LIKELY_MIN = 40;

/** The favoured category: the single most likely, its chance rounding to LIKELY_MIN or more. When two tie
 * at the top (equal to 0.1 %, as the API gives them) none is favoured and `tie` names them. */
export function favouredOf(t: Tercile): { key: keyof Tercile | null; tie: (keyof Tercile)[] | null; pct: number } {
  const keys: (keyof Tercile)[] = ["below", "near", "above"];
  const top = Math.max(t.below, t.near, t.above);
  if (Math.round(top) < LIKELY_MIN) return { key: null, tie: null, pct: top };
  const tied = keys.filter((k) => Math.round(t[k] * 10) === Math.round(top * 10));
  return tied.length > 1 ? { key: null, tie: tied, pct: top } : { key: tied[0], tie: null, pct: top };
}

export function likelyText(t: Tercile): string {
  const f = favouredOf(t);
  if (f.tie) return `${f.tie.join(" and ")} normal tie, so no single category favoured`;
  if (!f.key) return "no category favoured";
  return `${f.key} normal favoured`;
}

/** Ethiopia average for either driver: Σ NMME P(phase) × P(category | phase),
 * over the phases the outlook has (ENSO's or the IOD's). */
export function combineEthiopia(conditional: Record<string, { ethiopia: Tercile }>, nmme: Record<string, unknown>): Tercile {
  const t = { below: 0, near: 0, above: 0 };
  for (const [k, c] of Object.entries(conditional)) {
    const w = typeof nmme[k] === "number" ? (nmme[k] as number) : 0;
    t.below += (w / 100) * c.ethiopia.below;
    t.near += (w / 100) * c.ethiopia.near;
    t.above += (w / 100) * c.ethiopia.above;
  }
  return t;
}
