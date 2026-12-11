export interface RegionMeta {
  key: string;
  label: string;
  box: [number, number, number, number];
}

export interface InitMeta {
  key: string;
  label: string;
  short_label: string;
  periods: string[];
  note: string;
}

export interface MetaResponse {
  regions: RegionMeta[];
  variables: Record<string, string>;
  initializations: InitMeta[];
  period_labels: Record<string, string>;
}

export interface AnomalyPeriodReading {
  period: string;
  period_label: string;
  prate_mm_day: number | null;
  prate_total: number | null;
  prate_total_unit: string | null;
  tmpsfc_anomaly_k: number | null;
}

export interface AnomalySeriesResponse {
  init: string;
  region: string;
  variable: string;
  readings: AnomalyPeriodReading[];
}

export interface AnomalyTableRow {
  region: string;
  region_label: string;
  period: string;
  period_label: string;
  prate_mm_day: number | null;
  prate_total: number | null;
  prate_total_unit: string | null;
  tmpsfc_anomaly_k: number | null;
}

export interface GridResponse {
  lats: number[];
  lons: number[];
  values: (number | null)[][];
  unit: string;
}

export interface OverlayInfo {
  available: boolean;
  url?: string;
  bounds?: [[number, number], [number, number]];
  vmin?: number;
  vmax?: number;
  unit?: string;
  /** CSS linear-gradient with hard color stops matching the discrete bins
   * baked into the raster -- only set for fixed-scale overlays. */
  legend_gradient?: string;
  /** Traced Somali jet core, on the low-level-jet overlays only. Null for
   * a period in which no jet was found. */
  jet_core?: JetCore | null;
}

export interface JetCore {
  lon: number;
  lat: number;
  level_hpa: number;
  speed_ms: number;
  crosses_equator: boolean;
}

export interface CirculationVariable {
  key: string;
  label: string;
  source: string;
  default_scope: "large" | "regional";
  /** Periods this variable actually has rendered overlays for. */
  periods: string[];
}

export interface EvidenceRow {
  source_system: string;
  evidence_type: string;
  evidence_group: string;
  period: string;
  period_label: string;
  domain: string;
  diagnostic: string;
  value: number | null;
  units: string | null;
  classification: string | null;
  raw_score: number | null;
  weight: number | null;
  weighted_score: number | null;
  support_direction: string | null;
  evidence_strength: string | null;
  confidence: string | null;
  interpretation: string | null;
  limitation: string | null;
}

export interface EvidenceSummaryRow {
  period: string;
  period_label: string;
  period_order: number;
  total_evidence_rows: number | null;
  dry_support_count: number;
  wet_or_rain_support_count: number;
  neutral_or_context_count: number;
  raw_score_sum: number | null;
  weighted_score_sum: number;
  nmme_weighted_score: number;
  cfsv2_weighted_score: number;
  overall_category: string;
  summary_message: string | null;
}

export interface SstProxyRow {
  period: string;
  nino1_2_anomaly: number | null;
  nino3_anomaly: number | null;
  nino34_anomaly: number;
  nino4_anomaly: number | null;
  iod_west_anomaly: number;
  iod_east_anomaly: number;
  dmi_proxy: number;
  units: string;
  nino34_classification: string;
  dmi_classification: string;
}

export interface TejRow {
  diagnostic: string;
  period: string;
  value: number;
  units: string;
  interpretation: string;
}

export interface DomainRow {
  diagnostic: string;
  period: string;
  domain: string;
  value: number;
  units: string;
  interpretation: string;
}

export interface Cfsv2Row {
  period: string;
  domain: string;
  diagnostic: string;
  value: number;
  units: string;
  classification: string;
  description: string;
}

export interface GalleryImage {
  key: string;
  url: string;
  caption: string;
  group: string;
}

export interface WeightRow {
  evidence_type: string;
  weight: number;
  rationale: string;
}

export interface DomainBox {
  name: string;
  box: [number, number, number, number];
}

// ---- Observed ocean indices (GET /api/oceanic/observed) ----

export type OceanIndexKey = "nino12" | "nino3" | "nino34" | "nino4" | "iod_west" | "iod_east" | "dmi";

export interface ObservedIndexInfo {
  key: OceanIndexKey;
  name: string;
  region: string;
  basin: "pacific" | "indian";
  source: string;
  latest: number | null;
  previous: number | null;
  latest_sst: number | null;
}

export interface EnsoState {
  phase: string;
  strength?: string | null;
  value?: number;
  metric?: string;
  period?: string;
  latest_monthly?: number;
  consecutive_seasons?: number;
  episode_criterion_met?: boolean;
  threshold?: number;
}

export interface IodState {
  phase: string;
  value?: number;
  metric?: string;
  period?: string;
  consecutive_months?: number;
  in_iod_season?: boolean;
  threshold?: number;
}

export interface ObservedProvisional {
  month: string;
  first_day: string;
  through: string;
  days: number;
  days_in_month: number;
  source: string;
  anom: Record<OceanIndexKey, number | null>;
}

export interface ObservedOceanIndices {
  schema_version: number;
  baseline: string;
  units: string;
  latest_month: string;
  generated_at: string;
  indices: ObservedIndexInfo[];
  monthly: { months: string[]; anom: Record<OceanIndexKey, (number | null)[]> };
  provisional: ObservedProvisional | null;
  state: { enso: EnsoState; iod: IodState };
  provenance: Record<string, string | number>;
  warnings?: string[];
}
