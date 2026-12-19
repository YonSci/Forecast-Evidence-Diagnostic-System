import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis,
} from "recharts";
import type { OnsetAreaSeries, OnsetByEnso, OnsetMeta, OnsetPointSeries, OnsetSeries } from "../../api/onset";
import { isPointSeries, posLabel } from "../../api/onset";
import { COOL, ensoColor, WARM } from "../../lib/ensoStyle";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const THIS_YEAR = "var(--accent)";
const RANGE_FILL = "var(--neutral-soft)";

/** Positions −1 … n−1 with their labels; the x axis of both charts. */
function positions(m: OnsetMeta, n: number): { pos: number; label: string }[] {
  return Array.from({ length: n + 1 }, (_, k) => ({ pos: k - 1, label: posLabel(m, k - 1) }));
}

/** Month ticks: the first dekad of each month, plus the pre-season dekad. */
function monthTicks(rows: { label: string }[]): string[] {
  return rows.filter((r, k) => k === 0 || r.label.startsWith("1–")).map((r) => r.label);
}

const month = (label: string) => label.split(" ")[1];

/**
 * One location's season, dekad by dekad: this year's rain (paler where
 * preliminary), the normal for each dekad, the onset threshold, the onset
 * and its usual date, false starts and dry dekads after the onset.
 */
