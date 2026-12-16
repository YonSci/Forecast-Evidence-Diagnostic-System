import { API_BASE } from "./client";

/** GET /api/downloads: the CSV files the API offers. */
export interface DownloadDataset {
  name: string;
  title: string;
  description: string;
  /** The dashboard page the table comes from. */
  page: string;
  /** Query parameters, each with what it takes. */
  params: Record<string, string>;
  /** e.g. /api/downloads/spi.csv */
  path: string;
}

export interface DownloadsCatalogue {
  datasets: DownloadDataset[];
  format: string;
}

export type DownloadParams = Record<string, string | number | null | undefined>;

/** URL of one of the API's CSV downloads (GET /api/downloads/<name>.csv); empty parameters are left out. */
export function downloadUrl(name: string, params?: DownloadParams): string {
  const url = new URL(`/api/downloads/${name}.csv`, API_BASE);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, String(v));
  return url.toString();
}
