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

export interface ReliabilityBin {
  lo: number;
  hi: number;
  /** Chances given in the group, and the seasons they came from. */
  n: number;
  seasons: number;
  mean_pct: number | null;
  observed_pct: number | null;
  /** 90% range of observed_pct; null under reliability_note.min_seasons seasons. */
  observed_lo90: number | null;
  observed_hi90: number | null;
}

export interface TrackOverview {
  season: RainSeason;
  season_label: string;
  first_year: number | null;
  last_year: number | null;
  issue: { issued: string; oni_season: string; months_before: number };
  areas: TrackArea[];
  enso_record: { n: number; right: number; active_n: number; active_right: number };
  /** Pooled over Ethiopia and the regions; ranges from resampling seasons. */
  reliability: Record<TrackVersion, ReliabilityBin[]>;
  /** Every chance of likely_min_pct or more, together. */
  reliability_favoured: Record<TrackVersion, ReliabilityBin>;
  reliability_note: { draws: number; min_seasons: number; few_seasons: number; areas: number };
  /** The ocean the live outlook follows for this season. */
  driver: Ocean;
  /** Knowing the IOD phase (no IOD odds from before the season exist until 2018). */
  reliability_iod: { knowing: ReliabilityBin[]; favoured: ReliabilityBin; first_year: number | null };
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

// GET /api/rainfall/track-record/nmme: the outlook with NMME's archived odds a
// month before the season (2018 on), for ENSO (Niño 3.4) and the IOD, next to
// the stand-in ENSO odds and to knowing either phase on the same seasons. Only
// a handful of seasons.
export type NmmeVersion = "enso_nmme" | "enso_before" | "enso_knowing" | "iod_nmme" | "iod_knowing";
export type Ocean = "enso" | "iod";
type Pct3 = { below: number; near: number; above: number };

export interface NmmeSummary {
  n: number;
  rpss: number | null;
  calls: number;
  hits: number;
}

export type NmmeTrackArea = { pcode: string; name: string; small: boolean; minor: boolean } & Record<NmmeVersion, NmmeSummary | null>;

export interface NmmeTrackRow extends Record<NmmeVersion, Pct3> {
  year: number;
  obs: Cat;
  enso: string;
  /** The season's Niño 3.4 value its ENSO phase is classified on. */
  enso_value: number | null;
  iod: "Positive" | "Neutral" | "Negative";
  dmi: number | null;
  /** NMME run "YYYY-MM" and its season-mean forecasts. */
  run: string;
  nino34_forecast: number;
  enso_odds: { la_nina: number; neutral: number; el_nino: number };
  dmi_forecast: number;
  iod_odds: { negative: number; neutral: number; positive: number };
  favoured: Record<NmmeVersion, Cat | null>;
}

export interface NmmeTrack {
  season: RainSeason;
  season_label: string;
  /** The ocean the live outlook uses for this season. */
  driver: Ocean;
  issue: { issued: string; oni_season: string; months_before: number };
  run_month: string;
  first_year: number | null;
  last_year: number | null;
  min_seasons: number;
  enso_threshold: number;
  areas: NmmeTrackArea[];
  pcode: string;
  name: string;
  summary: Record<NmmeVersion, NmmeSummary | null>;
  /** The whole record since 1981, for scale. */
  full: { iod_knowing: NmmeSummary | null; enso_knowing: TrackSummary | null; enso_before: TrackSummary | null; first_year: number | null };
  rows: NmmeTrackRow[];
  likely_min_pct: number;
}

/** /api/rainfall/track-record/frozen: outlooks saved as issued, scored once in. */
export interface FrozenIssue {
  season: RainSeason;
  year: number;
  season_label: string;
  issued: string;
  issued_label: string;
  starts: string;
}

export interface FrozenArea {
  pcode: string;
  name: string;
  small?: boolean;
  minor?: boolean;
  chances: { below: number; near: number; above: number };
  /** -1 / 0 / 1 as the page called it when frozen (saved with it), or null (none rounding to 40% or more, or a tie). */
  favoured: number | null;
  favoured_tie?: boolean;
  obs: number | null;
  hit: boolean | null;
  rpss: number | null;
}

export interface FrozenOutlook {
  file: string;
  season: RainSeason;
  year: number;
  season_label: string;
  issued: string;
  frozen_at: string | null;
  driver: Ocean;
  nmme: Record<string, number | string | boolean | null>;
  code_commit: string | null;
  scored: boolean;
  map_rpss: number | null;
  areas: FrozenArea[];
  /** What it was made from and for (outlooks frozen from 1 Jan 2027 on). */
  provenance?: FrozenProvenance | null;
  /** Corrections, saved beside it as linked revisions; the original stays the one scored. */
  revisions?: { file: string; revision: number; reason: string; frozen_at: string | null; areas: Pick<FrozenArea, "pcode" | "name" | "chances" | "favoured" | "obs" | "hit">[] }[];
}

export interface FrozenProvenance {
  target: { months: string; categories: string; ethiopia: string; regions: string; cells: string };
  mask: { grid: string; rule: string; cells: number; regions: string | null; regions_url: string | null };
  coverage: { nmme_months: string | null; partial: boolean; note: string };
  inputs: Record<string, Record<string, string | null>>;
}

export interface FrozenSummary {
  n: number;
  rpss: number | null;
  calls: number;
  hits: number;
}

export interface FrozenRecord {
  outlooks: FrozenOutlook[];
  unreadable: { file: string; error: string }[];
  summary: { frozen: number; scored: number; ethiopia: FrozenSummary; regions: FrozenSummary };
  next: FrozenIssue;
  today: string;
  likely_min_pct: number;
  repo_url: string;
}

export type RoniIndex = "oni" | "roni";
export type RoniPhase = "el_nino" | "neutral" | "la_nina";

export interface RoniScore {
  key: RoniIndex;
  /** Leave-one-out RPSS over the rainy-season map (area-weighted), as a fraction. */
  rpss_map: number;
  rpss_ethiopia: number;
  /** Share of the rainy area with RPSS above zero (%). */
  area_positive_pct: number;
  phases: Record<RoniPhase, number>;
}

export interface RoniReclassed {
  year: number;
  oni: RoniPhase;
  oni_value: number;
  roni: RoniPhase;
  roni_value: number;
  /** Ethiopia's category that season: -1 below, 0 near, 1 above normal. */
  observed: -1 | 0 | 1 | null;
  /** Which classing gave Ethiopia the better (lower-RPS) forecast that season. */
  closer: RoniIndex | null;
}

export interface RoniSeason {
  season: string;
  season_label: string;
  years: number;
  first_year: number;
  last_year: number;
  indices: RoniScore[];
  /** RONI minus ONI map RPSS, with a bootstrap interval over seasons. */
  difference: { rpss_map: number; lo: number; hi: number; interval: number };
  verdict: "better" | "worse" | "same";
  reclassed: RoniReclassed[];
  /** Seasons the live outlook (monthly values) classes differently from the ONI here. */
  method_differs: number;
}

/** GET /api/rainfall/track-record/roni: would the relative ONI do better? */
export interface RoniCheck {
  seasons: RoniSeason[];
  oni_through: string | null;
  roni_through: string | null;
  margin: number;
  /** Seasons where RONI did clearly better (none: the outlook keeps the ONI). */
  switch: string[];
  method: string;
  source: string;
}
