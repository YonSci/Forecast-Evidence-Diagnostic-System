import type { RoniCheck as RoniData, RoniIndex, RoniPhase, RoniSeason } from "../../api/trackRecord";
import { signed } from "../../lib/oceanFormat";

const PHASE: Record<RoniPhase, string> = { el_nino: "El Niño", neutral: "neutral", la_nina: "La Niña" };
const CAT = { "-1": "below normal", "0": "near normal", "1": "above normal" } as const;
const VERDICT: Record<RoniSeason["verdict"], string> = { better: "RONI better", worse: "RONI worse", same: "No clear difference" };

function pct(v: number, digits = 0): string {
  return `${signed(v * 100, digits)}%`;
}

function short(label: string): string {
  return label.split(" ")[0];
}

function pair(s: RoniSeason, f: (i: RoniSeason["indices"][number]) => string) {
  const [a, b] = s.indices;
  return <>{f(a)} → <b>{f(b)}</b></>;
}

function names(list: string[]): string {
  return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

function summary(d: RoniData): string {
  const by = (v: RoniSeason["verdict"]) => d.seasons.filter((s) => s.verdict === v).map((s) => short(s.season_label));
  const better = by("better");
  const worse = by("worse");
  if (better.length) return `RONI did clearly better for the ${names(better)}, so it is worth moving that outlook to RONI.`;
  if (worse.length === d.seasons.length) return "RONI did clearly worse for every season. The outlook stays on the ONI.";
  const w = worse.length ? ` and clearly worse for the ${names(worse)}` : "";
  return `RONI did no better for any season${w}. The outlook stays on the ONI.`;
}

function closerText(c: RoniIndex | null): string {
  return c === "roni" ? "RONI" : c === "oni" ? "ONI" : "–";
}

/**
 * Would NOAA's Relative Oceanic Niño Index make the ENSO outlook better?
 * Every past season classed by the ONI and by the RONI, the outlook's
 * leave-one-out test run with each, and a verdict fixed in advance.
 */
export function RoniCheck({ d, season }: { d: RoniData; season: string }) {
  const cur = d.seasons.find((s) => s.season === season) ?? d.seasons[0];
  const curShort = short(cur.season_label);
  return (
    <div className="card roni-check" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>Would the relative ONI (RONI) do better?</h3>
        <span className="hint">ONI through {d.oni_through ?? "–"} · RONI through {d.roni_through ?? "–"}</span>
      </div>
      <p>
        The outlook sorts past seasons into El Niño, neutral and La Niña by NOAA&apos;s ONI. NOAA&apos;s RONI also subtracts the warming
        of the whole tropics, so a warmer world no longer looks like El Niño. Here every past season is sorted both ways and the
        outlook is re-tested with each.
      </p>
      <p className="roni-verdict"><b>{summary(d)}</b></p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="ONI and RONI compared">
        <table className="regions-table roni-table">
          <thead>
            <tr>
              <th>Season</th>
              <th className="num">Map skill, ONI → RONI</th>
              <th className="num">Difference ({cur.difference.interval}% range)</th>
              <th className="num">Ethiopia, ONI → RONI</th>
              <th className="num">Rainy area with skill</th>
              <th className="num">Sorted differently</th>
              <th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {d.seasons.map((s) => (
              <tr key={s.season} className={s.season === cur.season ? "selected" : undefined}>
                <td>{s.season_label}<span className="hint"> · {s.first_year}–{s.last_year}</span></td>
                <td className="num">{pair(s, (i) => pct(i.rpss_map))}</td>
                <td className="num">
                  {pct(s.difference.rpss_map, 1)} <span className="hint">({pct(s.difference.lo, 1)} to {pct(s.difference.hi, 1)})</span>
                </td>
                <td className="num">{pair(s, (i) => pct(i.rpss_ethiopia))}</td>
                <td className="num">{pair(s, (i) => `${i.area_positive_pct}%`)}</td>
                <td className="num">{s.reclassed.length} of {s.years}</td>
                <td>{VERDICT[s.verdict]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="roni-seasons">
        <summary>{curShort} seasons sorted differently ({cur.reclassed.length})</summary>
        {cur.reclassed.length === 0 ? (
          <p className="hint">None: both indices sort every {curShort} the same way.</p>
        ) : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`${curShort} seasons sorted differently`}>
            <table className="regions-table roni-table">
              <thead>
                <tr>
                  <th>Year</th>
                  <th>ONI</th>
                  <th>RONI</th>
                  <th>Ethiopia&apos;s rain</th>
                  <th>Better forecast from</th>
                </tr>
              </thead>
              <tbody>
                {cur.reclassed.map((x) => (
                  <tr key={x.year}>
                    <td>{x.year}</td>
                    <td>{PHASE[x.oni]} <span className="hint">({signed(x.oni_value, 1)} °C)</span></td>
                    <td>{PHASE[x.roni]} <span className="hint">({signed(x.roni_value, 1)} °C)</span></td>
                    <td>{x.observed == null ? "–" : CAT[String(x.observed) as keyof typeof CAT]}</td>
                    <td>{closerText(x.closer)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
      <p className="hint">
        {d.method} Skill is the RPSS (0% is no better than a third each). The live outlook sorts seasons from monthly values, so{" "}
        {cur.method_differs === 0 ? `its ${curShort} phases match the ONI column.` : `${cur.method_differs} ${curShort} ${cur.method_differs === 1 ? "season differs" : "seasons differ"} from the ONI column.`}{" "}
        Source: {d.source}.
      </p>
    </div>
  );
}
