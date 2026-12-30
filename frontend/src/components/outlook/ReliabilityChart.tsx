import { CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame } from "../charts/ChartFrame";
import type { ReliabilityBin } from "../../api/trackRecord";
import { THIRD, verdict } from "../../lib/reliability";
import { REL_CHART_EN } from "../../lib/reliabilityText";
import type { RelChartText } from "../../lib/reliabilityText";

const AXIS = { fontSize: 11, fill: "var(--muted)" };
const TICKS = [0, 20, 40, 60, 80, 100];

function LineSwatch({ dash }: { dash: string }) {
  return (
    <svg className="rel-legend-line" width="24" height="6" aria-hidden="true">
      <line x1="0" y1="3" x2="24" y2="3" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray={dash} />
    </svg>
  );
}

function rangeText(b: ReliabilityBin): string {
  return b.observed_lo90 == null || b.observed_hi90 == null ? "" : `${b.observed_lo90}–${b.observed_hi90}%`;
}

/**
 * Reliability diagram: each group of chances at its average (across) against
 * how often that category came (up), with a 90% range from resampling
 * seasons. On the diagonal the chances meant what they said; at the
 * dotted third they carried no information.
 */
export function ReliabilityChart({ bins, label, t = REL_CHART_EN }: { bins: ReliabilityBin[]; label: string; t?: RelChartText }) {
  const pts = bins
    .filter((b) => b.n > 0 && b.mean_pct != null && b.observed_pct != null)
    .map((b) => ({ ...b, x: b.mean_pct as number, y: b.observed_pct as number, v: verdict(b) }));
  const summary = t.summary(label, pts.map((p) => t.point(p.x, p.y, p.v === "few" ? null : rangeText(p), t.verdicts[p.v])));

  return (
    <div>
      <ChartFrame summary={summary}>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart accessibilityLayer={false} margin={{ top: 10, right: 16, bottom: 22, left: 4 }}>
            <CartesianGrid stroke="var(--hairline)" />
            <XAxis
              type="number"
              dataKey="x"
              domain={[0, 100]}
              ticks={TICKS}
              tick={AXIS}
              stroke="var(--hairline)"
              tickFormatter={(v: number) => `${v}%`}
              label={{ value: t.xLabel, position: "insideBottom", offset: -14, fontSize: 11, fill: "var(--muted)" }}
            />
            <YAxis
              type="number"
              dataKey="y"
              domain={[0, 100]}
              ticks={TICKS}
              width={42}
              tick={AXIS}
              stroke="var(--hairline)"
              tickFormatter={(v: number) => `${v}%`}
            />
            <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="5 4" />
            <ReferenceLine y={THIRD} stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="1 3" />
            {pts.map((p) =>
              p.observed_lo90 == null || p.observed_hi90 == null ? null : (
                <ReferenceLine
                  key={`r${p.lo}`}
                  segment={[{ x: p.x, y: p.observed_lo90 }, { x: p.x, y: p.observed_hi90 }]}
                  stroke="var(--accent)"
                  strokeWidth={2}
                  strokeOpacity={0.55}
                />
              ),
            )}
            <Scatter
              data={pts}
              isAnimationActive={false}
              shape={(s: { cx?: number; cy?: number; payload?: (typeof pts)[number] }) => {
                if (s.cx == null || s.cy == null || !s.payload) return <g />;
                const few = s.payload.v === "few";
                return (
                  <g>
                    <circle cx={s.cx} cy={s.cy} r={14} fill="transparent" />
                    <circle cx={s.cx} cy={s.cy} r={5.5} fill={few ? "var(--surface)" : "var(--accent)"} stroke={few ? "var(--accent)" : "var(--surface)"} strokeWidth={2} />
                  </g>
                );
              }}
            />
            <Tooltip
              cursor={false}
              content={({ active, payload }) => {
                const p = active && payload?.[0] ? (payload[0].payload as (typeof pts)[number]) : null;
                if (!p) return null;
                return (
                  <div className="chart-tooltip">
                    <b>{t.tipTitle(p.lo, p.hi)}</b>
                    <div>{t.tipGiven(p.n, p.seasons, p.x)}</div>
                    <div>{t.tipCame(p.y, p.v === "few" ? null : rangeText(p))}</div>
                    <div className="hint">{t.verdicts[p.v]}</div>
                  </div>
                );
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-legend">
        <span><i className="onset-dot" style={{ background: "var(--accent)" }} /> {t.legGroup}</span>
        <span><i className="onset-dot" style={{ background: "var(--surface)", border: "2px solid var(--accent)" }} /> {t.legFew}</span>
        <span><i className="rel-legend-range" /> {t.legRange}</span>
        <span><LineSwatch dash="5 4" /> {t.legDiagonal}</span>
        <span><LineSwatch dash="1 3" /> {t.legThird}</span>
      </div>
    </div>
  );
}
