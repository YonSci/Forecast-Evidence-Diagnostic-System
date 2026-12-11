import type { BinScale } from "./sstRaster";

// ColorBrewer BrBG: brown = drier, teal = wetter (colorblind-safe diverging).
const BROWN = ["#8c510a", "#bf812d", "#dfc27d", "#f6e8c3"];
const TEAL = ["#c7eae5", "#80cdc1", "#35978f", "#01665e"];

/** Rainfall vs the 1991–2020 normal, %; within ±10 % left clear. */
export const RAIN_PCT_SCALE: BinScale = {
  edges: [-50, -30, -20, -10, 10, 20, 30, 50],
  colors: [...BROWN, "#f5f5f5", ...TEAL],
  clearBin: 4,
  signed: true,
};

// Share of years in a tercile, %. The climatological chance is 33 %, so
// anything under it is left clear and only higher-than-usual odds are colored.
const PROB_EDGES = [33, 45, 60, 75];
export const PROB_BELOW_SCALE: BinScale = { edges: PROB_EDGES, colors: ["#ffffff", ...[...BROWN].reverse()], clearBin: 0, signed: false };
export const PROB_ABOVE_SCALE: BinScale = { edges: PROB_EDGES, colors: ["#ffffff", ...TEAL], clearBin: 0, signed: false };

export const DRY_HEX = BROWN[1];
export const WET_HEX = TEAL[2];
