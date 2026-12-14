// Decision record: GET /api/decision?region= (backend/app/services/decision.py).
import type { AlertEntry } from "./alerts";
import type { BulletinOutlook } from "./bulletin";
import type { RainSeason } from "./rainfall";

export type LevelKey = "high" | "elevated" | "watch" | "none";
export type SourceType = "observed" | "model" | "relationship" | "official";

export interface DecisionSignal {
  key: string;
  short: string;
  group: "observed" | "current" | "next";
  kind: "dry" | "wet";
  label: string;
  /** true met, false not met, null not applicable here or no data. */
  met: boolean | null;
  value: string;
  rule: string;
  source_type: SourceType;
  source_label: string;
  link: string | null;
  season?: RainSeason;
  year?: number;
}

export interface DecisionAction {
  key: string;
  sector: string;
  title: string;
  lead: string;
  trigger: string;
  met: boolean;
  because: string[];
  impact_window: string;
  last_useful: string;
  last_useful_label: string;
  lead_weeks: number;
  days_left: number;
  timing: "past" | "soon" | "open";
  escalate: string;
  stand_down: string;
  opportunity: boolean;
  consequence: string;
  reduces: string;
  /** Ethiopia's record only: the regions where this trigger is met, in priority order. */
  regions_met?: string[];
}

export interface Usefulness {
  key: "some" | "conditional" | "none" | "unknown";
  label: string;
  counts: boolean;
}

export interface DecisionOutlook extends BulletinOutlook {
  usefulness: Usefulness;
  track: { beforehand?: number | null; knowing?: number | null };
  message: string;
}

export interface Priority {
  pcode: string;
  name: string;
  small: boolean;
  level: LevelKey;
  level_label: string;
  dry_signals: number;
  outlook_dry: boolean;
  wet_watch: boolean;
  main_season: boolean;
  reasons: string[];
  short: string[];
  spi3: number | null;
  pct_of_normal: number | null;
  rank: number;
}

export interface Assessment {
  generated: string;
  generated_label: string;
  season: RainSeason;
  season_label: string;
  year: number;
  observed_through: string;
  observed_through_label: string;
  final_through_label: string;
  preliminary: boolean;
  drought_month: string;
  drought_month_label: string;
  oni: { season: string; value: number } | null;
  noaa_issued: string | null;
  noaa_status: string | null;
  nmme_run: string | null;
  updates: { what: string; date: string; label: string; overdue: boolean }[];
  /** When an update is overdue (expected but not yet in), date is today and label "Overdue". */
  next_review: { what: string; date: string; label: string; overdue: boolean; when: string; expected_label?: string };
}

export interface ConfidenceRow {
  what: string;
  status: "final" | "preliminary" | "supported" | "weak" | "missing";
  label: string;
  text: string;
}

export interface PolicyRequest {
  key: string;
  sector: string;
  title: string;
  where: string;
  lead: string;
  /** "by 21 Dec 2026", "as soon as possible (useful until …)" or "now (…)". */
  by: string;
  timing: DecisionAction["timing"];
  days_left: number;
  because: string[];
  text: string;
}

export interface PolicyOption {
  option: string;
  kind: "act" | "alternative" | "wait" | "none";
  lead_time: string;
  benefit: string;
  tradeoffs: string;
}

/** The decision-facing parts of a policy brief, built from the record. */
export interface Policy {
  requests: PolicyRequest[];
  no_request: string | null;
  consequences: { key: string; sector: string; text: string; window: string }[];
  options: { key: string; title: string; rows: PolicyOption[] }[];
  package: {
    now: { key: string; title: string; lead: string; by: string; late: boolean }[];
    also_met: { key: string; title: string; lead: string; late: boolean; last_useful_label: string }[];
    conditional: { kind: "escalate" | "trigger"; if: string; then: string }[];
    opportunities: { key: string; title: string; because: string[] }[];
  };
  validity: { until: string; label: string; overdue: boolean; text: string };
  assumptions: string[];
  sources: string[];
}

export interface DecisionRecord {
  pcode: string;
  name: string;
  small: boolean;
  assessment: Assessment;
  level: { key: LevelKey; label: string; dry_signals: number; outlook_dry: boolean; wet_watch: boolean; rule: string };
  rank: string | null;
  level_counts: Record<LevelKey, number>;
  headline: string;
  timelines: { key: "observed" | "current" | "next"; title: string; sub: string }[];
  signals: DecisionSignal[];
  outlooks: DecisionOutlook[];
  actions: DecisionAction[];
  priorities: Priority[];
  exposure: { status: "missing"; text: string; needed: { layer: string; use: string; candidates: string }[] };
  confidence: ConfidenceRow[];
  changes: AlertEntry[];
  policy: Policy;
  brief: string;
  resolution_note: string;
  source_types: Record<SourceType, string>;
  regions: { pcode: string; name: string }[];
}

/** Progress an action can be recorded at, after its trigger (kept in the browser only). */
export const ACTION_STAGES = [
  { key: "", label: "Not recorded" },
  { key: "readiness", label: "Readiness under way" },
  { key: "authorised", label: "Action authorised" },
  { key: "implemented", label: "Implementation recorded" },
  { key: "reviewed", label: "Outcome reviewed" },
] as const;

export type ActionStage = (typeof ACTION_STAGES)[number]["key"];

export const LEVEL_ORDER: LevelKey[] = ["high", "elevated", "watch", "none"];
export const LEVEL_NAME: Record<LevelKey, string> = {
  high: "High concern",
  elevated: "Elevated concern",
  watch: "Watch",
  none: "No dry-stress signal",
};
