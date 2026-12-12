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

// Tercile outlook, "most likely category": the map value is −p where below
// normal is most likely, +p where above is, 0 where near normal is; cells
// where no category reaches 40 % are left out ("equal chances").
export const OUTLOOK_NEAR_HEX = "#b9bec6";
export const OUTLOOK_SCALE: BinScale = {
  edges: [-70, -60, -50, -1, 1, 50, 60, 70],
  colors: [...BROWN, OUTLOOK_NEAR_HEX, ...TEAL],
  signed: true,
};
/** Probability bins of OUTLOOK_SCALE, for its legend. */
export const OUTLOOK_BINS = ["40–50", "50–60", "60–70", "≥70"];

// Ranked probability skill score vs climatology, in % (RPSS x 100). Zero or
// below (no better than always saying 1/3 each) is gray; one purple hue for
// positive skill.
export const SKILL_SCALE: BinScale = {
  edges: [0, 5, 10, 20, 30],
  colors: ["#d9d9d9", "#efedf5", "#bcbddc", "#9e9ac8", "#756bb1", "#54278f"],
  signed: false,
};

// Standardized Precipitation Index, WMO classes. Near normal is drawn (an
// off-white) so it stays distinct from blank dry-season cells.
export const SPI_NEAR_HEX = "#fbfaf5";
export const SPI_SCALE: BinScale = {
  edges: [-2, -1.5, -1, 1, 1.5, 2],
  colors: [BROWN[0], BROWN[1], BROWN[2], SPI_NEAR_HEX, TEAL[1], TEAL[2], TEAL[3]],
  signed: true,
};
export const SPI_CLASSES: { name: string; range: string; color: string }[] = [
  { name: "Extremely dry", range: "≤ −2", color: BROWN[0] },
  { name: "Severely dry", range: "−2 to −1.5", color: BROWN[1] },
  { name: "Moderately dry", range: "−1.5 to −1", color: BROWN[2] },
  { name: "Near normal", range: "−1 to +1", color: SPI_NEAR_HEX },
  { name: "Moderately wet", range: "+1 to +1.5", color: TEAL[1] },
  { name: "Very wet", range: "+1.5 to +2", color: TEAL[2] },
  { name: "Extremely wet", range: "≥ +2", color: TEAL[3] },
];

// Season onset status (the ONSET_STATUSES order). Brown-teal like the
// rainfall scales: teal = early, browns = late (darker = worse), grays for
// on time; the not-yet states are pale, and cells whose rains are usually
// already under way at the season's start a separate purple. Validated for
// adjacent-pair separation under color-vision deficiency, light and dark.
export const ONSET_HEX = {
  early: TEAL[3],
  normal: "#9aa1ab",
  late: BROWN[2],
  late_waiting: BROWN[1],
  failed: BROWN[0],
  pending: TEAL[1],
  waiting: "#ece9e1",
  continuing: "#8e86c2",
} as const;


// Dry spells. Map codes: −1 rains not started, 0 no dry dekad, 1, 2, 3 (3 or
// more) dry dekads in a row. Teal for none, then browns darkening with the
// run's length; not started a pale neutral. Adjacent pairs validated for
// color-vision deficiency, light and dark.
export const SPELL_HEX = {
  not_started: "#ece9e1",
  none: TEAL[2],
  one: BROWN[2],
  two: BROWN[1],
  three: BROWN[0],
} as const;
export const SPELL_SCALE: BinScale = {
  edges: [-0.5, 0.5, 1.5, 2.5],
  colors: [SPELL_HEX.not_started, SPELL_HEX.none, SPELL_HEX.one, SPELL_HEX.two, SPELL_HEX.three],
  signed: true,
};
// How unusual the longest run is: % of 1991–2020 seasons with one as long by
// the same point. Codes −2 not started, −1 no dry dekad; then the %: under
// 10 rare (darkest), 10–33 unusual, 33 or more common.
export const RARITY_SCALE: BinScale = {
  edges: [-1.5, -0.5, 10, 33],
  colors: [SPELL_HEX.not_started, SPELL_HEX.none, BROWN[0], BROWN[1], BROWN[2]],
  signed: true,
};

/** Decision concern level, one hue light to dark (BrBG browns); always shown with its label. */
export const LEVEL_HEX: Record<"none" | "watch" | "elevated" | "high", string> = {
  none: "var(--level-none)", // #f6f1e4 light, a muted dark step in dark mode (global.css)
  watch: BROWN[2],
  elevated: BROWN[1],
  high: BROWN[0],
};
