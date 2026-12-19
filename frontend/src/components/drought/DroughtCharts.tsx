import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MonthPhase, SpiEvent, SpiPoint, SpiSeries } from "../../api/drought";
import { windowLabel } from "../../api/drought";
import { monthLabel } from "../../api/outlook";
import { SPI_CLASSES, SPI_SCALE } from "../../lib/rainScales";
import { binIndex } from "../../lib/sstRaster";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

const [EXT_D, SEV_D, MOD_D, , MOD_W, SEV_W, EXT_W] = SPI_CLASSES.map((c) => c.color);
const AXIS = { fontSize: 11, fill: "var(--muted)" };
// ENSO band above the drought/wet areas (y 104-112 on a ±100 % axis).
const BAND = { y1: 104, y2: 112 };

function yearTicks(months: string[]): string[] {
  const step = months.length > 200 ? 5 : 1;
  return months.filter((m) => m.endsWith("-01") && Number(m.slice(0, 4)) % step === 0);
}

/** Runs of consecutive months in the same El Niño / La Niña phase. */
function ensoRuns(months: string[], enso: MonthPhase[]): { phase: "El Niño" | "La Niña"; from: string; to: string }[] {
  const out: { phase: "El Niño" | "La Niña"; from: string; to: string }[] = [];
  enso.forEach((p, i) => {
    if (p !== "El Niño" && p !== "La Niña") return;
    const last = out[out.length - 1];
    if (last && last.phase === p && months[i - 1] === last.to) last.to = months[i];
    else out.push({ phase: p, from: months[i], to: months[i] });
  });
  return out;
}

/** WMO SPI classes as a swatch legend. */
export function SpiLegend() {
  return (
    <div className="spi-legend" aria-label="SPI classes">
      {SPI_CLASSES.map((c) => (
        <span key={c.name} className="spi-legend-item">
          <i style={{ background: c.color }} className={c.name === "Near normal" ? "spi-near" : undefined} />
          <span>
            {c.name} <span className="spi-legend-range">{c.range}</span>
          </span>
        </span>
      ))}
      <span className="spi-legend-item spi-legend-blank">
        <i /> <span>No colour: dry season there (too little rain normally to judge)</span>
      </span>
    </div>
  );
}

/**
 * Share of Ethiopia in drought (up, browns) and unusually wet (down, teals)
 * every month, with El Niño / La Niña periods marked along the top.
 * Clicking a month selects it on the map.
 */
