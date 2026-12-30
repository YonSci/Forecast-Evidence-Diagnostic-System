import { useMemo, useState } from "react";
import { listText } from "../../lib/format";
import { ChartFrame } from "../charts/ChartFrame";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EnsoEpisode, EnsoEvents, EnsoPhase } from "../../api/drivers";
import { signed } from "../../lib/oceanFormat";

type Align = "calendar" | "start";
type EventPhase = Exclude<EnsoPhase, "Neutral">;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SEASON_CODES = ["DJF", "JFM", "FMA", "MAM", "AMJ", "MJJ", "JJA", "JAS", "ASO", "SON", "OND", "NDJ"];
// Categorical slots for comparison events, held by the event while it is
// selected, so deselecting one never repaints the others. The current
// event is drawn in ink, heavier.
const SLOTS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)"];
const MAX_PICK = SLOTS.length;
const RANGE: Record<Align, [number, number]> = { calendar: [-12, 23], start: [-6, 24] };

const ym = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y * 12 + (m - 1);
};
const fromIdx = (i: number) => ({ y: Math.floor(i / 12), m: i % 12 });

/** The calendar year an event "belongs" to: the year of its peak, or the year
 * before for a Jan-Mar peak (events peak in the northern winter). */
function eventYear(peakMonth: string): number {
  const { y, m } = fromIdx(ym(peakMonth));
  return m <= 2 ? y - 1 : y;
}

function xLabel(x: number, align: Align): string {
  if (align === "start") return x === 0 ? "start" : `${x > 0 ? "+" : ""}${x} mo`;
  const yr = Math.floor(x / 12);
  const m = ((x % 12) + 12) % 12;
  return `${MONTHS[m]} ${yr === 0 ? "Y0" : yr > 0 ? `Y+${yr}` : `Y${yr}`}`;
}

type Ev = { key: string; name: string; phase: EventPhase; origin: number; isCurrent: boolean; peak: number; strength: string };

interface Props {
  data: EnsoEvents;
}

/**
 * The current (or most recent) ENSO event's ONI against chosen past events,
 * aligned on the calendar (Y0 = the event's year) or on each event's start,
 * with a month slider and per-event readout.
 */
