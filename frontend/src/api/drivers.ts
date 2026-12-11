// Observed ocean drivers: GET/POST /api/drivers/* (backend/app/routers/drivers.py,
// payload built by backend/app/services/ocean/updater.py `_payload`).
import { getJson, postJson } from "./client";

export type OceanIndexKey = "nino12" | "nino3" | "nino34" | "nino4" | "iod_west" | "iod_east" | "dmi";

export interface OceanIndexInfo {
  key: OceanIndexKey;
  name: string;
  region: string;
  basin: "pacific" | "indian";
  source: string;
  latest: number | null;
  previous: number | null;
  latest_sst: number | null;
}

export interface OceanStatus {
  last_checked?: string;
  last_finished?: string;
  last_result?: "updated" | "no_new_data" | "error" | "already_running";
  last_updated?: string;
  last_error?: string | null;
  latest_month?: string;
  provisional_through?: string | null;
  warnings?: string[];
  refreshing: boolean;
  auto_update_enabled: boolean;
  refresh_interval_hours: number;
  next_check: string | null;
}

export interface EnsoState {
  phase: "El Niño" | "La Niña" | "Neutral" | "unknown";
  strength: string | null;
  value: number;
  metric: string;
  period: string;
  latest_monthly: number;
  consecutive_seasons: number;
  episode_criterion_met: boolean;
  threshold: number;
}

export interface IodState {
  phase: "Positive IOD" | "Negative IOD" | "Neutral" | "unknown";
  value: number;
  metric: string;
  period: string;
  consecutive_months: number;
  in_iod_season: boolean;
  threshold: number;
}

export interface ProvisionalMonth {
  month: string;
  first_day: string;
  through: string;
  days: number;
  days_in_month: number;
  source: string;
  anom: Record<OceanIndexKey, number | null>;
}

export interface OceanIndices {
  schema_version: number;
  generated_at: string | null;
  baseline: string;
  units: string;
  latest_month: string;
  indices: OceanIndexInfo[];
  monthly: {
    months: string[];
    anom: Record<OceanIndexKey, (number | null)[]>;
    sst: Partial<Record<OceanIndexKey, (number | null)[]>>;
  };
  provisional: ProvisionalMonth | null;
  state: { enso: EnsoState; iod: IodState };
  provenance: Record<string, string | number>;
  warnings?: string[];
  /** True while serving the committed snapshot, before this server's first NOAA check. */
  from_seed?: boolean;
  status: OceanStatus;
}

export interface RefreshResponse {
  accepted: boolean;
  detail?: string;
  status: OceanStatus;
}

export const getOceanIndices = () => getJson<OceanIndices>("/api/drivers/indices");
export const getOceanStatus = () => getJson<OceanStatus>("/api/drivers/status");
export const requestOceanRefresh = () => postJson<RefreshResponse>("/api/drivers/refresh");

// --- Historical ENSO years: GET /api/drivers/enso-events (backend/app/services/ocean/enso_events.py)

export type EnsoPhase = "El Niño" | "La Niña" | "Neutral";
export type EnsoSeasonKey = "kiremt" | "belg";
export type EnsoStrength = "weak" | "moderate" | "strong" | "very strong";

export interface EnsoSeasonClass {
  /** Mean of the season's monthly ONI-basis Niño 3.4 anomalies, °C. */
  value: number;
  phase: EnsoPhase;
  strength: EnsoStrength | null;
  /** Name of the NOAA episode the season overlaps, e.g. "1997–98". */
  episode: string | null;
  /** Neutral season that an episode starts or ends in, e.g. "El Niño onset". */
  transition: string | null;
}

export interface EnsoEpisode {
  phase: Exclude<EnsoPhase, "Neutral">;
  name: string;
  start: string;
  end: string;
  start_season: string;
  end_season: string;
  seasons: number;
  peak: number;
  peak_season: string;
  strength: EnsoStrength;
  ongoing: boolean;
  /** Centre month of the peak ONI season, "YYYY-MM". */
  peak_month: string;
}

export type EnsoStageKey = "neutral" | "emerging" | "onset" | "growing" | "peak" | "decaying" | "ended";

export interface EnsoStage {
  phase: EnsoPhase;
  strength: EnsoStrength | null;
  oni: { season: string; month: string; value: number };
  monthly: { month: string; value: number };
  weekly: { week: string; value: number } | null;
  /** ONI change over the last 3 months, °C. */
  trend_3mo: number | null;
  consecutive_seasons: number;
  threshold: number;
  stage: EnsoStageKey;
  stage_label: string;
  episode: {
    name: string;
    phase: Exclude<EnsoPhase, "Neutral">;
    start: string;
    start_season: string;
    end: string;
    end_season: string;
    ongoing: boolean;
    peak: number;
    peak_season: string;
    strength: EnsoStrength;
    months_since_start: number;
  } | null;
  /** How completed past episodes of this phase and similar strength wound down. */
  typical: {
    phase: Exclude<EnsoPhase, "Neutral">;
    min_abs_peak: number;
    n: number;
    episodes: string[];
    median_months_peak_to_neutral: number;
    range_months_peak_to_neutral: [number, number];
    median_length_seasons: number;
    followed_by_opposite_within_12mo: string[];
  } | null;
}

export interface EnsoWeekly {
  week: string;
  value: number;
  sst: number;
  recent: { week: string; value: number }[];
  basis: string;
  url: string;
}

export interface EnsoAlert {
  status: string;
  synopsis: string | null;
  issued: string | null;
  next_update: string | null;
  url: string;
}

export interface EnsoEvents {
  /** Optional: absent in a cache written before the event tracker existed. */
  stage?: EnsoStage;
  weekly?: EnsoWeekly | null;
  alert?: EnsoAlert | null;
  /** ONI by centre month, contiguous from `start`. */
  oni_series?: { start: string; values: (number | null)[] };
  latest_month: string;
  latest_oni: { season: string; value: number };
  seasons: Record<EnsoSeasonKey, { label: string; months_label: string; name: string; months: number[] }>;
  threshold: number;
  episode_min_seasons: number;
  episodes: EnsoEpisode[];
  years: { year: number; kiremt: EnsoSeasonClass | null; belg: EnsoSeasonClass | null }[];
  source: string;
  source_urls: string[];
  method: string;
  generated_at?: string;
  from_seed?: boolean;
}

/** First year OISST (and so the SST maps) fully covers. */
export const FIRST_MAP_YEAR = 1982;

// --- SST maps: GET /api/drivers/sst-map(/periods) (backend/app/services/ocean/sst_maps.py)

export type SstMapRes = "week" | "month";
export type SstMapDomain = "pacific" | "indian" | "tropics";

export interface SstMapPeriods {
  first_day: string;
  latest_day: string;
  /** Latest month with a published OISST monthly mean, "YYYY-MM". */
  latest_month: string;
  /** Centre Wednesday of the latest complete Sunday-Saturday week. */
  default_week: string;
  compare_years: number[];
  domains: { key: SstMapDomain; label: string }[];
}

export interface SstMap {
  res: SstMapRes;
  start: string;
  end: string;
  /** Week: its centre Wednesday (CPC "week of"); month: the 1st. */
  label_date: string;
  days: number;
  expected_days: number;
  partial: boolean;
  domain: SstMapDomain;
  bounds: [[number, number], [number, number]];
  lats: number[];
  lons: number[];
  sst: (number | null)[][];
  anom: (number | null)[][];
  box_means: Partial<Record<OceanIndexKey, { sst: number | null; anom: number | null }>>;
  unit: string;
  source: string;
}
