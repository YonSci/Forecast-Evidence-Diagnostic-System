import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame } from "./ChartFrame";
import type { OceanIndexKey, OceanIndices } from "../../api/drivers";
import { signed, monthLabel, dayLabel } from "../../lib/oceanFormat";

export interface IndexSeries {
  key: OceanIndexKey;
  name: string;
  color: string;
}

type Row = { t: number; prov?: boolean } & Record<string, number | boolean | null | undefined>;

const LINK = "__link"; // dotted segment from the last released month to the provisional point

function monthMs(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return Date.UTC(y, m - 1, 15);
}

/** Round y-axis domain + ticks on a 0.25 / 0.5 / 1 / 2 °C step (≤ 8 ticks), always spanning ±threshold. */
function yScale(rows: Row[], keys: string[], threshold: number): { domain: [number, number]; ticks: number[] } {
  let lo = -threshold;
  let hi = threshold;
  for (const r of rows) {
    for (const k of keys) {
      const v = r[k];
      if (typeof v === "number") {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  }
  const step = [0.25, 0.5, 1, 2, 5].find((s) => (Math.ceil(hi / s) - Math.floor(lo / s)) <= 8) ?? 5;
  const a = Math.floor(lo / step) * step;
  const b = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = a; t <= b + 1e-9; t += step) ticks.push(Number(t.toFixed(2)));
  return { domain: [a, b], ticks };
}

/** Tick positions: quarterly for short ranges, yearly, then every 5 / 10 years. */
function ticksFor(first: number, last: number, months: number): number[] {
  const a = new Date(first);
  const b = new Date(last);
  const out: number[] = [];
  if (months <= 24) {
    for (let y = a.getUTCFullYear(); y <= b.getUTCFullYear(); y++) {
      for (const m of [0, 3, 6, 9]) {
        const t = Date.UTC(y, m, 15);
        if (t >= first && t <= last) out.push(t);
      }
    }
    return out;
  }
  const step = months <= 120 ? 1 : months <= 240 ? 5 : 10;
  for (let y = a.getUTCFullYear(); y <= b.getUTCFullYear(); y++) {
    const t = Date.UTC(y, 0, 15);
    if (y % step === 0 && t >= first && t <= last) out.push(t);
  }
  return out;
}

function TooltipContent({
  active,
  payload,
  series,
  provThrough,
}: {
  active?: boolean;
  payload?: { dataKey: string; value: number | null; payload: Row }[];
  series: IndexSeries[];
  provThrough?: string;
}) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  const d = new Date(row.t);
  const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return (
    <div className="chart-tooltip">
      <b>
        {monthLabel(ym)}
        {row.prov && provThrough ? ` · provisional to ${dayLabel(provThrough)}` : ""}
      </b>
      {series.map((s) => {
        const v = (row.prov ? row[s.key + LINK] : row[s.key]) as number | null | undefined;
        if (v == null) return null;
        return (
          <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 10, height: 2, background: s.color, display: "inline-block" }} />
            {s.name}: {signed(v)} °C
          </div>
        );
      })}
    </div>
  );
}

/**
 * Monthly observed SST-anomaly history for a few indices on ONE shared °C
 * axis, with the classification threshold drawn as dashed lines at ±threshold
 * and the OISST month-to-date value as a hollow point joined by a dotted line.
 * Series colors are passed in per entity, so hiding one never repaints the rest.
 */
