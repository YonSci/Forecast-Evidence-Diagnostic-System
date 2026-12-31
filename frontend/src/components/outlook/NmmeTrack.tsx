import { useState } from "react";
import type { NmmeSummary, NmmeTrack as NmmeTrackData, NmmeTrackRow, NmmeVersion, Ocean } from "../../api/trackRecord";
import { TERCILE_NAME } from "../../api/seasonProgress";
import { signed } from "../../lib/oceanFormat";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CAT_KEYS = ["below", "near", "above"] as const;
const ODDS_NAME: Record<string, string> = {
  negative: "negative", neutral: "neutral", positive: "positive", la_nina: "La Niña", el_nino: "El Niño",
};
const OCEAN_LABEL: Record<Ocean, string> = { enso: "ENSO (Niño 3.4)", iod: "Indian Ocean Dipole" };
const TILES: Record<Ocean, { v: NmmeVersion; label: string }[]> = {
  enso: [
    { v: "enso_nmme", label: "skill, NMME's ENSO odds a month before" },
    { v: "enso_before", label: "skill, the stand-in ENSO odds (ONI and trend), same seasons" },
    { v: "enso_knowing", label: "skill, knowing the ENSO phase (same seasons)" },
    { v: "iod_nmme", label: "skill, NMME's IOD odds instead (same seasons)" },
  ],
  iod: [
    { v: "iod_nmme", label: "skill, NMME's IOD odds a month before" },
    { v: "iod_knowing", label: "skill, knowing the IOD phase" },
    { v: "enso_nmme", label: "skill, NMME's ENSO odds instead (same seasons)" },
    { v: "enso_knowing", label: "skill, knowing the ENSO phase (same seasons)" },
  ],
};

function rpss(s: NmmeSummary | null | undefined): string {
  return s?.rpss == null ? "–" : `${signed(s.rpss * 100, 0)}%`;
}

function timesText(k: number): string {
  return k === 0 ? "in none" : k === 1 ? "once" : k === 2 ? "twice" : `${k} times`;
}

