import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RAIN_SEASONS } from "../api/rainfall";
import type { RainSeason } from "../api/rainfall";

export interface SeasonPick {
  season: RainSeason | null;
  year: number | null;
  region?: string;
}

/**
 * The season, year and region a link asked for (?season=kiremt&year=2026&region=ETH.002,
 * as the alerts feed's entries give them), read once when the page opens;
 * anything missing or malformed falls back to the page's own default.
 */
export function useSeasonParams(): SeasonPick {
  const [params] = useSearchParams();
  const [pick] = useState<SeasonPick>(() => {
    const s = params.get("season");
    const y = Number(params.get("year"));
    const r = params.get("region");
    return {
      season: RAIN_SEASONS.some((x) => x.key === s) ? (s as RainSeason) : null,
      year: Number.isInteger(y) && y >= 1960 && y <= 2200 ? y : null,
      region: r && /^ETH\.\d{3}$/.test(r) ? r : undefined,
    };
  });
  return pick;
}
