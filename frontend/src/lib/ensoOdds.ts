// How an Ethiopian season's NMME ENSO odds are named: shared by the season
// cards (components/outlook/OutlookProbabilities.tsx) and the ENSO & IOD
// outlook tab's verdict, so both say the same.
import type { CategoryProbs, OutlookEthiopiaSeason } from "../api/outlook";

const ORDER: { key: "la_nina" | "neutral" | "el_nino"; name: "La Niña" | "Neutral" | "El Niño" }[] = [
  { key: "la_nina", name: "La Niña" },
  { key: "neutral", name: "Neutral" },
  { key: "el_nino", name: "El Niño" },
];

/** Most likely category, if one has at least half the probability. */
export function likelyPhase(p: CategoryProbs): "El Niño" | "La Niña" | "Neutral" | null {
  const best = [...ORDER].sort((a, b) => p[b.key] - p[a.key])[0];
  return p[best.key] >= 50 ? best.name : null;
}

/** The chance of a strong event on the side the NMME mean leans to. */
export function strongChance(s: OutlookEthiopiaSeason): number {
  return s.nino34 != null && s.nino34 >= 0 ? s.probs.strong_el_nino : s.probs.strong_la_nina;
}
