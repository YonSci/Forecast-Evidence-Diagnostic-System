// What changed since the last update: GET /api/changes?limit=
// (backend/app/services/changes.py). The latest dekad against the one
// before it; drought month against month; ENSO and IOD news.

export interface NowBefore {
  now: number | null;
  before: number | null;
}

export interface ChangeArea {
  rain: { pct_of_normal: NowBefore; category: { now: number | null; before: number | null } } | null;
  onset_started_pct: NowBefore | null;
  dry_spell_pct: NowBefore | null;
  drought_pct: NowBefore | null;
}

export type ChangeDirection = "worse" | "better" | "news";

export interface ChangeItem {
  topic: "rain" | "onset" | "dry_spell" | "drought" | "enso" | "noaa" | "iod";
  direction: ChangeDirection;
  size: number;
  title: string;
  text: string;
  /** A dashboard path (/dashboard/...) or a full URL (NOAA). */
  link: string;
  pcode: string | null;
  area: string | null;
  /** What is compared: "1–10 Dec vs 21–30 Nov", "Nov vs Oct" or "New". */
  period: string;
  now?: number;
  before?: number;
  /** What moved, for wording it in another language. */
  kind:
    | "rain_tercile" | "onset_half" | "onset_step"
    | "spell_up" | "spell_down" | "spell_more" | "spell_less"
    | "drought_enter" | "drought_leave" | "drought_more" | "drought_less"
    | "oni" | "noaa"
    | "dmi" | "iod_start" | "iod_end" | "iod_odds";
  cat_now?: number;
  cat_before?: number;
  /** The dekad reached ("1–10 Dec 2026"), for rain and dry spells. */
  through?: string;
  month?: string;
  previous_month?: string;
  season?: string;
  previous_season?: string;
  stage_label?: string | null;
  status?: string;
  issued?: string;
  /** IOD items: "positive" / "negative" (the phase or the chance that moved). */
  phase?: string;
  /** iod_odds: "Bega 2027". */
  season_name?: string;
  run?: string;
  previous_run?: string;
  dmi?: number;
  dmi_before?: number;
  peak?: number;
  peak_month?: string;
  event?: ChangesIod["event"];
}

export interface ChangesEnso {
  stage: string | null;
  stage_label: string | null;
  phase: string | null;
  strength: string | null;
  oni: { season: string; value: number } | null;
  oni_before: { season: string; value: number } | null;
  oni_new: boolean;
  noaa_status: string | null;
  noaa_issued: string | null;
  noaa_new: boolean;
}

export interface ChangesIod {
  dmi: { month: string; value: number };
  dmi_before: { month: string; value: number } | null;
  dmi_new: boolean;
  phase: "positive" | "neutral" | "negative";
  event: { phase: "positive" | "negative"; start: string; months: number; peak: number; peak_month: string } | null;
  threshold: number;
}

export interface Changes {
  season: string;
  season_label: string;
  year: number;
  /** False in January, when the Bega has ended and the Belg not begun. */
  in_season: boolean;
  dekad: string;
  dekad_label: string;
  previous_dekad: string;
  previous_label: string;
  preliminary: boolean;
  season_dekads: number | null;
  drought: { month: string; previous_month: string; month_label: string; previous_label: string } | Record<string, never>;
  enso: ChangesEnso | null;
  iod: ChangesIod | null;
  ethiopia: ChangeArea;
  regions: (ChangeArea & { pcode: string; name: string })[];
  items: ChangeItem[];
  /** Items past the limit. */
  more: number;
  problems: string[];
  rules: { onset_step: number; spell_step: number; drought_step: number; spell_share_pct: number; min_dekads: number; iod_odds_step: number };
}
