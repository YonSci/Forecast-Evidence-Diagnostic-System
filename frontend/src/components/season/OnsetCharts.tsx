import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis,
} from "recharts";
import type { OnsetAreaSeries, OnsetByEnso, OnsetMeta, OnsetPointSeries, OnsetSeries } from "../../api/onset";
import { isPointSeries, posLabel } from "../../api/onset";
import { COOL, ensoColor, WARM } from "../../lib/ensoStyle";
import { months, regionName, useLang, useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { onset as msgs } from "../../i18n/tabs/onset";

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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
  const mm = lang === "am" ? "ሚሜ" : "mm";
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
  const flag = (r: (typeof rows)[number]) => (r.dry ? m.flagDry : r.falseStart ? m.flagFalse : r.pending ? "?" : "");

  const got = s.rain.flatMap((v, k) => (v == null ? [] : [[v, s.normal_rain[k] ?? 0]]));
  const summary = m.rainSummary({
    season: c.seasonShort[s.season] ?? s.season_label.split(" ")[0],
    year: s.year,
    place: s.place.name,
    through: months(s.through, lang),
    onset: onsetLabel ? months(onsetLabel, lang) : null,
    usual: usualLabel ? months(usualLabel, lang) : null,
    falseStarts: s.false_starts.length,
    dry: s.dry.length,
    got: got.length ? { rain: Math.round(got.reduce((a, g) => a + g[0], 0)), normal: Math.round(got.reduce((a, g) => a + g[1], 0)) } : null,
  });
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 22, right: 16, bottom: 4, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(rows)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string, i: number) => (i === 0 ? m.before : months(month(d), lang))} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} label={{ value: mm, position: "insideTopLeft", offset: 0, dy: -18, dx: 8, fontSize: 11, fill: "var(--muted)" }} />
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
            <ReferenceLine y={s.onset_mm} stroke="var(--muted)" strokeDasharray="2 3" label={{ value: `${s.onset_mm} ${mm}`, position: "insideTopRight", fontSize: 10, fill: "var(--muted)" }} />
            {usualLabel && (
              <ReferenceLine x={usualLabel} stroke="var(--muted)" strokeDasharray="4 3" label={{ value: m.refUsual, position: "top", fontSize: 10, fill: "var(--muted)" }} />
            )}
            {onsetLabel && (
              <ReferenceLine x={onsetLabel} stroke="var(--ink)" strokeWidth={1.5} label={{ value: m.refStart, position: "insideTopLeft", fontSize: 10.5, fill: "var(--ink)", dy: -16 }} />
            )}
            <Tooltip
              cursor={{ fill: "var(--neutral-soft)", fillOpacity: 0.5 }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.label === label);
                if (!r) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{months(r.label, lang)}{r.pos < 0 ? m.beforeSeason : ""}</b>
                    <div>{s.year}: <b>{r.rain ?? "–"} {mm}</b>{r.prelim && <span className="hint">{m.tipPrelim}</span>}</div>
                    {r.normal != null && <div>{m.tipNormal} {r.normal} {mm}</div>}
                    {r.label === onsetLabel && <div><b>{m.tipStarted}</b></div>}
                    {r.label === usualLabel && <div className="hint">{m.tipUsual(s.base)}</div>}
                    {r.falseStart && <div className="hint">{m.tipFalse(s.follow_mm)}</div>}
                    {r.pending && <div className="hint">{m.tipPending}</div>}
                    {r.dry && <div className="hint">{m.tipDry(s.dry_mm)}</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR, opacity: 0.9 }} /> {s.year}{pf != null && m.legPaler}</span>
        <span><i className="season-legend-dash" /> {m.legNormal(s.base)}</span>
        <span><i className="onset-legend-rule" /> {m.legThreshold(s.onset_mm)}</span>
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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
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
  const summary = m.spreadSummary({
    place: regionName(s.place.name, lang),
    season: c.seasonShort[s.season] ?? s.season_label.split(" ")[0],
    year: s.year,
    last: lastRow ? { v: lastRow.v, by: months(lastRow.label.split("–")[1], lang), normal: lastRow.normal } : null,
    st: st
      ? { half: st.half_label ? months(st.half_label, lang) : null, usual: st.usual_half_label ? months(st.usual_half_label, lang) : null }
      : null,
  });
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(rows)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string, i: number) => (i === 0 ? m.before : months(month(d), lang))} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} />
            <Area dataKey="range" stroke="none" fill={RANGE_FILL} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <ReferenceLine y={50} stroke="var(--muted)" strokeDasharray="2 3" label={{ value: m.refHalf, position: "insideTopLeft", fontSize: 10, fill: "var(--muted)" }} />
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
                    <b>{m.tipStartedBy(months(r.label.split("–")[1], lang))}{r.pos < 0 ? m.beforeSeason : ""}</b>
                    {r.v != null && <div>{s.year}: <b>{r.v}%</b>{m.tipOfArea}{pf != null && r.pos + 1 >= pf && <span className="hint">{m.tipMayRise}</span>}</div>}
                    <div>{m.tipAverage(s.base)} {r.normal ?? "–"}%</div>
                    {r.range && <div className="hint">{m.tipSince(r.range[0], r.range[1])}</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR }} /> {s.year}{pf != null && m.legDashedRise}</span>
        <span><i className="season-legend-dash" /> {m.legAverage(s.base)}</span>
        <span><i style={{ background: RANGE_FILL }} /> {m.legLowHigh}</span>
      </div>
    </div>
  );
}

