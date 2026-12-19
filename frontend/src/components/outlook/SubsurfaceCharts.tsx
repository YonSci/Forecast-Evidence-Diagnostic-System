import { useMemo, useState } from "react";
import { ChartFrame } from "../charts/ChartFrame";
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EnsoDiagnostics } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

const REGION_LABEL: Record<string, string> = {
  "130E-80W": "130°E–80°W (whole basin)",
  "160E-80W": "160°E–80°W",
  "180W-100W": "180°–100°W (central-east)",
};

const yearTicks = (months: string[]) => months.filter((m) => m.endsWith("-01"));

/** Upper-300 m equatorial heat content: the warm water an El Niño feeds on. */
export function HeatContent({ diag }: { diag: EnsoDiagnostics }) {
  const hc = diag.heat_content;
  const [region, setRegion] = useState(hc?.default ?? "160E-80W");
  const rows = useMemo(
    () => (hc ? diag.months.map((m, i) => ({ m, v: hc.values[region]?.[i] ?? null, pos: Math.max(0, hc.values[region]?.[i] ?? 0) })) : []),
    [diag.months, hc, region],
  );
  if (!hc) return null;
  const vals = rows.map((r) => r.v).filter((v): v is number => v != null);
  const peak = vals.length ? rows.reduce((a, b) => ((b.v ?? -99) > (a.v ?? -99) ? b : a)) : null;
  const last = [...rows].reverse().find((r) => r.v != null);
  const falling = hc.change_3m != null && hc.change_3m <= -0.2;
  return (
    <div className="card sub-card">
      <div className="card-head">
        <h3>Warm water below the surface</h3>
        <select className="control-select" aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)} style={{ width: "auto" }}>
          {hc.regions.map((r) => (
            <option key={r} value={r}>{REGION_LABEL[r] ?? r}</option>
          ))}
        </select>
      </div>
      {region === hc.default && hc.latest != null && (
        <p className="sub-lead">
          Now <b>{signed(hc.latest, 2)} °C</b> ({hc.latest_month && monthLabel(hc.latest_month)})
          {hc.peak_month && hc.peak != null && hc.peak_month !== hc.latest_month && (
            <>, down from a peak of {signed(hc.peak, 2)} °C in {monthLabel(hc.peak_month)}</>
          )}
          .{" "}
          {falling
            ? "The heat reservoir is draining: in past events this came a few months before the surface warmth faded."
            : hc.change_3m != null && hc.change_3m >= 0.2
              ? "Still building: more warm water is moving east."
              : "Roughly steady over the last 3 months."}
        </p>
      )}
      <ChartFrame summary={`Upper-300 m ocean heat content anomaly along the equator, ${REGION_LABEL[region] ?? region}, month by month.${last ? ` Latest ${signed(last.v!, 2)} °C in ${monthLabel(last.m)}.` : ""}${peak?.v != null ? ` Highest ${signed(peak.v, 2)} °C in ${monthLabel(peak.m)}.` : ""}`}>
        <ResponsiveContainer width="100%" height={230}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 14, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <ReferenceLine y={0} stroke="var(--muted)" />
            <XAxis dataKey="m" ticks={yearTicks(diag.months)} tickFormatter={(m) => String(m).slice(0, 4)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <YAxis width={40} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" tickFormatter={(v) => signed(v, 1)} />
            <Tooltip
              content={({ active, label }) => {
                if (!active || !label) return null;
                const r = rows.find((x) => x.m === label);
                return (
                  <div className="chart-tooltip">
                    <b>{monthLabel(String(label))}</b>
                    {r?.v == null ? "—" : `${signed(r.v, 2)} °C`}
                  </div>
                );
              }}
            />
            <Area dataKey="pos" stroke="none" fill={WARM} fillOpacity={0.14} isAnimationActive={false} activeDot={false} />
            <Line dataKey="v" stroke="var(--ink)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            {peak?.v != null && <ReferenceDot x={peak.m} y={peak.v} r={4} fill={WARM} stroke="var(--surface)" strokeWidth={2} />}
            {last?.v != null && <ReferenceDot x={last.m} y={last.v} r={4} fill="var(--ink)" stroke="var(--surface)" strokeWidth={2} />}
          </ComposedChart>
        </ResponsiveContainer>
      </ChartFrame>
      <p className="hint">
        Mean temperature anomaly of the top 300 m of the equatorial Pacific, °C ({hc.base} base, NOAA CPC from GODAS). A build-up of
        warm water usually comes before an El Niño and its draining before the event ends; a deficit before La Niña.
      </p>
    </div>
  );
}

