import { useMemo, useState } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EnsoOutlook } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { signed } from "../../lib/oceanFormat";

type Index = "nino34" | "dmi";

const INDEX: Record<Index, { label: string; threshold: number; warm: string; cool: string }> = {
  nino34: { label: "Niño 3.4", threshold: 0.5, warm: "El Niño", cool: "La Niña" },
  dmi: { label: "Indian Ocean Dipole (DMI)", threshold: 0.4, warm: "positive IOD", cool: "negative IOD" },
};

const ym = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y * 12 + m - 1;
};
const label = (i: number) => monthLabel(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, true);

/**
 * NMME plume: the last 12 observed months, each model's ensemble-mean
 * forecast (thin gray), and the NMME multi-model mean (heavy), for Niño 3.4
 * or the DMI. Belg and Kiremt months are shaded.
 */
export function NmmePlume({ data }: { data: EnsoOutlook }) {
  const [index, setIndex] = useState<Index>("nino34");
  const [hover, setHover] = useState<string | null>(null);
  const meta = INDEX[index];

  const rows = useMemo(() => {
    const out = new Map<number, Record<string, number | null>>();
    const row = (i: number) => {
      if (!out.has(i)) out.set(i, { x: i });
      return out.get(i)!;
    };
    const obs = data.observed;
    if (obs) obs.months.forEach((m, k) => (row(ym(m)).obs = obs[index][k]));
    data.targets.forEach((m, k) => {
      const r = row(ym(m));
      r.mean = data.mean[index][k];
      data.models.forEach((md) => (r[md.key] = md[index][k]));
    });
    // Join the mean to the last observed month so the line is continuous.
    if (obs && obs.months.length) {
      const last = row(ym(obs.months[obs.months.length - 1]));
      if (last.mean == null) last.mean_join = last.obs;
      const first = row(ym(data.targets[0]));
      first.mean_join = first.mean;
    }
    return [...out.values()].sort((a, b) => (a.x as number) - (b.x as number));
  }, [data, index]);

  const xs = rows.map((r) => r.x as number);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const vals = rows.flatMap((r) => Object.entries(r).filter(([k]) => k !== "x").map(([, v]) => v)).filter((v): v is number => v != null);
  const lo = Math.floor(Math.min(-meta.threshold - 0.5, ...vals) * 2) / 2;
  const hi = Math.ceil(Math.max(meta.threshold + 0.5, ...vals) * 2) / 2;
  const step = hi - lo > 4 ? 1 : 0.5;
  const yTicks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) yTicks.push(Number(t.toFixed(1)));

  // Ethiopian seasons inside the plotted range.
  const bands: { x1: number; x2: number; name: string }[] = [];
  for (let y = Math.floor(x0 / 12); y <= Math.floor(x1 / 12); y++) {
    for (const [a, b, name] of [[1, 4, "Belg"], [5, 8, "Kiremt"]] as const) {
      const s = y * 12 + a;
      const e = y * 12 + b;
      if (e >= x0 && s <= x1) bands.push({ x1: Math.max(s, x0) - 0.5, x2: Math.min(e, x1) + 0.5, name: `${name} ${y}` });
    }
  }
  const runX = ym(data.targets[0]);

  return (
    <div className="card outlook-plume-card">
      <div className="card-head">
        <div className="scope-toggle" role="group" aria-label="Index">
          {(Object.keys(INDEX) as Index[]).map((k) => (
            <button key={k} className={index === k ? "active" : ""} aria-pressed={index === k} onClick={() => setIndex(k)}>
              {k === "nino34" ? "ENSO (Niño 3.4)" : "IOD (DMI)"}
            </button>
          ))}
        </div>
        <div className="plume-legend" aria-hidden="true">
          <span><i className="lg-obs" /> Observed</span>
          <span><i className="lg-mean" /> NMME mean</span>
          <span><i className="lg-model" /> Single models ({data.models.length})</span>
        </div>
      </div>
      <ChartFrame summary={`${meta.label} forecasts from ${data.models.length} NMME models, with the last observed months. Multi-model mean: ${data.targets.map((m, k) => `${monthLabel(m, true)} ${data.mean[index][k] == null ? "no value" : signed(data.mean[index][k]!, 1)}`).join(", ")} °C. Beyond ±${meta.threshold} counts as ${meta.warm} or ${meta.cool}.`}>
        <ResponsiveContainer width="100%" height={330}>
          <LineChart accessibilityLayer={false} data={rows} margin={{ top: 16, right: 18, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            {bands.map((b) => (
              <ReferenceArea key={b.name} x1={b.x1} x2={b.x2} fill="var(--accent)" fillOpacity={0.07} stroke="none" ifOverflow="hidden"
                label={{ value: b.name, position: "insideTop", fontSize: 11, fill: "var(--muted)" }} />
            ))}
            <ReferenceLine y={meta.threshold} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={-meta.threshold} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={0} stroke="var(--hairline)" />
            <ReferenceLine x={runX - 0.5} stroke="var(--muted)" strokeDasharray="2 3"
              label={{ value: "forecast →", position: "insideTopRight", fontSize: 11, fill: "var(--muted)", dy: 14 }} />
            <XAxis dataKey="x" type="number" domain={[x0 - 0.5, x1 + 0.5]} ticks={xs.filter((x) => x % 2 === 0)} tickFormatter={label}
              tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <YAxis domain={[lo, hi]} ticks={yTicks} tickFormatter={(v) => signed(v, step < 1 ? 1 : 0)} width={44}
              tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <Tooltip
              content={({ active, label: x }) => {
                if (!active || x == null) return null;
                const r = rows.find((row) => row.x === x);
                if (!r) return null;
                const models = data.models.filter((m) => r[m.key] != null).sort((a, b) => (r[b.key] as number) - (r[a.key] as number));
                return (
                  <div className="chart-tooltip">
                    <b>{label(Number(x))}</b>
                    {r.obs != null && <div>Observed: {signed(r.obs, 2)} °C</div>}
                    {r.mean != null && <div><b style={{ display: "inline" }}>NMME mean: {signed(r.mean, 2)} °C</b></div>}
                    {models.map((m) => (
                      <div key={m.key} className="hint">{m.label}: {signed(r[m.key] as number, 2)}</div>
                    ))}
                  </div>
                );
              }}
            />
            {data.models.map((m) => (
              <Line key={m.key} dataKey={m.key} name={m.label} stroke={hover === m.key ? "var(--ink)" : "var(--neutral-ev)"}
                strokeOpacity={hover && hover !== m.key ? 0.35 : 0.85} strokeWidth={hover === m.key ? 2.5 : 1.25} dot={false}
                activeDot={false} isAnimationActive={false} connectNulls={false} />
            ))}
            <Line dataKey="mean_join" stroke="var(--accent)" strokeWidth={3} strokeDasharray="3 3" dot={false} activeDot={false}
              isAnimationActive={false} connectNulls legendType="none" />
            <Line dataKey="mean" name="NMME mean" stroke="var(--accent)" strokeWidth={3} dot={{ r: 2.5, fill: "var(--accent)" }}
              activeDot={{ r: 5 }} isAnimationActive={false} />
            <Line dataKey="obs" name="Observed" stroke="var(--ink)" strokeWidth={2.5} dot={{ r: 2.5, fill: "var(--ink)" }}
              activeDot={{ r: 5 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>
      <div className="plume-models" role="group" aria-label="Highlight a model">
        <span className="hint">Highlight a model:</span>
        {data.models.map((m) => (
          <button key={m.key} type="button" className={`enso-event-chip${hover === m.key ? " on" : ""}`} aria-pressed={hover === m.key}
            onClick={() => setHover(hover === m.key ? null : m.key)}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        {meta.label} anomaly, °C (1991–2020 base). Dashed lines: ±{meta.threshold} °C, the {meta.warm} / {meta.cool} thresholds. NMME run
        of {monthLabel(data.run)}; each line is one model&apos;s ensemble mean, so the spread between lines understates the real
        uncertainty, which the probabilities above include. Shaded: Belg (Feb–May) and Kiremt (Jun–Sep).
      </p>
    </div>
  );
}
