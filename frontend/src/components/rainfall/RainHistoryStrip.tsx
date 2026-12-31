import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import type { CSSProperties } from "react";
import { CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import type { EnsoPhase } from "../../api/drivers";
import type { IodPhase, RainHistory, RainHistoryRow } from "../../api/rainfall";
import { COOL, WARM, phaseName } from "../../lib/ensoStyle";
import { DRY_HEX, WET_HEX } from "../../lib/rainScales";
import { mixFill } from "../../lib/contrast";
import { signed } from "../../lib/oceanFormat";

const GROUPS: EnsoPhase[] = ["El Niño", "Neutral", "La Niña"];
const FILL: Record<EnsoPhase, string> = { "El Niño": WARM, Neutral: "#8a94a6", "La Niña": COOL };
const TERCILE = { [-1]: "below normal", 0: "near normal", 1: "above normal" } as Record<string, string>;

type Pt = RainHistoryRow & { x: number; y: number; hl: boolean };

function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((p, q) => p - q);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function Dot(props: { cx?: number; cy?: number; payload?: Pt }) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  const fill = payload.enso ? FILL[payload.enso] : "#8a94a6";
  return (
    <g>
      {payload.hl && <circle cx={cx} cy={cy} r={9} fill="none" stroke="var(--accent)" strokeWidth={2} />}
      <circle cx={cx} cy={cy} r={payload.hl ? 5.5 : 4.5} fill={fill} stroke="var(--surface-2)" strokeWidth={1.5} />
    </g>
  );
}

/**
 * Every year's seasonal rainfall at one place (or the Ethiopia average), one
 * dot per year, grouped by that season's ENSO phase, against the 1991–2020
 * below / near / above-normal band; then the odds table by ENSO and IOD phase.
 */
export function RainHistoryStrip({
  history,
  highlight,
  current,
  onPickCell,
}: {
  history: RainHistory;
  highlight: number[];
  current: { enso: string; iod: string } | null;
  onPickCell: (enso: EnsoPhase | "any", iod: IodPhase | "any") => void;
}) {
  const hl = useMemo(() => new Set(highlight), [highlight]);
  const pts: Pt[] = useMemo(
    () =>
      history.rows
        .filter((r) => r.enso)
        .map((r) => ({ ...r, x: GROUPS.indexOf(r.enso!) + (((r.year * 37) % 13) / 13 - 0.5) * 0.56, y: r.anom_pct, hl: hl.has(r.year) })),
    [history, hl],
  );
  const ys = pts.map((p) => p.y);
  const lim = Math.max(30, Math.ceil(Math.max(...ys.map(Math.abs), 0) / 10) * 10);
  const counts = GROUPS.map((g) => pts.filter((p) => p.enso === g).length);
  const medians = GROUPS.map((g) => median(pts.filter((p) => p.enso === g).map((p) => p.y)));

  return (
    <div className="grid-2 rain-history">
      <div className="card rain-strip-card">
        <div className="enso-card-title">
          {history.season_label} rainfall every year, {history.where.label}
        </div>
        <p className="hint" style={{ margin: "4px 0 6px" }}>
          Normal {history.normal_mm} mm ({history.base}). Shaded band: near normal ({signed(history.below_pct, 0)}% to{" "}
          {signed(history.above_pct, 0)}%). Bars: each group&apos;s median. Ringed: the years on the map.
        </p>
        <ChartFrame summary={`${history.season_label} rainfall every year in ${history.where.label}, as % above or below normal, grouped by ENSO phase. Median: ${GROUPS.map((g, i) => `${g} ${medians[i] == null ? "no value" : `${signed(medians[i]!, 0)}%`} (${counts[i]} years)`).join(", ")}.`}>
          <ResponsiveContainer width="100%" height={300}>
            <ScatterChart accessibilityLayer={false} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--hairline)" />
              <ReferenceArea y1={history.below_pct} y2={history.above_pct} fill="var(--neutral-soft)" fillOpacity={0.8} stroke="none" />
              <ReferenceLine y={0} stroke="var(--muted)" />
              {medians.map((m, i) =>
                m == null ? null : (
                  <ReferenceLine key={i} segment={[{ x: i - 0.36, y: m }, { x: i + 0.36, y: m }]} stroke="var(--ink)" strokeWidth={2.5} />
                ),
              )}
              <XAxis
                type="number"
                dataKey="x"
                domain={[-0.6, 2.6]}
                ticks={[0, 1, 2]}
                tickFormatter={(x) => `${GROUPS[x]} (${counts[x]})`}
                tick={{ fontSize: 12, fill: "var(--ink-2)" }}
                stroke="var(--hairline)"
              />
              <YAxis type="number" dataKey="y" domain={[-lim, lim]} tickFormatter={(v) => `${signed(v, 0)}%`} width={48}
                tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
              <Tooltip
                cursor={false}
                content={({ active, payload }) => {
                  const p = active && payload?.[0]?.payload as Pt | undefined;
                  if (!p) return null;
                  return (
                    <div className="chart-tooltip">
                      <b>
                        {history.season_label.split(" ")[0]} {p.year}
                      </b>
                      <div>
                        {p.total} mm · {signed(p.anom_pct, 0)}% ({p.tercile == null ? "—" : TERCILE[String(p.tercile)]})
                      </div>
                      <div>
                        ENSO: {phaseName(p.enso!, p.strength)} ({signed(p.enso_value ?? 0, 1)} °C)
                      </div>
                      <div>IOD: {p.iod ? `${p.iod} (DMI ${signed(p.dmi ?? 0, 1)} °C)` : "no DMI before 1982"}</div>
                    </div>
                  );
                }}
              />
              <Scatter data={pts} shape={<Dot />} isAnimationActive={false} />
            </ScatterChart>
          </ResponsiveContainer>
        </ChartFrame>
      </div>
      <OddsTable rows={history.rows} current={current} onPick={onPickCell} seasonLabel={history.season_label} />
    </div>
  );
}

