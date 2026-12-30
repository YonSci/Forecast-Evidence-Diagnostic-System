import { useMemo, useState } from "react";
import { ReviewLog } from "../components/brief/ReviewLog";
import type { ReviewEntry } from "../lib/briefReview";
import { approvalFor, evidenceSummary, fingerprint } from "../lib/briefReview";
import { DataProblemsNote } from "../components/status/DataProblemsNote";
import { Link, useSearchParams } from "react-router-dom";
import { useFetch } from "../hooks/useFetch";
import type { DecisionRecord, PolicyOption } from "../api/decision";
import { LEVEL_NAME } from "../api/decision";
import { Pill } from "../components/ui/Pill";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { LEVEL_HEX } from "../lib/rainScales";
import { areaText, peopleText } from "../lib/exposure";
import { ExposureTable } from "../components/decision/ExposureTable";
import { FreshnessNote } from "../components/decision/FreshnessNote";
import { preparingText } from "../lib/freshness";

const FIELDS_KEY = "policy-brief-v1";

type Fields = Record<string, Record<string, string>>;

// Refresh while the server rebuilds the record; wait out a restart.
const FETCH_OPTS = { refreshWhile: (r: DecisionRecord) => r.freshness?.updating, retryUnavailable: true };

function readFields(): Fields {
  try {
    return JSON.parse(localStorage.getItem(FIELDS_KEY) ?? "{}") as Fields;
  } catch {
    return {};
  }
}

const OPTION_KIND: Record<PolicyOption["kind"], string> = {
  act: "Proposed",
  alternative: "Alternative",
  wait: "Wait",
  none: "No action",
};

/** A blank to fill in, kept in this browser; prints as text on a rule. */
function Blank({ id, value, onChange, label, placeholder = "to be completed", wide = false }: {
  id: string; value: string; onChange: (id: string, v: string) => void; label: string; placeholder?: string; wide?: boolean;
}) {
  return (
    <input
      className={`brief-field${wide ? " wide" : ""}${value ? "" : " empty"}`}
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(id, e.target.value)}
    />
  );
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Policy brief for Ethiopia or one region: the decisions required, the
 * situation, where to focus, plausible consequences, options compared,
 * the action package, resources and responsibilities (blanks to fill in)
 * and the review record. Built from the decision record; print or save as PDF.
 */
