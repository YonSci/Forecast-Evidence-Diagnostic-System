// ENSO, IOD and rainfall alerts: GET /api/alerts?region=&kinds= and the same as
// an Atom feed at /api/alerts/feed.atom (backend/app/services/alerts.py).
import { API_BASE } from "./client";

export type AlertKind =
  | "enso_start"
  | "enso_strength"
  | "enso_end"
  | "noaa_alert"
  | "iod_start"
  | "iod_end"
  | "iod_outlook"
  | "outlook"
  | "season_dry"
  | "season_ended_dry"
  | "onset_late"
  | "dry_spell"
  | "data_late";

export interface AlertEntry {
  id: string;
  kind: AlertKind;
  category: string;
  /** ISO 8601, UTC: when it could first be known. */
  date: string;
  title: string;
  summary: string;
  /** A dashboard path (/dashboard/...) or a full URL (NOAA). */
  link: string;
  pcode: string | null;
  area: string | null;
  season?: string;
  year?: number;
  preliminary?: boolean;
  areas?: string[];
}

export interface AlertsFeed {
  title: string;
  region: string | null;
  name: string;
  updated: string | null;
  last_dekad: string | null;
  problems: string[];
  kinds: Record<AlertKind, string>;
  areas: { pcode: string; name: string }[];
  entries: AlertEntry[];
  site: string;
}

/** Filter groups on the page, and the kinds each stands for. */
/** `phrase`: how the group reads mid-sentence, if not its label in lower case. */
export const ALERT_GROUPS: { key: string; label: string; phrase?: string; kinds: AlertKind[] }[] = [
  { key: "all", label: "All", kinds: [] },
  { key: "enso", label: "ENSO", phrase: "ENSO", kinds: ["enso_start", "enso_strength", "enso_end", "noaa_alert"] },
  { key: "iod", label: "Indian Ocean", phrase: "Indian Ocean Dipole", kinds: ["iod_start", "iod_end", "iod_outlook"] },
  { key: "outlook", label: "New outlook", kinds: ["outlook"] },
  { key: "dry", label: "Driest third", kinds: ["season_dry", "season_ended_dry"] },
  { key: "onset", label: "Late onset", kinds: ["onset_late"] },
  { key: "spell", label: "Dry spells", kinds: ["dry_spell"] },
  { key: "data", label: "Late inputs", kinds: ["data_late"] },
];

/** The Atom feed's URL for a region (none: Ethiopia and every region) and kinds (none: all). */
export function feedUrl(region?: string, kinds?: AlertKind[]): string {
  const url = new URL("/api/alerts/feed.atom", API_BASE);
  if (region) url.searchParams.set("region", region);
  if (kinds && kinds.length) url.searchParams.set("kinds", kinds.join(","));
  return url.toString();
}
