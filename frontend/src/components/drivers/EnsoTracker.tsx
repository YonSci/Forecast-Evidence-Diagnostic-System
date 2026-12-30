import type { EnsoAlert, EnsoEvents, EnsoPhase, EnsoStage, EnsoStageKey, EnsoStrength, EnsoWeekly } from "../../api/drivers";
import { dayLabel, monthLabel, signed } from "../../lib/oceanFormat";
import type { EnsoDiagnostics } from "../../api/outlook";
import { useFetch } from "../../hooks/useFetch";
import { COOL, WARM, phaseFill, phaseName } from "../../lib/ensoStyle";

// --- Gauge -----------------------------------------------------------------

const G_MIN = -3;
const G_MAX = 3;
const CX = 180;
const CY = 172;
const R_OUT = 148;
const R_IN = 106;
const GAP = 0.012; // radians trimmed off each band end: a thin surface gap between bands

type Band = { from: number; to: number; phase: EnsoPhase; strength: EnsoStrength | null };
const BANDS: Band[] = [
  { from: -3, to: -2, phase: "La Niña", strength: "very strong" },
  { from: -2, to: -1.5, phase: "La Niña", strength: "strong" },
  { from: -1.5, to: -1, phase: "La Niña", strength: "moderate" },
  { from: -1, to: -0.5, phase: "La Niña", strength: "weak" },
  { from: -0.5, to: 0.5, phase: "Neutral", strength: null },
  { from: 0.5, to: 1, phase: "El Niño", strength: "weak" },
  { from: 1, to: 1.5, phase: "El Niño", strength: "moderate" },
  { from: 1.5, to: 2, phase: "El Niño", strength: "strong" },
  { from: 2, to: 3, phase: "El Niño", strength: "very strong" },
];

const clampG = (v: number) => Math.max(G_MIN, Math.min(G_MAX, v));
/** π at -3 (left) .. 0 at +3 (right), over the top. */
const angle = (v: number) => Math.PI * (1 - (clampG(v) - G_MIN) / (G_MAX - G_MIN));
const pt = (a: number, r: number) => [CX + r * Math.cos(a), CY - r * Math.sin(a)] as const;
const f = (n: number) => n.toFixed(2);

function bandPath(b: Band): string {
  const a0 = angle(b.from) - GAP;
  const a1 = angle(b.to) + GAP;
  const [x0, y0] = pt(a0, R_OUT);
  const [x1, y1] = pt(a1, R_OUT);
  const [x2, y2] = pt(a1, R_IN);
  const [x3, y3] = pt(a0, R_IN);
  return `M${f(x0)} ${f(y0)} A${R_OUT} ${R_OUT} 0 0 1 ${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)} A${R_IN} ${R_IN} 0 0 0 ${f(x3)} ${f(y3)} Z`;
}

function bandFill(b: Band): string {
  const s = phaseFill(b.phase, b.strength).background as string;
  return s;
}

function Sparkline({ weekly }: { weekly: EnsoWeekly }) {
  const pts = weekly.recent;
  if (pts.length < 2) return null;
  const W = 560;
  const H = 50;
  const vals = pts.map((p) => p.value);
  const lo = Math.min(-0.5, ...vals);
  const hi = Math.max(0.5, ...vals);
  const x = (i: number) => 6 + (i * (W - 12)) / (pts.length - 1);
  const y = (v: number) => 6 + ((hi - v) * (H - 12)) / (hi - lo || 1);
  const line = pts.map((p, i) => `${f(x(i))},${f(y(p.value))}`).join(" ");
  return (
    <svg className="enso-spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Weekly Niño 3.4, last ${pts.length} weeks: ${pts.map((p) => signed(p.value, 1)).join(", ")} °C`}>
      <line x1={0} x2={W} y1={y(0.5)} y2={y(0.5)} className="enso-spark-thr" />
      <line x1={0} x2={W} y1={y(-0.5)} y2={y(-0.5)} className="enso-spark-thr" />
      <polyline points={line} className="enso-spark-line" />
      {pts.map((p, i) => (
        <g key={p.week}>
          <circle cx={x(i)} cy={y(p.value)} r={i === pts.length - 1 ? 4 : 2.5} className={i === pts.length - 1 ? "enso-spark-last" : "enso-spark-dot"} />
          {/* generous invisible hit target for the hover title */}
          <circle cx={x(i)} cy={y(p.value)} r={10} fill="transparent">
            <title>{`Week of ${dayLabel(p.week)}: ${signed(p.value, 1)} °C`}</title>
          </circle>
        </g>
      ))}
    </svg>
  );
}