const IOD_COLS: (IodPhase | "any")[] = ["Negative", "Neutral", "Positive", "any"];
const ENSO_ROWS: (EnsoPhase | "any")[] = ["El Niño", "Neutral", "La Niña", "any"];

function cellStyle(below: number, above: number, n: number): CSSProperties {
  if (!n) return { background: "var(--surface-3)", color: "var(--muted)" };
  const d = (above - below) / 100; // -1 (all dry) .. +1 (all wet)
  return mixFill(d < 0 ? DRY_HEX : WET_HEX, Math.min(Math.abs(d), 1) * 0.85, "surface");
}

function OddsTable({
  rows,
  current,
  onPick,
  seasonLabel,
}: {
  rows: RainHistoryRow[];
  current: { enso: string; iod: string } | null;
  onPick: (enso: EnsoPhase | "any", iod: IodPhase | "any") => void;
  seasonLabel: string;
}) {
  return (
    <div className="card rain-odds-card">
      <div className="enso-card-title">Odds by ENSO and IOD phase, here</div>
      <p className="hint" style={{ margin: "4px 0 10px" }}>
        Share of past {seasonLabel.split(" ")[0]} seasons below / above normal (the usual odds are 33% each). Click a cell to map
        those years.
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Odds by ENSO and IOD phase">
        <table className="odds-table">
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">ENSO phase</span></th>
              {IOD_COLS.map((c) => (
                <th key={c}>{c === "any" ? "Any IOD" : `${c} IOD`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ENSO_ROWS.map((e) => (
              <tr key={e}>
                <th scope="row">{e === "any" ? "Any ENSO" : e}</th>
                {IOD_COLS.map((c) => {
                  const sel = rows.filter((r) => (e === "any" || r.enso === e) && (c === "any" || r.iod === c) && r.tercile != null);
                  const n = sel.length;
                  const below = n ? (100 * sel.filter((r) => r.tercile === -1).length) / n : 0;
                  const above = n ? (100 * sel.filter((r) => r.tercile === 1).length) / n : 0;
                  const isCur = current != null && current.enso === e && current.iod === c;
                  const title = n
                    ? `${e === "any" ? "Any ENSO" : e}, ${c === "any" ? "any IOD" : `${c.toLowerCase()} IOD`}: ${n} seasons; ${Math.round(below)}% below normal, ${Math.round(above)}% above. Years: ${sel.map((r) => r.year).join(", ")}`
                    : "No past seasons with this combination";
                  return (
                    <td key={c} className={isCur ? "is-current" : undefined}>
                      <button type="button" style={cellStyle(below, above, n)} disabled={!n} title={title} onClick={() => onPick(e, c)}>
                        {n ? (
                          <>
                            <span className="odds-n">n={n}</span>
                            <span>
                              ↓{Math.round(below)}% ↑{Math.round(above)}%
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        ↓ below normal, ↑ above normal (1991–2020 terciles). Brown: more often dry; teal: more often wet. IOD phase is known from
        1982 (season-mean DMI beyond ±0.4 °C), so earlier years count only under &quot;Any IOD&quot;. Small counts: read as how
        often it happened, not as a forecast.
      </p>
    </div>
  );
}
