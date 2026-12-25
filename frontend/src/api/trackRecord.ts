// Outlook track record: GET /api/rainfall/track-record and /track-record/area
// (backend/app/services/rainfall/track_record.py).
import type { RainSeason } from "./rainfall";

export type TrackVersion = "beforehand" | "knowing";
type Grid = (number | null)[][];
type Cat = -1 | 0 | 1;

export interface TrackSummary {
  n: number;
  rpss: number | null;
  calls: number;
  hits: number;
  hit_pct: number | null;
  below_calls: number;
  below_hits: number;
  active_calls: number;
  active_hits: number;
}

export interface TrackArea {
  pcode: string;
  name: string;
  small: boolean;
  minor: boolean;
  beforehand: TrackSummary | null;
  knowing: TrackSummary | null;
}

export interface TrackOverview {
  season: RainSeason;
  season_label: string;
  first_year: number | null;
  last_year: number | null;
  issue: { issued: string; oni_season: string; months_before: number };
  areas: TrackArea[];
  enso_record: { n: number; right: number; active_n: number; active_right: number };
  reliability: Record<TrackVersion, { lo: number; hi: number; n: number; mean_pct: number | null; observed_pct: number | null }[]>;
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  /** RPSS × 100 at every cell. */
  rpss: Record<TrackVersion, Grid>;
  likely_min_pct: number;
  prior_years: number;
  base: string;
  source: string;
}

export interface TrackRow {
  year: number;
  phase: string;
  obs: Cat;
  enso_odds: { el_nino: number; neutral: number; la_nina: number };
  oni: number;
  oni_season: string;
  issued: string;
  beforehand: { below: number; near: number; above: number };
  knowing: { below: number; near: number; above: number };
  favoured: Record<TrackVersion, Cat | null>;
}

export interface TrackAreaDetail {
  season: RainSeason;
  season_label: string;
  pcode: string;
  name: string;
  small: boolean;
  minor: boolean;
  summary: Record<TrackVersion, TrackSummary | null>;
  rows: TrackRow[];
  likely_min_pct: number;
}

export const VERSION_LABEL: Record<TrackVersion, string> = {
  beforehand: "ENSO odds a month before",
  knowing: "Knowing the ENSO phase",
};

// GET /api/rainfall/track-record/iod: the outlook with NMME's archived IOD
// odds a month before the season (2018 on), next to knowing the IOD phase and
// to ENSO on the same seasons. Only a handful of seasons.
export type IodVersion = "iod_before" | "iod_knowing" | "enso_before" | "enso_knowing";
type Pct3 = { below: number; near: number; above: number };

export interface IodSummary {
  n: number;
  rpss: number | null;
  calls: number;
  hits: number;
}

export interface IodTrackArea {
  pcode: string;
  name: string;
  small: boolean;
  minor: boolean;
  iod_before: IodSummary | null;
  iod_knowing: IodSummary | null;
  enso_before: IodSummary | null;
  enso_knowing: IodSummary | null;
}

export interface IodTrackRow {
  year: number;
  obs: Cat;
  iod: "Positive" | "Neutral" | "Negative";
  dmi: number | null;
  enso: string;
  /** NMME run "YYYY-MM" and its season-mean DMI forecast. */
  run: string;
  dmi_forecast: number;
  iod_odds: { negative: number; neutral: number; positive: number };
  iod_before: Pct3;
  iod_knowing: Pct3;
  enso_before: Pct3;
  enso_knowing: Pct3;
  favoured: Record<IodVersion, Cat | null>;
}

export interface IodTrack {
  season: RainSeason;
  season_label: string;
  /** The ocean the live outlook uses for this season. */
  driver: "enso" | "iod";
  issue: { issued: string; oni_season: string; months_before: number };
  run_month: string;
  first_year: number | null;
  last_year: number | null;
  min_seasons: number;
  areas: IodTrackArea[];
  pcode: string;
  name: string;
  summary: Record<IodVersion, IodSummary | null>;
  /** The whole record since 1981, knowing the phase, for scale. */
  full: { iod_knowing: IodSummary | null; enso_knowing: TrackSummary | null; first_year: number | null };
  rows: IodTrackRow[];
  likely_min_pct: number;
}