export function PolicyBrief() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("region");
  const pcode = raw && /^ETH\.\d{3}$/.test(raw) ? raw : "ET";
  const res = useFetch<DecisionRecord>("/api/decision", { region: pcode }, FETCH_OPTS);
  const d = res.data && res.data.pcode === pcode ? res.data : null;
  const [all, setAll] = useState<Fields>(readFields);

  const recKey = d ? `${d.pcode}:${d.assessment.season}${d.assessment.year}` : "";
  const fields = all[recKey] ?? {};
  const set = (id: string, v: string) => {
    const mine = { ...fields, [id]: v };
    if (!v) delete mine[id];
    const next = { ...all, [recKey]: mine };
    setAll(next);
    try {
      localStorage.setItem(FIELDS_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked: the entries still hold for this visit */
    }
  };
  const blank = (id: string, label: string, placeholder?: string, wide?: boolean) => (
    <Blank id={id} value={fields[id] ?? ""} onChange={set} label={label} placeholder={placeholder} wide={wide} />
  );

  const p = d?.policy;
  const asm = d?.assessment;
  const observed = d?.signals.filter((s) => s.met && s.group !== "next") ?? [];
  const focus = d
    ? d.pcode === "ET"
      ? d.priorities.filter((r) => r.level === "high" || r.level === "elevated")
      : d.priorities.filter((r) => r.pcode === d.pcode)
    : [];
  // The review record (who reviewed and approved which version of the evidence): an approval covers that version only.
  const logText = fields["review:log"];
  const evidenceText = fields["review:evidence"];
  const log: ReviewEntry[] = useMemo(() => {
    try { return JSON.parse(logText ?? "[]") as ReviewEntry[]; } catch { return []; }
  }, [logText]);
  const approvedEvidence: Record<string, string> | null = useMemo(() => {
    try { return evidenceText ? (JSON.parse(evidenceText) as Record<string, string>) : null; } catch { return null; }
  }, [evidenceText]);
  const fp = useMemo(() => (d ? fingerprint(evidenceSummary(d)) : ""), [d]);
  const approved = Boolean(d && approvalFor(log, fp));
  const saveReview = (next: ReviewEntry[], ev: Record<string, string> | null) => {
    const mine: Record<string, string> = { ...fields, "review:log": JSON.stringify(next) };
    if (ev) mine["review:evidence"] = JSON.stringify(ev);
    const all2 = { ...all, [recKey]: mine };
    setAll(all2);
    try {
      localStorage.setItem(FIELDS_KEY, JSON.stringify(all2));
    } catch {
      /* storage full or blocked: the record still holds for this visit */
    }
  };
  const exposed = d?.exposure.status === "partial";
  const hasPeople = focus.some((r) => r.people_dry != null);
  const resourceRows = p ? [...p.package.now, ...p.package.also_met] : [];

  return (
    <main className="briefing policy-brief">
      <div className="briefing-bar no-print">
        <Link to={`/dashboard/decisions${pcode === "ET" ? "" : `?region=${pcode}`}`} className="back-link">← Decisions</Link>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <select className="control-select" aria-label="Area" value={pcode} onChange={(ev) => setParams(ev.target.value === "ET" ? {} : { region: ev.target.value })}>
            {(d?.regions ?? [{ pcode: "ET", name: "Ethiopia" }]).map((r) => (
              <option key={r.pcode} value={r.pcode}>{r.name}</option>
            ))}
          </select>
          <ThemeToggle />
          <button type="button" className="btn" onClick={() => window.print()} disabled={!d}>
            {d ? "Print / save as PDF" : "Loading…"}
          </button>
        </div>
      </div>

      {res.error ? (
        <p className="hint">{res.error.includes("404") ? "No decision record for that area." : `Could not load the decision record (${res.error}).`}</p>
      ) : !d || !p || !asm ? (
        <p className="hint">{preparingText("the policy brief", res.waiting)}</p>
      ) : (
        <>
          <FreshnessNote freshness={d.freshness} />
          <DataProblemsNote tab="Policy brief" print />
          <header className="briefing-head">
            <div className="briefing-kicker">
              Policy brief · {d.name} · {asm.season_label.split(" ")[0]} {asm.year}{" "}
              <Pill tone={approved ? "wet" : "neutral"} small>{approved ? "Approved version" : "Draft for review"}</Pill>
              {p?.validity.overdue && <> <Pill tone="dry" small>Data overdue</Pill></>}
            </div>
            <h1>{d.headline}</h1>
            <div className="briefing-date">
              Assessment {asm.generated_label} · rainfall to {asm.observed_through_label}
              {asm.preliminary && " (latest dekads preliminary)"} · <b>{p.validity.text}</b>
            </div>
            <div className="brief-level">
              <span className="level-chip"><span className="swatch" style={{ background: LEVEL_HEX[d.level.key] }} />{LEVEL_NAME[d.level.key]}</span>
              <span className="hint">{d.rank}</span>
            </div>
          </header>

          <section className="briefing-section">
            <h2>1. Decisions required</h2>
            {p.requests.length ? (
              <ol className="brief-requests">
                {p.requests.map((r) => (
                  <li key={r.key} className={`brief-request${r.timing === "past" ? " late" : ""}`}>
                    <div className="brief-request-head">
                      <Pill tone="neutral" small>{r.sector}</Pill>
                      {r.timing === "past" ? <Pill tone="dry" small>Past the assumed lead time</Pill>
                        : r.timing === "soon" ? <Pill tone="dry" small>{r.days_left} day{r.days_left === 1 ? "" : "s"} left</Pill>
                        : <Pill tone="outline" small>{r.days_left} days left</Pill>}
                    </div>
                    <p className="brief-request-text">Approve, adapt or decline: <b>{r.title}</b>.</p>
                    <dl className="action-dl">
                      <dt>Where</dt><dd>{r.where}</dd>
                      <dt>Decided by</dt><dd>{r.lead} <span className="hint">(suggested; to be agreed)</span></dd>
                      <dt>Decide</dt><dd>{r.by}</dd>
                      <dt>Because</dt><dd>{r.because.join("; ")}</dd>
                    </dl>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="brief-request-text">{p.no_request}</p>
            )}
          </section>

          <section className="briefing-section">
            <h2>2. Situation and outlook</h2>
            <ul className="briefing-list">
              {observed.length ? observed.map((s) => (
                <li key={s.key}>
                  <b>{s.label}</b>: {s.value} <span className="hint">({s.source_label})</span>
                  {s.kind === "wet" && <> <Pill tone="wet" small>wet</Pill></>}
                </li>
              )) : <li>No dry-stress or wet signal is met in the rainfall observed so far or expected for the rest of the season.</li>}
              {d.outlooks.slice(0, 1).map((o) => <li key={o.season}>{o.message}</li>)}
              {asm.noaa_status && <li>ENSO: {asm.noaa_status}{asm.noaa_issued ? ` (NOAA, ${asm.noaa_issued})` : ""}.</li>}
            </ul>
            {d.changes.length > 0 && (
              <>
                <h3 className="brief-sub">What has changed</h3>
                <ul className="briefing-list">
                  {d.changes.slice(0, 3).map((c) => <li key={c.id}><span className="hint">{c.date.slice(0, 10)}</span> {c.title}</li>)}
                </ul>
              </>
            )}
          </section>

          <section className="briefing-section">
            <h2>3. Priority locations and groups</h2>
            {focus.length ? (
              <div className="brief-scroll" tabIndex={0} role="region" aria-label="Priority locations and groups">
                <table className="regions-table brief-table">
                  <thead>
                    <tr>
                      <th className="num">#</th><th>Region</th><th>Concern</th><th>Basis: dry-stress signals met</th>
                      {hasPeople && <th className="num">People where dry now</th>}
                      {hasPeople && <th className="num">Cropland where dry now</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {focus.map((r) => (
                      <tr key={r.pcode}>
                        <td className="num">{r.rank}</td>
                        <td>{r.name}{r.small && <span className="hint"> (small)</span>}</td>
                        <td>
                          <span className="level-chip"><span className="swatch" style={{ background: LEVEL_HEX[r.level] }} />{r.level_label}</span>
                          {r.wet_watch && <> <Pill tone="wet" small>wet watch</Pill></>}
                        </td>
                        <td>{r.reasons.length ? r.reasons.join("; ") : "—"}</td>
                        {hasPeople && <td className="num">{r.people_dry ? <>{peopleText(r.people_dry)} <span className="hint">({r.people_dry_pct}%)</span></> : "—"}</td>}
                        {hasPeople && <td className="num">{r.cropland_dry_km2 ? areaText(r.cropland_dry_km2) : "—"}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No region is at elevated or high concern.</p>
            )}
            {exposed ? (
              <>
                <p>{d.exposure.text}</p>
                <ExposureTable rows={d.exposure.rows} />
                <p className="briefing-note">
                  Ranked by the number of dry-stress signals; among equals, a dry outlook first, then more people where it is dry now.
                  “Dry now”: rain so far in the driest third or SPI-3 at or below −1. {d.exposure.caveat}{" "}
                  <b>Groups: not identified</b>: no livelihood, livestock or vulnerability data are loaded, and missing data does not
                  mean zero exposure. {d.small && d.resolution_note}
                </p>
              </>
            ) : (
              <p className="briefing-note">
                Ranked by the number of dry-stress signals, not by people exposed. <b>Groups: not identified</b>: no population,
                livelihood, livestock or vulnerability data are loaded, and missing data does not mean zero exposure. {d.small && d.resolution_note}
              </p>
            )}
          </section>

          <section className="briefing-section">
            <h2>4. Expected consequences</h2>
            {p.consequences.length ? (
              <ul className="briefing-list">
                {p.consequences.map((c) => (
                  <li key={c.key}>
                    <b>{c.sector}</b>: {c.text} {c.scale && <>{c.scale} </>}<span className="hint">Window: {c.window}.</span>
                  </li>
                ))}
              </ul>
            ) : <p>None identified at this assessment.</p>}
            <p className="briefing-note">
              Plausible consequences, not modelled impacts: their size depends on exposure and coping capacity.
              {exposed ? " The people and cropland counts say where these could occur, not how many are affected; coping capacity is not measured." : " Neither is measured in this brief."}
            </p>
          </section>

          <section className="briefing-section">
            <h2>5. Policy options</h2>
            {p.options.length ? p.options.map((o) => (
              <div key={o.key} className="brief-options">
                <h3 className="brief-sub">{o.title}</h3>
                <div className="brief-scroll" tabIndex={0} role="region" aria-label={o.title}>
                  <table className="regions-table brief-table">
                    <thead><tr><th>Option</th><th>Lead time</th><th>Expected benefit</th><th>Trade-offs and residual risk</th><th>Cost</th></tr></thead>
                    <tbody>
                      {o.rows.map((r) => (
                        <tr key={r.kind}>
                          <td><span className="hint">{OPTION_KIND[r.kind]}</span><br />{r.option}</td>
                          <td>{r.lead_time}</td>
                          <td>{r.benefit}</td>
                          <td>{r.tradeoffs}</td>
                          <td>{r.kind === "none" ? "None now" : blank(`cost:${o.key}:${r.kind}`, `Cost of ${r.option}`, "to be costed")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )) : <p>No options to compare: no decision is requested.</p>}
            <p className="briefing-note">
              Costs, coverage and feasibility need the implementing institutions: enter unit costs and quantities with their price date.
              Where impact models are not available, compare transparent planning scenarios and cost ranges.
            </p>
          </section>

          <section className="briefing-section">
            <h2>6. Recommended action package</h2>
            <div className="brief-package">
              <div>
                <h3 className="brief-sub">Now</h3>
                {p.package.now.length ? (
                  <ul className="briefing-list">
                    {p.package.now.map((a) => <li key={a.key}>{a.title} <span className="hint">— {a.lead}; decide {a.by}</span></li>)}
                  </ul>
                ) : <p className="hint">Nothing at this assessment.</p>}
                {p.package.also_met.length > 0 && (
                  <>
                    <h3 className="brief-sub">Also triggered</h3>
                    <ul className="briefing-list">
                      {p.package.also_met.map((a) => (
                        <li key={a.key}>
                          {a.title}{" "}
                          <span className="hint">— {a.lead}{a.late ? `; past the assumed lead time (${a.last_useful_label})` : ""}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {p.package.opportunities.length > 0 && (
                  <>
                    <h3 className="brief-sub">Opportunities</h3>
                    <ul className="briefing-list">
                      {p.package.opportunities.map((a) => <li key={a.key}>{a.title} <span className="hint">— {a.because.join("; ")}</span></li>)}
                    </ul>
                  </>
                )}
              </div>
              <div>
                <h3 className="brief-sub">Conditional on further evidence</h3>
                <ul className="briefing-list">
                  {p.package.conditional.map((c) => (
                    <li key={`${c.kind}:${c.then}`}>
                      {c.kind === "escalate"
                        ? <><b>Escalate</b> — {c.then}, if {lower(c.if).replace(/\.$/, "")}.</>
                        : <><b>If</b> {c.if}: {lower(c.then)}.</>}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section className="briefing-section">
            <h2>7. Resources and responsibilities</h2>
            {resourceRows.length ? (
              <div className="brief-scroll" tabIndex={0} role="region" aria-label="Resources and responsibilities">
                <table className="regions-table brief-table">
                  <thead><tr><th>Action</th><th>Implementing agency</th><th>Quantity</th><th>Funding source</th><th>Funding gap</th></tr></thead>
                  <tbody>
                    {resourceRows.map((a) => (
                      <tr key={a.key}>
                        <td>{a.title}</td>
                        <td>
                          <div className="hint">Suggested: {a.lead}</div>
                          {blank(`agency:${a.key}`, `Implementing agency for ${a.title}`, "confirm or change", true)}
                        </td>
                        <td>{blank(`qty:${a.key}`, `Quantity for ${a.title}`)}</td>
                        <td>{blank(`source:${a.key}`, `Funding source for ${a.title}`)}</td>
                        <td>{blank(`gap:${a.key}`, `Funding gap for ${a.title}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p>No action is triggered, so no resources are requested.</p>}
            <p className="briefing-note no-print">The blanks are kept in this browser only and print with the brief; they are not shared or sent anywhere.</p>
          </section>

          <section className="briefing-section">
            <h2>8. Review and evidence</h2>
            <div className="brief-package">
              <div>
                <h3 className="brief-sub">Validity and updates</h3>
                <ul className="briefing-list">
                  <li>{p.validity.text}</li>
                  {asm.updates.map((u) => <li key={u.what}>{u.what}: {u.label}{u.overdue && <> <Pill tone="dry" small>overdue</Pill></>}</li>)}
                </ul>
                <h3 className="brief-sub">Assumptions</h3>
                <ul className="briefing-list">
                  {p.assumptions.map((a) => <li key={a}>{a}</li>)}
                </ul>
              </div>
              <div>
                <h3 className="brief-sub">Confidence and gaps</h3>
                <ul className="briefing-list">
                  {d.confidence.map((c) => <li key={c.what}><b>{c.what}</b>: {c.label}</li>)}
                </ul>
                <h3 className="brief-sub">Review</h3>
                <ReviewLog d={d} log={log} approvedEvidence={approvedEvidence} onChange={saveReview} />
              </div>
            </div>
            <p className="brief-evidence no-print">
              Evidence: <Link to={`/dashboard/decisions${pcode === "ET" ? "" : `?region=${pcode}`}`}>decision record</Link> ·{" "}
              <Link to={`/bulletin${pcode === "ET" ? "" : `?region=${pcode}`}`}>rainfall bulletin</Link> ·{" "}
              <Link to="/dashboard/season">season so far</Link> · <Link to="/dashboard/drought">drought monitor</Link> ·{" "}
              <Link to="/dashboard/track-record">outlook track record</Link>
            </p>
          </section>

          <footer className="briefing-foot">
            Drafted automatically from the decision record of {asm.generated_label}; the decisions, leads, lead times and options are
            suggestions for the responsible institutions to review, not instructions. The ENSO-based odds are not EMI&apos;s official
            outlook: use with the forecasts and advisories of the Ethiopian Meteorology Institute and ICPAC. Sources: {p.sources.join("; ")}.
            Generated by the Oceanic Forecast Evidence and Diagnostic System.
          </footer>
        </>
      )}
    </main>
  );
}