/** Relative ONI against the traditional ONI. */
export function RoniChart({ diag }: { diag: EnsoDiagnostics }) {
  const r = diag.roni;
  const rows = useMemo(() => (r ? r.centres.map((m, i) => ({ m, s: r.seasons[i], roni: r.roni[i], oni: r.oni?.[i] ?? null })) : []), [r]);
  if (!r) return null;
  const all = rows.flatMap((x) => [x.oni, x.roni]).filter((v): v is number => v != null);
  const lo = Math.floor(Math.min(-1, ...all));
  const hi = Math.ceil(Math.max(1, ...all));
  const gap = r.latest_oni != null && r.latest != null ? r.latest_oni - r.latest : null;
  return (
    <div className="card sub-card">
      <div className="card-head">
        <h3>Relative vs traditional ONI</h3>
        <div className="plume-legend">
          <span><i style={{ background: "var(--ink)", height: 3 }} /> ONI</span>
          <span><i style={{ background: "var(--accent)", height: 3 }} /> Relative ONI</span>
        </div>
      </div>
      <p className="sub-lead">
        {r.latest_season}: ONI <b>{signed(r.latest_oni ?? 0, 1)} °C</b>, relative ONI <b>{signed(r.latest ?? 0, 1)} °C</b>.{" "}
        {gap != null && gap >= 0.3
          ? "Part of the ONI's warmth is the whole tropics being warmer than usual, so the event is a little weaker against its surroundings, which is what the atmosphere responds to."
          : gap != null && gap <= -0.3
            ? "The rest of the tropics is cooler than usual, so the event is stronger against its surroundings than the ONI suggests."
            : "The two agree: the tropics as a whole are near their usual temperature."}
      </p>
      <ChartFrame summary={`ONI and relative ONI, three-month season by season${rows.length ? ` from ${rows[0].s} to ${rows[rows.length - 1].s}` : ""}. ${r.latest_season}: ONI ${signed(r.latest_oni ?? 0, 1)} °C, relative ONI ${signed(r.latest ?? 0, 1)} °C.`}>
        <ResponsiveContainer width="100%" height={230}>
          <LineChart accessibilityLayer={false} data={rows} margin={{ top: 10, right: 14, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            <ReferenceLine y={0.5} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={-0.5} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={0} stroke="var(--hairline)" />
            <XAxis dataKey="m" ticks={yearTicks(rows.map((x) => x.m))} tickFormatter={(m) => String(m).slice(0, 4)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <YAxis width={40} domain={[lo, hi]} ticks={Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)} tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" tickFormatter={(v) => signed(v, 0)} />
            <Tooltip
              content={({ active, label }) => {
                if (!active || !label) return null;
                const x = rows.find((y) => y.m === label);
                return (
                  <div className="chart-tooltip">
                    <b>{x?.s} {String(label).slice(0, 4)}</b>
                    <div>ONI: {x?.oni == null ? "—" : `${signed(x.oni, 1)} °C`}</div>
                    <div>Relative ONI: {x?.roni == null ? "—" : `${signed(x.roni, 1)} °C`}</div>
                  </div>
                );
              }}
            />
            <Line dataKey="oni" stroke="var(--ink)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            <Line dataKey="roni" stroke="var(--accent)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>
      <p className="hint">
        The relative ONI is Niño 3.4 minus the average of the whole tropics (20°N–20°S), rescaled to the ONI&apos;s range. As the
        oceans warm, the traditional ONI drifts upward; NOAA now publishes both. Dashed lines: ±0.5 °C.
      </p>
    </div>
  );
}
