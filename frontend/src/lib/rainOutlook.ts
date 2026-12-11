// Combining the ENSO-phase rainfall odds of GET /api/rainfall/outlook
// (backend/app/services/rainfall/outlook.py) with chances of each phase.
import type { OutlookPhaseKey, RainOutlook } from "../api/rainfall";

export type PhaseWeights = Record<OutlookPhaseKey, number>; // %, sum 100
export type Tercile = { below: number; near: number; above: number };

/** A category must reach this chance (%) to be called "favoured". */
export const LIKELY_MIN = 40;
export const PHASE_KEYS: OutlookPhaseKey[] = ["la_nina", "neutral", "el_nino"];

export function nmmeWeights(o: Pick<RainOutlook, "nmme">): PhaseWeights | null {
  return o.nmme ? { el_nino: o.nmme.el_nino, neutral: o.nmme.neutral, la_nina: o.nmme.la_nina } : null;
}

/** Ethiopia average: Σ P(phase) × P(category | phase) (linear, as per cell). */
export function combineEthiopia(conditional: Record<OutlookPhaseKey, { ethiopia: Tercile }>, w: PhaseWeights): Tercile {
  const t = { below: 0, near: 0, above: 0 };
  for (const k of PHASE_KEYS) {
    const e = conditional[k].ethiopia;
    t.below += (w[k] / 100) * e.below;
    t.near += (w[k] / 100) * e.near;
    t.above += (w[k] / 100) * e.above;
  }
  return t;
}

export function likelyText(t: Tercile): string {
  const [k, v] = (Object.entries(t) as [keyof Tercile, number][]).sort((a, b) => b[1] - a[1])[0];
  if (Math.round(v) < LIKELY_MIN) return "no category favoured";
  return k === "near" ? "near normal favoured" : `${k} normal favoured`;
}
