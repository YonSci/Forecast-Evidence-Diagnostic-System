import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SpellAreaSeries, SpellMeta, SpellPointSeries, SpellSeries } from "../../api/drySpells";
import { isSpellPoint, runText } from "../../api/drySpells";
import { COOL, ensoColor, WARM } from "../../lib/ensoStyle";
import { SPELL_HEX } from "../../lib/rainScales";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const THIS_YEAR = "var(--accent)";

const month = (label: string) => label.split(" ")[1];

function monthTicks(m: SpellMeta): string[] {
  return m.dekads.filter((d) => d.startsWith("1–"));
}

/** Dry dekads right after k (in the same run). */
function runAhead(s: SpellPointSeries, k: number): number {
  let n = 0;
  while (s.dry.includes(k + n + 1)) n++;
  return n;
}

/**
 * One location's season, dekad by dekad: this year's rain, colored where
 * the dekad was dry (under half its normal) after the rains started, paler
 * where the dekad does not count (normally under 20 mm) or came before the
 * start; the normal and the dry line (half of it) for the dekads that count.
 */
export function SpellRainChart({ s }: { s: SpellPointSeries }) {
  const rows = useMemo(
    () =>
      s.dekads.map((label, k) => {
        const normal = s.normal_rain[k] ?? null;
        const counts = s.counts[k];
        const after = s.place.continuing || (s.onset_pos != null && k > s.onset_pos);
        return {
          k,
          label,
          rain: s.rain[k] ?? null,
          normal,
          half: counts && normal != null ? Math.round(normal * s.dry_fraction) : null,
          counts,
          after,
          dry: s.dry.includes(k),
          run: s.run[k] ?? 0,
          // Part of a run of spell_dekads or more (the run's first dekads included).
          spell: s.dry.includes(k) && (s.run[k] ?? 0) + runAhead(s, k) >= s.spell_dekads,
          prelim: s.prelim_from != null && k >= s.prelim_from,
        };
      }),
    [s],
  );
  const top = Math.max(20, ...rows.map((r) => Math.max(r.rain ?? 0, r.normal ?? 0)));
  const step = [10, 25, 50, 100].find((x) => top / x <= 6) ?? 200;
  const yTicks = Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
  const onsetLabel = s.onset_pos != null && s.onset_pos >= 0 ? s.dekads[s.onset_pos] : null;
  const fill = (r: (typeof rows)[number]) => (r.spell ? SPELL_HEX.two : r.dry ? SPELL_HEX.one : THIS_YEAR);
  const opacity = (r: (typeof rows)[number]) => (r.dry ? 1 : !r.counts || !r.after ? 0.3 : r.prelim ? 0.5 : 0.85);

  const summary = `Rain each dekad of the ${s.season_label.split(" ")[0]} ${s.year} season in ${s.place.name}, through ${s.through}. ${s.place.continuing ? "Rains are usually already under way when the season starts." : onsetLabel ? `The rains started in ${onsetLabel}.` : "The rains have not started."} ${s.started ? `Longest dry spell so far: ${s.longest} dekad${s.longest === 1 ? "" : "s"}${s.normal_longest != null ? `, against a usual ${s.normal_longest}` : ""}${s.now > 0 ? `; dry for the last ${s.now}` : ""}.` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 22, right: 16, bottom: 4, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(s)} tick={AXIS} stroke="var(--hairline)" tickFormatter={month} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} label={{ value: "mm", position: "insideTopLeft", offset: 0, dy: -18, dx: 8, fontSize: 11, fill: "var(--muted)" }} />
            <Bar dataKey="rain" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {rows.map((r) => (
                <Cell key={r.k} fill={fill(r)} fillOpacity={opacity(r)} />
              ))}
              <LabelList dataKey="k" content={(p: { x?: number | string; y?: number | string; width?: number | string; index?: number }) => {
                const r = p.index != null ? rows[p.index] : undefined;
                if (!r?.dry || p.x == null || p.y == null) return null;
                return <text x={Number(p.x) + Number(p.width ?? 0) / 2} y={Number(p.y) - 4} textAnchor="middle" fontSize={9.5} fill="var(--ink-2)">{r.spell ? "spell" : "dry"}</text>;
              }} />
            </Bar>
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="half" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="2 3" dot={false} connectNulls={false} isAnimationActive={false} />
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
                    <b>{r.label}</b>
                    <div>{s.year}: <b>{r.rain ?? "–"} mm</b>{r.prelim && <span className="hint"> (preliminary)</span>}</div>
                    {r.normal != null && <div>Normal: {r.normal} mm{r.half != null && ` · dry under ${r.half} mm`}</div>}
                    {r.label === onsetLabel && <div><b>The rains started</b></div>}
                    {r.dry && <div><b>Dry dekad</b>{r.spell && ", part of a dry spell"}</div>}
                    {!r.counts && <div className="hint">Normally under {s.wet_normal_mm} mm: not counted</div>}
                    {r.counts && !r.after && r.rain != null && <div className="hint">Before the rains started: not counted</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR, opacity: 0.85 }} /> {s.year} (pale: not counted{s.prelim_from != null ? " or preliminary" : ""})</span>
        <span><i style={{ background: SPELL_HEX.one }} /> Dry dekad (under half the normal)</span>
        <span><i style={{ background: SPELL_HEX.two }} /> Dry spell ({s.spell_dekads}+ in a row)</span>
        <span><i className="season-legend-dash" /> Normal ({s.base})</span>
        <span><i className="onset-legend-rule" /> Dry line (half the normal)</span>
      </div>
    </div>
  );
}

/**
 * The share of an area's started part in a dry spell, dekad by dekad: this
 * year against the 1991–2020 average and past El Niño and La Niña seasons.
 */
export function SpellAreaChart({ s }: { s: SpellAreaSeries }) {
  const rows = useMemo(
    () =>
      s.dekads.map((label, k) => ({
        label,
        now: k < s.now.length ? s.now[k] : null,
        normal: s.now_normal[k] ?? null,
        el_nino: s.now_el_nino[k] ?? null,
        la_nina: s.now_la_nina[k] ?? null,
      })),
    [s],
  );
  const top = Math.max(10, ...rows.flatMap((r) => [r.now ?? 0, r.normal ?? 0, r.el_nino ?? 0, r.la_nina ?? 0]));
  const step = [5, 10, 20, 25].find((x) => top / x <= 5) ?? 25;
  const yTicks = Array.from({ length: Math.min(Math.ceil(top / step), 100 / step) + 1 }, (_, i) => i * step);
  const names: Record<string, string> = { now: String(s.year), normal: `Average ${s.base}`, el_nino: "El Niño seasons", la_nina: "La Niña seasons" };
  const lastRow = [...rows].reverse().find((r) => r.now != null);
  const summary = `Share of ${s.place.name} in a dry spell, dekad by dekad, ${s.season_label.split(" ")[0]} ${s.year}.${lastRow ? ` ${lastRow.now}% in ${lastRow.label}, against an average of ${lastRow.normal ?? "–"}%.` : ""}${s.stats?.spell_pct != null ? ` ${s.stats.spell_pct}% has had a dry spell this season${s.stats.normal_spell_pct != null ? `, against a usual ${s.stats.normal_spell_pct}%` : ""}.` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 12, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(s)} tick={AXIS} stroke="var(--hairline)" tickFormatter={month} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} tickFormatter={(v: number) => `${v}%`} />
            <Line dataKey="la_nina" stroke={COOL} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="el_nino" stroke={WARM} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="now" stroke={THIS_YEAR} strokeWidth={2.5} dot={{ r: 3, fill: THIS_YEAR, strokeWidth: 0 }} isAnimationActive={false} connectNulls={false} />
            <Tooltip
              content={({ active, label, payload }) => {
                if (!active || label == null || !payload?.length) return null;
                const r = payload[0].payload as (typeof rows)[number];
                return (
                  <div className="chart-tooltip">
                    <b>{r.label}</b>
                    {(["now", "normal", "el_nino", "la_nina"] as const).map((k) =>
                      r[k] == null ? null : <div key={k}>{names[k]}: <b>{r[k]}%</b></div>,
                    )}
                    <div className="hint">Share of the started area in a dry spell</div>
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR }} /> {s.year}</span>
        <span><i className="season-legend-dash" /> Average {s.base}</span>
        <span><i style={{ background: WARM }} /> El Niño seasons</span>
        <span><i style={{ background: COOL }} /> La Niña seasons</span>
      </div>
    </div>
  );
}

