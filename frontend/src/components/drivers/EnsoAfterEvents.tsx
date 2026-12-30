import { useMemo, useState } from "react";
import type { EnsoEvents, EnsoPhase, EnsoSeasonClass, EnsoStrength } from "../../api/drivers";
import { STRENGTH_ORDER, phaseFill, phaseName } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

type EventPhase = Exclude<EnsoPhase, "Neutral">;
const OUTCOMES: EnsoPhase[] = ["El Niño", "Neutral", "La Niña"];
const FILTERS: { label: string; min: EnsoStrength }[] = [
  { label: "All", min: "weak" },
  { label: "Moderate+", min: "moderate" },
  { label: "Strong+", min: "strong" },
];

type Case = { year: number; base: EnsoSeasonClass; belg: EnsoSeasonClass; kiremt: EnsoSeasonClass | null };

function OutcomeBar({ title, cases }: { title: string; cases: { year: number; c: EnsoSeasonClass }[] }) {
  const n = cases.length;
  return (
    <div className="after-row">
      <div className="after-row-title">
        {title} <span className="hint">({n} years)</span>
      </div>
      <div className="after-bar" role="img" aria-label={`${title}: ${OUTCOMES.map((o) => `${o} ${cases.filter((x) => x.c.phase === o).length}`).join(", ")} of ${n}`}>
        {OUTCOMES.map((o) => {
          const k = cases.filter((x) => x.c.phase === o);
          if (!k.length) return null;
          // Shade by the outcome phase at moderate strength: the segment is about the count, not a strength.
          const style = phaseFill(o, o === "Neutral" ? null : "moderate");
          return (
            <div key={o} className="after-seg" style={{ ...style, flexGrow: k.length }} title={`${o}: ${k.map((x) => x.year).join(", ")}`}>
              <span>
                {o} {k.length}
                <span className="after-pct"> · {Math.round((100 * k.length) / n)}%</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * What the following Belg and Kiremt looked like after each Kiremt of the
 * chosen ENSO phase and strength -- a count from the historical year list.
 */
export function EnsoAfterEvents({ data }: { data: EnsoEvents }) {
  const thisYear = data.years[data.years.length - 1];
  const nowKiremt = [...data.years].reverse().find((r) => r.kiremt);
  const defaultPhase: EventPhase = nowKiremt?.kiremt?.phase === "La Niña" ? "La Niña" : "El Niño";
  // Moderate+ for a strong current event: Strong+ alone leaves only a couple of past years.
  const defaultMin: EnsoStrength = nowKiremt?.kiremt?.strength === "strong" || nowKiremt?.kiremt?.strength === "very strong" ? "moderate" : "weak";
  const [phase, setPhase] = useState<EventPhase>(defaultPhase);
  const [minStrength, setMinStrength] = useState<EnsoStrength>(defaultMin);

  const cases: Case[] = useMemo(() => {
    const byYear = new Map(data.years.map((r) => [r.year, r]));
    const rank = STRENGTH_ORDER.indexOf(minStrength);
    const out: Case[] = [];
    for (const r of data.years) {
      const base = r.kiremt;
      if (!base || base.phase !== phase || !base.strength || STRENGTH_ORDER.indexOf(base.strength) < rank) continue;
      const next = byYear.get(r.year + 1);
      if (!next?.belg) continue; // the following Belg isn't out yet
      out.push({ year: r.year, base, belg: next.belg, kiremt: next.kiremt });
    }
    return out.reverse();
  }, [data.years, phase, minStrength]);

  const belg = cases.map((c) => ({ year: c.year + 1, c: c.belg }));
  const kiremt = cases.filter((c) => c.kiremt).map((c) => ({ year: c.year + 1, c: c.kiremt! }));
  const pending = nowKiremt && nowKiremt.kiremt?.phase === phase && !data.years.find((r) => r.year === nowKiremt.year + 1)?.belg ? nowKiremt : null;

  return (
    <div className="card enso-after-card">
      <div className="control-bar sst-controls" style={{ border: "none", padding: 0, background: "none" }}>
        <div className="control-field sst-control-narrow">
          <label>After a Kiremt with</label>
          <div className="scope-toggle" role="group" aria-label="After a Kiremt with">
            {(["El Niño", "La Niña"] as EventPhase[]).map((p) => (
              <button key={p} className={phase === p ? "active" : ""} aria-pressed={phase === p} onClick={() => setPhase(p)}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Strength</label>
          <div className="chip-toggle" role="group" aria-label="Minimum strength">
            {FILTERS.map((f) => (
              <button key={f.label} className={minStrength === f.min ? "on" : undefined} aria-pressed={minStrength === f.min} onClick={() => setMinStrength(f.min)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {pending?.kiremt && (
        <p className="enso-after-now">
          Kiremt {pending.year} was a <b>{pending.kiremt.strength ?? ""} {pending.kiremt.phase}</b> (Niño 3.4{" "}
          {signed(pending.kiremt.value, 1)} °C). Past years like it, and what came next:
        </p>
      )}
      {cases.length === 0 ? (
        <p className="hint">No past Kiremt matches this choice.</p>
      ) : (
        <>
          <OutcomeBar title="The next Belg (FMAM)" cases={belg} />
          <OutcomeBar title="The next Kiremt (JJAS)" cases={kiremt} />
          <div className="table-scroll" style={{ marginTop: 14 }} tabIndex={0} role="region" aria-label="Seasons after each event">
            <table className="data-table" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>Kiremt</th>
                  <th>Phase</th>
                  <th>Next Belg</th>
                  <th>Next Kiremt</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.year}>
                    <td className="num" style={{ textAlign: "left" }}>{c.year}</td>
                    <td>
                      {phaseName(c.base.phase, c.base.strength)} ({signed(c.base.value, 1)})
                    </td>
                    <td>
                      {c.year + 1}: {phaseName(c.belg.phase, c.belg.strength)}
                      {c.belg.transition ? ` (${c.belg.transition})` : ""}
                    </td>
                    <td>{c.kiremt ? `${c.year + 1}: ${phaseName(c.kiremt.phase, c.kiremt.strength)}${c.kiremt.transition ? ` (${c.kiremt.transition})` : ""}` : "not yet"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hint" style={{ marginTop: 8 }}>
        Counts of past years since {data.years[0]?.year}, from the same Kiremt / Belg classification as the list above
        {thisYear ? ` (latest ${thisYear.year})` : ""}. Samples are small ({cases.length} years here), so read them as how often
        something happened, not as a probability forecast; check the official ENSO outlook too.
      </p>
    </div>
  );
}
