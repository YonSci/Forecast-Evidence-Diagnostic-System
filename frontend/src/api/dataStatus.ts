// GET /api/data-status: how current each live data source is.

export type SourceStatus = "ok" | "late" | "error" | "waiting" | "off";

export interface DataSource {
  key: "rain_dekads" | "rain_months" | "ocean_indices" | "enso_events" | "enso_diagnostics" | "nmme" | "frozen_outlooks";
  name: string;
  provider: string;
  /** Dashboard tabs that use this source. */
  feeds: string[];
  latest: string | null;
  latest_detail: string | null;
  /** Only the copy committed with the app (no newer download yet). */
  from_seed: boolean;
  last_check: string | null;
  next_check: string | null;
  expected_what: string | null;
  expected: string | null;
  expected_label: string | null;
  overdue: boolean;
  status: SourceStatus;
  /** The status in plain words. */
  text: string;
  /** The error as reported by the download, when status is "error". */
  error: string | null;
  /** frozen_outlooks only: the next outlook to be saved, e.g. "Belg 2027, from 1 Jan 2027". */
  next_label?: string | null;
}

export interface DataStatus {
  generated_at: string;
  auto_update: boolean;
  sources: DataSource[];
  record: {
    built_at: string | null;
    built_for: string | null;
    build_seconds: number | null;
    updating: boolean;
    failed: boolean;
  };
  worst: SourceStatus;
  /** The scheduler's NOAA / NMME check is running at this moment. */
  checking_now?: boolean;
  /** The CHIRPS check (a thread of its own) is running at this moment. */
  rain_checking_now?: boolean;
  /** Keys of the sources whose status is error or late. */
  problems: DataSource["key"][];
}
