// ENSO outlook (NMME) and diagnostics: GET /api/drivers/enso-outlook and
// /api/drivers/enso-diagnostics (backend/app/services/ocean/nmme_outlook.py,
// enso_diagnostics.py).

export interface CategoryProbs {
  la_nina: number;
  neutral: number;
  el_nino: number;
  strong_el_nino: number;
  strong_la_nina: number;
}

/** Percent chance of a negative / neutral / positive Indian Ocean Dipole. */
export interface IodProbs {
  negative: number;
  neutral: number;
  positive: number;
}

export interface OutlookSeason {
  season: string; // "DJF"
  centre: string; // "2027-01"
  label: string; // "DJF 2026–27"
  lead: number;
  nino34: number | null;
  dmi: number | null;
  model_min: number | null;
  model_max: number | null;
  sd: number;
  probs: CategoryProbs;
  /** From the NMME-mean DMI and its typical error at this lead (`iod_sd`). */
  iod_probs?: IodProbs;
  iod_sd?: number;
}

export interface OutlookEthiopiaSeason {
  season: "belg" | "kiremt" | "ond";
  label: string;
  months_label: string;
  year: number;
  covered: string;
  partial: boolean;
  nino34: number | null;
  dmi: number | null;
  lead: number;
  sd: number;
  probs: CategoryProbs;
  /** From the NMME-mean DMI and its typical error at this lead (`iod_sd`). */
  iod_probs?: IodProbs;
  iod_sd?: number;
}

export interface OutlookModel {
  key: string;
  label: string;
  nino34: (number | null)[];
  dmi: (number | null)[];
}

export interface EnsoOutlook {
  run: string;
  targets: string[];
  mean: OutlookModel & { note: string };
  models: OutlookModel[];
  seasons: OutlookSeason[];
  ethiopia_seasons: OutlookEthiopiaSeason[];
  threshold: number;
  base: string;
  method: string;
  /** ±°C on the DMI for a positive / negative IOD, and how its odds are made. */
  iod_threshold?: number;
  iod_method?: string;
  /** True for runs started February–May, whose IOD forecasts are the least accurate. */
  iod_spring_run?: boolean;
  source: string;
  source_url: string;
  generated_at?: string;
  from_seed?: boolean;
  observed?: { months: string[]; nino34: (number | null)[]; dmi: (number | null)[]; source: string };
}

export interface AtmosIndex {
  key: "soi" | "olr" | "u850";
  label: string;
  short: string;
  where: string;
  el_nino_sign: number;
  el_nino_means: string;
  latest: number | null;
  latest_month: string | null;
  values: (number | null)[];
}

export interface Coupling {
  phase: string | null;
  agree: number;
  of: number;
  verdict: "strong" | "coupled" | "weak" | "none" | "neutral";
  text: string;
  items: { key: AtmosIndex["key"]; value_3m: number | null; el_nino_like: number | null; through: string }[];
}

export interface Hovmoller {
  months: string[];
  lons: number[];
  anom: (number | null)[][];
  lat_band: string;
  base: string;
  source: string;
  generated_at?: string;
}

export interface EnsoDiagnostics {
  months: string[];
  atmosphere: AtmosIndex[];
  coupling: Coupling;
  roni: {
    centres: string[];
    seasons: string[];
    roni: (number | null)[];
    oni: (number | null)[] | null;
    latest: number | null;
    latest_oni: number | null;
    latest_season: string;
  } | null;
  heat_content: {
    regions: string[];
    default: string;
    values: Record<string, (number | null)[]>;
    latest: number | null;
    latest_month: string | null;
    change_3m: number | null;
    peak_month: string | null;
    peak: number | null;
    base: string;
  } | null;
  hovmoller: Hovmoller | null;
  sources: Record<string, string>;
  generated_at?: string;
  from_seed?: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11" -> "Nov 2026" */
export function monthLabel(ym: string, short = false): string {
  const [y, m] = ym.split("-").map(Number);
  return short ? `${MONTHS[m - 1]} ’${String(y).slice(-2)}` : `${MONTHS[m - 1]} ${y}`;
}
