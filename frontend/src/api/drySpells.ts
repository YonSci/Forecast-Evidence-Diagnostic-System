// Dry spells: GET /api/rainfall/dry-spells and /dry-spells/series
// (backend/app/services/rainfall/dry_spells.py).
import type { RainSeason } from "./rainfall";

type Grid = (number | null)[][];
type Enso = "El Niño" | "Neutral" | "La Niña";

export interface SpellMeta {
  season: RainSeason;
  season_label: string;
  year: number;
  years: number[];
  dekads: string[];
  reached: number;
  n_dekads: number;
  through: string;
  through_dekad: string;
  prelim_from: number | null;
  last_dekad: string;
  last_final_dekad: string;
  rule: string;
  dry_fraction: number;
  wet_normal_mm: number;
  spell_dekads: number;
  base: string;
  source: string;
  enso: string | null;
}

export interface SpellAreaStats {
  started_pct: number | null;
  spell_pct: number | null;
  spell_now_pct: number | null;
  dry_now_pct: number | null;
  normal_spell_pct: number | null;
  spell_pct_by_enso: Record<Enso, number | null>;
  rank_widest: number | null;
  of: number;
  onset_area_pct: number | null;
  complete: boolean;
}

export interface SpellArea {
  pcode: string;
  name: string;
  small?: boolean;
  minor: boolean;
  stats: SpellAreaStats | null;
}

export interface SpellOverview extends SpellMeta {
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  /** −1 rains not started, 0 none, 1, 2, 3 (3 or more) dekads; null: not monitored. */
  longest: Grid;
  now: Grid;
  /** % of 1991–2020 seasons with a run at least as long by this point. */
  rarity: Grid;
  last_counts: boolean;
  ethiopia: SpellArea;
  regions: SpellArea[];
}

export interface SpellPointSeries extends SpellMeta {
  place: { kind: "point"; lat: number; lon: number; in_ethiopia: boolean; name: string; monitored: boolean; continuing: boolean };
  rain: (number | null)[];
  normal_rain: (number | null)[];
  counts: boolean[];
  dry: number[];
  run: number[];
  onset_pos: number | null;
  started: boolean;
  longest: number;
  now: number;
  rarity_pct: number | null;
  normal_longest: number | null;
  history: { year: number; longest: number; started: boolean; done: boolean; enso: string | null }[];
  by_enso: { enso: Enso; n: number; with: number }[];
}

export interface SpellAreaSeries extends SpellMeta {
  place: { kind: "ethiopia" | "region"; pcode: string; name: string };
  stats: SpellAreaStats | null;
  now: (number | null)[];
  now_normal: (number | null)[];
  now_el_nino: (number | null)[];
  now_la_nina: (number | null)[];
  spell: (number | null)[];
  spell_normal: (number | null)[];
  history: { year: number; pct: number | null; done: boolean; enso: string | null }[];
}

export type SpellSeries = SpellPointSeries | SpellAreaSeries;

export function isSpellPoint(s: SpellSeries): s is SpellPointSeries {
  return s.place.kind === "point";
}

/** "2 dekads" / "3 or more dekads". */
export function runText(n: number): string {
  if (n <= 0) return "none";
  return n >= 3 ? `${n} dekads` : `${n} dekad${n === 1 ? "" : "s"}`;
}