/**
 * The onset in every year (for an area, the dekad the rains reached half of
 * it), colored by the season's ENSO phase; seasons without one on top.
 */
export function OnsetHistory({ s }: { s: OnsetSeries }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
  const S = s.n_dekads - 2; // "none" is drawn one step after the last onset dekad
  const usual = isPointSeries(s) ? s.usual_pos : s.stats?.usual_half_pos ?? null;
  const data = s.history
    .filter((h) => h.done || h.year === s.year)
    .map((h) => ({ ...h, y: h.pos ?? (h.done ? S : null), none: h.pos == null }))
    .filter((h) => h.y != null);
  const ticks = [-1, ...s.dekads.slice(0, S).flatMap((d, k) => (d.startsWith("1–") ? [k] : [])), S];
  const tick = (v: number) => (v === S ? m.tickNone : v < 0 ? m.before : months(month(posLabel(s, v)), lang));
  const years = s.history.map((h) => h.year);
  const xTicks = Array.from({ length: 20 }, (_, k) => Math.ceil(years[0] / 5) * 5 + 5 * k).filter((y) => y <= years[years.length - 1]);
  const summary = m.historySummary(
    years[0],
    years[years.length - 1],
    regionName(s.place.name, lang),
    usual != null ? months(posLabel(s, usual), lang) : null,
    s.by_enso.filter((b) => b.n > 0).map((b) => ({ enso: c.enso(b.enso), median: b.median_label != null ? months(b.median_label, lang) : null, n: b.n })),
  );
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={220}>
          <ScatterChart accessibilityLayer={false} margin={{ top: 10, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis type="number" dataKey="year" domain={[years[0] - 1, years[years.length - 1] + 1]} tick={AXIS} stroke="var(--hairline)" allowDecimals={false} ticks={xTicks} />
            <YAxis type="number" dataKey="y" width={52} domain={[-1, S]} ticks={ticks} tickFormatter={tick} tick={AXIS} stroke="var(--hairline)" reversed />
            {usual != null && <ReferenceLine y={usual} stroke="var(--ink-2)" strokeDasharray="5 4" label={{ value: m.refUsual, position: "insideTopRight", fontSize: 10, fill: "var(--muted)" }} />}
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
                    <b>{c.seasonShort[s.season] ?? s.season_label.split(" ")[0]} {h.year}</b>
                    <div>{h.none ? m.tipNoOnset : m.tipStartedAt(s.place.kind === "point", months(posLabel(s, h.pos), lang))}{!h.done && m.tipSoFar}</div>
                    {h.enso && <div className="hint">{m.tipEnso} {c.enso(h.enso)}</div>}
                  </div>
                );
              }}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i className="onset-dot" style={{ background: WARM }} /> {c.enso("El Niño")}</span>
        <span><i className="onset-dot" style={{ background: COOL }} /> {c.enso("La Niña")}</span>
        <span><i className="onset-dot" style={{ background: "var(--neutral-ev)" }} /> {c.enso("Neutral")}</span>
        <span>{m.legNoOnset}</span>
        <span><i className="season-legend-dash" /> {m.legUsualMedian(s.base)}</span>
      </div>
    </div>
  );
}

/** Early / about usual / late counts by ENSO phase. */
export function OnsetByEnsoTable({ rows, what }: { rows: OnsetByEnso[]; what: string }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
  if (!rows.length || rows[0].early == null) return null;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={m.byEnsoHead(what)}>
      <table className="season-analogs">
        <thead>
          <tr>
            <th>{m.byEnsoHead(what)}</th>
            <th className="num">{m.thSeasons}</th>
            <th className="num">{m.thEarlyLc}</th>
            <th className="num">{m.thAboutUsual}</th>
            <th className="num">{m.thLateNone}</th>
            <th>{m.thMedian}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.enso}>
              <td><i className="onset-dot" style={{ background: ensoColor(r.enso) }} /> {c.enso(r.enso)}</td>
              <td className="num">{r.n}</td>
              <td className="num">{r.early}</td>
              <td className="num">{r.normal}</td>
              <td className="num">{r.late}</td>
              <td className="nowrap">{r.median_label != null ? months(r.median_label, lang) : m.noOnsetCell}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
