import { useState } from "react";
import { listText } from "../../lib/format";
import { ChartFrame } from "../charts/ChartFrame";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useFetch } from "../../hooks/useFetch";
import { useMsgs } from "../../i18n";
import { evidence } from "../../i18n/tabs/evidence";
import type { RainAnalogs, RainSeason } from "../../api/rainfall";
import { phaseFill, phaseName } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Fixed slot per analog rank (rank is what the list is about here); current = ink.
const SLOTS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)", "var(--cat-5)"];
const TERC = { [-1]: "below normal", 0: "near normal", 1: "above normal" } as Record<string, string>;

/**
 * Past years whose ONI over the same months best matches this year's, and
 * what their next two seasons brought. "Map" hands those seasons' years to
 * the rainfall map above.
 */
/**
 * onMap(season, years, matchYear): map that season in the years that best
 * match matchYear's ENSO path. `shown` is the set the map shows now, if it is
 * one of these, so its button says so.
 */
export function AnalogFinder({
  onMap,
  shown = null,
}: {
  onMap: (season: RainSeason, years: number[], matchYear: number) => void;
  shown?: { season: RainSeason; years: number[] } | null;
}) {
  const t = useMsgs(evidence);
  const [win, setWin] = useState(6);
  const [k, setK] = useState(5);
  const { data, error, loading } = useFetch<RainAnalogs>("/api/rainfall/analogs", { window: String(win), k: String(k) });

  // y axis on 0.5 °C steps, always spanning ±0.5
  const allV = data ? [...data.current.oni, ...data.analogs.flatMap((a) => a.oni)] : [0];
  const yLo = Math.min(-0.5, Math.floor(Math.min(...allV) * 2) / 2);
  const yHi = Math.max(0.5, Math.ceil(Math.max(...allV) * 2) / 2);
  const yTicks: number[] = [];
  const yStep = yHi - yLo > 4 ? 1 : 0.5;
  for (let t = Math.ceil(yLo / yStep) * yStep; t <= yHi + 1e-9; t += yStep) yTicks.push(Number(t.toFixed(1)));

  const rows = data
    ? data.months.map((m, i) => {
        const row: Record<string, number | string> = { m: MONTHS[m - 1], cur: data.current.oni[i] };
        data.analogs.forEach((a) => (row[String(a.year)] = a.oni[i]));
        return row;
      })
    : [];

  return (
    <div className="card analog-card">
      <div className="control-bar sst-controls analog-controls">
        <div className="control-field sst-control-narrow">
          <label>Match the last</label>
          <div className="chip-toggle" role="group" aria-label="Months of ONI to match">
            {[3, 6, 9, 12].map((w) => (
              <button key={w} className={win === w ? "on" : undefined} aria-pressed={win === w} onClick={() => setWin(w)}>
                {w} months
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Show</label>
          <div className="chip-toggle" role="group" aria-label="Number of matches">
            {[3, 5].map((n) => (
              <button key={n} className={k === n ? "on" : undefined} aria-pressed={k === n} onClick={() => setK(n)}>
                {n} closest
              </button>
            ))}
          </div>
        </div>
      </div>
      {error ? (
        <p className="hint">Past-year matches aren&apos;t available right now ({error}).</p>
      ) : !data ? (
        <p className="hint">{loading ? "Finding past years…" : ""}</p>
      ) : (
        <>
          <div className="grid-2 analog-grid">
            <div>
              <ChartFrame summary={`ONI over the last ${data.window} months for ${data.current.year} and the ${data.analogs.length} closest past years: ${listText(data.analogs.map((a) => String(a.year)))}.`}>
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 14, bottom: 4, left: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--hairline)" />
                    <ReferenceLine y={0.5} stroke="var(--muted)" strokeDasharray="4 4" />
                    <ReferenceLine y={-0.5} stroke="var(--muted)" strokeDasharray="4 4" />
                    <XAxis dataKey="m" tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
                    <YAxis domain={[yLo, yHi]} ticks={yTicks} tickFormatter={(v) => signed(v, 1)} width={44} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
                    <Tooltip
                      content={({ active, label, payload }) =>
                        active && payload?.length ? (
                          <div className="chart-tooltip">
                            <b>{label}</b>
                            {payload.map((p) => (
                              <div key={String(p.dataKey)} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <span style={{ width: 10, height: 2, background: p.color, display: "inline-block" }} />
                                {p.dataKey === "cur" ? data.current.year : String(p.dataKey)}: {signed(Number(p.value), 1)} °C
                              </div>
                            ))}
                          </div>
                        ) : null
                      }
                    />
                    {data.analogs.map((a, i) => (
                      <Line key={a.year} dataKey={String(a.year)} stroke={SLOTS[i]} strokeWidth={2} dot={false} isAnimationActive={false} />
                    ))}
                    <Line dataKey="cur" stroke="var(--ink)" strokeWidth={3} dot={{ r: 3 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </ChartFrame>
              <p className="hint">
                ONI, {MONTHS[data.months[0] - 1]}–{MONTHS[data.months[data.months.length - 1] - 1]}: {data.current.year} (thick line) and
                the {data.analogs.length} closest past years. Dashed: ±0.5 °C.
              </p>
            </div>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="The closest past years">
              <table className="data-table" style={{ minWidth: 0 }}>
                <thead>
                  <tr>
                    <th>Past year</th>
                    <th style={{ textAlign: "right" }}>Difference</th>
                    {data.upcoming.map((u) => (
                      <th key={u.season}>
                        Next {u.season_label.split(" ")[0]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.analogs.map((a, i) => (
                    <tr key={a.year}>
                      <td>
                        <span className="enso-chip-swatch" style={{ background: SLOTS[i], borderColor: SLOTS[i] }} /> {a.year}
                      </td>
                      <td className="num">{a.rmse.toFixed(2)} °C</td>
                      {a.next.map((n) => (
                        <td key={n.season} className="analog-next">
                          <span className="analog-phase" style={phaseFill(n.enso ?? "Neutral", n.strength)}>
                            {n.year} {n.enso ? phaseName(n.enso, n.strength) : "—"}
                          </span>
                          <span className="hint">
                            {n.eth_anom_pct == null ? "before CHIRPS (1981)" : `Ethiopia ${signed(n.eth_anom_pct, 0)}%, ${TERC[String(n.eth_tercile)]}`}
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="analog-actions">
            {data.upcoming.map((u, idx) => {
              const ys = data.analogs.map((a) => a.next[idx].year).filter((y) => y >= 1981);
              const on = shown != null && shown.season === u.season && shown.years.join(",") === ys.join(",");
              return (
                <button
                  key={u.season}
                  type="button"
                  className={`btn btn-sm${on ? " btn-on" : ""}`}
                  aria-pressed={on}
                  disabled={!ys.length}
                  onClick={() => onMap(u.season, ys, data.current.year)}
                >
                  Map the next {u.season_label.split(" ")[0]} of these years ({ys.join(", ")}){on && <> · {t.onTheMap}</>}
                </button>
              );
            })}
          </div>
          <p className="hint analog-method">
            {data.method} Upcoming seasons for {data.current.year}: {data.upcoming.map((u) => `${u.season_label} ${u.year}`).join(", ")}. A
            handful of past years is a rough guide only; read it next to the official outlooks.
          </p>
        </>
      )}
    </div>
  );
}
