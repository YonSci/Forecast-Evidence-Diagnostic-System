// Regional summaries: GET /api/rainfall/regions?season=, /api/rainfall/regions/{pcode}
// (backend/app/services/rainfall/regions.py).
import type { MonthPhase } from "./drought";
import type { IodPhaseKey, OutlookDriver, OutlookPhaseKey, RainOutlook, RainSeason } from "./rainfall";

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
      /** The category the live outlook favours (−1 below, 0 near, 1 above; its top chance rounding to 40 % or more),
       * null if none; favoured_tie: the top two tie, so there is no single call. */
      favoured: -1 | 0 | 1 | null;
      favoured_tie: boolean;
      /** How often this region's past favoured calls came (leave-one-out track record, basis in calls_basis):
       * all of them, and those of the category favoured now. */
      calls: { all: CallRecord; now: CallRecord | null } | null;
    };
    /** Which ocean here: the region's own leave-one-out RPSS for ENSO alone and the IOD alone (seasons with both
     * phases known), and which leads ("close": within 0.02; "neither": both under 0.05). Shown, not used. */
    oceans: {
      enso: number;
      iod: number;
      n: number;
      leader: "enso" | "iod" | "close" | "neither";
      first_half: OutlookDriver;
      second_half: OutlookDriver;
    } | null;
    /** The record by IOD phase (season-mean DMI ±0.4 °C, 1982 on), like anom_pct / by_phase for ENSO. */
    iod: { anom_pct: Record<IodPhaseKey, number | null>; by_phase: Record<IodPhaseKey, RegionPhaseStats> };
  };
}

/** Past favoured calls: hits of calls, with a Wilson 90 % range; verdict against chance (a third):
 * "more" / "less" when the whole range is above / below it, "few" under calls_basis.min_calls. */
export interface CallRecord {
  calls: number;
  hits: number;
  pct: number | null;
  lo90: number | null;
  hi90: number | null;
  verdict: "few" | "less" | "more" | "chance";
}

export interface RegionsSummary {
  season: RainSeason;
  season_label: string;
  drought_month: string;
  nmme: RainOutlook["nmme"];
  /** The ocean the outlook follows for this season, and NMME's odds of its phases. */
  driver: OutlookDriver;
  driver_nmme: RainOutlook<string>["nmme"];
  /** Regions whose preferred ocean in the first half of the record also did better in the second half. */
  ocean_stability: { agree: number; n: number };
  /** Which past record the calls come from: the ENSO outlook with the odds a month before (1981 on) or the IOD
   * outlook knowing the phase (1982 on); null if the track record is unavailable. */
  calls_basis: { version: "beforehand" | "iod_knowing"; first_year: number | null; min_calls: number } | null;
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
  years: {
    year: number; mm: number | null; anom_pct: number | null; category: -1 | 0 | 1 | null; enso: MonthPhase; strength: string | null;
    /** IOD phase from the season-mean DMI (°C); null before 1982 or with a month missing. */
    iod: "Positive" | "Neutral" | "Negative" | null; dmi: number | null;
  }[];
  spi3: { months: string[]; values: (number | null)[] };
}
