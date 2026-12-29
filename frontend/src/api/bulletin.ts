// Regional bulletin: GET /api/rainfall/bulletin?region=
// (backend/app/services/rainfall/bulletin.py).
import type { OnsetAreaStats } from "./onset";
import type { OutlookDriver, RainSeason } from "./rainfall";
import type { EndOutlook, ProgressOutcomes, ProgressStats } from "./seasonProgress";

export interface BulletinOutlook {
  season: RainSeason;
  season_label: string;
  year: number;
  run: string;
  partial: boolean;
  covered: string;
  /** The ocean this season's odds follow: the one with the better record (GET /api/rainfall/outlook/drivers). */
  driver: OutlookDriver;
  /** NMME's odds of each phase of that driver (%): el_nino / neutral / la_nina, or positive / neutral / negative. */
  phase_probs: Record<string, number>;
  probs: { below: number; near: number; above: number };
  favoured: "below" | "near" | "above" | null;
  favoured_pct: number;
  /** The categories tied at the top (then favoured is null), or null. */
  favoured_tie: ("below" | "near" | "above")[] | null;
  skill: { rpss: number; hit_pct?: number | null; hit_n?: number; n: number } | null;
  minor: boolean;
}

export interface Bulletin {
  pcode: string;
  name: string;
  headline: string;
  messages: string[];
  season: {
    season: RainSeason;
    season_label: string;
    year: number;
    first_dekad: string;
    through: string;
    reached: number;
    n_dekads: number;
    prelim_from: number | null;
    last_final_dekad: string;
    last_dekad: string;
    enso: string | null;
    name: string;
    rainy_share_pct: number | null;
    minor: boolean;
    stats: ProgressStats | null;
    outcomes: ProgressOutcomes | null;
    end: EndOutlook | null;
  };
  onset: (OnsetAreaStats & { rule: string }) | null;
  drought: { month: string; spi3: number | null; spi12: number | null; pct_in_drought: number | null; pct_in_drought_12: number | null };
  enso: {
    phase: string | null;
    strength: string | null;
    oni: { season: string; value: number } | null;
    alert: { status?: string; synopsis?: string; issued?: string } | null;
  } | null;
  outlook: BulletinOutlook[];
  regions: { pcode: string; name: string }[];
  sources: string[];
}
