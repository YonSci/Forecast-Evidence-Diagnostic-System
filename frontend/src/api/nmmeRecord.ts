// NMME's ocean-forecast track record: GET /api/drivers/nmme-record
// (backend/app/services/ocean/nmme_record.py).
import type { RainSeason } from "./rainfall";

export type RecordIndex = "dmi" | "nino34";

export interface RecordScore {
  n: number;
  rmse: number | null;
  bias: number | null;
  corr: number | null;
  phase_right: number;
  phase_right_pct: number;
  /** Chances >= call_min for one of the two event categories, and how many came. */
  calls: number;
  call_hits: number;
  /** 3-month seasons observed beyond the threshold, and how many were given >= call_min. */
  events: number;
  events_called: number;
  rpss: number | null;
}

export interface RecordLead {
  lead: number;
  all: RecordScore | null;
  spring: RecordScore | null;
  rest: RecordScore | null;
}

export interface RecordBin {
  lo: number;
  hi: number;
  n: number;
  mean_pct: number | null;
  observed_pct: number | null;
}

export interface SeasonCall {
  run: string;
  months_before: number;
  value: number | null;
  lead: number;
  probs: Record<string, number>;
  likely: string;
  partial: boolean;
}

export interface SeasonRow {
  year: number;
  observed: number | null;
  observed_cat: string | null;
  calls: SeasonCall[];
}

export interface RecordCalibration {
  k: number;
  cap: number;
  /** The factor refitted without each run year. */
  k_by_year: Record<string, number>;
  k_all_runs: number;
  before: { overall: RecordScore | null; reliability: RecordBin[] };
}

export interface NmmeRecord {
  index: RecordIndex;
  label: string;
  short: string;
  threshold: number;
  /** Cool event, neutral, warm event. */
  cats: [string, string, string];
  names: Record<string, string>;
  first_run: string;
  last_run: string;
  runs: number;
  observed_to: string | null;
  forecasts_scored: number;
  call_min: number;
  spring_runs: number[];
  overall: RecordScore | null;
  short_range: RecordScore | null;
  long_range: RecordScore | null;
  by_lead: RecordLead[];
  reliability: RecordBin[];
  /** By lead: [centre month, forecast, observed or null, run]. */
  series: Record<string, [string, number | null, number | null, string][]>;
  season: RainSeason;
  season_label: string;
  season_months: string;
  season_rows: SeasonRow[];
  season_runs: number[];
  error_note: string;
  /** IOD only: the calibration and how the odds did before it. */
  calibration: RecordCalibration | null;
  /** ENSO only: what checking its odds against this record found. */
  calibration_note: string | null;
  method: string;
  source: string;
}