export function EnsoEventCompare({ data }: Props) {
  const series = data.oni_series;
  const current: EnsoEpisode | null = useMemo(() => {
    const st = data.stage;
    if (st?.episode) return data.episodes.find((e) => e.name === st.episode!.name && e.phase === st.episode!.phase) ?? null;
    return [...data.episodes].sort((a, b) => (a.end < b.end ? 1 : -1))[0] ?? null;
  }, [data]);

  const [align, setAlign] = useState<Align>("calendar");
  const [phase, setPhase] = useState<EventPhase>(current?.phase ?? "El Niño");
  // slot index per selected episode key
  const [picked, setPicked] = useState<Record<string, number> | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);

  const candidates = useMemo(
    () =>
      data.episodes
        .filter((e) => e.phase === phase && !(current && e.name === current.name && e.phase === current.phase))
        .sort((a, b) => Math.abs(b.peak) - Math.abs(a.peak)),
    [data.episodes, phase, current],
  );
  // Default: the three strongest past events of the chosen phase.
  const selection: Record<string, number> = useMemo(() => {
    if (picked) return picked;
    const out: Record<string, number> = {};
    candidates.slice(0, 3).forEach((e, i) => (out[e.phase + e.name] = i));
    return out;
  }, [picked, candidates]);

  const toggle = (e: EnsoEpisode) => {
    const key = e.phase + e.name;
    const next = { ...selection };
    if (key in next) {
      delete next[key];
    } else {
      const used = new Set(Object.values(next));
      const free = SLOTS.findIndex((_, i) => !used.has(i));
      if (free < 0) return;
      next[key] = free;
    }
    setPicked(next);
  };
  const switchPhase = (p: EventPhase) => {
    setPhase(p);
    setPicked(null);
  };

  const events: Ev[] = useMemo(() => {
    const out: Ev[] = [];
    const origin = (e: EnsoEpisode) => (align === "calendar" ? eventYear(e.peak_month) * 12 : ym(e.start));
    if (current) out.push({ key: "current", name: current.name, phase: current.phase, origin: origin(current), isCurrent: true, peak: current.peak, strength: current.strength });
    for (const e of data.episodes) {
      if (e.phase + e.name in selection) out.push({ key: e.phase + e.name, name: e.name, phase: e.phase, origin: origin(e), isCurrent: false, peak: e.peak, strength: e.strength });
    }
    return out;
  }, [current, data.episodes, selection, align]);

  const [x0, x1] = RANGE[align];
  const rows = useMemo(() => {
    if (!series) return [];
    const s0 = ym(series.start);
    const out: Record<string, number | null>[] = [];
    for (let x = x0; x <= x1; x++) {
      const row: Record<string, number | null> = { x };
      for (const ev of events) {
        const i = ev.origin + x - s0;
        row[ev.key] = i >= 0 && i < series.values.length ? series.values[i] : null;
      }
      out.push(row);
    }
    return out;
  }, [series, events, x0, x1]);

  if (!series || !current) return null;

  const colorOf = (ev: Ev) => (ev.isCurrent ? "var(--ink)" : SLOTS[selection[ev.key]]);
  const seasonAt = (ev: Ev, x: number) => {
    const { y, m } = fromIdx(ev.origin + x);
    return `${SEASON_CODES[m]} ${y}`;
  };
  const vals = rows.flatMap((r) => events.map((e) => r[e.key])).filter((v): v is number => v != null);
  const lo = Math.floor(Math.min(-1, ...vals) * 2) / 2;
  const hi = Math.ceil(Math.max(1, ...vals) * 2) / 2;
  const yTicks: number[] = [];
  const step = hi - lo > 5 ? 1 : 0.5;
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) yTicks.push(Number(t.toFixed(1)));
  const xTicks = rows.map((r) => r.x as number).filter((x) => (align === "calendar" ? ((x % 6) + 6) % 6 === 0 : x % 6 === 0));
  // Default cursor: the latest ONI season of the current event.
  const latestX = ym(data.stage?.oni.month ?? current.end) - events[0].origin;
  const cur = cursor ?? Math.max(x0, Math.min(x1, latestX));
  const curRow = rows.find((r) => r.x === cur);

  return (
    <div className="card enso-compare-card">
      <div className="control-bar sst-controls" style={{ border: "none", padding: 0, background: "none" }}>
        <div className="control-field sst-control-narrow">
          <label>Line up by</label>
          <div className="scope-toggle" role="group" aria-label="Line up by">
            <button className={align === "calendar" ? "active" : ""} aria-pressed={align === "calendar"} onClick={() => { setAlign("calendar"); setCursor(null); }}>
              Calendar year
            </button>
            <button className={align === "start" ? "active" : ""} aria-pressed={align === "start"} onClick={() => { setAlign("start"); setCursor(null); }}>
              Event start
            </button>
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Compare with</label>
          <div className="scope-toggle" role="group" aria-label="Compare with">
            {(["El Niño", "La Niña"] as EventPhase[]).map((p) => (
              <button key={p} className={phase === p ? "active" : ""} aria-pressed={phase === p} onClick={() => switchPhase(p)}>
                {p} events
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="enso-event-chips" role="group" aria-label={`Past ${phase} events to compare (up to ${MAX_PICK})`}>
        <span className="enso-event-chip is-current" title={`${current.name} ${current.phase}, peak ${signed(current.peak, 1)} °C`}>
          <span className="enso-chip-swatch" style={{ background: "var(--ink)" }} />
          {current.name} {current.ongoing ? "(now)" : "(latest)"}
        </span>
        {candidates.map((e) => {
          const key = e.phase + e.name;
          const on = key in selection;
          const full = !on && Object.keys(selection).length >= MAX_PICK;
          return (
            <button
              key={key}
              type="button"
              className={`enso-event-chip${on ? " on" : ""}`}
              aria-pressed={on}
              disabled={full}
              title={`${e.name} ${e.phase}: ${e.start_season} – ${e.end_season}, peak ${signed(e.peak, 1)} °C (${e.strength})${full ? `. Up to ${MAX_PICK} at a time.` : ""}`}
              onClick={() => toggle(e)}
            >
              <span className="enso-chip-swatch" style={{ background: on ? SLOTS[selection[key]] : "transparent", borderColor: on ? SLOTS[selection[key]] : "var(--border)" }} />
              {e.name} <span className="enso-chip-peak">{signed(e.peak, 1)}</span>
            </button>
          );
        })}
      </div>

      <ChartFrame summary={`ONI of the ${current.name} ${current.phase} against ${events.length > 1 ? listText(events.filter((e) => !e.isCurrent).map((e) => `${e.name} (peak ${signed(e.peak, 1)} °C)`)) : "no past events"}, aligned on ${align === "calendar" ? "the calendar year" : "each event's start"}. The ${current.name} event peaked at ${signed(current.peak, 1)} °C.`}>
        <ResponsiveContainer width="100%" height={320}>
          <LineChart accessibilityLayer={false} data={rows} margin={{ top: 14, right: 18, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--hairline)" />
            {align === "calendar" &&
              [0, 12].map((o) => (
                <ReferenceArea key={o} x1={o + 5} x2={o + 8} fill="var(--accent)" fillOpacity={0.07} stroke="none" ifOverflow="hidden"
                  label={{ value: o === 0 ? "Kiremt Y0" : "Kiremt Y+1", position: "insideTop", fontSize: 11, fill: "var(--muted)" }} />
              ))}
            <ReferenceLine y={0.5} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={-0.5} stroke="var(--muted)" strokeDasharray="4 4" />
            <ReferenceLine y={0} stroke="var(--hairline)" />
            <ReferenceLine x={cur} stroke="var(--accent)" strokeWidth={1.5} />
            <XAxis dataKey="x" type="number" domain={[x0, x1]} ticks={xTicks} tickFormatter={(x) => xLabel(x, align)}
              tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <YAxis domain={[lo, hi]} ticks={yTicks} tickFormatter={(v) => signed(v, step < 1 ? 1 : 0)} width={44}
              tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
            <Tooltip
              content={({ active, label }) => {
                if (!active || label == null) return null;
                const row = rows.find((r) => r.x === label);
                return (
                  <div className="chart-tooltip">
                    <b>{xLabel(Number(label), align)}</b>
                    {events.map((ev) => {
                      const v = row?.[ev.key];
                      return v == null ? null : (
                        <div key={ev.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ width: 10, height: 2, background: colorOf(ev), display: "inline-block" }} />
                          {ev.name}: {signed(v, 1)} °C <span className="hint">({seasonAt(ev, Number(label))})</span>
                        </div>
                      );
                    })}
                  </div>
                );
              }}
            />
            {events.map((ev) => (
              <Line key={ev.key} dataKey={ev.key} name={ev.name} stroke={colorOf(ev)} strokeWidth={ev.isCurrent ? 3 : 2}
                dot={false} activeDot={{ r: 4 }} connectNulls={false} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>

      <div className="enso-slider-row">
        <label htmlFor="enso-cursor">Month</label>
        <input id="enso-cursor" type="range" min={x0} max={x1} step={1} value={cur} onChange={(e) => setCursor(Number(e.target.value))} />
        <span className="enso-slider-value">{xLabel(cur, align)}</span>
      </div>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Events compared month by month">
        <table className="data-table enso-readout" style={{ minWidth: 0 }}>
          <thead>
            <tr>
              <th>Event</th>
              <th>Season</th>
              <th style={{ textAlign: "right" }}>ONI °C</th>
              <th style={{ textAlign: "right" }}>Event peak °C</th>
            </tr>
          </thead>
          <tbody>
            {events.map((ev) => {
              const v = curRow?.[ev.key];
              return (
                <tr key={ev.key}>
                  <td>
                    <span className="enso-chip-swatch" style={{ background: colorOf(ev), borderColor: colorOf(ev) }} /> {ev.name} {ev.phase}
                    {ev.isCurrent ? " (current)" : ""}
                  </td>
                  <td>{seasonAt(ev, cur)}</td>
                  <td className="num">{v == null ? "—" : signed(v, 1)}</td>
                  <td className="num">{signed(ev.peak, 1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        {align === "calendar"
          ? "Y0 is each event's year: the year of its peak, or the year before for a January–March peak (events peak in the northern winter). Shaded: Kiremt, June–September."
          : "Month 0 is each event's first ONI season beyond ±0.5 °C."}{" "}
        Dashed lines: ±0.5 °C. Chips list past {phase} events by peak strength; pick up to {MAX_PICK}.
      </p>
    </div>
  );
}