export function EnsoGauge({ stage, weekly }: { stage: EnsoStage; weekly: EnsoWeekly | null | undefined }) {
  const v = stage.oni.value;
  const a = angle(v);
  const [nx, ny] = pt(a, R_OUT - 8);
  const wk = weekly ?? null;
  const wa = wk ? angle(wk.value) : null;
  const label = phaseName(stage.phase, stage.strength);
  const offScale = Math.abs(v) > G_MAX;
  const ticks = [-3, -2, -1, 0, 1, 2, 3];
  return (
    <div className="card enso-gauge-card">
      <div className="enso-card-title">ENSO now</div>
      <svg
        className="enso-gauge"
        viewBox="0 0 360 262"
        role="img"
        aria-label={`ENSO gauge: ONI ${stage.oni.season} ${signed(v, 1)} °C, ${label}.${wk ? ` Latest week ${signed(wk.value, 1)} °C.` : ""}`}
      >
        {BANDS.map((b) => (
          <path key={b.from} d={bandPath(b)} fill={bandFill(b)}>
            <title>{`${phaseName(b.phase, b.strength)}: ${signed(b.from, 1)} to ${signed(b.to, 1)} °C`}</title>
          </path>
        ))}
        {ticks.map((t) => {
          const [tx, ty] = pt(angle(t), R_OUT + 13);
          return (
            <text key={t} x={tx} y={ty} className="enso-gauge-tick" textAnchor="middle" dominantBaseline="middle">
              {t === 0 ? "0" : signed(t, 0)}
            </text>
          );
        })}
        <text x={CX - (R_OUT + R_IN) / 2} y={CY + 20} className="enso-gauge-zone" textAnchor="middle" fill={COOL}>
          La Niña
        </text>
        <text x={CX + (R_OUT + R_IN) / 2} y={CY + 20} className="enso-gauge-zone" textAnchor="middle" fill={WARM}>
          El Niño
        </text>
        {wa != null && wk && (
          <g>
            {(() => {
              // Inside the arc, pointing out at the band: clear of the tick labels.
              const [px, py] = pt(wa, R_IN - 2);
              const [l1x, l1y] = pt(wa + 0.06, R_IN - 16);
              const [l2x, l2y] = pt(wa - 0.06, R_IN - 16);
              return <polygon points={`${f(px)},${f(py)} ${f(l1x)},${f(l1y)} ${f(l2x)},${f(l2y)}`} className="enso-gauge-week" />;
            })()}
            <title>{`Latest week (${dayLabel(wk.week)}): ${signed(wk.value, 1)} °C`}</title>
          </g>
        )}
        <line x1={CX} y1={CY} x2={nx} y2={ny} className="enso-gauge-needle" />
        <circle cx={CX} cy={CY} r={7} className="enso-gauge-hub" />
        <text x={CX} y={CY + 42} className="enso-gauge-value" textAnchor="middle">
          {signed(v, 1)} °C{offScale ? "+" : ""}
        </text>
        <text x={CX} y={CY + 64} className="enso-gauge-phase" textAnchor="middle">
          {label}
        </text>
        <text x={CX} y={CY + 82} className="enso-gauge-sub" textAnchor="middle">
          ONI {stage.oni.season}
        </text>
      </svg>
      <div className="enso-gauge-legend">
        <span>
          <span className="enso-key-needle" aria-hidden="true" /> Needle: ONI, 3-month mean ({stage.oni.season})
        </span>
        {wk && (
          <span>
            <span className="enso-key-week" aria-hidden="true" /> Latest week ({dayLabel(wk.week)}, fixed 1991–2020 base): <b>{signed(wk.value, 1)} °C</b>
          </span>
        )}
        <span>
          Latest month ({monthLabel(stage.monthly.month, "short")}): <b>{signed(stage.monthly.value, 1)} °C</b>
        </span>
      </div>
      {wk && (
        <div className="enso-spark-wrap">
          <div className="enso-spark-title">Weekly Niño 3.4, last {wk.recent.length} weeks (dashed = ±0.5 °C)</div>
          <Sparkline weekly={wk} />
        </div>
      )}
    </div>
  );
}

// --- Stage tracker ----------------------------------------------------------

const STEPS: { key: EnsoStageKey; label: string }[] = [
  { key: "emerging", label: "Emerging" },
  { key: "onset", label: "Onset" },
  { key: "growing", label: "Growing" },
  { key: "peak", label: "Near peak" },
  { key: "decaying", label: "Decaying" },
  { key: "ended", label: "Ended" },
];

const STAGE_TEXT: Record<EnsoStageKey, string> = {
  neutral: "Niño 3.4 is within ±0.5 °C and no event is starting or ending.",
  emerging: "The ONI is still neutral, but the latest weekly Niño 3.4 is beyond ±0.5 °C: an event may be starting.",
  onset: "The ONI is beyond ±0.5 °C, but for fewer than the 5 overlapping seasons NOAA requires for an episode.",
  growing: "An episode is under way and the ONI moved at least 0.3 °C further from zero over the last 3 months.",
  peak: "An episode is under way and the ONI changed by less than 0.3 °C over the last 3 months: near its peak.",
  decaying: "An episode is under way and the ONI is falling back towards zero.",
  ended: "The ONI has returned within ±0.5 °C after an episode in the last 3 months.",
};

