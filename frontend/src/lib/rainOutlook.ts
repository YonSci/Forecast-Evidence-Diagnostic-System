// Combining the ENSO- or IOD-phase rainfall odds of GET /api/rainfall/outlook
// (backend/app/services/rainfall/outlook.py) with chances of each phase.
export type Tercile = { below: number; near: number; above: number };

/** A category must reach this chance (%) to be called "favoured". */
export const LIKELY_MIN = 40;

export function likelyText(t: Tercile): string {
  const [k, v] = (Object.entries(t) as [keyof Tercile, number][]).sort((a, b) => b[1] - a[1])[0];
  if (Math.round(v) < LIKELY_MIN) return "no category favoured";
  return k === "near" ? "near normal favoured" : `${k} normal favoured`;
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
