// The review record of a policy brief: who prepared, reviewed and approved
// which version, and when it was issued, delivered, acknowledged and closed.
// A version is the evidence it was built on, summarised and fingerprinted:
// when the evidence changes, an approval no longer covers it and the brief
// is a draft again. Kept in this browser; exported and imported as a file.
import type { DecisionRecord } from "../api/decision";

export type ReviewStep = "prepared" | "reviewed" | "approved" | "issued" | "delivered" | "acknowledged" | "closed";

export const STEPS: { key: ReviewStep; label: string; who: string }[] = [
  { key: "prepared", label: "Prepared", who: "Prepared by" },
  { key: "reviewed", label: "Reviewed", who: "Reviewed by" },
  { key: "approved", label: "Approved", who: "Approved by" },
  { key: "issued", label: "Issued", who: "Issued by" },
  { key: "delivered", label: "Reached the field", who: "Confirmed by" },
  { key: "acknowledged", label: "Acknowledged", who: "Acknowledged by" },
  { key: "closed", label: "Closed", who: "Closed by" },
];

export interface ReviewEntry {
  step: ReviewStep;
  who: string;
  /** ISO time it was recorded. */
  at: string;
  /** The evidence version it was recorded against. */
  fingerprint: string;
  note?: string;
}

export interface ReviewFile {
  kind: "policy-brief-review";
  schema: 1;
  pcode: string;
  name: string;
  season: string;
  year: number;
  /** The evidence the latest approval covers (or the current one, if none). */
  evidence: Record<string, string>;
  fingerprint: string;
  log: ReviewEntry[];
  exported_at: string;
}

/** The evidence a brief stands on, as short comparable lines. Leaves out when
 * the record was built and whether an input is late (that is not evidence). */
export function evidenceSummary(d: DecisionRecord): Record<string, string> {
  const a = d.assessment;
  const out: Record<string, string> = {
    "Rain observed to": `${a.observed_through_label}${a.preliminary ? " (preliminary after " + a.final_through_label + ")" : ""}`,
    "Drought index month": a.drought_month_label,
    "NMME run": a.nmme_run ?? "none",
    "ONI": a.oni ? `${a.oni.value} (${a.oni.season})` : "none",
    "NOAA status": a.noaa_status ?? "none",
    "Concern level": `${d.level.label} (${d.level.dry_signals} dry-stress signals)`,
  };
  for (const s of d.signals) out[`Signal: ${s.label}`] = `${s.met === null ? "n/a" : s.met ? "met" : "not met"}; ${s.value}`;
  for (const o of d.outlooks) {
    out[`Outlook: ${o.season_label.split(" ")[0]} ${o.year}`] =
      `${o.probs.below}/${o.probs.near}/${o.probs.above} below/near/above; ${o.usefulness.label}`;
  }
  for (const x of d.actions) out[`Action: ${x.title}`] = x.met ? `triggered (${x.because.join("; ")})` : "not triggered";
  return out;
}

/** FNV-1a, 32 bits, as 8 hex digits: enough to tell two versions apart (not a security hash). */
export function fingerprint(summary: Record<string, string>): string {
  const text = Object.keys(summary).sort().map((k) => `${k}=${summary[k]}`).join("\n");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** What changed between two evidence summaries: [label, before, now]. */
export function evidenceDiff(before: Record<string, string>, now: Record<string, string>): [string, string, string][] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(now)])].sort();
  return keys.filter((k) => before[k] !== now[k]).map((k) => [k, before[k] ?? "—", now[k] ?? "—"]);
}

/** The approval that covers this evidence, if any (the latest approval with the same fingerprint). */
export function approvalFor(log: ReviewEntry[], fp: string): ReviewEntry | null {
  const approvals = log.filter((e) => e.step === "approved");
  const last = approvals[approvals.length - 1];
  return last && last.fingerprint === fp ? last : null;
}

/** Read an exported review file; null if it is not one. */
export function parseReviewFile(text: string): ReviewFile | null {
  try {
    const f = JSON.parse(text) as ReviewFile;
    if (f.kind !== "policy-brief-review" || f.schema !== 1 || !Array.isArray(f.log) || typeof f.evidence !== "object") return null;
    return f;
  } catch {
    return null;
  }
}
