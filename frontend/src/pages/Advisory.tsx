import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFetch } from "../hooks/useFetch";
import type { Advisories, SectorAdvisory, SectorKey, SectorStatus } from "../api/advisory";
import { Pill } from "../components/ui/Pill";
import type { PillTone } from "../components/ui/Pill";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { LEVEL_HEX } from "../lib/rainScales";
import { areaText, peopleText } from "../lib/exposure";
import { FreshnessNote } from "../components/decision/FreshnessNote";
import { preparingText } from "../lib/freshness";

const SECTORS: SectorKey[] = ["agriculture", "livestock", "water", "health"];

const STATUS_TONE: Record<SectorStatus, PillTone> = {
  action: "dry",
  watch: "neutral",
  opportunity: "wet",
  none: "outline",
};

// Refresh while the server rebuilds the record; wait out a restart.
const FETCH_OPTS = { refreshWhile: (r: Advisories) => r.freshness?.updating, retryUnavailable: true };

function amount(s: SectorAdvisory, v: number | null | undefined): string {
  if (v == null) return "—";
  return s.unit === "cropland" ? areaText(v) : `${peopleText(v)} people`;
}

function Where({ s }: { s: SectorAdvisory }) {
  const [by, setBy] = useState<"number" | "share">("number");
  const order = { action: 0, watch: 1, opportunity: 2, none: 3 };
  const rows = [...s.where].sort((a, b) =>
    order[a.status] - order[b.status] || (by === "number" ? (b.value ?? 0) - (a.value ?? 0) : (b.pct ?? 0) - (a.pct ?? 0)));
  const measure = s.unit === "cropland" ? "Cropland where dry now" : "People where dry now";
  return (
    <>
      <div className="advisory-sort no-print" role="group" aria-label="Rank regions by">
        <span className="hint">Within each status, rank by</span>
        <button className={`btn btn-sm ${by === "number" ? "btn-primary" : "btn-ghost"}`} aria-pressed={by === "number"} onClick={() => setBy("number")}>
          number
        </button>
        <button className={`btn btn-sm ${by === "share" ? "btn-primary" : "btn-ghost"}`} aria-pressed={by === "share"} onClick={() => setBy("share")}>
          share of the region
        </button>
      </div>
      <div className="brief-scroll" tabIndex={0} role="region" aria-label="Advisory by region">
        <table className="regions-table brief-table">
          <thead>
            <tr>
              <th>Region</th><th>Sector status</th><th>Signals for the sector</th>
              <th className="num">{measure}</th><th>Actions triggered</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pcode}>
                <td>
                  {r.name}{r.small && <span className="hint"> (small)</span>}
                  <div className="hint"><span className="swatch-dot" style={{ background: LEVEL_HEX[r.level] }} /> {r.level_label}</div>
                </td>
                <td><Pill tone={STATUS_TONE[r.status]} small>{r.status_label}</Pill></td>
                <td>{r.signals.length ? r.signals.join(", ") : "—"}</td>
                <td className="num">
                  {r.value ? amount(s, r.value) : "—"}
                  {r.value ? <div className="hint">{r.pct}% of the region</div> : null}
                </td>
                <td>{r.actions.length ? r.actions.join("; ") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="briefing-note">
        Ranked by sector status, then by {by === "number" ? "the number" : "the share of the region"} {s.unit === "cropland" ? "of cropland" : "of people"} where
        it is dry now (rain so far in the driest third or SPI-3 at or below −1). By number favours large regions, by share small ones.
      </p>
    </>
  );
}

