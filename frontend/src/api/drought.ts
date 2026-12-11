// Drought monitor (SPI): GET /api/rainfall/spi, /spi/series, /spi/point
// (backend/app/services/rainfall/drought.py).
import type { Grid } from "./rainfall";

export const SPI_SCALES = [1, 3, 4, 6, 12] as const;
export type SpiScale = (typeof SPI_SCALES)[number];
export type MonthPhase = "El Niño" | "La Niña" | "Neutral" | null;

/** Share of the assessed part of Ethiopia (%) in each class; mean SPI; assessed share of the country (%). */
export interface SpiStats {
  d1: number; d15: number; d2: number;
  w1: number; w15: number; w2: number;
  mean: number;
  assessed: number;
}

export interface SpiMap {
  scale: SpiScale;
  month: string;
  first_month: string;
  last_month: string;
  live_from: string | null;
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  values: Grid;
  ethiopia: SpiStats | null;
  drought_rank: { rank: number; of: number } | null;
  enso: MonthPhase;
  base: string;
  min_mm_per_month: number;
  source: string;
}

export interface SpiEvent extends SpiStats {
  month: string;
  widespread_from: string | null;
  widespread_to: string | null;
  widespread_months: number;
  enso: MonthPhase;
}

export interface SpiSeries {
  scale: SpiScale;
  months: string[];
  d1: (number | null)[]; d15: (number | null)[]; d2: (number | null)[];
  w1: (number | null)[]; w15: (number | null)[]; w2: (number | null)[];
  mean: (number | null)[];
  assessed: (number | null)[];
  enso: MonthPhase[];
  events: SpiEvent[];
  widespread_pct: number;
  min_assessed_pct: number;
  last_month: string;
  source: string;
}

export interface SpiPoint {
  scale: SpiScale;
  lat: number;
  lon: number;
  in_ethiopia: boolean;
  months: string[];
  spi: (number | null)[];
  mean_monthly_mm: (number | null)[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** The months an SPI-k value for `ym` covers, e.g. "Aug–Oct 2026". */
export function windowLabel(ym: string, k: number): string {
  const start = addMonths(ym, -(k - 1));
  const [y1, m1] = start.split("-").map(Number);
  const [y2, m2] = ym.split("-").map(Number);
  if (k === 1) return `${MONTHS[m2 - 1]} ${y2}`;
  return y1 === y2 ? `${MONTHS[m1 - 1]}–${MONTHS[m2 - 1]} ${y2}` : `${MONTHS[m1 - 1]} ${y1}–${MONTHS[m2 - 1]} ${y2}`;
}
