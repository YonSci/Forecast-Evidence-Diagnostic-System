// Season so far: GET /api/rainfall/season-progress, /season-progress/series
// (backend/app/services/rainfall/season_progress.py).
import type { MonthPhase } from "./drought";
import type { Grid, RainSeason } from "./rainfall";
import type { ReliabilityBin } from "./trackRecord";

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

/** End-of-season outlook for one place (backend season_end.py). */
export interface EndOutlook {
  /** Chance (%) of ending below / near / above normal (season-end terciles of 1991–2020). */
  probs: { below: number; near: number; above: number };
  favoured: "below" | "near" | "above" | null;
  median_mm?: number | null;
  /** Final total as % of the season's normal: median and the 10th–90th percentile of the scenarios. */
  median_pct: number | null;
  p10_pct: number | null;
  p90_pct: number | null;
  /** Leave-one-out skill of the method at this point of the season (RPSS; > 0 beats climatology). */
  rpss: number | null;
}

export interface EndOverview {
  enso: string | null;
  n_past: number;
  n_same_phase: number;
  enso_prior: number;
  /** −P(below) where below is favoured, +P(above) where above is, 0 near; null: no category at 40 %. */
  likely: Grid;
  median_anom_pct: Grid;
  /** % of the rainy area where the method beats climatology at this point. */
  skill_area_pct: number;
  /** Ethiopia, then the regions in the overview's order. */
  areas: (EndOutlook | null)[];
}

export interface EndSeries extends EndOutlook {
  /** Season position of the latest dekad; p10/p50/p90 run from it to the season's end. */
  from: number;
  p10: (number | null)[];
  p50: (number | null)[];
  p90: (number | null)[];
  enso: string | null;
  n_past: number;
  n_same_phase: number;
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
  /** Position in the season, and dekad, of the first CHIRPS v3.0 dekad (v2.0 ends after Dec 2026), if any. */
  v3_from?: number | null;
  v3_from_dekad?: string | null;
  /** v3.0 against v2.0 over Ethiopia: % wetter in all, and the range in single dekads, over n dekads. */
  v3_vs_v2?: { pct: number; lo: number; hi: number; n: number };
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
  end: EndOverview | null;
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
  end: EndSeries | null;
}

export const TERCILE_NAME: Record<string, string> = { "-1": "below normal", "0": "near normal", "1": "above normal" };

/** "2026-11-3" -> "21–30 Nov 2026". */
export function dekadText(d: string): string {
  const [y, m, k] = d.split("-").map(Number);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  const end = k === 1 ? 10 : k === 2 ? 20 : new Date(y, m, 0).getDate();
  return `${(k - 1) * 10 + 1}–${end} ${mon} ${y}`;
}

/** Thirds of a season, by dekads of rain already in. */
export type EndStageKey = "early" | "middle" | "late";

export interface EndStage {
  key: EndStageKey;
  /** After this many dekads (first and last) of the season. */
  from_dekad: number;
  to_dekad: number;
  bins: ReliabilityBin[];
  /** Every chance of likely_min_pct or more, together. */
  favoured: ReliabilityBin;
}

/** GET /api/rainfall/season-end/reliability?season=: are the end-of-season chances honest? */
export interface SeasonEndReliability {
  season: string;
  season_label: string;
  n_dekads: number;
  first_year: number;
  last_year: number;
  n_seasons: number;
  /** Ethiopia and the regions with a rainy season then. */
  areas: number;
  likely_min_pct: number;
  stages: EndStage[];
  note: { draws: number; min_seasons: number; few_seasons: number };
}

/** The third of the season `reached` dekads in falls in, or null once the season is over. */
export function stageAt(r: SeasonEndReliability, reached: number): EndStage | null {
  return r.stages.find((s) => s.from_dekad <= reached && reached <= s.to_dekad) ?? null;
}

