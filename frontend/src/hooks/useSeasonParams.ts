import { RAIN_SEASONS } from "../api/rainfall";
import type { RainSeason } from "../api/rainfall";
import { intOrNull, oneOf, oneOfOrNull } from "./useUrlState";

/**
 * The season and year choices of the rainfall tabs, kept in the address as
 * ?season=kiremt&year=2026 (the names the alerts feed and decision record
 * use in their links).
 */
const SEASON_KEYS: RainSeason[] = RAIN_SEASONS.map((s) => s.key);

/** A season, or null (absent) for the current one. */
export const SEASON_OR_NULL = oneOfOrNull(SEASON_KEYS);
/** A season, Kiremt when absent. */
export const SEASON_KIREMT = oneOf(SEASON_KEYS, "kiremt");
/** A year, or null (absent) for the latest. */
export const YEAR_OR_NULL = intOrNull(1960, 2200);
