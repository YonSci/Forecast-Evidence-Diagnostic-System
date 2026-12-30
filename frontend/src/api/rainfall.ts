// Observed Ethiopian seasonal rainfall by ENSO / IOD phase (CHIRPS):
// GET /api/rainfall/* (backend/app/routers/rainfall.py).
import type { EnsoPhase, EnsoStrength } from "./drivers";

export type RainSeason = "belg" | "kiremt" | "ond";
export type IodPhase = "Positive" | "Neutral" | "Negative";
export type Grid = (number | null)[][];

export interface RainComposite {
  season: RainSeason;
  season_label: string;
  years: number[];
  n: number;
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  /** Mean of the chosen years vs the 1991–2020 normal, %. Null in the dry season (normal < 50 mm) and at sea. */
  anom_pct: Grid;
  /** Share of the chosen years below / near / above normal (1991–2020 terciles), %. */
  p_below: Grid;
  p_near: Grid;
  p_above: Grid;
  ethiopia: {
    anom_pct: number;
    below: number;
    near: number;
    above: number;
    area_mostly_below_pct: number;
    area_mostly_above_pct: number;
  };
  base: string;
  min_clim_mm: number;
  last_month: string | null;
  source: string;
  filter: { enso?: string; min_strength?: string; iod?: string; years?: number[] };
}

export interface RainHistoryRow {
  year: number;
  total: number;
  anom_pct: number;
  /** -1 below, 0 near, 1 above normal (1991–2020 terciles). */
  tercile: -1 | 0 | 1 | null;
  enso: EnsoPhase | null;
  strength: EnsoStrength | null;
  enso_value: number | null;
  iod: IodPhase | null;
  dmi: number | null;
}

export interface RainHistory {
  season: RainSeason;
  season_label: string;
  where: { kind: "ethiopia" | "point"; label: string; lat?: number; lon?: number };
  normal_mm: number;
  /** Tercile boundaries as % of normal. */
  below_pct: number;
  above_pct: number;
  base: string;
  rows: RainHistoryRow[];
  source: string;
}

export interface RainAnalogs {
  window: number;
  end: string;
  months: number[];
  current: { year: number; oni: number[] };
  upcoming: { season: RainSeason; season_label: string; year: number }[];
  analogs: {
    year: number;
    rmse: number;
    oni: number[];
    next: {
      season: RainSeason;
      year: number;
      enso: EnsoPhase | null;
      strength: EnsoStrength | null;
      iod: IodPhase | null;
      eth_anom_pct: number | null;
      eth_tercile: -1 | 0 | 1 | null;
    }[];
  }[];
  method: string;
  source: string;
}

export const RAIN_SEASONS: { key: RainSeason; label: string; short: string }[] = [
  { key: "belg", label: "Belg (FMAM)", short: "Belg" },
  { key: "kiremt", label: "Kiremt (JJAS)", short: "Kiremt" },
  { key: "ond", label: "Bega (OND)", short: "Bega" },
];

// --- ENSO-based rainfall outlook: GET /api/rainfall/outlook (backend/app/services/rainfall/outlook.py)
export type OutlookPhaseKey = "el_nino" | "neutral" | "la_nina";
/** Phases of GET /api/rainfall/outlook?driver=iod. */
export type IodPhaseKey = "positive" | "neutral" | "negative";
export type OutlookDriver = "enso" | "iod";
export interface OutlookConditional {
  n: number;
  years: number[];
  p_below: Grid;
  p_near: Grid;
  p_above: Grid;
  /** Chance for Ethiopia's national (area-mean) rainfall: how often it fell in each category in past seasons of this phase. */
  ethiopia: { below: number; near: number; above: number };
  /** Expected share (%) of the rainy area in each local category: the area-weighted mean of the cell chances. */
  area_share: { below: number; near: number; above: number };
}
export interface RainOutlook<K extends string = OutlookPhaseKey> {
  season: RainSeason;
  driver?: OutlookDriver;
  season_label: string;
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  conditional: Record<K, OutlookConditional>;
  skill: {
    rpss: Grid;
    /** % of El Niño / La Niña seasons in which the favoured category came (blank under 8 such seasons). */
    hit_pct: Grid;
    /** hit_pct: share of El Niño / La Niña seasons (hit_n of them) in which the favoured category came. */
    ethiopia: { rpss: number; hit_pct: number | null; hit_n: number; n: number } | null;
    area_positive_pct: number;
    years: number;
  };
  prior_years: number;
  base: string;
  last_month: string | null;
  method: string;
  source: string;
  nmme: ({
    year: number;
    run: string;
    covered: string;
    partial: boolean;
    /** ENSO driver: the NMME-mean Niño 3.4; IOD driver: the DMI. */
    nino34?: number | null;
    dmi?: number | null;
  } & Record<K, number>) | null;
}

/** GET /api/rainfall/outlook/drivers: which ocean to use for each season. */
export type DriverMethod = OutlookDriver | "pairs" | "blend";
export interface DriverComparison {
  season: RainSeason;
  season_label: string;
  years: number;
  first_year: number;
  last_year: number;
  /** Leave-one-out RPSS over the map (area-weighted) and of the Ethiopia average; % of the rainy area beating climatology. */
  methods: { key: DriverMethod; rpss_map: number; rpss_ethiopia: number; area_positive_pct: number }[];
  /** The better single ocean, or null if neither beat climatology. */
  best: OutlookDriver | null;
  best_combination: "pairs" | "blend";
  combined_helps: boolean;
  /** Past seasons per "ensoPhase|iodPhase" pair. */
  pair_seasons: Record<string, number>;
  margin: number;
  method: string;
}
export interface OutlookDrivers {
  seasons: DriverComparison[];
}

/** GET /api/rainfall/outlook?summary=1: Ethiopia averages and skill, no grids. */
export interface RainOutlookSummary {
  season: RainSeason;
  season_label: string;
  /** The driver used; with driver=auto, the one with the better record for the season. */
  driver?: OutlookDriver;
  driver_auto?: boolean;
  /** Keyed by the driver's phases (el_nino / neutral / la_nina, or positive / neutral / negative). */
  conditional: Record<string, Pick<OutlookConditional, "n" | "years" | "ethiopia">>;
  skill: Pick<RainOutlook["skill"], "ethiopia" | "area_positive_pct" | "years">;
  nmme: RainOutlook<string>["nmme"];
}
