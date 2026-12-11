/** One chart row per month; provisional values live under `<key>${PROV_SUFFIX}`. */
export const PROV_SUFFIX = "__prov";

export interface IndexHistoryRow {
  month: string;
  provisional?: boolean;
  [key: string]: number | string | boolean | null | undefined;
}

/**
 * Builds chart rows: one per month, plus (when given) a trailing provisional
 * month. Provisional values live under `<key>__prov`, with the last observed
 * value copied there too so the dashed segment joins the solid line.
 */
export function buildIndexRows(
  months: string[],
  values: Record<string, (number | null)[]>,
  keys: string[],
  provisional?: { month: string; values: Record<string, number | null> } | null
): IndexHistoryRow[] {
  const rows: IndexHistoryRow[] = months.map((month, i) => {
    const row: IndexHistoryRow = { month };
    for (const k of keys) row[k] = values[k]?.[i] ?? null;
    return row;
  });
  if (provisional && rows.length) {
    const last = rows[rows.length - 1];
    const provRow: IndexHistoryRow = { month: provisional.month, provisional: true };
    for (const k of keys) {
      last[k + PROV_SUFFIX] = last[k] as number | null;
      provRow[k + PROV_SUFFIX] = provisional.values[k] ?? null;
    }
    rows.push(provRow);
  }
  return rows;
}
