import type { ReliabilityBin } from "../api/trackRecord";

export const THIRD = 100 / 3;

export type Verdict = "right" | "sure" | "timid" | "few";

/** Was the chance given inside the range of how often it came? If not, too
 * sure (it came nearer a third than given) or too timid (further from it). */
export function verdict(b: ReliabilityBin): Verdict {
  if (b.mean_pct == null || b.observed_pct == null || b.observed_lo90 == null || b.observed_hi90 == null) return "few";
  if (b.observed_lo90 <= b.mean_pct && b.mean_pct <= b.observed_hi90) return "right";
  return (b.mean_pct - THIRD) * (b.observed_pct - b.mean_pct) < 0 ? "sure" : "timid";
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  right: "about right",
  sure: "too sure",
  timid: "too timid",
  few: "too few seasons to tell",
};
