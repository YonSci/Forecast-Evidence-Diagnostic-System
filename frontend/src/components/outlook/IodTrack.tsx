import type { IodSummary, IodTrack as IodTrackData, IodTrackRow, IodVersion } from "../../api/trackRecord";
import { TERCILE_NAME } from "../../api/seasonProgress";
import { signed } from "../../lib/oceanFormat";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CAT_KEYS = ["below", "near", "above"] as const;
const IOD_NAME = { negative: "negative", neutral: "neutral", positive: "positive" } as const;
const TILES: { v: IodVersion; label: string }[] = [
  { v: "iod_before", label: "skill, NMME's IOD odds a month before" },
  { v: "iod_knowing", label: "skill, knowing the IOD phase" },
  { v: "enso_before", label: "skill, ENSO odds a month before (same seasons)" },
  { v: "enso_knowing", label: "skill, knowing the ENSO phase (same seasons)" },
];

function rpss(s: IodSummary | null | undefined): string {
  return s?.rpss == null ? "–" : `${signed(s.rpss * 100, 0)}%`;
}

/** "2019-08" -> "Aug 2019". */
function runText(run: string): string {
  const [y, m] = run.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function OddsCell({ r, v }: { r: IodTrackRow; v: IodVersion }) {
  const p = r[v];
  const fav = r.favoured[v];
  return (
    <td className="num">
      {CAT_KEYS.map((k, i) => (
        <span key={k}>
          {i > 0 && " / "}
          {fav === i - 1 ? <b>{p[k]}</b> : p[k]}
        </span>
      ))}
      %
    </td>
  );
}

/**
 * The rainfall outlook driven by the Indian Ocean Dipole, scored with
 * NMME's archived IOD odds as they stood a month before each season (2018
 * on), next to knowing the IOD phase and to ENSO on the same seasons. Few
 * seasons, so the card says how much to read into it.
 */
export function IodTrack({ d, seasonShort, onArea }: { d: IodTrackData; seasonShort: string; onArea: (pcode: string) => void }) {
  const s = d.summary;
  const n = s.iod_before?.n ?? d.rows.length;
  const full = d.full.iod_knowing;
  const kinder = s.iod_knowing?.rpss != null && full?.rpss != null && s.iod_knowing.rpss - full.rpss >= 0.05;
  const oddsBeatPhase = s.iod_before?.rpss != null && s.iod_knowing?.rpss != null && s.iod_before.rpss >= 0.05 && s.iod_before.rpss > s.iod_knowing.rpss;
  const fullEnso = d.full.enso_knowing;
  const ensoUnkind = s.enso_knowing?.rpss != null && fullEnso?.rpss != null && fullEnso.rpss - s.enso_knowing.rpss >= 0.1;
  const hits = s.iod_before;

  return (
    <div className="card iod-track" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>{d.name}: with NMME&apos;s Indian Ocean Dipole odds, {seasonShort} {d.first_year}–{d.last_year}</h3>
        <span className="hint">Indicative: {d.rows.length} seasons</span>
      </div>
      {!s.iod_before ? (
        <p className="hint">
          Too few {seasonShort} seasons here to score (fewer than {d.min_seasons} with a total, an IOD phase and an NMME forecast).
        </p>
      ) : (
        <>
          <p>
            The same outlook driven by the IOD instead of ENSO, with the IOD odds from NMME&apos;s {d.run_month} forecast (the latest out
            on {d.issue.issued}), its chances calibrated without that season&apos;s year. Over these {n} {seasonShort}s it scored{" "}
            <b>{rpss(s.iod_before)}</b>, against {rpss(s.enso_before)} with the ENSO odds a month before
            {hits && hits.calls > 0 && (
              <>; it favoured a category in {hits.calls} and that category came {hits.hits === 0 ? "in none" : hits.hits === 1 ? "once" : `${hits.hits} times`}</>
            )}.{" "}
            {d.driver === "iod"
              ? <>The live {seasonShort} outlook uses the IOD.</>
              : <>The live {seasonShort} outlook uses ENSO; this is for comparison.</>}
          </p>
          <p className="hint">
            {n} seasons are too few to tell a real edge from luck: one season can move these scores by ten points or more.
            {full && (
              <>
                {" "}Over every {seasonShort} since {d.full.first_year} ({full.n} seasons), knowing the IOD phase scored {rpss(full)}
                {d.full.enso_knowing && <> and knowing the ENSO phase {rpss(d.full.enso_knowing)}</>}.
                {kinder && <> These recent seasons, with their strong IOD years, favoured the IOD more than the full record does.</>}
                {ensoUnkind && (
                  <> On these same seasons knowing the ENSO phase scored only {rpss(s.enso_knowing)}, another sign of how far a few seasons can swing.</>
                )}
              </>
            )}
            {oddsBeatPhase && (
              <>
                {" "}Scoring higher with the odds than knowing the phase is not a better method: a season just inside the ±0.4 °C line
                counts as neutral when the phase is known, while odds leaning to a phase still pass on some of its pull.
              </>
            )}
          </p>
          <div className="rain-stats" style={{ margin: "12px 0 14px" }}>
            {TILES.map((t) => (
              <div className="rain-stat" key={t.v}>
                <div className="rain-stat-value">{rpss(s[t.v])}</div>
                <div className="rain-stat-label">{t.label}</div>
              </div>
            ))}
          </div>
          <div className="table-scroll">
            <table className="regions-table iod-track-table">
              <caption className="sr-only">
                {d.name}, every {seasonShort} scored with NMME&apos;s IOD odds: the forecast, the IOD that came, the outlook&apos;s chances and
                the rain that fell
              </caption>
              <thead>
                <tr>
                  <th>Season</th>
                  <th>NMME&apos;s IOD forecast</th>
                  <th>IOD that came</th>
                  <th className="num">Outlook with the IOD odds (below / near / above)</th>
                  <th className="num">With the ENSO odds</th>
                  <th>Rain that came</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const top = (Object.keys(r.iod_odds) as (keyof typeof r.iod_odds)[]).reduce((a, b) => (r.iod_odds[b] > r.iod_odds[a] ? b : a));
                  const fav = r.favoured.iod_before;
                  return (
                    <tr key={r.year}>
                      <th scope="row">{r.year}</th>
                      <td>
                        {signed(r.dmi_forecast, 2)} °C, {IOD_NAME[top]} {r.iod_odds[top]}%
                        <span className="hint"> · {runText(r.run)} run</span>
                      </td>
                      <td>{r.dmi == null ? "–" : `${signed(r.dmi, 2)} °C`}, {r.iod.toLowerCase()}</td>
                      <OddsCell r={r} v="iod_before" />
                      <OddsCell r={r} v="enso_before" />
                      <td>
                        {TERCILE_NAME[String(r.obs)]}
                        {fav != null && <span className="hint">{fav === r.obs ? " · as favoured" : " · not the favoured one"}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            Bold: the favoured category ({d.likely_min_pct}% or more). The season itself is left out of the rain odds, as everywhere on this page.
          </p>
        </>
      )}
      <details className="iod-track-regions">
        <summary>All regions, {seasonShort} {d.first_year}–{d.last_year}</summary>
        <div className="table-scroll">
          <table className="regions-table">
            <thead>
              <tr>
                <th>Region</th>
                <th className="num">Seasons</th>
                <th className="num">IOD odds before</th>
                <th className="num">Knowing the IOD</th>
                <th className="num">ENSO odds before</th>
                <th className="num">Knowing ENSO</th>
              </tr>
            </thead>
            <tbody>
              {d.areas.map((a) => (
                <tr key={a.pcode} className={a.pcode === d.pcode ? "selected" : undefined}>
                  <td>
                    <button type="button" className="link-btn" aria-current={a.pcode === d.pcode ? "true" : undefined} onClick={() => onArea(a.pcode)}>
                      {a.name}
                    </button>
                    {a.small && <span className="hint"> · small</span>}
                    {a.minor && <span className="hint"> · minor season</span>}
                  </td>
                  <td className="num">{a.iod_before?.n ?? "–"}</td>
                  <td className="num"><b>{rpss(a.iod_before)}</b></td>
                  <td className="num">{rpss(a.iod_knowing)}</td>
                  <td className="num">{rpss(a.enso_before)}</td>
                  <td className="num">{rpss(a.enso_knowing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
