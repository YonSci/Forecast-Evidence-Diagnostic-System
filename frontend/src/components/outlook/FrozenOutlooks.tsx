import type { FrozenArea, FrozenOutlook, FrozenRecord, FrozenSummary } from "../../api/trackRecord";
import { TERCILE_NAME } from "../../api/seasonProgress";
import { signed } from "../../lib/oceanFormat";
import { DownloadCsv } from "../ui/DownloadCsv";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CAT_KEYS = ["below", "near", "above"] as const;
const PHASES: Record<string, [string, string][]> = {
  enso: [["el_nino", "El Niño"], ["neutral", "neutral"], ["la_nina", "La Niña"]],
  iod: [["positive", "positive"], ["neutral", "neutral"], ["negative", "negative"]],
};

/** "2027-01-01T06:41:00Z" -> "1 Jan 2027". */
function dayText(iso: string | null): string {
  if (!iso) return "–";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "2026-12" -> "Dec 2026". */
function runText(run: unknown): string {
  if (typeof run !== "string") return "–";
  const [y, m] = run.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function skill(v: number | null | undefined): string {
  return v == null ? "–" : `${signed(v * 100, 0)}%`;
}

function short(label: string): string {
  return label.split(" ")[0];
}

function oddsText(o: FrozenOutlook): string {
  return PHASES[o.driver].map(([k, name]) => `${name} ${o.nmme[k] ?? "–"}%`).join(" · ");
}

/** A chance, rounded, except one just under the favoured line (39.6, not "40"). */
function pctText(v: number, min: number): string {
  const r = Math.round(v);
  return v < min && r >= min ? v.toFixed(1) : String(r);
}

function Chances({ a, min }: { a: FrozenArea; min: number }) {
  return (
    <>
      {CAT_KEYS.map((k, i) => (
        <span key={k}>
          {i > 0 && " / "}
          {a.favoured === i - 1 ? <b>{pctText(a.chances[k], min)}</b> : pctText(a.chances[k], min)}
        </span>
      ))}
      %
    </>
  );
}

function cameText(a: FrozenArea): string {
  if (a.obs == null) return "–";
  const name = TERCILE_NAME[String(a.obs)];
  return a.hit == null ? name : `${name} · ${a.hit ? "as favoured" : "not the favoured one"}`;
}

/** "its favoured category came 3 of 11 times" / "no category was favoured". */
function callsText(s: FrozenSummary, its: string): string {
  return s.calls ? `${its} favoured category came ${s.hits} of ${s.calls} times` : "no category was favoured";
}

/**
 * The live outlooks themselves, each saved once during its issue month and
 * committed to the repository, then scored when its season's rain is in:
 * a record that, unlike the hindcasts above, nobody can refit.
 */
export function FrozenOutlooks({ d }: { d: FrozenRecord }) {
  const s = d.summary;
  const nx = d.next;
  const nxShort = short(nx.season_label);
  const pending = d.outlooks.filter((o) => !o.scored);
  return (
    <div className="card frozen-outlooks" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>Outlooks as issued, scored afterwards</h3>
        <span className="frozen-actions">
          <a href={d.repo_url} target="_blank" rel="noreferrer">The saved files</a>
          <DownloadCsv name="frozen-outlooks" label="CSV" what="every saved outlook with what came" />
        </span>
      </div>
      <p>
        The rest of this page re-runs the method on past seasons, so it could always be refitted. These are the live outlooks themselves:
        each is saved during its issue month, as the dashboard showed it, and committed to the project&apos;s public repository, where
        the history shows it was never changed. Once the season&apos;s rain is in, it is scored against what came.
      </p>
      {d.outlooks.length === 0 ? (
        <p className="frozen-next">
          None saved yet. The first, <b>{nx.season_label} {nx.year}</b>, is saved from <b>{nx.issued_label}</b> and scored once
          the {nxShort} rains are in.
        </p>
      ) : (
        <>
          <p className="frozen-next">
            {s.scored === 0 ? (
              <>{s.frozen === 1 ? "One outlook saved" : `${s.frozen} outlooks saved`}, none scored yet.</>
            ) : (
              <>
                {s.scored} of {s.frozen} saved outlooks scored. Ethiopia: skill <b>{skill(s.ethiopia.rpss)}</b>,{" "}
                {callsText(s.ethiopia, "its")}. Regions: skill <b>{skill(s.regions.rpss)}</b>, {callsText(s.regions, "the")}.
                {s.scored < 10 && <> Too few seasons yet to read much into.</>}
              </>
            )}
            {pending.length > 0 && <> Waiting for the rain: {pending.map((o) => `${short(o.season_label)} ${o.year}`).join(", ")}.</>}
            {" "}Next saved: {nx.season_label} {nx.year}, from {nx.issued_label}.
          </p>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Outlooks as issued">
            <table className="regions-table frozen-table">
              <thead>
                <tr>
                  <th>Season</th>
                  <th>Saved</th>
                  <th>Ocean, NMME&apos;s odds</th>
                  <th className="num">Ethiopia (below / near / above)</th>
                  <th>Rain that came</th>
                  <th className="num">Skill</th>
                  <th className="num">Map skill</th>
                </tr>
              </thead>
              <tbody>
                {d.outlooks.map((o) => {
                  const eth = o.areas[0];
                  return (
                    <tr key={o.file}>
                      <td>{o.season_label} {o.year}</td>
                      <td>{dayText(o.frozen_at)}</td>
                      <td>
                        {o.driver === "enso" ? "ENSO" : "IOD"}: {oddsText(o)}
                        <span className="hint"> · {runText(o.nmme.run)} run</span>
                      </td>
                      <td className="num"><Chances a={eth} min={d.likely_min_pct} /></td>
                      <td>{o.scored ? cameText(eth) : <span className="hint">not in yet</span>}</td>
                      <td className="num">{skill(eth.rpss)}</td>
                      <td className="num">{skill(o.map_rpss)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {d.outlooks.map((o) => (
            <details key={o.file} className="frozen-regions">
              <summary>By region, {o.season_label} {o.year}</summary>
              <div className="table-scroll" tabIndex={0} role="region" aria-label={`By region, ${o.season_label} ${o.year}`}>
                <table className="regions-table">
                  <thead>
                    <tr>
                      <th>Area</th>
                      <th className="num">Below / near / above</th>
                      <th>Rain that came</th>
                      <th className="num">Skill</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.areas.map((a) => (
                      <tr key={a.pcode}>
                        <td>
                          {a.name}
                          {a.small && <span className="hint"> · small</span>}
                          {a.minor && <span className="hint"> · minor season</span>}
                        </td>
                        <td className="num"><Chances a={a} min={d.likely_min_pct} /></td>
                        <td>{cameText(a)}</td>
                        <td className="num">{skill(a.rpss)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
          <p className="hint">
            Bold: the favoured category ({d.likely_min_pct}% or more, alone at the top). Skill: against always a third each, so one
            season swings it widely; map skill: the chance map over every rainy-season location.
          </p>
        </>
      )}
      {d.unreadable.length > 0 && (
        <p className="hint">Could not read {d.unreadable.map((u) => u.file).join(", ")}; left as saved.</p>
      )}
    </div>
  );
}
