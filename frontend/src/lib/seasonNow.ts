// The latest season's onset and dry spells for one region, as the Regions tab
// shows them: a class and colour for the map, and short sentences.
import type { OnsetAreaStats, OnsetOverview } from "../api/onset";
import type { SpellAreaStats, SpellOverview } from "../api/drySpells";
import type { BinScale } from "./sstRaster";
import { ONSET_HEX, SPELL_HEX } from "./rainScales";

export type OnsetClass = "early" | "normal" | "late" | "under_half_late" | "under_half_waiting";

export function seasonComplete(m: Pick<OnsetOverview | SpellOverview, "reached" | "n_dekads">): boolean {
  return m.reached >= m.n_dekads;
}

/** Early / on time / late from the dekad by which half the onset area had started. */
export function onsetClass(st: OnsetAreaStats, o: Pick<OnsetOverview, "tolerance_dekads" | "reached" | "n_dekads">): OnsetClass {
  const a = st.half_anom;
  if (st.half_pos != null) return a == null ? "normal" : a < -o.tolerance_dekads ? "early" : a > o.tolerance_dekads ? "late" : "normal";
  // Under half started: already late once the usual date is more than the tolerance behind
  // the latest dekad, as the backend marks a cell "not started, already late".
  if (seasonComplete(o) || st.usual_half_pos == null) return "under_half_late";
  return o.reached - st.usual_half_pos > o.tolerance_dekads ? "under_half_late" : "under_half_waiting";
}

export function onsetColor(c: OnsetClass, complete: boolean): string {
  switch (c) {
    case "early": return ONSET_HEX.early;
    case "normal": return ONSET_HEX.normal;
    case "late": return ONSET_HEX.late;
    case "under_half_late": return complete ? ONSET_HEX.failed : ONSET_HEX.late_waiting;
    case "under_half_waiting": return ONSET_HEX.waiting;
  }
}

/** Legend rows for the onset map, in order. */
export function onsetLegend(complete: boolean): { color: string; label: string }[] {
  const rows: { c: OnsetClass; label: string }[] = [
    { c: "early", label: "Early (more than a dekad)" },
    { c: "normal", label: "About on time" },
    { c: "late", label: "Late (more than a dekad)" },
    { c: "under_half_late", label: complete ? "Under half had an onset" : "Under half started, already late" },
  ];
  if (!complete) rows.push({ c: "under_half_waiting", label: "Under half started, not due yet" });
  return rows.map((r) => ({ color: onsetColor(r.c, complete), label: r.label }));
}

function dekads(n: number): string {
  const a = Math.abs(n);
  return `${a % 1 ? a.toFixed(1) : a} dekad${a === 1 ? "" : "s"}`;
}

/** "2 dekads late" / "about on time" / "1.5 dekads early". */
export function onsetWhen(st: OnsetAreaStats, tol: number): string {
  const a = st.half_anom;
  if (a == null) return "";
  return Math.abs(a) <= tol ? "about on time" : `${dekads(a)} ${a < 0 ? "early" : "late"}`;
}

/** One sentence: when the rains had started over half the region's onset area. `rainy`: the season brings the region rain. */
export function onsetSentence(st: OnsetAreaStats | null, o: OnsetOverview, rainy = true): string {
  if (!st) return rainy ? "no regular onset: over most of the region the rains are usually already under way when the season starts" : "no regular onset: not a rainy season here";
  const complete = seasonComplete(o);
  if (st.half_label) {
    return `half the onset area had started by ${st.half_label}, ${onsetWhen(st, o.tolerance_dekads)}${st.usual_half_label ? ` (usually ${st.usual_half_label})` : ""}`;
  }
  return `the rains ${complete ? "started" : "have started"} over only ${st.started_pct}% of the onset area${complete ? "" : " so far"}${st.usual_half_label ? ` (usually half by ${st.usual_half_label})` : ""}`;
}

/** Share of the started area that has had a dry spell. */
export const DRY_SHARE_SCALE: BinScale = {
  edges: [10, 25, 50],
  colors: [SPELL_HEX.none, SPELL_HEX.one, SPELL_HEX.two, SPELL_HEX.three],
  signed: false,
};

export function spellSentence(st: SpellAreaStats | null, s: SpellOverview): string {
  if (!st || st.spell_pct == null) return "not monitored (the rains have no regular start here)";
  const complete = seasonComplete(s);
  const avg = st.normal_spell_pct == null ? "" : ` (${st.normal_spell_pct}% in an average season${complete ? "" : " by now"})`;
  const now = !complete && st.spell_now_pct ? `; ${st.spell_now_pct}% is in one now` : "";
  return `${st.spell_pct}% of the area where the rains started ${complete ? "had" : "has had"} a dry spell${avg}${now}`;
}
