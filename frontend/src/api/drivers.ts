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
