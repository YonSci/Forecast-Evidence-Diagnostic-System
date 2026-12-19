import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ProgressOutcomes, ProgressSeries } from "../../api/seasonProgress";
import { TERCILE_NAME } from "../../api/seasonProgress";
import { TercileBar } from "../outlook/RainfallOutlook";
import { COOL, WARM } from "../../lib/ensoStyle";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const THIS_YEAR = "var(--accent)";
const RANGE_FILL = "var(--neutral-soft)";
const BAND_FILL = "var(--neutral-ev)";

type Row = {
  label: string;
  k: number;
  range: [number, number] | null;
  band: [number, number] | null;
  normal: number | null;
  final: number | null;
  prelim: number | null;
  fan: [number, number] | null;
  likely: number | null;
  [analog: `a${number}`]: number | null;
};

/**
 * Rainfall since the season began, dekad by dekad: this year (dashed where
 * preliminary), the 1991–2020 normal, the near-normal band (middle third),
 * the driest-to-wettest range on record, and the closest past seasons.
 */
export function SeasonProgressChart({ s }: { s: ProgressSeries }) {
  const pf = s.prelim_from;
  const end = s.end;
  const rows: Row[] = useMemo(
    () =>
      s.dekads.map((label, k) => {
        const v = s.this_year[k] ?? null;
        const row: Row = {
          label,
          k,
          range: s.min[k] != null && s.max[k] != null ? [s.min[k]!, s.max[k]!] : null,
          band: s.t1[k] != null && s.t2[k] != null ? [s.t1[k]!, s.t2[k]!] : null,
          normal: s.normal[k] ?? null,
          // The final line runs up to the first preliminary dekad, the dashed
          // one from the dekad before it, so the two join.
          final: pf == null || k < pf ? v : null,
          prelim: pf != null && k >= pf - 1 ? v : null,
          fan: null,
          likely: null,
        };
        if (end && k >= end.from) {
          const i = k - end.from;
          const a = end.p10[i];
          const b = end.p90[i];
          row.fan = a != null && b != null ? [a, b] : null;
          row.likely = end.p50[i] ?? null;
        }
        for (const a of s.analogs) row[`a${a.year}`] = a.values[k] ?? null;
        return row;
      }),
    [s, pf, end],
  );
  const last = s.dekads.length - 1;
  // Round y ticks: 0 up to the record high in steps of 25, 50, 100 or 200 mm.
  const top = Math.max(1, ...s.max.map((v) => v ?? 0), ...s.this_year.map((v) => v ?? 0), ...(end?.p90 ?? []).map((v) => v ?? 0));
  const step = [25, 50, 100, 200, 250, 500].find((x) => top / x <= 6) ?? 1000;
  const yTicks = Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
  const ticks = s.dekads.filter((d) => d.startsWith("1–"));

  const r = s.reached - 1;
  const nowMm = r >= 0 ? s.this_year[r] : null;
  const nowNormal = r >= 0 ? s.normal[r] : null;
  const third = nowMm == null || s.t1[r] == null || s.t2[r] == null ? "" : nowMm < s.t1[r]! ? ", in the driest third" : nowMm > s.t2[r]! ? ", in the wettest third" : ", in the middle third";
  const summary = `${s.season_label.split(" ")[0]} ${s.year} rain so far in ${s.place.name}${nowMm != null ? ` to ${s.through}: ${Math.round(nowMm)} mm against a normal of ${Math.round(nowNormal ?? 0)} mm by then${nowNormal ? ` (${Math.round((100 * nowMm) / nowNormal)}%)` : ""}${third}` : ": no dekads yet"}. A whole season normally brings ${Math.round(s.normal[last] ?? 0)} mm.${end && end.p50[end.p50.length - 1] != null ? ` Likely end: about ${Math.round(end.p50[end.p50.length - 1]!)} mm (10–90% range ${Math.round(end.p10[end.p10.length - 1] ?? 0)}–${Math.round(end.p90[end.p90.length - 1] ?? 0)} mm).` : ""}`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={320}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 48, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="label" ticks={ticks} tick={AXIS} stroke="var(--hairline)" tickFormatter={(d: string) => d.split(" ")[1]} />
            <YAxis width={52} tick={AXIS} stroke="var(--hairline)" domain={[0, yTicks[yTicks.length - 1]]} ticks={yTicks} label={{ value: "mm", position: "insideTopLeft", offset: 0, dy: -8, dx: 8, fontSize: 11, fill: "var(--muted)" }} />
            <Area dataKey="range" stroke="none" fill={RANGE_FILL} fillOpacity={1} isAnimationActive={false} activeDot={false} />
            <Area dataKey="band" stroke="none" fill={BAND_FILL} fillOpacity={0.35} isAnimationActive={false} activeDot={false} />
            {s.analogs.map((a) => (
              <Line
                key={a.year}
                dataKey={`a${a.year}`}
                stroke="var(--muted)"
                strokeWidth={1}
                strokeOpacity={0.7}
                dot={false}
                activeDot={false}
                isAnimationActive={false}
                label={(p: { index?: number; x?: number | string; y?: number | string }) =>
                  p.index === last && p.x != null && p.y != null ? (
                    <text key={a.year} x={Number(p.x) + 4} y={Number(p.y) + 3} fontSize={10} fill="var(--muted)">{a.year}</text>
                  ) : (
                    <g key={`${a.year}-${p.index}`} />
                  )
                }
              />
            ))}
            {end && <Area dataKey="fan" stroke="none" fill={THIS_YEAR} fillOpacity={0.16} isAnimationActive={false} activeDot={false} />}
            {end && <Line dataKey="likely" stroke={THIS_YEAR} strokeWidth={1.5} strokeDasharray="1 3" strokeLinecap="round" dot={false} activeDot={false} isAnimationActive={false} />}
            <Line dataKey="normal" stroke="var(--ink-2)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
            <Line dataKey="final" stroke={THIS_YEAR} strokeWidth={2.5} dot={{ r: 2.5, fill: THIS_YEAR, strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
            <Line dataKey="prelim" stroke={THIS_YEAR} strokeWidth={2.5} strokeDasharray="4 3" dot={{ r: 2.5, fill: THIS_YEAR, strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls={false} />
            <Tooltip
              cursor={{ stroke: "var(--hairline)" }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.label === label);
                if (!r) return null;
                const v = s.this_year[r.k];
                return (
                  <div className="chart-tooltip">
                    <b>
                      {s.dekads[0].split("–")[0]} {s.dekads[0].split(" ")[1]} – {r.label.split("–")[1]}
                    </b>
                    {v != null && (
                      <div>
                        {s.year}: <b>{v} mm</b>
                        {r.normal ? `, ${Math.round((v / r.normal) * 100)}% of normal` : ""}
                        {pf != null && r.k >= pf && <span className="hint"> (preliminary)</span>}
                      </div>
                    )}
                    {r.fan && r.k > (end?.from ?? Infinity) && (
                      <div>Likely by then: <b>{r.likely} mm</b> <span className="hint">({r.fan[0]}–{r.fan[1]} in 8 of 10 scenarios)</span></div>
                    )}
                    <div>Normal: {r.normal ?? "–"} mm{r.band && <span className="hint"> · middle third {r.band[0]}–{r.band[1]}</span>}</div>
                    {r.range && <div className="hint">Record: {r.range[0]}–{r.range[1]} mm</div>}
                    {s.analogs.map((a) => (
                      <div key={a.year} className="hint">{a.year}: {a.values[r.k] ?? "–"} mm</div>
                    ))}
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: THIS_YEAR }} /> {s.year}{pf != null && " (dashed: preliminary)"}</span>
        <span><i className="season-legend-dash" /> Normal ({s.base})</span>
        <span><i style={{ background: BAND_FILL, opacity: 0.35 }} /> Near normal (middle third)</span>
        <span><i style={{ background: RANGE_FILL }} /> Driest to wettest since 1981</span>
        {s.analogs.length > 0 && <span><i style={{ background: "var(--muted)", height: 2 }} /> Closest past seasons</span>}
        {end && <span><i style={{ background: THIS_YEAR, opacity: 0.16 }} /> Likely rest of the season (8 in 10 scenarios; dotted: median)</span>}
      </div>
    </div>
  );
}

function ensoDot(e: string | null) {
  if (e !== "El Niño" && e !== "La Niña") return null;
  return <i className="season-enso-dot" style={{ background: e === "El Niño" ? WARM : COOL }} title={e} />;
}

/** How past seasons in the same tercile at this point ended, and the closest of them. */
export function SeasonOutcomes({ o, seasonShort, through }: { o: ProgressOutcomes; seasonShort: string; through: string }) {
  const pct = (n: number) => (o.n ? (n / o.n) * 100 : 0);
  const now = o.category_now == null ? "" : TERCILE_NAME[String(o.category_now)];
  return (
    <div className="season-outcomes">
      <p>
        Of the <b>{o.n}</b> past {seasonShort} seasons that were <b>{now}</b> by {through.split("–")[1].replace(/ \d{4}$/, "")}, how they ended:
      </p>
      {o.n > 0 && <TercileBar t={{ below: pct(o.ended.below), near: pct(o.ended.near), above: pct(o.ended.above) }} />}
      <p className="hint">
        {o.ended.below} below, {o.ended.near} near and {o.ended.above} above normal at the season&apos;s end (terciles of 1991–2020).
      </p>
      <table className="season-analogs">
        <thead>
          <tr>
            <th>Closest past seasons</th>
            <th className="num">% of normal by now</th>
            <th className="num">at the end</th>
            <th>ended</th>
          </tr>
        </thead>
        <tbody>
          {o.analogs.map((a) => (
            <tr key={a.year}>
              <td>{a.year} {ensoDot(a.enso)}{a.enso && a.enso !== "Neutral" && <span className="hint"> {a.enso}</span>}</td>
              <td className="num">{a.to_date_pct ?? "–"}%</td>
              <td className="num">{a.final_pct ?? "–"}%</td>
              <td>{a.final_category == null ? "–" : TERCILE_NAME[String(a.final_category)]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
