// Beside a region's live outlook: how often its past favoured calls came
// (GET /api/rainfall/regions: driven.favoured / driven.calls / calls_basis,
// from backend/app/services/rainfall/track_record.py favoured_calls).
import type { CallRecord, RegionRow, RegionsSummary } from "../api/regions";

export const CAT_NAME = { [-1]: "below-normal", 0: "near-normal", 1: "above-normal" } as const;
const CAT_KEY = { [-1]: "below", 0: "near", 1: "above" } as const;

/** How the past record reads against the chance the outlook gives now:
 * "less" past calls came less often than chance (a third);
 * "unsure" they came less often than the chance given now (the whole 90 % range under it);
 * "more" more often than chance; "chance" neither; "few" too few to judge. */
export type CallFlag = "less" | "unsure" | "more" | "chance" | "few";

export function callFlag(rec: CallRecord, chanceNow: number): CallFlag {
  if (rec.verdict === "few" || rec.verdict === "less") return rec.verdict;
  if (rec.hi90 != null && rec.hi90 < Math.round(chanceNow)) return "unsure";
  return rec.verdict;
}

/** The chance (%) the live outlook gives the category it favours. */
export function chanceNow(dv: RegionRow["season"]["driven"]): number | null {
  return dv.favoured == null || !dv.outlook ? null : dv.outlook[CAT_KEY[dv.favoured]];
}

export function basisText(b: NonNullable<RegionsSummary["calls_basis"]>, seasonShort: string): string {
  const since = b.first_year ? `every ${seasonShort} since ${b.first_year}` : `every past ${seasonShort}`;
  return b.version === "beforehand"
    ? `${since}, ENSO odds a month before, leave-one-out`
    : `${since}, knowing the IOD phase, leave-one-out: a best case, as IOD odds were not issued before 2018`;
}

export const FLAG_TEXT: Record<CallFlag, string> = {
  less: "less often than chance (a third): treat this call with care",
  unsure: "less often than the chance it gives now: that chance looks too sure here",
  more: "more often than chance (a third)",
  chance: "about as often as chance (a third) would give",
  few: "too few past calls to judge",
};

/** "7 of 13 times (54%, 90% range 32–74%)". */
export function cameText(rec: CallRecord): string {
  if (!rec.calls) return "never called here before";
  const range = rec.lo90 != null && rec.hi90 != null ? `, 90% range ${rec.lo90}–${rec.hi90}%` : "";
  return `came ${rec.hits} of ${rec.calls} times (${rec.pct}%${range})`;
}
