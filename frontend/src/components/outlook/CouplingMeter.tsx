import { useMemo } from "react";
import { listText } from "../../lib/format";
import { ChartFrame } from "../charts/ChartFrame";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EnsoDiagnostics } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

const RANGE = 3;
const SERIES = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)"];
const HISTORY = 36;

const VERDICT: Record<string, string> = {
  strong: "Strongly coupled",
  coupled: "Coupled",
  weak: "Weakly coupled",
  none: "Not coupled yet",
  neutral: "No event",
};

/** A -3..+3 track with the 0 line, the ±0.5 "responding" band and a marker. */
function Track({ value }: { value: number | null }) {
  const pos = (v: number) => `${((Math.max(-RANGE, Math.min(RANGE, v)) + RANGE) / (2 * RANGE)) * 100}%`;
  return (
    <div className="couple-track" aria-hidden="true">
      <div className="couple-zone cool" style={{ left: 0, width: pos(-0.5) }} />
      <div className="couple-zone warm" style={{ left: pos(0.5), right: 0 }} />
      <div className="couple-zero" />
      {value != null && (
        <div className="couple-marker" style={{ left: pos(value), background: value >= 0.5 ? WARM : value <= -0.5 ? COOL : "var(--neutral-ev)" }} />
      )}
    </div>
  );
}

/**
 * Ocean-atmosphere coupling: the SOI, cloudiness at the date line and the
 * trade winds, each turned so right = El Niño-like, with the verdict, and
 * their last 36 months.
 */
export function CouplingMeter({ data }: { data: EnsoDiagnostics }) {
  const c = data.coupling;
  const byKey = Object.fromEntries(c.items.map((i) => [i.key, i]));
  const rows = useMemo(() => {
    const n = data.months.length;
    const start = Math.max(0, n - HISTORY);
    return data.months.slice(start).map((m, k) => {
      const r: Record<string, number | string | null> = { m };
      data.atmosphere.forEach((a) => {
        const v = a.values[start + k];
        r[a.key] = v == null ? null : v * a.el_nino_sign;
      });
      return r;
    });
  }, [data]);
  const ticks = rows.map((r) => r.m as string).filter((m) => m.endsWith("-01") || m.endsWith("-07"));

  return (
    <div className="couple-grid">
      <div className="card couple-card">
        <div className={`couple-verdict v-${c.verdict}`}>
          {VERDICT[c.verdict]}
          {c.phase && c.phase !== "Neutral" && <span className="hint"> · {c.agree} of {c.of} responding to {c.phase}</span>}
        </div>
        <p className="couple-text">{c.text}</p>
        <div className="couple-scale hint" aria-hidden="true">
          <span>La Niña-like</span>
          <span>El Niño-like</span>
        </div>
        {data.atmosphere.map((a) => {
          const item = byKey[a.key];
          return (
            <div key={a.key} className="couple-row">
              <div className="couple-label">
                <b>{a.label}</b>
                <span className="hint">{a.where}</span>
              </div>
              <Track value={item?.el_nino_like ?? null} />
              <div className="couple-value">
                {item?.value_3m != null ? signed(item.value_3m, 1) : "—"}
                <span className="hint">σ</span>
              </div>
            </div>
          );
        })}
        <p className="hint" style={{ marginTop: 10 }}>
          Standardised anomalies (σ), averaged over the last 3 months{c.items[0] ? ` to ${monthLabel(c.items[0].through)}` : ""}. Each is
          plotted so that right means El Niño-like: negative SOI, less outgoing long-wave radiation (more cloud), weaker trades.
          Beyond ±0.5 σ in the event&apos;s direction counts as responding.
        </p>
      </div>
      <div className="card couple-card">
        <div className="card-head" style={{ marginBottom: 6 }}>
          <h3>Last {HISTORY} months</h3>
          <div className="plume-legend">
            {data.atmosphere.map((a, i) => (
              <span key={a.key}><i style={{ background: SERIES[i], height: 3 }} /> {a.short}</span>
            ))}
          </div>
        </div>
        <ChartFrame summary={`The last ${rows.length} months of ${listText(data.atmosphere.map((a) => a.short))}, each turned so that positive means El Niño-like. Latest: ${data.atmosphere.map((a) => { const v = rows[rows.length - 1]?.[a.key]; return `${a.short} ${typeof v === "number" ? signed(v, 1) : "no value"}`; }).join(", ")}.`}>
          <ResponsiveContainer width="100%" height={250}>
            <LineChart accessibilityLayer={false} data={rows} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--hairline)" />
              <ReferenceLine y={0} stroke="var(--muted)" />
              <ReferenceLine y={0.5} stroke="var(--muted)" strokeDasharray="4 4" />
              <ReferenceLine y={-0.5} stroke="var(--muted)" strokeDasharray="4 4" />
              <XAxis dataKey="m" ticks={ticks} tickFormatter={(m) => monthLabel(m, true)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
              <YAxis width={36} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" tickFormatter={(v) => signed(v, 0)} />
              <Tooltip
                content={({ active, label }) => {
                  if (!active || !label) return null;
                  const r = rows.find((x) => x.m === label);
                  return (
                    <div className="chart-tooltip">
                      <b>{monthLabel(String(label))}</b>
                      {data.atmosphere.map((a, i) => {
                        const v = r?.[a.key] as number | null;
                        return (
                          <div key={a.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ width: 10, height: 2, background: SERIES[i], display: "inline-block" }} />
                            {a.short}: {v == null ? "—" : `${signed(v * a.el_nino_sign, 1)} σ`}
                            <span className="hint">(as published)</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              {data.atmosphere.map((a, i) => (
                <Line key={a.key} dataKey={a.key} name={a.short} stroke={SERIES[i]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </ChartFrame>
        <p className="hint">Up = El Niño-like, down = La Niña-like (signs flipped where needed; the tooltip gives published values).</p>
      </div>
    </div>
  );
}