function AlertBox({ alert }: { alert: EnsoAlert }) {
  const roni = useFetch<EnsoDiagnostics>("/api/drivers/enso-diagnostics").data?.roni;
  const s = alert.status.toLowerCase();
  const tone = s.includes("niño") || s.includes("nino") ? "warm" : s.includes("niña") || s.includes("nina") ? "cool" : "neutral";
  return (
    <div className={`enso-alert enso-alert-${tone}`}>
      <div className="enso-alert-head">
        <span className="enso-card-title">NOAA ENSO alert</span>
        <span className="enso-alert-status">{alert.status}</span>
      </div>
      {alert.synopsis && <p>{alert.synopsis}</p>}
      {roni?.latest != null && (
        <p className="enso-alert-roni">
          <b>RONI {signed(roni.latest, 1)} °C</b> ({roni.latest_season}): the relative ONI, NOAA&apos;s official ENSO index since
          February 2026. The ONI ({signed(roni.latest_oni ?? 0, 1)} °C) is kept here because the past seasons on this site are
          classed by it.
        </p>
      )}
      <p className="hint">
        {alert.issued && <>CPC ENSO discussion of {dayLabel(alert.issued)}</>}
        {alert.next_update && <> · next update {dayLabel(alert.next_update)}</>} ·{" "}
        <a href={alert.url} target="_blank" rel="noreferrer">
          read it
        </a>
      </p>
    </div>
  );
}

export function EnsoStageCard({ stage, alert }: { stage: EnsoStage; alert: EnsoAlert | null | undefined }) {
  const idx = STEPS.findIndex((s) => s.key === stage.stage);
  const ep = stage.episode;
  const t = stage.typical;
  const opposite = t?.phase === "El Niño" ? "La Niña" : "El Niño";
  return (
    <div className="card enso-stage-card">
      <div className="enso-card-title">Event stage</div>
      <div className="enso-stage-now">
        {stage.stage_label}
        {ep && <span className="enso-stage-ep"> · {ep.name} {ep.phase}</span>}
      </div>
      <ol className="enso-steps" aria-label="ENSO event stages">
        {STEPS.map((s, i) => (
          <li key={s.key} className={i === idx ? "current" : idx >= 0 && i < idx && i > 0 ? "done" : undefined} aria-current={i === idx ? "step" : undefined}>
            <span className="enso-step-dot" aria-hidden="true" />
            <span className="enso-step-label">{s.label}</span>
          </li>
        ))}
      </ol>
      <p className="enso-stage-text">{STAGE_TEXT[stage.stage]}</p>
      <dl className="enso-facts">
        {ep && (
          <>
            <dt>Episode</dt>
            <dd>
              {ep.name} {ep.phase}, from {ep.start_season}
              {ep.ongoing ? `, ${ep.months_since_start} months so far` : ` to ${ep.end_season}`}
            </dd>
            <dt>{ep.ongoing ? "Peak so far" : "Peak"}</dt>
            <dd>
              <span className="enso-fact-swatch" style={phaseFill(ep.phase, ep.strength)}>
                {signed(ep.peak, 1)} °C
              </span>{" "}
              {ep.peak_season} ({ep.strength})
            </dd>
          </>
        )}
        {stage.trend_3mo != null && (
          <>
            <dt>3-month change</dt>
            <dd>{signed(stage.trend_3mo, 1)} °C in the ONI</dd>
          </>
        )}
        {stage.consecutive_seasons > 0 && (
          <>
            <dt>Seasons beyond ±0.5</dt>
            <dd>{stage.consecutive_seasons} in a row (NOAA episode needs 5)</dd>
          </>
        )}
      </dl>
      {t && (
        <p className="enso-typical">
          <b>What history suggests.</b> The {t.n} completed {t.phase} episodes since 1950
          {t.min_abs_peak > 0.5 ? ` that peaked at ${signed(t.phase === "El Niño" ? t.min_abs_peak : -t.min_abs_peak, 1)} °C or beyond` : ""} returned to
          neutral a median of {t.median_months_peak_to_neutral} months after their peak (range {t.range_months_peak_to_neutral[0]}–
          {t.range_months_peak_to_neutral[1]}); {t.followed_by_opposite_within_12mo.length} of {t.n} were followed by {opposite} within a
          year{t.followed_by_opposite_within_12mo.length ? ` (${t.followed_by_opposite_within_12mo.join(", ")})` : ""}. A guide from past
          events, not a forecast.
        </p>
      )}
      {alert && <AlertBox alert={alert} />}
    </div>
  );
}

/** Gauge + stage tracker, side by side. Renders nothing for a cache without a stage. */
export function EnsoTracker({ data }: { data: EnsoEvents }) {
  if (!data.stage) return null;
  return (
    <div className="grid-2 enso-tracker">
      <EnsoGauge stage={data.stage} weekly={data.weekly} />
      <EnsoStageCard stage={data.stage} alert={data.alert} />
    </div>
  );
}
