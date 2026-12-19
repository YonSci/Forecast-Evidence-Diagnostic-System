import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame } from "../charts/ChartFrame";
import type { RegionDetail } from "../../api/regions";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

const NEUTRAL_BAR = "#a3a8b0";
const AXIS = { fontSize: 11, fill: "var(--muted)" };
const CAT = { "-1": "below normal", "0": "near normal", "1": "above normal" } as const;

function fill(enso: string | null): string {
  return enso === "El Niño" ? WARM : enso === "La Niña" ? COOL : NEUTRAL_BAR;
}

/** The region's seasonal rainfall in every year vs normal, coloured by ENSO phase. */
export function RegionYearsChart({ detail }: { detail: RegionDetail }) {
  const rows = detail.years.map((y) => ({ ...y, v: y.anom_pct }));
  const vals = rows.map((r) => r.v ?? 0);
  const lim = Math.max(30, Math.ceil(Math.max(...vals.map(Math.abs)) / 10) * 10);
  const known = rows.filter((r) => r.v != null);
  const dry = known.reduce<(typeof rows)[number] | null>((b, r) => (!b || (r.v ?? 0) < (b.v ?? 0) ? r : b), null);
  const wet = known.reduce<(typeof rows)[number] | null>((b, r) => (!b || (r.v ?? 0) > (b.v ?? 0) ? r : b), null);
  const latest = known[known.length - 1];
  const summary = known.length
    ? `${detail.season_label.split(" ")[0]} rainfall in ${detail.name} every year from ${rows[0].year} against the ${detail.normal_mm} mm normal: ${latest.year} ${signed(latest.v ?? 0, 0)}%; driest ${dry!.year} (${signed(dry!.v ?? 0, 0)}%), wettest ${wet!.year} (${signed(wet!.v ?? 0, 0)}%). Bars are coloured by ENSO phase.`
    : `No ${detail.season_label.split(" ")[0]} rainfall record here.`;
  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={210}>
          <BarChart accessibilityLayer={false} data={rows} margin={{ top: 8, right: 8, bottom: 4, left: 0 }} barCategoryGap={1}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis dataKey="year" ticks={rows.filter((r) => r.year % 5 === 0).map((r) => r.year)} tick={AXIS} stroke="var(--hairline)" />
            <YAxis width={44} domain={[-lim, lim]} tickFormatter={(v) => `${signed(v, 0)}%`} tick={AXIS} stroke="var(--hairline)" />
            <ReferenceLine y={0} stroke="var(--muted)" />
            <Tooltip
              cursor={{ fill: "var(--hairline)" }}
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const r = rows.find((x) => x.year === Number(label));
                if (!r) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{detail.season_label.split(" ")[0]} {r.year}</b>
                    <div>
                      {r.mm} mm, {signed(r.anom_pct ?? 0, 0)}% vs normal
                      {r.category != null && ` (${CAT[String(r.category) as keyof typeof CAT]})`}
                    </div>
                    <div className="hint">{r.enso ? `${r.enso}${r.strength && r.enso !== "Neutral" ? ` (${r.strength})` : ""}` : "ENSO phase not classified"}</div>
                  </div>
                );
              }}
            />
            <Bar dataKey="v" isAnimationActive={false} radius={[2, 2, 0, 0]}>
              {rows.map((r) => (
                <Cell key={r.year} fill={fill(r.enso)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: WARM }} /> El Niño season</span>
        <span><i style={{ background: COOL }} /> La Niña</span>
        <span><i style={{ background: NEUTRAL_BAR }} /> Neutral</span>
        <span className="hint">Normal: {detail.normal_mm} mm (1991–2020)</span>
      </div>
    </div>
  );
}