/**
 * Every season since 1981, colored by its ENSO phase: for an area, the share
 * of the started part that had a dry spell; for a point, its longest run.
 */
export function SpellHistory({ s }: { s: SpellSeries }) {
  const point = isSpellPoint(s);
  const data = useMemo(
    () =>
      isSpellPoint(s)
        ? s.history.filter((h) => h.done || h.year === s.year).map((h) => ({ year: h.year, v: h.started ? h.longest : null, done: h.done, enso: h.enso }))
        : s.history.filter((h) => h.done || h.year === s.year).map((h) => ({ year: h.year, v: h.pct, done: h.done, enso: h.enso })),
    [s],
  );
  const years = data.map((d) => d.year);
  const xTicks = Array.from({ length: 20 }, (_, k) => Math.ceil(years[0] / 5) * 5 + 5 * k).filter((y) => y <= years[years.length - 1]);
  const top = point ? Math.max(3, ...data.map((d) => d.v ?? 0)) : Math.max(10, ...data.map((d) => d.v ?? 0));
  const known = data.filter((d) => d.v != null);
  const peak = known.length ? known.reduce((a, d) => (d.v! > a.v! ? d : a)) : null;
  const mine = data.find((d) => d.year === s.year);
  const summary = `${point ? "Longest dry spell, in dekads," : "Share of the area with a dry spell"} in each season from ${years[0]} to ${years[years.length - 1]} in ${s.place.name}.${peak ? ` Highest: ${peak.v}${point ? "" : "%"} in ${peak.year}.` : ""}${mine?.v != null ? ` ${s.year}: ${mine.v}${point ? "" : "%"}${mine.done ? "" : " so far"}.` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart accessibilityLayer={false} data={data} margin={{ top: 10, right: 16, bottom: 4, left: 0 }} barCategoryGap={1}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="year" type="number" domain={[years[0] - 1, years[years.length - 1] + 1]} ticks={xTicks} tick={AXIS} stroke="var(--hairline)" allowDecimals={false} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, point ? Math.ceil(top) : Math.ceil(top / 10) * 10]} allowDecimals={false} tickFormatter={(v: number) => (point ? String(v) : `${v}%`)} />
            <Bar dataKey="v" radius={[3, 3, 0, 0]} isAnimationActive={false} maxBarSize={10}>
              {data.map((d) => (
                <Cell key={d.year} fill={ensoColor(d.enso)} fillOpacity={d.year === s.year ? 1 : 0.75} stroke={d.year === s.year ? "var(--ink)" : "none"} strokeWidth={1.5} />
              ))}
            </Bar>
            <Tooltip
              cursor={{ fill: "var(--neutral-soft)", fillOpacity: 0.5 }}
              content={({ active, payload }) => {
                const d = active && payload?.[0] ? (payload[0].payload as (typeof data)[number]) : null;
                if (!d) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{s.season_label.split(" ")[0]} {d.year}{!d.done && " (so far)"}</b>
                    <div>
                      {point
                        ? d.v == null ? "Rains did not start" : `Longest run of dry dekads: ${runText(d.v)}`
                        : `${d.v ?? "–"}% of the started area had a dry spell`}
                    </div>
                    {d.enso && <div className="hint">ENSO: {d.enso}</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: WARM }} /> El Niño</span>
        <span><i style={{ background: COOL }} /> La Niña</span>
        <span><i style={{ background: "var(--neutral-ev)" }} /> Neutral</span>
        <span className="hint">{point ? "Bars: longest run of dry dekads (dekads)" : "Bars: % of the started area with a dry spell"}; outlined: {s.year}</span>
      </div>
    </div>
  );
}