export function OnsetRainChart({ s }: { s: OnsetPointSeries }) {
  const pf = s.prelim_from;
  const rows = useMemo(
    () =>
      positions(s, s.n_dekads).map(({ pos, label }) => {
        const rain = pos < 0 ? s.pre_rain : s.rain[pos] ?? null;
        return {
          pos,
          label,
          rain,
          normal: pos < 0 ? null : s.normal_rain[pos] ?? null,
          prelim: pf != null && pos >= pf,
          dry: s.dry.includes(pos),
          falseStart: s.false_starts.includes(pos),
          pending: s.pending_pos === pos,
        };
      }),
    [s, pf],
  );
  const top = Math.max(s.onset_mm + 5, ...rows.map((r) => Math.max(r.rain ?? 0, r.normal ?? 0)));
  const step = [10, 25, 50, 100].find((x) => top / x <= 6) ?? 200;
  const yTicks = Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
  const onsetLabel = s.onset_pos != null ? posLabel(s, s.onset_pos) : null;
  const usualLabel = s.usual_pos != null ? posLabel(s, s.usual_pos) : null;
  const flag = (r: (typeof rows)[number]) => (r.dry ? "dry" : r.falseStart ? "false start" : r.pending ? "?" : "");

  const got = s.rain.flatMap((v, k) => (v == null ? [] : [[v, s.normal_rain[k] ?? 0]]));
  const summary = `Rain each dekad of the ${s.season_label.split(" ")[0]} ${s.year} season in ${s.place.name}, through ${s.through}. ${onsetLabel ? `The rains started in ${onsetLabel}` : "The rains have not started"}${usualLabel ? `; they usually start in ${usualLabel}` : ""}.${s.false_starts.length ? ` False starts: ${s.false_starts.length}.` : ""}${s.dry.length ? ` Dry dekads after the onset: ${s.dry.length}.` : ""}${got.length ? ` Rain so far ${Math.round(got.reduce((a, g) => a + g[0], 0))} mm against a normal of ${Math.round(got.reduce((a, g) => a + g[1], 0))} mm.` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 22, right: 16, bottom: 4, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(rows)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string, i: number) => (i === 0 ? "before" : month(d))} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} label={{ value: "mm", position: "insideTopLeft", offset: 0, dy: -18, dx: 8, fontSize: 11, fill: "var(--muted)" }} />
            <Bar dataKey="rain" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {rows.map((r) => (
                <Cell key={r.pos} fill={THIS_YEAR} fillOpacity={r.pos < 0 ? 0.35 : r.prelim ? 0.5 : 0.9} />
              ))}
              <LabelList dataKey="pos" content={(p: { x?: number | string; y?: number | string; width?: number | string; index?: number }) => {
                const r = p.index != null ? rows[p.index] : undefined;
                const t = r ? flag(r) : "";
                if (!t || p.x == null || p.y == null) return null;
                return <text x={Number(p.x) + Number(p.width ?? 0) / 2} y={Number(p.y) - 4} textAnchor="middle" fontSize={9.5} fill="var(--ink-2)">{t}</text>;
              }} />
            </Bar>
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <ReferenceLine y={s.onset_mm} stroke="var(--muted)" strokeDasharray="2 3" label={{ value: `${s.onset_mm} mm`, position: "insideTopRight", fontSize: 10, fill: "var(--muted)" }} />
            {usualLabel && (
              <ReferenceLine x={usualLabel} stroke="var(--muted)" strokeDasharray="4 3" label={{ value: "usual", position: "top", fontSize: 10, fill: "var(--muted)" }} />
            )}
            {onsetLabel && (
              <ReferenceLine x={onsetLabel} stroke="var(--ink)" strokeWidth={1.5} label={{ value: "start", position: "insideTopLeft", fontSize: 10.5, fill: "var(--ink)", dy: -16 }} />
            )}
            <Tooltip
              cursor={{ fill: "var(--neutral-soft)", fillOpacity: 0.5 }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.label === label);
                if (!r) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{r.label}{r.pos < 0 ? " (before the season)" : ""}</b>
                    <div>{s.year}: <b>{r.rain ?? "–"} mm</b>{r.prelim && <span className="hint"> (preliminary)</span>}</div>
                    {r.normal != null && <div>Normal: {r.normal} mm</div>}
                    {r.label === onsetLabel && <div><b>The rains started</b></div>}
                    {r.label === usualLabel && <div className="hint">Usual start ({s.base} median)</div>}
                    {r.falseStart && <div className="hint">False start: under {s.follow_mm} mm in the next two dekads</div>}
                    {r.pending && <div className="hint">Possible start: waiting for the next dekads</div>}
                    {r.dry && <div className="hint">Dry dekad (under {s.dry_mm} mm) after the start</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR, opacity: 0.9 }} /> {s.year}{pf != null && " (paler: preliminary)"}</span>
        <span><i className="season-legend-dash" /> Normal ({s.base})</span>
        <span><i className="onset-legend-rule" /> Onset threshold ({s.onset_mm} mm)</span>
      </div>
    </div>
  );
}

/**
 * The share of an area's onset cells where the rains had started by each
 * dekad: this year (dashed where it can still rise as dekads are
 * confirmed), the 1991–2020 average and the range since 1981.
 */
export function OnsetSpreadChart({ s }: { s: OnsetAreaSeries }) {
  const pf = s.provisional_from;
  const rows = useMemo(
    () =>
      positions(s, s.normal.length - 1).map(({ pos, label }, k) => {
        const v = s.this_year[k] ?? null;
        return {
          pos,
          label,
          range: s.min[k] != null && s.max[k] != null ? ([s.min[k]!, s.max[k]!] as [number, number]) : null,
          normal: s.normal[k] ?? null,
          final: pf == null || k <= pf ? v : null,
          prov: pf != null && k >= pf ? v : null,
          v,
        };
      }),
    [s, pf],
  );
  const lastRow = [...rows].reverse().find((r) => r.v != null);
  const st = s.stats;
  const summary = `Share of ${s.place.name}'s onset area where the ${s.season_label.split(" ")[0]} ${s.year} rains had started, dekad by dekad.${lastRow ? ` ${lastRow.v}% by ${lastRow.label.split("–")[1]}, against an average of ${lastRow.normal ?? "–"}% by then.` : ""}${st ? ` Half the area ${st.half_label ? `had started by ${st.half_label}` : "has not started yet"}${st.usual_half_label ? `; usually by ${st.usual_half_label}` : ""}.` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(rows)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string, i: number) => (i === 0 ? "before" : month(d))} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} />
            <Area dataKey="range" stroke="none" fill={RANGE_FILL} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <ReferenceLine y={50} stroke="var(--muted)" strokeDasharray="2 3" label={{ value: "half", position: "insideTopLeft", fontSize: 10, fill: "var(--muted)" }} />
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="final" stroke={THIS_YEAR} strokeWidth={2.5} dot={{ r: 2.5, fill: THIS_YEAR, strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
            <Line dataKey="prov" stroke={THIS_YEAR} strokeWidth={2.5} strokeDasharray="4 3" dot={{ r: 2.5, fill: THIS_YEAR, strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
            <Tooltip
              cursor={{ stroke: "var(--hairline)" }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.label === label);
                if (!r) return null;
                return (
                  <div className="chart-tooltip">
                    <b>Started by {r.label.split("–")[1]}{r.pos < 0 ? " (before the season)" : ""}</b>
                    {r.v != null && <div>{s.year}: <b>{r.v}%</b> of the area{pf != null && r.pos + 1 >= pf && <span className="hint"> (may still rise)</span>}</div>}
                    <div>Average ({s.base}): {r.normal ?? "–"}%</div>
                    {r.range && <div className="hint">Since 1981: {r.range[0]}–{r.range[1]}%</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR }} /> {s.year}{pf != null && " (dashed: can still rise)"}</span>
        <span><i className="season-legend-dash" /> Average ({s.base})</span>
        <span><i style={{ background: RANGE_FILL }} /> Lowest to highest since 1981</span>
      </div>
    </div>
  );
}

/**
 * The onset in every year (for an area, the dekad the rains reached half of
 * it), colored by the season's ENSO phase; seasons without one on top.
 */
export function OnsetHistory({ s }: { s: OnsetSeries }) {
  const S = s.n_dekads - 2; // "none" is drawn one step after the last onset dekad
  const usual = isPointSeries(s) ? s.usual_pos : s.stats?.usual_half_pos ?? null;
  const data = s.history
    .filter((h) => h.done || h.year === s.year)
    .map((h) => ({ ...h, y: h.pos ?? (h.done ? S : null), none: h.pos == null }))
    .filter((h) => h.y != null);
  const ticks = [-1, ...s.dekads.slice(0, S).flatMap((d, k) => (d.startsWith("1–") ? [k] : [])), S];
  const tick = (v: number) => (v === S ? "none" : v < 0 ? "before" : month(posLabel(s, v)));
  const years = s.history.map((h) => h.year);
  const xTicks = Array.from({ length: 20 }, (_, k) => Math.ceil(years[0] / 5) * 5 + 5 * k).filter((y) => y <= years[years.length - 1]);
  const summary = `Onset dekad in each year from ${years[0]} to ${years[years.length - 1]} in ${s.place.name}${usual != null ? `; usually ${posLabel(s, usual)}` : ""}. ${s.by_enso.filter((b) => b.n > 0).map((b) => `${b.enso} years: middle onset ${b.median_label ?? "none"} (${b.n} years)`).join("; ")}.`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={220}>
          <ScatterChart accessibilityLayer={false} margin={{ top: 10, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis type="number" dataKey="year" domain={[years[0] - 1, years[years.length - 1] + 1]} tick={AXIS} stroke="var(--hairline)" allowDecimals={false} ticks={xTicks} />
            <YAxis type="number" dataKey="y" width={52} domain={[-1, S]} ticks={ticks} tickFormatter={tick} tick={AXIS} stroke="var(--hairline)" reversed />
            {usual != null && <ReferenceLine y={usual} stroke="var(--ink-2)" strokeDasharray="5 4" label={{ value: "usual", position: "insideTopRight", fontSize: 10, fill: "var(--muted)" }} />}
            <Scatter
              data={data}
              isAnimationActive={false}
              shape={(p: { cx?: number; cy?: number; payload?: (typeof data)[number] }) => {
                const h = p.payload;
                if (!h || p.cx == null || p.cy == null) return <g />;
                const sel = h.year === s.year;
                const c = ensoColor(h.enso);
                return h.none ? (
                  <g stroke={c} strokeWidth={2}>
                    <line x1={p.cx - 3.5} y1={p.cy - 3.5} x2={p.cx + 3.5} y2={p.cy + 3.5} />
                    <line x1={p.cx - 3.5} y1={p.cy + 3.5} x2={p.cx + 3.5} y2={p.cy - 3.5} />
                  </g>
                ) : (
                  <circle cx={p.cx} cy={p.cy} r={sel ? 6 : 4} fill={c} stroke={sel ? "var(--ink)" : "var(--surface)"} strokeWidth={sel ? 2 : 1.5} />
                );
              }}
            />
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                const h = active && payload?.[0] ? (payload[0].payload as (typeof data)[number]) : null;
                if (!h) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{s.season_label.split(" ")[0]} {h.year}</b>
                    <div>{h.none ? "No onset" : `${s.place.kind === "point" ? "Started" : "Half the area started by"} ${posLabel(s, h.pos)}`}{!h.done && " (so far)"}</div>
                    {h.enso && <div className="hint">ENSO: {h.enso}</div>}
                  </div>
                );
              }}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i className="onset-dot" style={{ background: WARM }} /> El Niño</span>
        <span><i className="onset-dot" style={{ background: COOL }} /> La Niña</span>
        <span><i className="onset-dot" style={{ background: "var(--neutral-ev)" }} /> Neutral</span>
        <span>× no onset</span>
        <span><i className="season-legend-dash" /> Usual ({s.base} median)</span>
      </div>
    </div>
  );
}

/** Early / about usual / late counts by ENSO phase. */
export function OnsetByEnsoTable({ rows, what }: { rows: OnsetByEnso[]; what: string }) {
  if (!rows.length || rows[0].early == null) return null;
  return (
    <table className="season-analogs">
      <thead>
        <tr>
          <th>{what}, by ENSO phase</th>
          <th className="num">seasons</th>
          <th className="num">early</th>
          <th className="num">about usual</th>
          <th className="num">late or none</th>
          <th>median</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.enso}>
            <td><i className="onset-dot" style={{ background: ensoColor(r.enso) }} /> {r.enso}</td>
            <td className="num">{r.n}</td>
            <td className="num">{r.early}</td>
            <td className="num">{r.normal}</td>
            <td className="num">{r.late}</td>
            <td className="nowrap">{r.median_label ?? "no onset"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
