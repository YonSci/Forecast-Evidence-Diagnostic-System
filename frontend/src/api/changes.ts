// What changed since the last update: GET /api/changes?limit=
// (backend/app/services/changes.py). The latest dekad against the one
// before it; drought month against month; ENSO news.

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
  topic: "rain" | "onset" | "dry_spell" | "drought" | "enso" | "noaa";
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
    | "oni" | "noaa";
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
  ethiopia: ChangeArea;
  regions: (ChangeArea & { pcode: string; name: string })[];
  items: ChangeItem[];
  /** Items past the limit. */
  more: number;
  problems: string[];
  rules: { onset_step: number; spell_step: number; drought_step: number; spell_share_pct: number; min_dekads: number };
}
