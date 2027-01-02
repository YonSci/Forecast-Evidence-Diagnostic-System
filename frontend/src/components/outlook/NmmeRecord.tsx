import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { NmmeRecord as Record_, RecordScore, SeasonCall } from "../../api/nmmeRecord";
import { monthLabel } from "../../api/outlook";
import { signed } from "../../lib/oceanFormat";
import { ChartFrame } from "../charts/ChartFrame";
import { Callout } from "../ui/Callout";
import { StatTile } from "../ui/StatTile";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SEASON_START: Record<string, number> = { belg: 2, kiremt: 6, ond: 10 };

const ym = (s: string) => {
  const [y, m] = s.split("-").map(Number);
  return y * 12 + m - 1;
};
const ymStr = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

function pct(k: number, n: number): string {
  return n ? `${Math.round((k / n) * 100)}%` : "–";
}

/** "0.30 °C" (an error or size, no sign). */
function deg(v: number | null | undefined): string {
  return v == null ? "–" : `${v.toFixed(2)} °C`;
}

function c(v: number | null | undefined, nd = 2): string {
  return v == null ? "–" : `${signed(v, nd)} °C`;
}

function skill(v: number | null | undefined): string {
  return v == null ? "–" : `${signed(v * 100, 0)}%`;
}


/** "Positive IOD 99%", with a right / missed mark once the season is over. */
function CallCell({ call, d, observed }: { call: SeasonCall | undefined; d: Record_; observed: string | null }) {
  if (!call) return <td className="hint">–</td>;
  const p = call.probs[call.likely];
  const right = observed == null ? null : call.likely === observed;
  return (
    <td>
      <span className="rec-call">
        {right != null && (
          <span className={`rec-mark ${right ? "is-right" : "is-wrong"}`} aria-hidden="true">{right ? "✓" : "✗"}</span>
        )}
        {d.names[call.likely]} {p}%
        {right != null && <span className="sr-only">{right ? " (came)" : " (did not come)"}</span>}
      </span>
      <span className="rec-sub">{signed(call.value ?? 0, 1)} °C{call.partial ? ", part of the season" : ""}</span>
    </td>
  );
}

/**
 * The record in a few sentences: the typical error and how often the phase
 * was named right, near and far ahead, and how often its calls came. Shown
 * in the record's opening, or by the tab in its verdict.
 */
export function NmmeRecordText({ d }: { d: Record_ }) {
  const [cool, , warm] = d.cats;
  const isIod = d.index === "dmi";
  const events = isIod ? "a positive or negative IOD" : `${d.names[warm]} or ${d.names[cool]}`;
  const phases = isIod ? "positive, negative or neutral IOD" : `${d.names[warm]}, ${d.names[cool]} or neutral`;
  const o = d.overall;
  const s1 = d.short_range;
  const s2 = d.long_range;
  const springNames = d.spring_runs.map((m) => MONTHS[m - 1]);
  return (
    <>
          <b>NMME&apos;s {d.label} forecasts, {d.runs} monthly runs from {monthLabel(d.first_run)} to {monthLabel(d.last_run)}</b>.
          One to three months ahead, its 3-month value was typically within <b>{deg(s1?.rmse)}</b> of what came and it named the
          phase ({phases}, at ±{d.threshold} °C) right{" "}
          <b>{s1?.phase_right_pct ?? "–"}%</b> of the time; four to seven months ahead, {deg(s2?.rmse)} and {s2?.phase_right_pct ?? "–"}%.
          When it gave {events} {d.call_min}% or more, that came <b>{o ? `${o.call_hits} of ${o.calls} times (${pct(o.call_hits, o.calls)})` : "–"}</b>.
          {isIod && (
            <span className="hint">
              {" "}Runs started {springNames[0]}–{springNames[springNames.length - 1]} have to cross the Indian Ocean&apos;s spring
              barrier: seven months ahead they were typically {deg(d.by_lead[6]?.spring?.rmse)} out, against{" "}
              {deg(d.by_lead[6]?.rest?.rmse)} for the other runs.
            </span>
          )}
    </>
  );
}

/**
 * NMME's track record for the IOD (DMI) or ENSO (Niño 3.4): every archived
 * multi-model-mean run since April 2018 against what came. Summary, the
 * forecast-vs-observed line at one lead, each year's calls for an Ethiopian
 * season, error and skill by lead, and how honest the chances were.
 */