/** "2019-08" -> "Aug 2019". */
function runText(run: string): string {
  const [y, m] = run.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** The most likely phase in NMME's odds, e.g. "positive 76%". */
function topOdds(odds: Record<string, number>): string {
  const k = Object.keys(odds).reduce((a, b) => (odds[b] > odds[a] ? b : a));
  return `${ODDS_NAME[k]} ${odds[k]}%`;
}

function OddsCell({ r, v }: { r: NmmeTrackRow; v: NmmeVersion }) {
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
 * The rainfall outlook scored with NMME's archived odds as they stood a
 * month before each season (2018 on), for ENSO or the Indian Ocean Dipole,
 * next to the page's stand-in ENSO odds and to knowing either phase on the
 * same seasons. Few seasons, so the card says how much to read into it.
 * Opens on the ocean the live outlook uses for the season.
 */
export function NmmeTrack({ d, seasonShort, onArea }: { d: NmmeTrackData; seasonShort: string; onArea: (pcode: string) => void }) {
  const [chosen, setChosen] = useState<Ocean | null>(null);
  const ocean = chosen ?? d.driver;
  const s = d.summary;
  const main: NmmeVersion = ocean === "enso" ? "enso_nmme" : "iod_nmme";
  const n = s[main]?.n ?? d.rows.length;
  const hits = s[main];
  const liveText =
    d.driver === ocean ? <>The live {seasonShort} outlook uses {ocean === "enso" ? "ENSO" : "the IOD"}.</> : <>The live {seasonShort} outlook uses {d.driver === "enso" ? "ENSO" : "the IOD"}; this is for comparison.</>;

  // ENSO: regions where NMME's odds beat the stand-in; seasons past the line that did not count as an episode.
  const regs = d.areas.slice(1).filter((a) => a.enso_nmme?.rpss != null && a.enso_before?.rpss != null);
  const better = regs.filter((a) => a.enso_nmme!.rpss! > a.enso_before!.rpss!).length;
  const t = d.enso_threshold;
  const shortLived = d.rows.filter((r) => r.enso === "Neutral" && r.enso_value != null && Math.abs(r.enso_value) >= t);
  const fullEnso = d.full.enso_knowing;
  const ensoUnkind = s.enso_knowing?.rpss != null && fullEnso?.rpss != null && fullEnso.rpss - s.enso_knowing.rpss >= 0.1;
  // IOD: recent seasons kinder than the whole record; odds beating the phase.
  const fullIod = d.full.iod_knowing;
  const kinder = s.iod_knowing?.rpss != null && fullIod?.rpss != null && s.iod_knowing.rpss - fullIod.rpss >= 0.05;
  const oddsBeatPhase = s.iod_nmme?.rpss != null && s.iod_knowing?.rpss != null && s.iod_nmme.rpss >= 0.05 && s.iod_nmme.rpss > s.iod_knowing.rpss;

  return (
    <div className="card nmme-track" style={{ marginBottom: 18 }}>
      <div className="card-head">
        <h3>{d.name}: with NMME&apos;s ocean odds, {seasonShort} {d.first_year}–{d.last_year}</h3>
        <span className="hint">Indicative: {d.rows.length} seasons</span>
      </div>
      <div className="scope-toggle nmme-track-ocean" role="group" aria-label="Ocean driving the outlook">
        {(["enso", "iod"] as const).map((k) => (
          <button key={k} className={ocean === k ? "active" : ""} aria-pressed={ocean === k} onClick={() => setChosen(k)}>
            {OCEAN_LABEL[k]}{d.driver === k ? " · live" : ""}
          </button>
        ))}
      </div>
      {!s[main] ? (
        <p className="hint">
          Too few {seasonShort} seasons here to score (fewer than {d.min_seasons} with a total, both phases and an NMME forecast).
        </p>
      ) : (
        <>
          {ocean === "enso" ? (
            <>
              <p>
                The ENSO outlook with NMME&apos;s Niño 3.4 odds from its {d.run_month} forecast (the latest out on {d.issue.issued}). Over
                these {n} {seasonShort}s it scored <b>{rpss(s.enso_nmme)}</b>, against {rpss(s.enso_before)} with the stand-in ENSO odds the
                rest of this page uses (from the ONI and its trend)
                {d.pcode === "ET" && regs.length > 0 && <>; NMME did better in {better} of {regs.length} regions</>}
                {hits && hits.calls > 0 && <>. It favoured a category in {hits.calls} and that category came {timesText(hits.hits)}</>}. {liveText}
              </p>
              <p className="hint">
                {n} seasons are too few to tell a real edge from luck: one season can move these scores by ten points or more.
                {d.full.enso_before && fullEnso && (
                  <>
                    {" "}Over every {seasonShort} since {d.full.first_year}, the stand-in odds scored {rpss(d.full.enso_before)} and knowing
                    the phase {rpss(fullEnso)}.
                  </>
                )}
                {ensoUnkind && <> On these seasons even knowing the phase scored only {rpss(s.enso_knowing)}.</>}
                {shortLived.length > 0 && (
                  <>
                    {" "}In {shortLived.map((r) => `${r.year} (${signed(r.enso_value!, 1)} °C)`).join(" and ")} the season&apos;s Niño 3.4
                    passed ±{t} °C without counting as an El Niño or La Niña episode, so odds leaning to a phase were scored against a
                    neutral season.
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <p>
                The same outlook driven by the IOD instead of ENSO, with the IOD odds from NMME&apos;s {d.run_month} forecast (the latest
                out on {d.issue.issued}), its chances calibrated without that season&apos;s year. Over these {n} {seasonShort}s it scored{" "}
                <b>{rpss(s.iod_nmme)}</b>, against {rpss(s.enso_nmme)} with NMME&apos;s ENSO odds
                {hits && hits.calls > 0 && <>; it favoured a category in {hits.calls} and that category came {timesText(hits.hits)}</>}. {liveText}
              </p>
              <p className="hint">
                {n} seasons are too few to tell a real edge from luck: one season can move these scores by ten points or more.
                {fullIod && (
                  <>
                    {" "}Over every {seasonShort} since {d.full.first_year} ({fullIod.n} seasons), knowing the IOD phase scored {rpss(fullIod)}
                    {fullEnso && <> and knowing the ENSO phase {rpss(fullEnso)}</>}.
                    {kinder && <> These recent seasons, with their strong IOD years, favoured the IOD more than the full record does.</>}
                  </>
                )}
                {oddsBeatPhase && (
                  <>
                    {" "}Scoring higher with the odds than knowing the phase is not a better method: a season just inside the ±0.4 °C line
                    counts as neutral when the phase is known, while odds leaning to a phase still pass on some of its pull.
                  </>
                )}
              </p>
            </>
          )}
          <div className="rain-stats" style={{ margin: "12px 0 14px" }}>
            {TILES[ocean].map((x) => (
              <div className="rain-stat" key={x.v}>
                <div className="rain-stat-value">{rpss(s[x.v])}</div>
                <div className="rain-stat-label">{x.label}</div>
              </div>
            ))}
          </div>
          {/* Focusable so the table can be scrolled from the keyboard when it is wider than the card. */}
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`${d.name}, season by season`}>
            <table className="regions-table nmme-track-table">
              <caption className="sr-only">
                {d.name}, every {seasonShort} scored with NMME&apos;s {ocean === "enso" ? "ENSO" : "IOD"} odds: the forecast, what the ocean did,
                the outlook&apos;s chances and the rain that fell
              </caption>
              <thead>
                <tr>
                  <th>Season</th>
                  <th>NMME&apos;s {ocean === "enso" ? "Niño 3.4" : "IOD"} forecast</th>
                  <th>{ocean === "enso" ? "ENSO" : "IOD"} that came</th>
                  <th className="num">Outlook with NMME&apos;s odds (below / near / above)</th>
                  <th className="num">{ocean === "enso" ? "With the stand-in odds" : "With NMME's ENSO odds"}</th>
                  <th>Rain that came</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const fav = r.favoured[main];
                  const enso = ocean === "enso";
                  const value = enso ? r.enso_value : r.dmi;
                  return (
                    <tr key={r.year}>
                      <th scope="row">{r.year}</th>
                      <td>
                        {signed(enso ? r.nino34_forecast : r.dmi_forecast, 2)} °C, {topOdds(enso ? r.enso_odds : r.iod_odds)}
                        <span className="hint"> · {runText(r.run)} run</span>
                      </td>
                      <td>{value == null ? "–" : `${signed(value, 2)} °C`}, {enso ? r.enso : r.iod.toLowerCase()}</td>
                      <OddsCell r={r} v={main} />
                      <OddsCell r={r} v={enso ? "enso_before" : "enso_nmme"} />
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
      <details className="nmme-track-regions">
        <summary>All regions, {seasonShort} {d.first_year}–{d.last_year}</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="All regions">
          <table className="regions-table">
            <thead>
              <tr>
                <th>Region</th>
                <th className="num">Seasons</th>
                <th className="num">NMME&apos;s ENSO odds</th>
                <th className="num">Stand-in ENSO odds</th>
                <th className="num">Knowing ENSO</th>
                <th className="num">NMME&apos;s IOD odds</th>
                <th className="num">Knowing the IOD</th>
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
                  <td className="num">{a[main]?.n ?? "–"}</td>
                  <td className="num">{ocean === "enso" ? <b>{rpss(a.enso_nmme)}</b> : rpss(a.enso_nmme)}</td>
                  <td className="num">{rpss(a.enso_before)}</td>
                  <td className="num">{rpss(a.enso_knowing)}</td>
                  <td className="num">{ocean === "iod" ? <b>{rpss(a.iod_nmme)}</b> : rpss(a.iod_nmme)}</td>
                  <td className="num">{rpss(a.iod_knowing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
