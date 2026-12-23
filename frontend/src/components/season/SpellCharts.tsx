import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SpellAreaSeries, SpellMeta, SpellPointSeries, SpellSeries } from "../../api/drySpells";
import { isSpellPoint } from "../../api/drySpells";
import { COOL, ensoColor, WARM } from "../../lib/ensoStyle";
import { SPELL_HEX } from "../../lib/rainScales";
import { months, regionName, useLang, useMsgs, type Lang } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { spells as msgs } from "../../i18n/tabs/spells";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const THIS_YEAR = "var(--accent)";

const month = (label: string, lang: Lang) => months(label.split(" ")[1], lang);

/** "Kiremt" from the season key, in the current language. */
function shortSeason(s: SpellMeta, c: { seasonShort: Record<string, string> }): string {
  return c.seasonShort[s.season] ?? s.season_label.split(" ")[0];
}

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
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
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

  const summary = m.rainSummary({
    season: shortSeason(s, c),
    year: s.year,
    place: s.place.name,
    through: months(s.through, lang),
    continuing: s.place.continuing,
    onset: onsetLabel ? months(onsetLabel, lang) : null,
    started: s.started,
    longest: s.longest,
    normalLongest: s.normal_longest,
    now: s.now,
  });
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 22, right: 16, bottom: 4, left: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(s)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string) => month(d, lang)} />
            <YAxis width={44} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} label={{ value: m.mm, position: "insideTopLeft", offset: 0, dy: -18, dx: 8, fontSize: 11, fill: "var(--muted)" }} />
            <Bar dataKey="rain" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {rows.map((r) => (
                <Cell key={r.k} fill={fill(r)} fillOpacity={opacity(r)} />
              ))}
              <LabelList dataKey="k" content={(p: { x?: number | string; y?: number | string; width?: number | string; index?: number }) => {
                const r = p.index != null ? rows[p.index] : undefined;
                if (!r?.dry || p.x == null || p.y == null) return null;
                return <text x={Number(p.x) + Number(p.width ?? 0) / 2} y={Number(p.y) - 4} textAnchor="middle" fontSize={9.5} fill="var(--ink-2)">{r.spell ? m.barSpell : m.barDry}</text>;
              }} />
            </Bar>
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="half" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="2 3" dot={false} connectNulls={false} isAnimationActive={false} />
            {onsetLabel && (
              <ReferenceLine x={onsetLabel} stroke="var(--ink)" strokeWidth={1.5} label={{ value: m.startLabel, position: "insideTopLeft", fontSize: 10.5, fill: "var(--ink)", dy: -16 }} />
            )}
            <Tooltip
              cursor={{ fill: "var(--neutral-soft)", fillOpacity: 0.5 }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.label === label);
                if (!r) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{months(r.label, lang)}</b>
                    <div>{m.tipRain(s.year, r.rain)}{r.prelim && <span className="hint">{m.tipPrelim}</span>}</div>
                    {r.normal != null && <div>{m.tipNormal(r.normal, r.half)}</div>}
                    {r.label === onsetLabel && <div><b>{m.tipStarted}</b></div>}
                    {r.dry && <div><b>{m.tipDry}</b>{r.spell && m.tipPartSpell}</div>}
                    {!r.counts && <div className="hint">{m.tipNotCounted(s.wet_normal_mm)}</div>}
                    {r.counts && !r.after && r.rain != null && <div className="hint">{m.tipBefore}</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR, opacity: 0.85 }} /> {m.legYear(s.year, s.prelim_from != null)}</span>
        <span><i style={{ background: SPELL_HEX.one }} /> {m.legDry}</span>
        <span><i style={{ background: SPELL_HEX.two }} /> {m.legSpell(s.spell_dekads)}</span>
        <span><i className="season-legend-dash" /> {m.legNormal(s.base)}</span>
        <span><i className="onset-legend-rule" /> {m.legDryLine}</span>
      </div>
    </div>
  );
}

/**
 * The share of an area's started part in a dry spell, dekad by dekad: this
 * year against the 1991–2020 average and past El Niño and La Niña seasons.
 */
export function SpellAreaChart({ s }: { s: SpellAreaSeries }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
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
  const names: Record<string, string> = { now: String(s.year), normal: m.average(s.base), el_nino: m.elNinoSeasons, la_nina: m.laNinaSeasons };
  const lastRow = [...rows].reverse().find((r) => r.now != null);
  const summary = m.areaSummary({
    place: regionName(s.place.name, lang),
    season: shortSeason(s, c),
    year: s.year,
    last: lastRow ? { now: lastRow.now, label: months(lastRow.label, lang), normal: lastRow.normal } : null,
    spell: s.stats?.spell_pct ?? null,
    normalSpell: s.stats?.normal_spell_pct ?? null,
  });
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={260}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 12, right: 16, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={monthTicks(s)} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string) => month(d, lang)} />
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
                    <b>{months(r.label, lang)}</b>
                    {(["now", "normal", "el_nino", "la_nina"] as const).map((k) =>
                      r[k] == null ? null : <div key={k}>{names[k]}{m.sep}<b>{r[k]}%</b></div>,
                    )}
                    <div className="hint">{m.tipShare}</div>
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR }} /> {s.year}</span>
        <span><i className="season-legend-dash" /> {m.average(s.base)}</span>
        <span><i style={{ background: WARM }} /> {m.elNinoSeasons}</span>
        <span><i style={{ background: COOL }} /> {m.laNinaSeasons}</span>
      </div>
    </div>
  );
}

/**
 * Every season since 1981, colored by its ENSO phase: for an area, the share
 * of the started part that had a dry spell; for a point, its longest run.
 */
export function SpellHistory({ s }: { s: SpellSeries }) {
  const m = useMsgs(msgs);
  const c = useMsgs(common);
  const lang = useLang();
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
  const summary = m.histSummary({
    point,
    from: years[0],
    to: years[years.length - 1],
    place: regionName(s.place.name, lang),
    peak: peak ? { v: peak.v, year: peak.year } : null,
    mine: mine?.v != null ? { v: mine.v, done: mine.done } : null,
    year: s.year,
  });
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
                    <b>{shortSeason(s, c)} {d.year}{!d.done && m.tipSoFar}</b>
                    <div>
                      {point
                        ? d.v == null ? m.tipNoStart : m.tipLongest(m.run(d.v))
                        : m.tipShareHad(d.v)}
                    </div>
                    {d.enso && <div className="hint">{m.tipEnso(c.enso(d.enso))}</div>}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: WARM }} /> {c.enso("El Niño")}</span>
        <span><i style={{ background: COOL }} /> {c.enso("La Niña")}</span>
        <span><i style={{ background: "var(--neutral-ev)" }} /> {c.enso("Neutral")}</span>
        <span className="hint">{m.histLegend(point, s.year)}</span>
      </div>
    </div>
  );
}