/** "Amhara, Harari and Central Ethiopia". */
function names(xs: string[]): string {
  return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

function MeaningList({ a, items }: { a: Advisories; items: SectorAdvisory["meaning"] }) {
  if (!items.length) return null;
  const total = a.regions.filter((r) => r.pcode !== "ET").length;
  return (
    <ul className="briefing-list advisory-meaning">
      {items.map((m) => (
        <li key={m.key}>
          {m.text}{m.kind === "wet" && <> <Pill tone="wet" small>wet</Pill></>}
          <div className="hint">
            {m.regional ? (
              <>{m.label}: in {names(m.regions)} ({m.regions.length} of {total} regions; {m.source_label})</>
            ) : (
              <>
                {m.label}: {m.value} ({m.source_label}{m.group === "next" ? "; see how far these odds can be trusted below" : ""})
                {m.regions.length > 0 && <>. Met in {m.regions.length === total ? "every region" : `${m.regions.length} of ${total} regions: ${names(m.regions)}`}</>}
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function SectorBody({ a, s }: { a: Advisories; s: SectorAdvisory }) {
  const asm = a.assessment;
  const sl = `${asm.season_label.split(" ")[0]} ${asm.year}`;
  const ex = s.exposure;
  let n = 0;
  const h = (t: string) => <h2>{++n}. {t}</h2>;
  return (
    <>
      <header className="briefing-head">
        <div className="briefing-kicker">
          Sector advisory · {s.title} · {a.name} · {sl}{" "}
          <Pill tone={STATUS_TONE[s.status]} small>{s.status_label}</Pill>
        </div>
        <h1>{s.headline}</h1>
        <div className="briefing-date">
          Assessment {asm.generated_label} · rainfall to {asm.observed_through_label}
          {asm.preliminary && " (latest dekads preliminary)"} · <b>{a.validity.text}</b>
        </div>
        <p className="advisory-for"><b>For:</b> {s.audience}. <b>Supports:</b> {s.supports}</p>
      </header>

      <section className="briefing-section">
        {h(`What the conditions mean for ${s.title.toLowerCase()}`)}
        {s.meaning.length ? (
          <>
            <MeaningList a={a} items={s.meaning.filter((m) => !m.regional)} />
            {s.meaning.some((m) => m.regional) && (
              <>
                <h3 className="brief-sub">In some regions</h3>
                <MeaningList a={a} items={s.meaning.filter((m) => m.regional)} />
              </>
            )}
          </>
        ) : <p>No rainfall signal for the sector is met in {a.name} at this assessment.</p>}
        {a.outlook_message && <p className="briefing-note">{a.outlook_message}</p>}
      </section>

      {s.where.length > 0 && (
        <section className="briefing-section">
          {h("Where")}
          <Where s={s} />
        </section>
      )}

      <section className="briefing-section">
        {h(`Exposed ${s.unit === "cropland" ? "cropland" : "people"}`)}
        {ex.available ? (
          <>
            <table className="regions-table brief-table advisory-exposure">
              <thead><tr><th>Where</th><th className="num">{s.unit === "cropland" ? "Cropland" : "People"}</th><th className="num">Share of {a.name}</th></tr></thead>
              <tbody>
                {ex.rows.map((r) => (
                  <tr key={r.key} className={r.key === "dry_now" ? "exposure-total" : undefined}>
                    <td>{r.label}{r.kind === "wet" && <> <Pill tone="wet" small>wet</Pill></>}</td>
                    <td className="num">{amount(s, r.value)}</td>
                    <td className="num">{r.pct ?? "–"}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="briefing-note">
              Out of {amount(s, ex.total)} in {a.name}. Source: {ex.source} (data year {ex.year}). {ex.note}
            </p>
          </>
        ) : <p className="briefing-note">No exposure data are loaded; missing data does not mean zero exposure.</p>}
      </section>

      <section className="briefing-section">
        {h("Likely consequences")}
        {s.consequences.length ? (
          <ul className="briefing-list">
            {s.consequences.map((c) => <li key={c.key}>{c.text} <span className="hint">Window: {c.window}.</span></li>)}
          </ul>
        ) : <p>None identified at this assessment.</p>}
        <h3 className="brief-sub">Keep in mind</h3>
        <ul className="briefing-list">{s.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
      </section>

      <section className="briefing-section">
        {h("Actions to consider")}
        <ol className="brief-requests">
          {s.actions.map((x) => {
            const on = x.met || (x.regions_met?.length ?? 0) > 0;
            return (
              <li key={x.key} className={`brief-request${on ? "" : " idle"}`}>
                <div className="brief-request-head">
                  {on ? <Pill tone="dry" small>Trigger met{x.met ? "" : ` in ${x.regions_met?.length} regions`}</Pill> : <Pill tone="outline" small>Not triggered</Pill>}
                  {on && (x.timing === "past" ? <Pill tone="dry" small>Past the assumed lead time</Pill>
                    : <Pill tone={x.timing === "soon" ? "dry" : "outline"} small>{x.days_left} days left</Pill>)}
                </div>
                <p className="brief-request-text"><b>{x.title}</b></p>
                <dl className="action-dl">
                  <dt>Suggested lead</dt><dd>{x.lead} <span className="hint">(to be agreed)</span></dd>
                  <dt>{x.met ? "Because" : on ? "Met in" : "Would apply when"}</dt>
                  <dd>{x.met ? x.because.join("; ") : on ? x.regions_met?.join(", ") : x.trigger}</dd>
                  <dt>Last useful date</dt><dd>{x.last_useful_label} <span className="hint">({x.lead_weeks ? `${x.lead_weeks} weeks before the season, assumed` : "end of the season"})</span></dd>
                  <dt>Escalate if</dt><dd>{x.escalate}</dd>
                  <dt>Stand down if</dt><dd>{x.stand_down}</dd>
                </dl>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="briefing-section">
        <div className="brief-package">
          <div>
            {h("What to watch")}
            <ul className="briefing-list">{s.watch.map((w) => <li key={w}>{w}</li>)}</ul>
          </div>
          <div>
            {h("Opportunities")}
            {s.opportunities.length ? (
              <ul className="briefing-list">
                {s.opportunities.map((o) => (
                  <li key={o.title}>
                    {o.title} {o.met ? <Pill tone="wet" small>open now</Pill> : <Pill tone="outline" small>not now</Pill>}
                    <div className="hint">{o.met ? `Because: ${o.because.join("; ")}. ` : ""}Condition: {o.condition}</div>
                  </li>
                ))}
              </ul>
            ) : <p className="hint">None for this sector.</p>}
          </div>
        </div>
      </section>

      <section className="briefing-section">
        {h("Confidence, missing evidence and next review")}
        <div className="brief-package">
          <div>
            <ul className="briefing-list">
              {s.confidence.map((c) => <li key={c.what}><b>{c.what}</b>: {c.label}. <span className="hint">{c.text}</span></li>)}
            </ul>
          </div>
          <div>
            <h3 className="brief-sub">Not available to this advisory</h3>
            <ul className="briefing-list">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul>
            <h3 className="brief-sub">Next review</h3>
            <ul className="briefing-list">
              <li>{a.validity.text}</li>
              {asm.updates.map((u) => <li key={u.what}>{u.what}: {u.label}{u.overdue && <> <Pill tone="dry" small>overdue</Pill></>}</li>)}
            </ul>
          </div>
        </div>
        {a.small && <p className="briefing-note">{a.resolution_note}</p>}
      </section>

      <footer className="briefing-foot">
        Drafted automatically from the decision record of {asm.generated_label}; actions, leads and lead times are suggestions for the
        responsible institutions to review. The ENSO-based odds are not EMI&apos;s official outlook: use with the forecasts and advisories of
        the Ethiopian Meteorology Institute and ICPAC. Sources: {a.sources.join("; ")}. Generated by the Oceanic Forecast Evidence and Diagnostic System.
      </footer>
    </>
  );
}

/**
 * Sector advisories for Ethiopia or one region: agriculture, livestock,
 * water and health, each with what the signals mean for the sector, where,
 * who and what is exposed, consequences, actions with leads and last
 * useful dates, what to watch, opportunities and confidence. Print one.
 */
export function Advisory() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("region");
  const pcode = raw && /^ETH\.\d{3}$/.test(raw) ? raw : "ET";
  const sp = params.get("sector") as SectorKey | null;
  const sector: SectorKey = sp && SECTORS.includes(sp) ? sp : "agriculture";
  const res = useFetch<Advisories>("/api/advisory", { region: pcode }, FETCH_OPTS);
  const a = res.data && res.data.pcode === pcode ? res.data : null;
  const s = a?.sectors.find((x) => x.key === sector);

  const set = (key: "region" | "sector", v: string) => {
    const next = new URLSearchParams(params);
    if ((key === "region" && v === "ET") || (key === "sector" && v === "agriculture")) next.delete(key);
    else next.set(key, v);
    setParams(next, { replace: true });
  };

  return (
    <main className="briefing policy-brief advisory">
      <div className="briefing-bar no-print">
        <Link to={`/dashboard/decisions${pcode === "ET" ? "" : `?region=${pcode}`}`} className="back-link">← Decisions</Link>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <select className="control-select" aria-label="Area" value={pcode} onChange={(ev) => set("region", ev.target.value)}>
            {(a?.regions ?? [{ pcode: "ET", name: "Ethiopia" }]).map((r) => <option key={r.pcode} value={r.pcode}>{r.name}</option>)}
          </select>
          <ThemeToggle />
          <button type="button" className="btn" onClick={() => window.print()} disabled={!s}>{s ? "Print / save as PDF" : "Loading…"}</button>
        </div>
      </div>

      {a && (
        <nav className="advisory-tabs no-print" aria-label="Sector">
          {a.sectors.map((x) => (
            <button key={x.key} className={`advisory-tab${x.key === sector ? " active" : ""}`} aria-current={x.key === sector ? "page" : undefined}
              onClick={() => set("sector", x.key)}>
              <span>{x.title}</span>
              <Pill tone={STATUS_TONE[x.status]} small>{x.status_label}</Pill>
            </button>
          ))}
        </nav>
      )}

      {res.error ? (
        <p className="hint">{res.error.includes("404") ? "No advisory for that area." : `Could not load the advisories (${res.error}).`}</p>
      ) : !a || !s ? (
        <p className="hint">{preparingText("the advisories", res.waiting)}</p>
      ) : (
        <>
          <FreshnessNote freshness={a.freshness} />
          <SectorBody key={`${a.pcode}:${s.key}`} a={a} s={s} />
        </>
      )}
    </main>
  );
}