export function IndexHistoryChart({
  data,
  series,
  threshold,
  months,
  height = 300,
}: {
  data: OceanIndices;
  series: IndexSeries[];
  threshold: number;
  months: number;
  height?: number;
}) {
  const all = data.monthly.months;
  const start = Number.isFinite(months) ? Math.max(0, all.length - months) : 0;
  const prov = data.provisional;

  const rows: Row[] = all.slice(start).map((m, j) => {
    const row: Row = { t: monthMs(m) };
    for (const s of series) row[s.key] = data.monthly.anom[s.key][start + j];
    return row;
  });
  if (prov && rows.length) {
    const lastRow = rows[rows.length - 1];
    const provRow: Row = { t: monthMs(prov.month), prov: true };
    for (const s of series) {
      lastRow[s.key + LINK] = lastRow[s.key] as number | null;
      provRow[s.key + LINK] = prov.anom[s.key];
    }
    rows.push(provRow);
  }

  const first = rows.length ? rows[0].t : 0;
  const last = rows.length ? rows[rows.length - 1].t : 0;
  const spanMonths = Math.round((last - first) / (30.44 * 864e5)) + 1;
  const showDots = spanMonths <= 25;
  const shortTicks = spanMonths <= 25;
  const ticks = ticksFor(first, last, shortTicks ? 24 : spanMonths);
  const y = yScale(rows, series.flatMap((s) => [s.key, s.key + LINK]), threshold);

  const summary = `Monthly SST anomaly, ${rows.length ? `${monthLabel(all[start])} to ${monthLabel(all[all.length - 1])}` : "no data"}, with ±${threshold} °C thresholds. ${series.map((s) => { const v = data.monthly.anom[s.key].slice(start).filter((x): x is number => x != null); const lastV = data.monthly.anom[s.key][all.length - 1]; return v.length ? `${s.name}: latest ${signed(lastV)} °C, range ${signed(Math.min(...v))} to ${signed(Math.max(...v))} °C` : `${s.name}: no data`; }).join("; ")}${prov ? `. Provisional ${monthLabel(prov.month)}: ${series.map((s) => `${s.name} ${signed(prov.anom[s.key])} °C`).join(", ")}` : ""}.`;
  return (
    <ChartFrame summary={summary}>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart accessibilityLayer={false} data={rows} margin={{ top: 12, right: 18, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--hairline)" />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={[first - 15 * 864e5, last + 15 * 864e5]}
            ticks={ticks}
            tickFormatter={(t: number) => {
              const d = new Date(t);
              return shortTicks
                ? d.toLocaleString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })
                : String(d.getUTCFullYear());
            }}
            axisLine={{ stroke: "var(--hairline)" }}
            tickLine={false}
            tick={{ fontFamily: "var(--mono)", fontSize: 10.5, fill: "var(--muted)" }}
          />
          <YAxis
            width={44}
            axisLine={false}
            tickLine={false}
            domain={y.domain}
            ticks={y.ticks}
            tickFormatter={(v: number) => signed(v, Number.isInteger(v * 2) ? 1 : 2)}
            tick={{ fontFamily: "var(--mono)", fontSize: 10.5, fill: "var(--muted)" }}
            allowDecimals
          />
          <ReferenceLine y={0} stroke="var(--muted)" />
          <ReferenceLine y={threshold} stroke="var(--neutral-ev)" strokeDasharray="4 4" />
          <ReferenceLine y={-threshold} stroke="var(--neutral-ev)" strokeDasharray="4 4" />
          <Tooltip
            cursor={{ stroke: "var(--muted)", strokeDasharray: "3 3" }}
            content={<TooltipContent series={series} provThrough={prov?.through} />}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              type="linear"
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              strokeWidth={2}
              dot={showDots ? { r: 4, fill: s.color, stroke: "var(--surface)", strokeWidth: 2 } : false}
              activeDot={{ r: 5, fill: s.color, stroke: "var(--surface)", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
          {prov &&
            series.map((s) => (
              <Line
                key={s.key + LINK}
                type="linear"
                dataKey={s.key + LINK}
                stroke={s.color}
                strokeWidth={2}
                strokeDasharray="2 4"
                legendType="none"
                tooltipType="none"
                activeDot={false}
                isAnimationActive={false}
                dot={(props: { cx?: number; cy?: number; index?: number; payload?: Row }) =>
                  props.payload?.prov && props.cx != null && props.cy != null ? (
                    <circle key={`${s.key}-prov`} cx={props.cx} cy={props.cy} r={5} fill="var(--surface)" stroke={s.color} strokeWidth={2} />
                  ) : (
                    <g key={`${s.key}-nodot-${props.index}`} />
                  )
                }
              />
            ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
