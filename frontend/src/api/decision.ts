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
  /** The tests behind its usefulness: knowing the phase (hindsight), the ONI a month before the season (ENSO rows), and
   * NMME's own archived runs at the issue month (rpss null when there are too few seasons). */
  track: {
    beforehand?: number | null;
    knowing?: number | null;
    archived?: { rpss: number | null; n: number; run_month: string; first_year: number | null; last_year: number | null };
  };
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
  /** People and cropland where it is dry now (rain so far in the driest third or SPI-3 ≤ −1); null without exposure data. */
  people_dry: number | null;
  people_dry_pct: number | null;
  cropland_dry_km2: number | null;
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

export interface ExposureRow {
  key: "dry_now" | "season_dry" | "spi3" | "spi12" | "onset_late" | "dry_spell" | "season_wet";
  label: string;
  kind: "dry" | "wet";
  people: number;
  people_pct: number | null;
  cropland_km2: number;
  cropland_pct: number | null;
}

/** People and cropland in the area and under each condition now ("partial"), or the data gap ("missing"). */
export interface Exposure {
  status: "missing" | "partial";
  text: string;
  needed: { layer: string; use: string; candidates: string }[];
  rows: ExposureRow[];
  population?: number;
  cropland_km2?: number;
  population_year?: number;
  caveat?: string;
  sources?: string[];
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
  consequences: { key: string; sector: string; text: string; window: string; scale: string | null }[];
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
  /** Outlooks favouring a category without advance skill: for review, never counted towards an action. */
  scenario_review: { season: string; year: number; kind: "dry" | "wet"; label: string; value: string; message: string | null }[];
  /** Late or failed inputs right now. */
  stale_inputs: { key: string; name: string; status: string; text: string }[];
  actions: DecisionAction[];
  priorities: Priority[];
  exposure: Exposure;
  confidence: ConfidenceRow[];
  changes: AlertEntry[];
  policy: Policy;
  brief: string;
  resolution_note: string;
  source_types: Record<SourceType, string>;
  regions: { pcode: string; name: string }[];
  freshness: Freshness;
}

/** What the served record was built from; `updating` while a newer one is being built. */
export interface Freshness {
  updating: boolean;
  built_at: string;
  built_for: string;
  build_seconds: number | null;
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

/** GET /api/decision/exposure-map: the cells behind the record's exposure counts. */
export interface ExposureMapData {
  pcode: string;
  name: string;
  grid: { lat0: number; lon0: number; dlat: number; dlon: number };
  /** Conditions in flag-bit order: bit n of a cell's flags is keys[n]. */
  keys: ExposureRow["key"][];
  conditions: ExposureRow[];
  regions: { pcode: string; name: string }[];
  /** [lat index, lon index, people, cropland km², condition flags, region index] */
  cells: [number, number, number, number, number, number][];
  population: number;
  cropland_km2: number;
  as_of: { season_label: string; rain_to: string | null; spi_month: string | null };
  population_year: number;
  sources: string[];
  caveat: string;
  resolution_note: string;
  freshness: Freshness;
}
