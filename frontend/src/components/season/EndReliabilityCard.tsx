import { useState } from "react";
import type { EndStageKey, SeasonEndReliability } from "../../api/seasonProgress";
import { stageAt } from "../../api/seasonProgress";
import { verdict } from "../../lib/reliability";
import { ReliabilityChart } from "../outlook/ReliabilityChart";
import { DownloadCsv } from "../ui/DownloadCsv";
import { useMsgs } from "../../i18n";
import { season as msgs } from "../../i18n/tabs/season";

/**
 * "Are the end-of-season chances honest?": every chance the end-of-season
 * outlook gave in past seasons (left out of its own odds), grouped by size,
 * for the early, middle or late third of the season; opens on the third
 * the season is in now.
 */
export function EndReliabilityCard({ r, reached, seasonShort }: { r: SeasonEndReliability; reached: number; seasonShort: string }) {
  const m = useMsgs(msgs);
  const now = stageAt(r, reached);
  const [chosen, setChosen] = useState<EndStageKey | null>(null);
  const st = r.stages.find((s) => s.key === (chosen ?? now?.key ?? "middle")) ?? r.stages[0];
  const after = m.relAfter(st.from_dekad, st.to_dekad, r.n_dekads);
  const fav = st.favoured;

  return (
    <div className="card rel-card">
      <div className="card-head">
        <h3 style={{ margin: 0 }}>{m.relTitle}</h3>
        <DownloadCsv name="season-end-reliability" params={{ season: r.season }} label="CSV" what={m.relCsvWhat} />
      </div>
      <div className="scope-toggle rel-ocean" role="group" aria-label={m.relStageGroup}>
        {r.stages.map((s) => (
          <button key={s.key} className={st.key === s.key ? "active" : ""} aria-pressed={st.key === s.key} onClick={() => setChosen(s.key)}>
            {m.relStage[s.key]}{now?.key === s.key ? ` · ${m.relNow}` : ""}
          </button>
        ))}
      </div>
      <p className="hint rel-lead">{m.relLead(seasonShort, r.first_year, r.last_year, r.areas - 1, after)}</p>
      {fav.observed_pct != null && fav.mean_pct != null && (
        <p className="rel-lead">{m.relFav(r.likely_min_pct, fav.mean_pct, fav.observed_pct, fav.observed_lo90, fav.observed_hi90, verdict(fav))}</p>
      )}
      <ReliabilityChart bins={st.bins} label={`${seasonShort}, ${after}`} t={m.relChart} />
      <p className="hint" style={{ marginTop: 6 }}>{m.relRanges}</p>
      <details className="rel-table">
        <summary>{m.relFigures}</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label={m.relFiguresLabel}>
          <table className="regions-table">
            <thead>
              <tr>
                <th>{m.relTh.given}</th>
                <th className="num">{m.relTh.n}</th>
                <th className="num">{m.relTh.seasons}</th>
                <th className="num">{m.relTh.mean}</th>
                <th className="num">{m.relTh.came}</th>
                <th className="num">{m.relTh.range}</th>
                <th>{m.relTh.verdict}</th>
              </tr>
            </thead>
            <tbody>
              {st.bins.filter((b) => b.n > 0).map((b) => (
                <tr key={b.lo}>
                  <td>{b.lo}–{b.hi}%</td>
                  <td className="num">{b.n}</td>
                  <td className="num">{b.seasons}</td>
                  <td className="num">{b.mean_pct}%</td>
                  <td className="num"><b>{b.observed_pct}%</b></td>
                  <td className="num">{b.observed_lo90 == null ? "–" : `${b.observed_lo90}–${b.observed_hi90}%`}</td>
                  <td>{m.relVerdict[verdict(b)]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

