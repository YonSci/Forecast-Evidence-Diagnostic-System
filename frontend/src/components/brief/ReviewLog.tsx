import { useMemo, useRef, useState } from "react";
import type { DecisionRecord } from "../../api/decision";
import type { ReviewEntry, ReviewFile, ReviewStep } from "../../lib/briefReview";
import { STEPS, approvalFor, evidenceDiff, evidenceSummary, fingerprint, parseReviewFile } from "../../lib/briefReview";
import { Callout } from "../ui/Callout";

function when(iso: string): string {
  const t = new Date(iso);
  return `${t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} ${t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

function DiffTable({ rows, caption }: { rows: [string, string, string][]; caption: string }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr><th scope="col">Evidence</th><th scope="col">Then</th><th scope="col">Now</th></tr>
        </thead>
        <tbody>
          {rows.map(([k, a, b]) => (
            <tr key={k}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The brief's review record: each step (prepared, reviewed, approved, issued,
 * reached the field, acknowledged, closed) with who and when, against the
 * version of the evidence it covers. An approval covers one version only:
 * when the evidence changes the brief is a draft again, with what changed.
 */
export function ReviewLog({ d, log, approvedEvidence, onChange }: {
  d: DecisionRecord;
  log: ReviewEntry[];
  approvedEvidence: Record<string, string> | null;
  onChange: (log: ReviewEntry[], approvedEvidence: Record<string, string> | null) => void;
}) {
  const summary = useMemo(() => evidenceSummary(d), [d]);
  const fp = useMemo(() => fingerprint(summary), [summary]);
  const approval = approvalFor(log, fp);
  const lastApproval = [...log].reverse().find((e) => e.step === "approved") ?? null;
  const changed = !approval && lastApproval && approvedEvidence ? evidenceDiff(approvedEvidence, summary) : [];
  const [step, setStep] = useState<ReviewStep>(log.length ? "reviewed" : "prepared");
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const [compare, setCompare] = useState<{ file: ReviewFile; rows: [string, string, string][] } | null>(null);
  const [bad, setBad] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const record = () => {
    if (!who.trim()) return;
    const e: ReviewEntry = { step, who: who.trim(), at: new Date().toISOString(), fingerprint: fp, ...(note.trim() ? { note: note.trim() } : {}) };
    onChange([...log, e], step === "approved" ? summary : approvedEvidence);
    setNote("");
  };

  const download = () => {
    const f: ReviewFile = {
      kind: "policy-brief-review", schema: 1, pcode: d.pcode, name: d.name, season: d.assessment.season, year: d.assessment.year,
      evidence: approval ? summary : approvedEvidence ?? summary, fingerprint: approval ? fp : lastApproval?.fingerprint ?? fp,
      log, exported_at: new Date().toISOString(),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(f, null, 1)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `policy-brief-review-${d.pcode}-${d.assessment.season}${d.assessment.year}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const load = async (file: File | undefined) => {
    if (!file) return;
    const f = parseReviewFile(await file.text());
    setBad(!f);
    setCompare(f ? { file: f, rows: evidenceDiff(f.evidence, summary) } : null);
  };

  return (
    <div className="brief-review-log">
      {approval ? (
        <p>
          <b>Approved version</b> (evidence {fp}), approved by {approval.who} on {when(approval.at)}.
        </p>
      ) : lastApproval ? (
        <Callout tone="warn" title="Draft again: the evidence has changed since it was approved">
          Approved by {lastApproval.who} on {when(lastApproval.at)} for evidence {lastApproval.fingerprint}; the evidence is now {fp}.
          {changed.length > 0 && <DiffTable rows={changed} caption="What changed since the approval" />}
        </Callout>
      ) : (
        <p><b>Draft for review</b> (evidence {fp}). Not approved yet.</p>
      )}

      {log.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Review record">
          <table className="data-table">
            <caption className="sr-only">Review record</caption>
            <thead>
              <tr><th scope="col">Step</th><th scope="col">Who</th><th scope="col">When</th><th scope="col">Evidence</th><th scope="col">Note</th></tr>
            </thead>
            <tbody>
              {log.map((e, i) => (
                <tr key={i}>
                  <th scope="row">{STEPS.find((s) => s.key === e.step)?.label ?? e.step}</th>
                  <td>{e.who}</td>
                  <td>{when(e.at)}</td>
                  <td>{e.fingerprint}{e.fingerprint !== fp && <span className="hint"> (earlier version)</span>}</td>
                  <td>{e.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="no-print brief-review-form">
        <label>
          <span className="sr-only">Step</span>
          <select className="control-select" value={step} onChange={(e) => setStep(e.target.value as ReviewStep)} aria-label="Step">
            {STEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <input className="brief-field" aria-label={STEPS.find((s) => s.key === step)?.who ?? "Name"} placeholder="name and role"
          value={who} onChange={(e) => setWho(e.target.value)} />
        <input className="brief-field wide" aria-label="Note" placeholder="note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="button" className="btn btn-primary" onClick={record} disabled={!who.trim()}>Record now</button>
      </div>
      <p className="no-print hint">
        Kept in this browser only. To keep it with the brief or pass it to a second reviewer,{" "}
        <button type="button" className="link-btn" onClick={download}>download the review record</button>; they can{" "}
        <button type="button" className="link-btn" onClick={() => fileRef.current?.click()}>compare a review record</button> with
        the evidence they see now.
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => load(e.target.files?.[0])} aria-label="Review record file" />
      </p>
      {bad && <p className="hint" role="alert">That file is not a review record from this page.</p>}
      {compare && (
        <div className="no-print">
          <p>
            Review record for {compare.file.name}, {compare.file.season} {compare.file.year}: evidence {compare.file.fingerprint},{" "}
            {compare.rows.length === 0 ? <b>the same as now</b> : <b>{compare.rows.length} item{compare.rows.length === 1 ? "" : "s"} changed</b>}.
          </p>
          {compare.rows.length > 0 && <DiffTable rows={compare.rows} caption="What changed since that review record" />}
        </div>
      )}
    </div>
  );
}
