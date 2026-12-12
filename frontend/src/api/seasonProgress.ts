// Season so far: GET /api/rainfall/season-progress, /season-progress/series
// (backend/app/services/rainfall/season_progress.py).
import type { MonthPhase } from "./drought";
import type { Grid, RainSeason } from "./rainfall";

export type Tercile = -1 | 0 | 1;

/** One place's season to date (an area mean or one cell). */
export interface ProgressStats {
  mm: number;
  normal_mm: number;
  pct_of_normal: number;
  anom_pct: number;
  category: Tercile | null;
  /** 1 = the driest start among `of` seasons at this point. */
  rank_driest: number;
  of: number;
  season_normal_mm: number;
  complete: boolean;
  // Only while the season is under way:
  remaining_normal_mm?: number;
  projected_pct_of_normal?: number;
  projected_category?: Tercile | null;
  needed_for_normal_mm?: number;
  needed_for_normal_pct?: number | null;
  needed_for_near_mm?: number;
}

export interface ProgressOutcomes {
  category_now: Tercile | null;
  /** Past seasons in the same tercile at this point, and how they ended. */
  n: number;
  ended: { below: number; near: number; above: number };
  n_past: number;
  analogs: { year: number; to_date_pct: number | null; final_pct: number | null; final_category: Tercile | null; enso: MonthPhase }[];
}

export interface ProgressArea {
  pcode: string;
  name: string;
  area_km2?: number;
  cell_equivalents?: number;
  small?: boolean;
  rainy_share_pct: number | null;
  minor: boolean;
  stats: ProgressStats | null;
}

interface DekadInfo {
  season: RainSeason;
  season_label: string;
  year: number;
  /** Labels of every dekad of the season, e.g. "1–10 Oct". */
  dekads: string[];
  reached: number;
  n_dekads: number;
  through: string;
  through_dekad: string;
  /** Position in the season of the first preliminary dekad, if any. */
  prelim_from: number | null;
  last_dekad: string;
  last_final_dekad: string;
  live_from: string | null;
  enso: MonthPhase;
  base: string;
}

export interface SeasonProgress extends DekadInfo {
  years: number[];
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  anom_pct: Grid;
  category: Grid;
  ethiopia: ProgressArea;
  regions: ProgressArea[];
  outcomes: ProgressOutcomes | null;
  min_to_date_mm: number;
  min_clim_mm: number;
  source: string;
}

export interface ProgressPlace {
  kind: "ethiopia" | "region" | "point";
  name: string;
  pcode?: string;
  lat?: number;
  lon?: number;
  in_ethiopia?: boolean;
  rainy_season?: boolean;
}

export interface ProgressSeries extends DekadInfo {
  place: ProgressPlace;
  this_year: (number | null)[];
  normal: (number | null)[];
  t1: (number | null)[];
  t2: (number | null)[];
  min: (number | null)[];
  max: (number | null)[];
  analogs: { year: number; values: (number | null)[] }[];
  stats: ProgressStats | null;
  outcomes: ProgressOutcomes | null;
}

export const TERCILE_NAME: Record<string, string> = { "-1": "below normal", "0": "near normal", "1": "above normal" };

/** "2026-11-3" -> "21–30 Nov 2026". */
export function dekadText(d: string): string {
  const [y, m, k] = d.split("-").map(Number);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  const end = k === 1 ? 10 : k === 2 ? 20 : new Date(y, m, 0).getDate();
  return `${(k - 1) * 10 + 1}–${end} ${mon} ${y}`;
}
