import type { Assessment, ConfidenceRow, DecisionAction, DecisionRecord, Freshness, LevelKey } from "./decision";

export type SectorKey = "agriculture" | "livestock" | "water" | "health";
export type SectorStatus = "action" | "watch" | "opportunity" | "none";

export interface SectorWhere {
  pcode: string;
  name: string;
  small: boolean;
  status: SectorStatus;
  status_label: string;
  level: LevelKey;
  level_label: string;
  signals: string[];
  actions: string[];
  /** People, or km² of cropland, where it is dry now; null without exposure data. */
  value: number | null;
  pct: number | null;
}

export interface SectorAdvisory {
  key: SectorKey;
  title: string;
  audience: string;
  supports: string;
  status: SectorStatus;
  status_label: string;
  headline: string;
  meaning: {
    key: string; label: string; value: string; kind: "dry" | "wet"; group: string; source_label: string; text: string;
    /** Ethiopia: the regions where the signal is met, highest priority first. */
    regions: string[];
    /** Met in some regions but not over Ethiopia as a whole. */
    regional: boolean;
  }[];
  unit: "people" | "cropland";
  unit_label: string;
  exposure: {
    rows: { key: string; label: string; kind: "dry" | "wet"; value: number; pct: number | null }[];
    total: number | null | undefined;
    source: string | null;
    year: number | null | undefined;
    note: string | null | undefined;
    available: boolean;
  };
  where: SectorWhere[];
  consequences: { key: string; title: string; text: string; window: string }[];
  actions: DecisionAction[];
  opportunities: { title: string; met: boolean; because: string[]; condition: string }[];
  watch: string[];
  caveats: string[];
  missing: string[];
  confidence: ConfidenceRow[];
}

export interface Advisories {
  pcode: string;
  name: string;
  small: boolean;
  assessment: Assessment;
  level: DecisionRecord["level"];
  validity: DecisionRecord["policy"]["validity"];
  outlook_message: string | null;
  sectors: SectorAdvisory[];
  regions: { pcode: string; name: string }[];
  resolution_note: string;
  sources: string[];
  freshness: Freshness;
}
