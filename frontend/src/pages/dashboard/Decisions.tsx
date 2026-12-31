import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { ActionStage, ConfidenceRow, DecisionAction, DecisionOutlook, DecisionRecord, DecisionSignal, Priority } from "../../api/decision";
import { ACTION_STAGES, LEVEL_NAME } from "../../api/decision";
import { LevelMap } from "../../components/decision/LevelMap";
import { Callout } from "../../components/ui/Callout";
import { Pill } from "../../components/ui/Pill";
import type { PillTone } from "../../components/ui/Pill";
import { LEVEL_HEX } from "../../lib/rainScales";
import { peopleText } from "../../lib/exposure";
import { ExposureTable } from "../../components/decision/ExposureTable";
import { ExposureMap } from "../../components/decision/ExposureMap";
import { FreshnessNote } from "../../components/decision/FreshnessNote";
import { DataProblemsNote } from "../../components/status/DataProblemsNote";
import { preparingText } from "../../lib/freshness";

const STAGE_KEY = "decision-actions-v1";

const CONF_TONE: Record<ConfidenceRow["status"], PillTone> = {
  final: "outline",
  supported: "wet",
  preliminary: "neutral",
  weak: "dry",
  missing: "dry",
};

// Refresh while the server rebuilds the record; wait out a restart.
const FETCH_OPTS = { refreshWhile: (r: DecisionRecord) => r.freshness?.updating, retryUnavailable: true };

function readStages(): Record<string, ActionStage> {
  try {
    return JSON.parse(localStorage.getItem(STAGE_KEY) ?? "{}") as Record<string, ActionStage>;
  } catch {
    return {};
  }
}

function SignalMark({ met, wet }: { met: boolean | null; wet: boolean }) {
  if (met === null) return <span className="sig-mark sig-na" aria-label="Not applicable or no data">–</span>;
  if (!met) return <span className="sig-mark sig-clear" aria-label="Not met">✓</span>;
  return <span className={`sig-mark ${wet ? "sig-met-wet" : "sig-met"}`} aria-label="Signal met">!</span>;
}

function SignalRow({ s }: { s: DecisionSignal }) {
  return (
    <li className={`sig-row${s.met ? ` met ${s.kind}` : ""}${s.met === null ? " na" : ""}`}>
      <SignalMark met={s.met} wet={s.kind === "wet"} />
      <div>
        <div className="sig-label">
          {s.label}
          {s.kind === "wet" && <Pill tone="wet" small>wet</Pill>}
        </div>
        <div className="sig-value">{s.value}</div>
        <details className="sig-rule">
          <summary>Rule and source</summary>
          <p>{s.rule}</p>
          <p>
            <Pill tone="outline" small>{s.source_label}</Pill>{" "}
            {s.link && <Link to={s.link}>See the evidence →</Link>}
          </p>
        </details>
      </div>
    </li>
  );
}

function timingPill(a: DecisionAction) {
  if (a.timing === "past") return <Pill tone="dry" small>Past the assumed lead time</Pill>;
  if (a.timing === "soon") return <Pill tone="dry" small>{a.days_left} day{a.days_left === 1 ? "" : "s"} left</Pill>;
  return <Pill tone="outline" small>{a.days_left} days left</Pill>;
}