export function DroughtHistory({ series, from, selected, onPick }: { series: SpiSeries; from: string | null; selected: string; onPick: (m: string) => void }) {
  const rows = useMemo(() => {
    const out = [];
    for (let i = 0; i < series.months.length; i++) {
      const m = series.months[i];
      if (from && m < from) continue;
      const d1 = series.d1[i], d15 = series.d15[i], d2 = series.d2[i];
      const w1 = series.w1[i], w15 = series.w15[i], w2 = series.w2[i];
      const ok = d1 != null && d15 != null && d2 != null && w1 != null && w15 != null && w2 != null;
      out.push({
        m,
        i,
        ext: ok ? d2 : null,
        sev: ok ? d15 - d2 : null,
        mod: ok ? d1 - d15 : null,
        wext: ok ? -w2 : null,
        wsev: ok ? -(w15 - w2) : null,
        wmod: ok ? -(w1 - w15) : null,
      });
    }
    return out;
  }, [series, from]);
  const months = rows.map((r) => r.m);
  const runs = useMemo(() => ensoRuns(series.months, series.enso).filter((r) => !from || r.to >= from), [series, from]);

  const dPeak = rows.reduce<(typeof rows)[number] | null>((b, r) => (r.ext == null ? b : !b || (series.d1[r.i] ?? 0) > (series.d1[b.i] ?? 0) ? r : b), null);
  const dLast = [...rows].reverse().find((r) => r.ext != null) ?? null;
  const summary = rows.length
    ? `Share of Ethiopia in drought (SPI-${series.scale} at or below −1) each month, ${monthLabel(rows[0].m)} to ${monthLabel(rows[rows.length - 1].m)}${dLast ? `: ${Math.round(series.d1[dLast.i] ?? 0)}% in ${monthLabel(dLast.m)}` : ""}${dPeak ? `; the most was ${Math.round(series.d1[dPeak.i] ?? 0)}% in ${monthLabel(dPeak.m)}` : ""}. Bars above the line show the share unusually wet.`
    : "No drought index for this period.";
  return (
    <div className="drought-history">
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false}
            data={rows}
            margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
            onClick={(s) => {
              const idx = s?.activeTooltipIndex;
              const r = idx != null ? rows[Number(idx)] : undefined;
              if (r) onPick(r.m);
            }}
            style={{ cursor: "pointer" }}
          >
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            {runs.map((r) => (
              <ReferenceArea key={r.from} x1={from && r.from < from ? from : r.from} x2={r.to} {...BAND} fill={r.phase === "El Niño" ? WARM : COOL} fillOpacity={0.85} stroke="none" ifOverflow="hidden" />
            ))}
            <ReferenceLine y={0} stroke="var(--muted)" />
            <XAxis dataKey="m" ticks={yearTicks(months)} tickFormatter={(m) => String(m).slice(0, 4)} tick={AXIS} stroke="var(--hairline)" minTickGap={8} />
            <YAxis width={44} domain={[-100, 112]} ticks={[-100, -50, 0, 50, 100]} tickFormatter={(v) => `${Math.abs(v)}%`} tick={AXIS} stroke="var(--hairline)" />
            <Tooltip
              content={({ active, label }) => {
                if (!active || !label) return null;
                const r = rows.find((x) => x.m === label);
                const i = r?.i ?? -1;
                const ph = series.enso[i];
                return (
                  <div className="chart-tooltip">
                    <b>{monthLabel(String(label))}</b>
                    <span className="hint">SPI-{series.scale}: {windowLabel(String(label), series.scale)}</span>
                    {series.d1[i] == null ? (
                      <div>Mostly dry season: not assessed</div>
                    ) : (
                      <>
                        <div>In drought (≤ −1): <b style={{ display: "inline" }}>{series.d1[i]}%</b></div>
                        <div>Severe or worse: {series.d15[i]}% · extreme: {series.d2[i]}%</div>
                        <div>Unusually wet (≥ +1): {series.w1[i]}%</div>
                        <div className="hint">Assessed: {series.assessed[i]}% of Ethiopia</div>
                      </>
                    )}
                    {ph && <div className="hint">ENSO: {ph}</div>}
                  </div>
                );
              }}
            />
            <Area dataKey="ext" stackId="d" stroke="none" fill={EXT_D} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="sev" stackId="d" stroke="none" fill={SEV_D} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="mod" stackId="d" stroke="none" fill={MOD_D} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="wext" stackId="w" stroke="none" fill={EXT_W} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="wsev" stackId="w" stroke="none" fill={SEV_W} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="wmod" stackId="w" stroke="none" fill={MOD_W} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            {months.includes(selected) && <ReferenceLine x={selected} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="4 3" />}
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend drought-history-legend">
        <span><i style={{ background: EXT_D }} /> Extreme</span>
        <span><i style={{ background: SEV_D }} /> Severe</span>
        <span><i style={{ background: MOD_D }} /> Moderate drought (up)</span>
        <span><i style={{ background: MOD_W }} /> Moderately</span>
        <span><i style={{ background: SEV_W }} /> Very</span>
        <span><i style={{ background: EXT_W }} /> Extremely wet (down)</span>
        <span><i style={{ background: WARM }} /> El Niño</span>
        <span><i style={{ background: COOL }} /> La Niña (top band)</span>
      </div>
    </div>
  );
}

