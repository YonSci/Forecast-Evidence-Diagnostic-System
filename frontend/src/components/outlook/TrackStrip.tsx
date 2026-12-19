import { useMemo } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Bar, CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import type { TrackAreaDetail, TrackRow, TrackVersion } from "../../api/trackRecord";
import { TERCILE_NAME } from "../../api/seasonProgress";
import { ensoColor } from "../../lib/ensoStyle";
import { DRY_HEX, OUTLOOK_NEAR_HEX, WET_HEX } from "../../lib/rainScales";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const CAT_KEYS = ["below", "near", "above"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2015-05-01" -> "1 May 2015". */
function issuedText(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/**
 * Every past season: the outlook's chances of below, near and above normal
 * as a stacked bar (below at the bottom), what fell as a ring on its segment
 * (filled where the outlook had favoured it), and the season's ENSO phase
 * as a dot under the axis.
 */
export function TrackStrip({ d, version }: { d: TrackAreaDetail; version: TrackVersion }) {
  const rows = useMemo(
    () =>
      d.rows.map((r) => {
        const p = r[version];
        const k = r.obs + 1;
        const lo = CAT_KEYS.slice(0, k).reduce((s, c) => s + p[c], 0);
        const fav = r.favoured[version];
        return { ...r, below: p.below, near: p.near, above: p.above, mark: lo + p[CAT_KEYS[k]] / 2, hit: fav != null && fav === r.obs, fav };
      }),
    [d, version],
  );
  const years = rows.map((r) => r.year);

  return (
    <div>
      <ChartFrame summary={`${d.season_label} outlooks for ${d.name}, ${years[0]} to ${years[years.length - 1]}, ${version === "beforehand" ? "using the ENSO odds a month before" : "knowing the ENSO phase"}: the favoured category fell in ${rows.filter((r) => r.hit).length} of the ${rows.filter((r) => r.fav != null).length} seasons that had one.`}>
        <ResponsiveContainer width="100%" height={250}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 8, right: 12, bottom: 18, left: 0 }} barCategoryGap={1}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <XAxis
              dataKey="year"
              ticks={years}
              interval={0}
              stroke="var(--hairline)"
              tick={(p: { x?: number | string; y?: number | string; payload?: { value: number } }) => {
                const y = p.payload?.value;
                const r = rows.find((x) => x.year === y);
                return (
                  <g transform={`translate(${Number(p.x)},${Number(p.y)})`}>
                    {y != null && y % 5 === 0 && <text dy={12} textAnchor="middle" fontSize={11} fill="var(--muted)">{y}</text>}
                    {r && <circle cy={22} r={3} fill={ensoColor(r.phase)} />}
                  </g>
                );
              }}
            />
            <YAxis width={40} tick={AXIS} stroke="var(--hairline)" domain={[0, 100]} ticks={[0, 33, 67, 100]} tickFormatter={(v: number) => `${v}%`} />
            <ReferenceLine y={d.likely_min_pct} stroke="var(--muted)" strokeDasharray="2 3" />
            <Bar dataKey="below" stackId="p" fill={DRY_HEX} isAnimationActive={false} />
            <Bar dataKey="near" stackId="p" fill={OUTLOOK_NEAR_HEX} isAnimationActive={false} />
            <Bar dataKey="above" stackId="p" fill={WET_HEX} isAnimationActive={false} radius={[2, 2, 0, 0]} />
            <Scatter
              dataKey="mark"
              isAnimationActive={false}
              shape={(p: { cx?: number; cy?: number; payload?: (typeof rows)[number] }) => {
                if (p.cx == null || p.cy == null || !p.payload) return <g />;
                return (
                  <circle cx={p.cx} cy={p.cy} r={4.5} fill={p.payload.hit ? "var(--ink)" : "var(--surface)"} stroke="var(--ink)" strokeWidth={1.8} />
                );
              }}
            />
            <Tooltip
              cursor={{ fill: "var(--neutral-soft)", fillOpacity: 0.5 }}
              content={({ active, payload }) => {
                const r = active && payload?.[0] ? (payload[0].payload as TrackRow & { fav: number | null; hit: boolean }) : null;
                if (!r) return null;
                const p = r[version];
                return (
                  <div className="chart-tooltip">
                    <b>{d.season_label.split(" ")[0]} {r.year}</b> <span className="hint">({r.phase})</span>
                    {version === "beforehand" && (
                      <div className="hint">
                        ENSO odds on {issuedText(r.issued)} (ONI {r.oni_season}{" "}
                        {r.oni > 0 ? "+" : ""}{r.oni.toFixed(1)}): El Niño {r.enso_odds.el_nino}%, neutral {r.enso_odds.neutral}%, La Niña {r.enso_odds.la_nina}%
                      </div>
                    )}
                    <div>Outlook: below {p.below}% · near {p.near}% · above {p.above}%</div>
                    <div>
                      Favoured: <b>{r.fav == null ? "none (no category reached " + d.likely_min_pct + "%)" : TERCILE_NAME[String(r.fav)]}</b>
                    </div>
                    <div>
                      Came: <b>{TERCILE_NAME[String(r.obs)]}</b>
                      {r.fav != null && (r.hit ? " — as favoured" : " — not the favoured one")}
                    </div>
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i style={{ background: DRY_HEX }} /> Below normal</span>
        <span><i style={{ background: OUTLOOK_NEAR_HEX }} /> Near normal</span>
        <span><i style={{ background: WET_HEX }} /> Above normal</span>
        <span><i className="onset-dot" style={{ background: "var(--ink)" }} /> What came, as favoured</span>
        <span><i className="onset-dot" style={{ background: "var(--surface)", border: "1.8px solid var(--ink)" }} /> What came, otherwise</span>
        <span><i className="onset-legend-rule" /> {d.likely_min_pct}% (a category favoured)</span>
        <span className="hint">Dots under the years: ENSO phase (red El Niño, blue La Niña, gray neutral)</span>
      </div>
    </div>
  );
}
