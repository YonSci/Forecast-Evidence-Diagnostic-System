import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt, sign } from "../../lib/format";
import { formatMonth } from "../../lib/months";
import { PROV_SUFFIX } from "../../lib/indexRows";
import type { IndexHistoryRow } from "../../lib/indexRows";

export interface IndexSeries {
  key: string;
  name: string;
  color: string;
  /** Thicker line for the headline index of the chart. */
  primary?: boolean;
}

interface TooltipEntry {
  dataKey: string;
  name: string;
  value: number | null;
  color: string;
  payload: IndexHistoryRow;
}

function TooltipContent({ active, payload, unit, provisionalNote }: { active?: boolean; payload?: TooltipEntry[]; unit: string; provisionalNote?: string }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  // On the last observed month both the solid and the dashed series carry the
  // same value -- show it once.
  const entries = payload.filter((p) => String(p.dataKey).endsWith(PROV_SUFFIX) === Boolean(row.provisional));
  return (
    <div className="chart-tooltip">
      <b>
        {formatMonth(row.month)}
        {row.provisional ? " (provisional)" : ""}
      </b>
      {entries.map((p) => (
        <div key={p.dataKey}>
          <span className="tooltip-swatch" style={{ background: p.color }} />
          {p.name}: {p.value == null ? "—" : `${sign(p.value)}${fmt(p.value, 2)} ${unit}`}
        </div>
      ))}
      {row.provisional && provisionalNote && <div className="tooltip-note">{provisionalNote}</div>}
    </div>
  );
}

// Roughly how much horizontal room one x-axis label needs ("Mar '26" / "2019").
const SHORT_TICK_PX = 62;
const YEAR_TICK_PX = 46;

/**
 * Tick months that fit in `widthPx`: every Nth month (anchored on the latest)
 * for short ranges, every Nth January for long ones.
 */
function pickTicks(months: string[], widthPx: number): string[] {
  const n = months.length;
  if (n <= 30) {
    const maxTicks = Math.max(2, Math.floor(widthPx / SHORT_TICK_PX));
    const step = [1, 2, 3, 4, 6, 12].find((s) => Math.ceil(n / s) <= maxTicks) ?? 12;
    return months.filter((_, i) => (n - 1 - i) % step === 0);
  }
  const januaries = months.filter((m) => m.endsWith("-01"));
  const maxTicks = Math.max(2, Math.floor(widthPx / YEAR_TICK_PX));
  const step = [1, 2, 5, 10, 20].find((s) => Math.ceil(januaries.length / s) <= maxTicks) ?? 20;
  return januaries.filter((m) => Number(m.slice(0, 4)) % step === 0);
}

export function IndexHistoryChart({
  rows,
  series,
  threshold,
  unit = "°C",
  height = 300,
  provisionalNote,
}: {
  rows: IndexHistoryRow[];
  series: IndexSeries[];
  /** Draws dashed reference lines at +/-threshold (explain them in the card header). */
  threshold?: number;
  unit?: string;
  height?: number;
  provisionalNote?: string;
}) {
  const [width, setWidth] = useState(600);
  const months = rows.map((r) => r.month);
  // Plot width = container minus the y-axis and margins.
  const ticks = pickTicks(months, Math.max(120, width - 70));
  const longRange = months.length > 30;
  const hasProvisional = rows.some((r) => r.provisional);

  return (
    <ResponsiveContainer width="100%" height={height} onResize={(w) => setWidth(w)}>
      <LineChart data={rows} margin={{ top: 12, right: 28, bottom: 4, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--hairline)" strokeOpacity={0.7} />
        <XAxis
          dataKey="month"
          ticks={ticks}
          tickFormatter={(m: string) => (longRange ? m.slice(0, 4) : formatMonth(m, true))}
          axisLine={{ stroke: "var(--hairline)" }}
          tickLine={false}
          tick={{ fontFamily: "var(--mono)", fontSize: 10.5, fill: "var(--muted)" }}
          interval={0}
        />
        <YAxis
          width={42}
          axisLine={false}
          tickLine={false}
          tick={{ fontFamily: "var(--mono)", fontSize: 10.5, fill: "var(--muted)" }}
          tickFormatter={(v: number) => `${sign(v)}${v.toFixed(1)}`}
          domain={["auto", "auto"]}
        />
        <ReferenceLine y={0} stroke="var(--muted)" />
        {threshold != null && (
          <>
            <ReferenceLine
              y={threshold}
              stroke="var(--muted)"
              strokeDasharray="4 4"
            />
            <ReferenceLine
              y={-threshold}
              stroke="var(--muted)"
              strokeDasharray="4 4"
            />
          </>
        )}
        <Tooltip cursor={{ stroke: "var(--muted)", strokeDasharray: "2 3" }} content={<TooltipContent unit={unit} provisionalNote={provisionalNote} />} />
        {series.map((s) => (
          <Line
            key={s.key}
            type="linear"
            dataKey={s.key}
            name={s.name}
            stroke={s.color}
            strokeWidth={s.primary ? 2.5 : 1.75}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }}
            isAnimationActive={false}
          />
        ))}
        {hasProvisional &&
          series.map((s) => (
            <Line
              key={s.key + PROV_SUFFIX}
              type="linear"
              dataKey={s.key + PROV_SUFFIX}
              name={s.name}
              stroke={s.color}
              strokeWidth={s.primary ? 2.5 : 1.75}
              strokeDasharray="3 3"
              dot={(props: { cx?: number; cy?: number; payload?: IndexHistoryRow; index?: number }) =>
                props.payload?.provisional && props.cx != null && props.cy != null ? (
                  <circle key={`p-${s.key}`} cx={props.cx} cy={props.cy} r={4} fill="var(--surface)" stroke={s.color} strokeWidth={2} />
                ) : (
                  <g key={`n-${s.key}-${props.index}`} />
                )
              }
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }}
              legendType="none"
              isAnimationActive={false}
            />
          ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