export function NmmeRecord({ d, lead, hideSummary = false }: { d: Record_; lead: number; hideSummary?: boolean }) {
  const [cool, , warm] = d.cats;
  const isIod = d.index === "dmi";
  const events = isIod ? "a positive or negative IOD" : `${d.names[warm]} or ${d.names[cool]}`;
  const o = d.overall;
  const l1 = d.by_lead[0]?.all;
  const l7 = d.by_lead[d.by_lead.length - 1]?.all;
  const atLead: RecordScore | null = d.by_lead.find((b) => b.lead === lead)?.all ?? null;

  const rows = useMemo(() => {
    const pts = d.series[String(lead)] ?? [];
    return pts.map(([m, f, ob, run]) => ({ x: ym(m), forecast: f, observed: ob, run }));
  }, [d, lead]);
  const xs = rows.map((r) => r.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const vals = rows.flatMap((r) => [r.forecast, r.observed]).filter((v): v is number => v != null);
  const lo = Math.floor(Math.min(-d.threshold - 0.5, ...vals) * 2) / 2;
  const hi = Math.ceil(Math.max(d.threshold + 0.5, ...vals) * 2) / 2;
  const step = hi - lo > 4 ? 1 : 0.5;
  const yTicks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) yTicks.push(Number(t.toFixed(1)));
  const xTicks = xs.filter((x) => x % 12 === 0);

  const start = SEASON_START[d.season];
  const runCols = [...d.season_runs].sort((a, b) => b - a);
  const runName = (k: number) => MONTHS[(start - 1 - k + 12) % 12];
  const seasonRows = [...d.season_rows].reverse();
  const done = d.season_rows.filter((r) => r.observed_cat != null);
  const lastCall = (r: (typeof d.season_rows)[number]) => r.calls.find((x) => x.months_before === Math.min(...d.season_runs));
  const lastRight = done.filter((r) => lastCall(r)?.likely === r.observed_cat).length;
  const springNames = d.spring_runs.map((m) => MONTHS[m - 1]);
  const cal = d.calibration;
  const beforeBins = new Map((cal?.before.reliability ?? []).map((b) => [b.lo, b]));
  const ks = cal ? Object.values(cal.k_by_year) : [];
  const gap = d.reliability
    .filter((b) => b.n >= 30 && b.mean_pct != null && b.observed_pct != null && Math.abs(b.observed_pct - b.mean_pct) >= 8)
    .sort((a, b) => Math.abs(b.observed_pct! - b.mean_pct!) - Math.abs(a.observed_pct! - a.mean_pct!))[0];
  const biasText =
    o?.bias == null
      ? ""
      : Math.abs(o.bias) < 0.05
        ? "On average NMME's values were within 0.05 °C of what came: no real bias."
        : `On average NMME's values were ${Math.abs(o.bias).toFixed(2)} °C ${o.bias < 0 ? "below" : "above"} what came.`;

  return (
    <>
      <div className="rain-summary">
        {!hideSummary && (
          <div className="rain-summary-text">
            <NmmeRecordText d={d} />
          </div>
        )}
        <div className="rain-stats">
          <StatTile value={deg(l1?.rmse)} label="typical error one month ahead (RMSE of the 3-month value)" />
          <StatTile value={deg(l7?.rmse)} label="typical error seven months ahead" />
          <StatTile value={o ? `${o.phase_right_pct}%` : "–"} label={`phase named right, leads 1–7 (${o?.phase_right ?? 0} of ${o?.n ?? 0})`} />
          <StatTile value={skill(o?.rpss)} label="skill of its chances against climatology (RPSS; 0 = no better)" />
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-head">
          <h3>{d.label}: forecast {lead} month{lead > 1 ? "s" : ""} ahead, and what came</h3>
          <div className="plume-legend" aria-hidden="true">
            <span><i className="lg-obs" /> Observed</span>
            <span><i className="lg-mean" /> NMME forecast</span>
          </div>
        </div>
        <ChartFrame
          summary={`${d.label}, 3-month values: NMME forecasts made ${lead} month${lead > 1 ? "s" : ""} ahead from ${monthLabel(d.first_run)} on, next to what was observed. At this lead the typical error was ${deg(atLead?.rmse)} and the phase was named right ${atLead?.phase_right_pct ?? "–"}% of the time. The table below lists every lead.`}
        >
          <ResponsiveContainer width="100%" height={300}>
            <LineChart accessibilityLayer={false} data={rows} margin={{ top: 12, right: 18, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--hairline)" />
              <ReferenceLine y={d.threshold} stroke="var(--muted)" strokeDasharray="4 4" />
              <ReferenceLine y={-d.threshold} stroke="var(--muted)" strokeDasharray="4 4" />
              <ReferenceLine y={0} stroke="var(--hairline)" />
              <XAxis dataKey="x" type="number" domain={[x0 - 0.5, x1 + 0.5]} ticks={xTicks} tickFormatter={(x) => String(Math.floor(x / 12))}
                tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
              <YAxis domain={[lo, hi]} ticks={yTicks} tickFormatter={(v) => signed(v, step < 1 ? 1 : 0)} width={44}
                tick={{ fontSize: 11, fill: "var(--muted)" }} stroke="var(--hairline)" />
              <Tooltip
                content={({ active, label: x }) => {
                  if (!active || x == null) return null;
                  const r = rows.find((row) => row.x === x);
                  if (!r) return null;
                  const centre = ymStr(r.x);
                  return (
                    <div className="chart-tooltip">
                      <b>3 months centred on {monthLabel(centre)}</b>
                      <div>Observed: {r.observed == null ? "not yet" : `${signed(r.observed, 2)} °C`}</div>
                      <div>NMME forecast: {r.forecast == null ? "–" : `${signed(r.forecast, 2)} °C`}</div>
                      <div className="hint">From the {monthLabel(r.run)} run</div>
                    </div>
                  );
                }}
              />
              <Line dataKey="forecast" name="NMME forecast" stroke="var(--accent)" strokeWidth={2} dot={{ r: 2, fill: "var(--accent)" }}
                activeDot={{ r: 5 }} isAnimationActive={false} connectNulls={false} />
              <Line dataKey="observed" name="Observed" stroke="var(--ink)" strokeWidth={2} dot={false} activeDot={{ r: 5 }}
                isAnimationActive={false} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartFrame>
        <p className="hint" style={{ marginTop: 8 }}>
          3-month {d.label} anomaly, °C (1991–2020 base), each point at the season&apos;s middle month. Dashed lines: ±{d.threshold} °C.
          Change the lead above; observed months run to {d.observed_to ? monthLabel(d.observed_to) : "the latest month"}.
        </p>
      </div>

      <div className="card-head">
        <h3>Every {d.season_label} ({d.season_months}): what NMME said beforehand, and what came</h3>
        <span className="hint">
          {done.length
            ? `From the ${runName(Math.min(...d.season_runs))} run, the most likely phase came in ${lastRight} of ${done.length} ${d.season_label}s`
            : "No season over yet"}
        </span>
      </div>
      <div className="table-scroll" style={{ marginBottom: 18 }} tabIndex={0} role="region" aria-label="Every season: what NMME said beforehand and what came">
        <table className="regions-table rec-seasons">
          <thead>
            <tr>
              <th>{d.season_label}</th>
              <th>What came (season mean)</th>
              {runCols.map((k) => (
                <th key={k}>{runName(k)} run <span className="hint">({k} month{k > 1 ? "s" : ""} before)</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {seasonRows.map((r) => (
              <tr key={r.year}>
                <td><b>{r.year}</b></td>
                <td>
                  {r.observed_cat ? (
                    <><span className="rec-call">{d.names[r.observed_cat]}</span><span className="rec-sub">{c(r.observed)}</span></>
                  ) : (
                    <span className="hint">not over yet</span>
                  )}
                </td>
                {runCols.map((k) => (
                  <CallCell key={k} call={r.calls.find((x) => x.months_before === k)} d={d} observed={r.observed_cat} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="season-top">
        <div>
          <div className="card-head">
            <h3>By lead</h3>
            <span className="hint">Lead: months from the run to the middle of the 3-month season</span>
          </div>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="By lead">
            <table className="regions-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th className="num">Forecasts</th>
                  <th className="num">Error</th>
                  <th className="num">{springNames[0].slice(0, 3)}–{springNames[springNames.length - 1].slice(0, 3)} runs</th>
                  <th className="num">Other runs</th>
                  <th className="num">Phase right</th>
                  <th className="num">Skill</th>
                </tr>
              </thead>
              <tbody>
                {d.by_lead.map((b) => (
                  <tr key={b.lead} className={b.lead === lead ? "selected" : undefined}>
                    <td>{b.lead} mo</td>
                    <td className="num">{b.all?.n ?? 0}</td>
                    <td className="num"><b>{b.all?.rmse?.toFixed(2) ?? "–"}</b></td>
                    <td className="num">{b.spring?.rmse?.toFixed(2) ?? "–"}</td>
                    <td className="num">{b.rest?.rmse?.toFixed(2) ?? "–"}</td>
                    <td className="num">{b.all ? `${b.all.phase_right_pct}%` : "–"}</td>
                    <td className="num">{skill(b.all?.rpss)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            Error: the typical (root-mean-square) difference from what came, °C, for all runs, then split by start month. Skill:
            RPSS against climatology. {biasText}
          </p>
        </div>
        <div className="card">
          <h3 style={{ marginBottom: 6 }}>Are the chances honest?</h3>
          <p className="hint" style={{ marginBottom: 10 }}>
            Every chance NMME&apos;s forecasts gave for {events} (both, leads 1–7), grouped: when it said about X%, did it come about X% of
            the time?{cal && " Each year's chances come from the calibration refitted without that year; the last column shows the odds this dashboard gave before."}
          </p>
          <table className="regions-table">
            <thead>
              <tr>
                <th>Chance given</th>
                <th className="num">Times</th>
                <th className="num">Average given</th>
                <th className="num">How often it came</th>
                {cal && <th className="num">Before: given → came</th>}
              </tr>
            </thead>
            <tbody>
              {d.reliability.filter((b) => b.n > 0 || (cal && beforeBins.get(b.lo)?.n)).map((b) => {
                const old = beforeBins.get(b.lo);
                return (
                  <tr key={b.lo}>
                    <td>{b.lo}–{b.hi}%</td>
                    <td className="num">{b.n}</td>
                    <td className="num">{b.n ? `${b.mean_pct}%` : "–"}</td>
                    <td className="num">{b.n ? <b>{b.observed_pct}%</b> : "–"}{b.n > 0 && b.n < 30 && <span className="hint"> (few)</span>}</td>
                    {cal && <td className="num">{old?.n ? `${old.mean_pct}% → ${old.observed_pct}%` : "–"}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {cal && (
            <p className="hint" style={{ marginTop: 8 }}>
              Before the calibration (one error width per lead, however large the forecast) skill was{" "}
              {skill(cal.before.overall?.rpss)} and chances of 70–90% came {beforeBins.get(70)?.observed_pct ?? "–"}% of the time;
              calibrated and tested on years left out, {skill(o?.rpss)} and {d.reliability.find((b) => b.lo === 70)?.observed_pct ?? "–"}%.
            </p>
          )}
          {gap && (
            <p className="hint" style={{ marginTop: 8 }}>
              The biggest gap: chances of {gap.lo}–{gap.hi}% ({gap.mean_pct}% on average) came {gap.observed_pct}% of the time, so{" "}
              chances like these {gap.observed_pct! < gap.mean_pct! ? "overstated" : "understated"} how likely it was.
            </p>
          )}
        </div>
      </div>

      <Callout title="Reading this record.">
        CPC keeps NMME&apos;s real-time forecasts from {monthLabel(d.first_run)} on, so this record covers {d.runs} runs, one a month,
        and grows with each new run. Forecasts from neighbouring runs and leads overlap and share the same few events, so the
        numbers are much less certain than the counts suggest. The chances are the ones this dashboard shows: a normal
        distribution around NMME&apos;s value with its typical error at that lead
        {isIod
          ? `, plus an error that grows with the forecast's size (${cal?.k ?? "–"} × the forecast DMI, up to ±${cal?.cap ?? "–"} °C), ${d.error_note}. Refitted without each year the factor came out between ${ks.length ? Math.min(...ks) : "–"} and ${ks.length ? Math.max(...ks) : "–"}`
          : `, ${d.error_note}`}
        . Skill compares those chances with how often each phase came in the same months of 1991–2020.
        {d.calibration_note && <> {d.calibration_note}</>}
      </Callout>
      <p className="hint">Source: {d.source}.</p>
    </>
  );
}