function ActionCard({ a, stage, onStage }: { a: DecisionAction; stage: ActionStage; onStage: (s: ActionStage) => void }) {
  return (
    <li className={`card action-card${a.opportunity ? " opportunity" : ""}`}>
      <div className="action-meta">
        <Pill tone={a.opportunity ? "wet" : "neutral"} small>{a.sector}</Pill>
        {a.met ? <Pill tone="dry" small>Trigger met</Pill> : <Pill tone="outline" small>Monitoring</Pill>}
        {a.met && timingPill(a)}
      </div>
      <h4>{a.title}</h4>
      <dl className="action-dl">
        <dt>Suggested lead</dt><dd>{a.lead} <span className="hint">(to be agreed)</span></dd>
        <dt>{a.met ? "Because" : "Would apply when"}</dt>
        <dd>{a.met ? a.because.join("; ") : a.trigger}</dd>
        {a.regions_met && a.regions_met.length > 0 && (
          <><dt>Met in</dt><dd>{a.regions_met.length} region{a.regions_met.length === 1 ? "" : "s"}: {a.regions_met.join(", ")}</dd></>
        )}
        <dt>Impact window</dt><dd>{a.impact_window}</dd>
        <dt>Last useful date</dt>
        <dd>
          {a.last_useful_label}
          <span className="hint">
            {a.lead_weeks ? ` (${a.lead_weeks} weeks before the season, an assumed lead time)` : " (end of the season)"}
          </span>
        </dd>
        <dt>Escalate if</dt><dd>{a.escalate}</dd>
        <dt>Stand down if</dt><dd>{a.stand_down}</dd>
      </dl>
      {a.met && (
        <div className="action-stage">
          <label>
            Progress{" "}
            <select className="control-select" value={stage} onChange={(e) => onStage(e.target.value as ActionStage)}>
              {ACTION_STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <span className="hint">Saved in this browser only, not shared.</span>
        </div>
      )}
    </li>
  );
}

function PriorityTable({ rows, pcode, onPick }: { rows: Priority[]; pcode: string; onPick: (p: string) => void }) {
  const hasPeople = rows.some((r) => r.people_dry != null);
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Priority areas">
      <table className="regions-table decision-table">
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Region</th>
            <th>Concern</th>
            <th>Dry-stress signals met</th>
            {hasPeople && <th className="num" title="People living where rain so far is in the driest third or SPI-3 is at or below −1">People, dry now</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.pcode} className={r.pcode === pcode ? "selected" : undefined}>
              <td className="num">{r.rank}</td>
              <td>
                <button className="link-btn" onClick={() => onPick(r.pcode)}>{r.name}</button>
                {r.small && <span className="hint"> (small)</span>}
                {!r.main_season && <span className="hint"> (not a main season now)</span>}
              </td>
              <td>
                <span className="level-chip"><span className="swatch" style={{ background: LEVEL_HEX[r.level] }} />{r.level_label}</span>
                {r.wet_watch && <> <Pill tone="wet" small>wet watch</Pill></>}
                {r.outlook_dry && <> <Pill tone="dry" small>outlook dry</Pill></>}
              </td>
              <td className="decision-why" title={r.reasons.join("; ")}>{r.short.length ? r.short.join(", ") : "—"}</td>
              {hasPeople && (
                <td className="num decision-people">
                  {r.people_dry ? <>{peopleText(r.people_dry)}<br /><span className="hint">{r.people_dry_pct}% of the region</span></> : "—"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Decisions: what the evidence on the other tabs means for preparedness in
 * Ethiopia or one region. The concern level, priority regions, three
 * timelines of signals, how far the outlook can be trusted, an action
 * register with suggested leads and last useful dates, the evidence gaps
 * (people and cropland under each condition; what is still missing) and
 * what has changed.
 */
/** The tests behind an outlook's usefulness, in words. */
function testsText(o: DecisionOutlook): string {
  const pp = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`;
  const t = o.track ?? {};
  const parts: string[] = [];
  const known = t.knowing ?? o.skill?.rpss ?? null;
  parts.push(known != null ? `${pp(known)} knowing the phase (hindsight)` : "no known-phase score");
  if (t.beforehand != null) parts.push(`${pp(t.beforehand)} with the ONI a month before the season`);
  const a = t.archived;
  if (!a) parts.push("no archived NMME runs to test the forecast as issued");
  else if (a.rpss == null) parts.push(`too few archived NMME seasons (${a.n}) to test the forecast as issued`);
  else parts.push(`${pp(a.rpss)} with NMME's archived ${a.run_month} runs as issued (${a.n} seasons, ${a.first_year}–${a.last_year})`);
  return parts.join("; ") + ". RPSS against climatology; 0% = no better.";
}

const HOME_KEY = "decisions-home-region";

function readHome(): string | null {
  try {
    const v = localStorage.getItem(HOME_KEY);
    return v && (v === "ET" || /^ETH\.\d{3}$/.test(v)) ? v : null;
  } catch {
    return null;
  }
}

export function Decisions() {
  const [params, setParams] = useSearchParams();
  const regionParam = params.get("region");
  const region = regionParam && /^ETH\.\d{3}$/.test(regionParam) ? regionParam : "ET";
  const res = useFetch<DecisionRecord>("/api/decision", { region }, FETCH_OPTS);
  const d = res.data && res.data.pcode === region ? res.data : null;
  const [stages, setStages] = useState<Record<string, ActionStage>>(readStages);
  const [copied, setCopied] = useState(false);

  const pick = useCallback((code: string) => {
    const next = new URLSearchParams(params);
    if (code === "ET") next.delete("region");
    else next.set("region", code);
    setParams(next, { replace: true });
  }, [params, setParams]);

  // A saved home area: the page opens on it when the link names none.
  const [home, setHome] = useState<string | null>(readHome);
  useEffect(() => {
    if (!regionParam && home && home !== "ET") pick(home);
    // only on arrival
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggleHome = (on: boolean) => {
    try {
      if (on) localStorage.setItem(HOME_KEY, region);
      else localStorage.removeItem(HOME_KEY);
    } catch {
      /* private mode: nothing saved */
    }
    setHome(on ? region : null);
  };

  const stageKey = (a: DecisionAction) => (d ? `${d.pcode}:${d.assessment.season}${d.assessment.year}:${a.key}` : a.key);
  const setStage = (a: DecisionAction, s: ActionStage) => {
    const next = { ...stages, [stageKey(a)]: s };
    if (!s) delete next[stageKey(a)];
    setStages(next);
    try {
      localStorage.setItem(STAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked: the choice still holds for this visit */
    }
  };

  const byGroup = useMemo(() => {
    const g: Record<string, DecisionSignal[]> = { observed: [], current: [], next: [] };
    for (const s of d?.signals ?? []) g[s.group].push(s);
    return g;
  }, [d]);
  const met = d?.actions.filter((a) => a.met) ?? [];
  const waiting = d?.actions.filter((a) => !a.met) ?? [];

  const copy = () => {
    if (!d) return;
    navigator.clipboard?.writeText(d.brief).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }, () => setCopied(false));
  };
  const downloadCsv = () => {
    if (!d) return;
    const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ["area", "sector", "action", "suggested_lead", "trigger_met", "because_or_trigger", "impact_window", "last_useful_date", "escalate", "stand_down", "progress"];
    const lines = d.actions.map((a) => [d.name, a.sector, a.title, a.lead, a.met ? "yes" : "no", a.met ? a.because.join("; ") : a.trigger,
      a.impact_window, a.last_useful, a.escalate, a.stand_down, ACTION_STAGES.find((s) => s.key === (stages[stageKey(a)] ?? ""))?.label ?? ""].map(q).join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `actions-${d.pcode}-${d.assessment.generated}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const asm = d?.assessment;
  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>Decisions</h2>
          <p className="sub">
            Where to pay attention, what has been seen and what may come, what to consider doing and by when, and how far to trust
            it, for Ethiopia or one region. Built from the evidence on the other tabs; the actions are suggestions to agree with the
            institutions that would carry them out.
          </p>
        </div>
      </div>

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label htmlFor="decision-region">Area</label>
          <select id="decision-region" className="control-select" value={region} onChange={(e) => pick(e.target.value)}>
            <option value="ET">Ethiopia</option>
            {[...(d?.regions ?? [])].filter((r) => r.pcode !== "ET").sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
              <option key={r.pcode} value={r.pcode}>{r.name}</option>
            ))}
          </select>
        </div>
        <label className="control-check">
          <input type="checkbox" checked={home === region} onChange={(e) => toggleHome(e.target.checked)} /> Open on this area next time
        </label>
      </div>

      {res.error ? (
        <div className="card map-empty-card"><p>Could not load the decision record ({res.error}).</p></div>
      ) : !d || !asm ? (
        <div className="card map-empty-card"><p>{preparingText("the decision record", res.waiting)}</p></div>
      ) : (
        <div aria-busy={res.loading}>
          <FreshnessNote freshness={d.freshness} />
          <DataProblemsNote tab="Decisions" />
          <dl className="card decision-dates">
            <div><dt>Assessment</dt><dd>{asm.generated_label}</dd></div>
            <div>
              <dt>Rainfall to</dt>
              <dd>{asm.observed_through_label}{asm.preliminary && <> <Pill tone="neutral" small>final to {asm.final_through_label}</Pill></>}</dd>
            </div>
            <div><dt>Drought index to</dt><dd>{asm.drought_month_label}</dd></div>
            <div><dt>ENSO</dt><dd>{asm.noaa_status ?? "—"}{asm.noaa_issued ? `, NOAA ${asm.noaa_issued}` : ""}</dd></div>
            <div><dt>NMME run</dt><dd>{asm.nmme_run ?? "—"}</dd></div>
            <div>
              <dt>Next review</dt>
              <dd>
                {asm.next_review.overdue ? (
                  <><Pill tone="dry" small>Overdue</Pill> <span className="hint">{asm.next_review.what}, expected {asm.next_review.expected_label}, not yet received</span></>
                ) : (
                  <><b>{asm.next_review.label}</b> <span className="hint">({asm.next_review.what})</span></>
                )}
              </dd>
            </div>
          </dl>

          <div className="card decision-head" style={{ borderLeftColor: LEVEL_HEX[d.level.key] }}>
            <div className="decision-head-top">
              <span className="level-chip big"><span className="swatch" style={{ background: LEVEL_HEX[d.level.key] }} />{LEVEL_NAME[d.level.key]}</span>
              {d.level.wet_watch && <Pill tone="wet">Wet watch</Pill>}
              {d.level.outlook_dry && <Pill tone="dry">Outlook tilts dry</Pill>}
              <span className="hint">{d.rank}</span>
            </div>
            <h3>{d.headline}</h3>
            {d.exposure.status === "partial" && <p className="decision-exposure">{d.exposure.text}</p>}
            {d.outlooks[0] && <p className="decision-useful">{d.outlooks[0].message}</p>}
            <p className="hint">{d.level.rule}</p>
            <div className="decision-head-actions">
              <Link className="btn btn-primary" to={`/policy-brief${d.pcode === "ET" ? "" : `?region=${d.pcode}`}`}>Policy brief</Link>
              <Link className="btn btn-ghost" to={`/advisory${d.pcode === "ET" ? "" : `?region=${d.pcode}`}`}>Sector advisories</Link>
              <button className="btn btn-ghost" onClick={copy}>{copied ? "Copied" : "Copy brief text"}</button>
              <button className="btn btn-ghost" onClick={downloadCsv}>Download actions (CSV)</button>
              <Link className="btn btn-ghost" to={`/bulletin${d.pcode === "ET" ? "" : `?region=${d.pcode}`}`}>Printable bulletin</Link>
            </div>
          </div>

          <div className="decision-grid">
            <div className="card">
              <div className="dhead">
                <h3>Priority regions</h3>
                <p className="hint">
                  {d.exposure.status === "partial"
                    ? "Ranked by the number of dry-stress signals; among equals, a dry outlook first, then more people where it is dry now."
                    : "Ranked by the number of dry-stress signals, not by people exposed (no exposure data yet)."}
                </p>
              </div>
              <LevelMap rows={d.priorities} pcode={d.pcode} onPick={pick} />
            </div>
            <div className="card">
              <div className="dhead">
                <h3>All regions</h3>
                <p className="hint">Click a region for its record. {d.pcode !== "ET" && <button className="link-btn" onClick={() => pick("ET")}>Back to Ethiopia</button>}</p>
              </div>
              <PriorityTable rows={d.priorities} pcode={d.pcode} onPick={pick} />
            </div>
          </div>

          <div className="timeline-grid">
            {d.timelines.map((t) => (
              <section key={t.key} className="card timeline-col">
                <h3>{t.title}</h3>
                <p className="hint">{t.sub}</p>
                <ul className="sig-list">
                  {byGroup[t.key].map((s) => <SignalRow key={s.key} s={s} />)}
                </ul>
                {t.key === "next" && d.outlooks.map((o) => (
                  <div key={o.season} className="useful-box">
                    <div>
                      <b>{o.season_label.split(" ")[0]} {o.year}</b>{" "}
                      <Pill tone={o.usefulness.key === "some" ? "wet" : o.usefulness.key === "conditional" ? "neutral" : "dry"} small>
                        {o.usefulness.label}
                      </Pill>
                    </div>
                    <p>{o.message}</p>
                    <p className="hint">Tests: {testsText(o)}</p>
                  </div>
                ))}
                {t.key === "next" && (d.scenario_review ?? []).length > 0 && (
                  <Callout tone="info" title="For scenario review, not counted">
                    {(d.scenario_review ?? []).map((x) => (
                      <span key={x.season + x.kind}>
                        <b>{x.label}</b> ({x.value}).{" "}
                      </span>
                    ))}
                    These odds favour a category, but the method has not shown skill when the forecast had to be made in advance, so
                    they do not count towards any action on their own. Corroborate with the latest EMI and ICPAC outlooks first.
                  </Callout>
                )}
              </section>
            ))}
          </div>

          <div className="card">
            <div className="dhead">
              <h3>Actions to consider</h3>
              <p className="hint">
                Common preparedness measures, triggered by the signals above. Triggers, lead times and leads are assumptions to agree
                with the implementing institutions; a met trigger is not an action authorised or delivered.
              </p>
            </div>
            {met.length ? (
              <ol className="action-list">
                {met.map((a) => <ActionCard key={a.key} a={a} stage={stages[stageKey(a)] ?? ""} onStage={(s) => setStage(a, s)} />)}
              </ol>
            ) : (
              <p>No action trigger is met for {d.name} at this assessment.</p>
            )}
            {waiting.length > 0 && (
              <details className="action-waiting">
                <summary>{waiting.length} more action{waiting.length === 1 ? "" : "s"} not triggered now</summary>
                <ol className="action-list">
                  {waiting.map((a) => <ActionCard key={a.key} a={a} stage="" onStage={() => undefined} />)}
                </ol>
              </details>
            )}
          </div>

          <div className="decision-grid">
            <div className="card">
              <div className="dhead">
                <h3>Confidence and evidence gaps</h3>
                <p className="hint">Low confidence does not mean low risk.</p>
              </div>
              <ul className="conf-list">
                {d.confidence.map((c) => (
                  <li key={c.what}>
                    <div><b>{c.what}</b> <Pill tone={CONF_TONE[c.status]} small>{c.label}</Pill></div>
                    <p>{c.text}</p>
                  </li>
                ))}
              </ul>
            </div>
            <div className="card">
              <div className="dhead">
                <h3>
                  People and assets exposed{" "}
                  {d.exposure.status === "partial" ? <Pill tone="neutral" small>Population and cropland only</Pill> : <Pill tone="dry" small>Data gap</Pill>}
                </h3>
              </div>
              <p>{d.exposure.text}</p>
              {d.exposure.rows.length > 0 && <ExposureTable rows={d.exposure.rows} />}
              {d.exposure.caveat && <p className="hint">{d.exposure.caveat}</p>}
              {d.exposure.status === "partial" && <h4 className="exposure-sub">Still missing</h4>}
              <table className="regions-table exposure-table">
                <thead><tr><th>Layer needed</th><th>What it would show</th><th>Possible sources</th></tr></thead>
                <tbody>
                  {d.exposure.needed.map((x) => (
                    <tr key={x.layer}><td>{x.layer}</td><td>{x.use}</td><td>{x.candidates}</td></tr>
                  ))}
                </tbody>
              </table>
              {d.small && <p className="hint">{d.resolution_note}</p>}
              {d.exposure.sources && <p className="hint">Sources: {d.exposure.sources.join("; ")}.</p>}
            </div>
          </div>

          {d.exposure.status === "partial" && (
            <div className="card">
              <div className="dhead">
                <h3>Where people and cropland are under each condition</h3>
                <p className="hint">
                  The cells behind the exposure counts{d.pcode === "ET" ? " for Ethiopia" : ` for ${d.name}`}, 0.25° each.
                  Pick a rainfall condition and whether to show people or cropland.
                </p>
              </div>
              <ExposureMap pcode={d.pcode} onPick={pick} />
            </div>
          )}

          <div className="card">
            <div className="dhead">
              <h3>What has changed</h3>
              <p className="hint">The latest entries in the alerts feed{d.pcode === "ET" ? "" : ` for ${d.name}`}.</p>
            </div>
            {d.changes.length ? (
              <ul className="change-list">
                {d.changes.map((c) => (
                  <li key={c.id}>
                    <time dateTime={c.date}>{c.date.slice(0, 10)}</time>
                    <span>
                      <b>{c.title}</b>
                      {c.preliminary && <> <Pill tone="outline" small>Preliminary data</Pill></>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p>No recent alerts.</p>}
            <p><Link to={`/dashboard/alerts${d.pcode === "ET" ? "" : `?region=${d.pcode}`}`}>All alerts and the Atom feed →</Link></p>
          </div>

          <Callout title="How to read this record.">
            The concern level counts dry-stress signals already observed or expected for the rest of this season, each judged by the rule
            shown under it; it sorts areas for attention and is not a probability of harm. Above-normal seasonal rain is not a flood
            forecast, a rainfall deficit alone does not establish crop failure, and people living in a priority area are not all
            affected. Signals are labelled by source: observed rainfall (CHIRPS), platform model estimates (end-of-season scenarios),
            the historical ocean relationship (next-season odds from NMME's forecast of ENSO, or of the Indian Ocean Dipole for a season
            where it has the better record) and official agencies (NOAA's ENSO status). These odds are not EMI's official outlook:
            compare with EMI and ICPAC before acting. {d.resolution_note}
          </Callout>
        </div>
      )}
    </div>
  );
}