/** SPI at one location, month by month, coloured by WMO class. */
export function SpiPointChart({ point, from, selected }: { point: SpiPoint; from: string | null; selected: string }) {
  const rows = useMemo(
    () => point.months.map((m, i) => ({ m, v: point.spi[i] })).filter((r) => !from || r.m >= from),
    [point, from],
  );
  const months = rows.map((r) => r.m);
  const valid = rows.filter((r): r is { m: string; v: number } => r.v != null);
  const lo = valid.reduce<{ m: string; v: number } | null>((b, r) => (!b || r.v < b.v ? r : b), null);
  const hi = valid.reduce<{ m: string; v: number } | null>((b, r) => (!b || r.v > b.v ? r : b), null);
  const lastV = valid[valid.length - 1];
  const summary = lastV
    ? `SPI-${point.scale} here, ${monthLabel(rows[0].m)} to ${monthLabel(rows[rows.length - 1].m)}: ${signed(lastV.v, 2)} in ${monthLabel(lastV.m)} (${SPI_CLASSES[binIndex(lastV.v, SPI_SCALE)].name.toLowerCase()}); lowest ${signed(lo!.v, 2)} in ${monthLabel(lo!.m)}, highest ${signed(hi!.v, 2)} in ${monthLabel(hi!.m)}. −1 or below is drought.`
    : "No SPI values here for this period (a dry season).";
  return (
    <ChartFrame summary={summary}>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart accessibilityLayer={false} data={rows} margin={{ top: 8, right: 14, bottom: 4, left: 0 }} barCategoryGap={0}>
          <CartesianGrid vertical={false} stroke="var(--hairline)" />
          <XAxis dataKey="m" ticks={yearTicks(months)} tickFormatter={(m) => String(m).slice(0, 4)} tick={AXIS} stroke="var(--hairline)" minTickGap={8} />
          <YAxis width={44} domain={[-3.5, 3.5]} ticks={[-3, -2, -1, 0, 1, 2, 3]} tickFormatter={(v) => signed(v, 0)} tick={AXIS} stroke="var(--hairline)" />
          <ReferenceLine y={-1} stroke={MOD_D} strokeDasharray="3 3" />
          <ReferenceLine y={-2} stroke={EXT_D} strokeDasharray="3 3" />
          <ReferenceLine y={0} stroke="var(--muted)" />
          <Tooltip
            cursor={{ fill: "var(--hairline)" }}
            content={({ active, label }) => {
              if (!active || !label) return null;
              const r = rows.find((x) => x.m === label);
              const cls = r?.v != null ? SPI_CLASSES[binIndex(r.v, SPI_SCALE)].name : null;
              return (
                <div className="chart-tooltip">
                  <b>{monthLabel(String(label))}</b>
                  <span className="hint">{windowLabel(String(label), point.scale)}</span>
                  <div>{r?.v == null ? "Dry season: not assessed" : `SPI ${signed(r.v, 2)}: ${cls}`}</div>
                </div>
              );
            }}
          />
          <Bar dataKey="v" isAnimationActive={false}>
            {rows.map((r) => (
              <Cell key={r.m} fill={r.v == null ? "transparent" : Math.abs(r.v) < 1 ? "var(--neutral-soft)" : SPI_SCALE.colors[binIndex(r.v, SPI_SCALE)]} />
            ))}
          </Bar>
          {months.includes(selected) && <ReferenceLine x={selected} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="4 3" />}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

function PhasePill({ phase }: { phase: MonthPhase }) {
  if (!phase) return <span className="hint">–</span>;
  const style = phase === "El Niño" ? { background: WARM, color: "#fff" } : phase === "La Niña" ? { background: COOL, color: "#fff" } : undefined;
  return (
    <span className={`pill pill-sm${phase === "Neutral" ? " pill-neutral" : ""}`} style={style}>
      {phase}
    </span>
  );
}

/** The worst droughts on record at this timescale (peak month of each). */
export function DroughtEvents({ events, scale, widespread, onPick }: { events: SpiEvent[]; scale: number; widespread: number; onPick: (m: string) => void }) {
  return (
    <div className="table-scroll">
      <table className="drought-events">
        <thead>
          <tr>
            <th>Peak month</th>
            <th>Rain over</th>
            <th className="num">In drought</th>
            <th className="num">Severe+</th>
            <th className="num">Extreme</th>
            <th>Widespread (≥{widespread}%)</th>
            <th>ENSO</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.month}>
              <td>
                <button type="button" className="link-btn" onClick={() => onPick(e.month)} title="Show on the map">
                  {monthLabel(e.month)}
                </button>
              </td>
              <td className="hint">{windowLabel(e.month, scale)}</td>
              <td className="num">
                <span className="drought-bar" style={{ width: `${e.d1 * 0.6}px` }} /> {e.d1}%
              </td>
              <td className="num">{e.d15}%</td>
              <td className="num">{e.d2}%</td>
              <td>
                {e.widespread_months
                  ? e.widespread_months === 1
                    ? "1 month"
                    : `${e.widespread_months} months (${monthLabel(e.widespread_from!, true)} – ${monthLabel(e.widespread_to!, true)})`
                  : "–"}
              </td>
              <td><PhasePill phase={e.enso} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
