// Regional summaries: GET /api/rainfall/regions?season=, /api/rainfall/regions/{pcode}
// (backend/app/services/rainfall/regions.py).
import type { MonthPhase } from "./drought";
import type { OutlookDriver, OutlookPhaseKey, RainOutlook, RainSeason } from "./rainfall";

export interface RegionPhaseStats {
  n: number;
  below: number; near: number; above: number;
  p_below: number; p_near: number; p_above: number;
}

export interface RegionRow {
  pcode: string;
  name: string;
  area_km2: number;
  cell_equivalents: number;
  small: boolean;
  drought: { month: string; spi3: number | null; spi12: number | null; pct_in_drought: number | null; assessed_pct: number | null };
  season: {
    normal_mm: number | null;
    rainy_share_pct: number | null;
    minor: boolean;
    anom_pct: Record<OutlookPhaseKey, number | null>;
    by_phase: Record<OutlookPhaseKey, RegionPhaseStats>;
    /** RPSS over all n seasons; hit_pct over the hit_n El Niño / La Niña seasons. */
    skill: { rpss: number; hit_pct: number | null; hit_n: number; n: number } | null;
    outlook: { below: number; near: number; above: number } | null;
    latest: { year: number; anom_pct: number | null; category: -1 | 0 | 1 | null; enso: MonthPhase } | null;
    /** The outlook from the ocean with the better record for the season (same as outlook / skill for ENSO). */
    driven: {
      driver: OutlookDriver;
      outlook: { below: number; near: number; above: number } | null;
      skill: { rpss: number; hit_pct: number | null; hit_n: number; n: number } | null;
      by_phase: Record<string, RegionPhaseStats>;
    };
  };
}

export interface RegionsSummary {
  season: RainSeason;
  season_label: string;
  drought_month: string;
  nmme: RainOutlook["nmme"];
  /** The ocean the outlook follows for this season, and NMME's odds of its phases. */
  driver: OutlookDriver;
  driver_nmme: RainOutlook<string>["nmme"];
  regions: RegionRow[];
  excluded: { name: string; area_km2: number }[];
  base: string;
  boundaries: string;
  boundaries_url: string | null;
  source: string;
}

export interface RegionDetail {
  pcode: string;
  name: string;
  area_km2: number;
  cell_equivalents: number;
  season: RainSeason;
  season_label: string;
  normal_mm: number | null;
  years: { year: number; mm: number | null; anom_pct: number | null; category: -1 | 0 | 1 | null; enso: MonthPhase; strength: string | null }[];
  spi3: { months: string[]; values: (number | null)[] };
}
