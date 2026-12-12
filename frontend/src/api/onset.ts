// Season onset: GET /api/rainfall/onset, /onset/series
// (backend/app/services/rainfall/onset.py).
import type { Grid, RainSeason } from "./rainfall";

export type OnsetStatus = "early" | "normal" | "late" | "late_waiting" | "failed" | "pending" | "waiting" | "continuing";

/** Map codes of the status grid, in the backend's order. */
export const ONSET_STATUSES: OnsetStatus[] = ["early", "normal", "late", "late_waiting", "failed", "pending", "waiting", "continuing"];

export interface OnsetMeta {
  season: RainSeason;
  season_label: string;
  year: number;
  years: number[];
  /** Labels of the season's dekads ("1–10 Jun"); a position p is dekads[p], −1 is pre_dekad. */
  dekads: string[];
  reached: number;
  n_dekads: number;
  through: string;
  through_dekad: string;
  prelim_from: number | null;
  last_dekad: string;
  last_final_dekad: string;
  live_from: string | null;
  pre_dekad: string;
  search_last: string;
  rule: string;
  onset_mm: number;
  follow_mm: number;
  dry_mm: number;
  tolerance_dekads: number;
  base: string;
  min_clim_mm: number;
  source: string;
  enso: string | null;
}

export interface OnsetAreaStats {
  /** % of the area's cells with a regular onset, by status. */
  shares_pct: Record<Exclude<OnsetStatus, "continuing">, number | null>;
  started_pct: number;
  /** % of the rainy-season area with a regular onset / with rains usually already under way. */
  onset_area_pct: number | null;
  continuing_pct: number | null;
  /** The dekad by which the rains had started over half of the onset area. */
  half_pos: number | null;
  half_label: string | null;
  usual_half_pos: number | null;
  usual_half_label: string | null;
  half_anom: number | null;
  complete: boolean;
}

export interface OnsetArea {
  pcode: string;
  name: string;
  small?: boolean;
  stats: OnsetAreaStats | null;
}

export interface OnsetOverview extends OnsetMeta {
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  /** Index into ONSET_STATUSES. */
  status: Grid;
  onset: Grid;
  usual: Grid;
  anom: Grid;
  ethiopia: OnsetArea;
  regions: OnsetArea[];
}

export interface OnsetByEnso {
  enso: "El Niño" | "Neutral" | "La Niña";
  n: number;
  median_pos: number | null;
  median_label: string | null;
  none: number;
  early?: number;
  normal?: number;
  late?: number;
}

export interface OnsetHistoryRow {
  year: number;
  pos: number | null;
  done: boolean;
  enso: string | null;
}

interface SeriesBase extends OnsetMeta {
  history: OnsetHistoryRow[];
  by_enso: OnsetByEnso[];
}

export interface OnsetPointSeries extends SeriesBase {
  place: {
    kind: "point";
    lat: number;
    lon: number;
    name: string;
    in_ethiopia: boolean;
    rainy_season: boolean;
    has_onset: boolean;
    continuing: boolean;
  };
  rain: (number | null)[];
  normal_rain: (number | null)[];
  pre_rain: number | null;
  status: OnsetStatus | null;
  onset_pos: number | null;
  onset_label: string | null;
  pending_pos: number | null;
  usual_pos: number | null;
  usual_label: string | null;
  anom: number | null;
  false_starts: number[];
  dry: number[];
  dry_normal: number | null;
}

export interface OnsetAreaSeries extends SeriesBase {
  place: { kind: "ethiopia" | "region"; pcode: string; name: string };
  stats: OnsetAreaStats | null;
  /** % of the onset area started by position −1, 0, 1, … */
  this_year: (number | null)[];
  provisional_from: number | null;
  normal: (number | null)[];
  min: (number | null)[];
  max: (number | null)[];
}

export type OnsetSeries = OnsetPointSeries | OnsetAreaSeries;

export function isPointSeries(s: OnsetSeries): s is OnsetPointSeries {
  return s.place.kind === "point";
}

/** A season position (−1 = the dekad before it) as its dekad label. */
export function posLabel(m: Pick<OnsetMeta, "dekads" | "pre_dekad">, pos: number | null | undefined): string {
  if (pos == null) return "–";
  const p = Math.floor(pos);
  return p < 0 ? m.pre_dekad : m.dekads[p] ?? "–";
}
