import { useState } from "react";
import type { Ocean, ReliabilityBin, TrackOverview, TrackVersion } from "../../api/trackRecord";
import { VERSION_LABEL } from "../../api/trackRecord";
import { VERDICT_TEXT, verdict } from "../../lib/reliability";
import { DownloadCsv } from "../ui/DownloadCsv";
import { ReliabilityChart } from "./ReliabilityChart";

const OCEAN_LABEL: Record<Ocean, string> = { enso: "ENSO", iod: "Indian Ocean Dipole" };
const PHRASE: Record<TrackVersion, string> = { beforehand: "with the ENSO odds a month before", knowing: "knowing the ENSO phase" };

/** Why a too-sure outlook stays as it is: what was tested for each ocean. */
function SureNote({ ocean, o, seasonShort }: { ocean: Ocean; o: TrackOverview; seasonShort: string }) {
  if (ocean === "enso") {
    return (
      <>
        {" "}Pulling the chances harder towards a third does not fix this (tested, as if 3 to 45 more ordinary seasons had been
        seen): there are fewer favoured calls, and they come no more often. There is too little ENSO signal in the {seasonShort} rains
        to make honest calls from
        {o.driver === "iod" ? <>; the live {seasonShort} outlook uses the Indian Ocean Dipole instead.</> : "."}
      </>
    );
  }
  if (o.season === "ond") {
    return (
      <>
        {" "}Even knowing the phase, the Dipole&apos;s pull on the {seasonShort} rains is too weak for fully honest favoured calls,
        and pulling the chances harder towards a third only lowers the skill (tested as for ENSO).
      </>
    );
  }
  return null;
}

/**
 * "Are the chances honest?": the reliability diagram for the ENSO outlook
 * (the page's version: the odds a month before, or knowing the phase) or
 * for the outlook knowing the IOD phase, opening on the ocean the live
 * outlook follows.
 */
export function ReliabilityCard({ o, version, seasonShort }: { o: TrackOverview; version: TrackVersion; seasonShort: string }) {
  const [chosen, setChosen] = useState<Ocean | null>(null);
  const ocean: Ocean = o.reliability_iod ? chosen ?? o.driver ?? "enso" : "enso";
  const iod = ocean === "iod";
  const bins: ReliabilityBin[] = iod ? o.reliability_iod.knowing : o.reliability[version];
  const fav: ReliabilityBin | null = (iod ? o.reliability_iod.favoured : o.reliability_favoured?.[version]) ?? null;
  const favVerdict = fav ? verdict(fav) : "few";
  const first = iod ? o.reliability_iod.first_year : o.first_year;
  const which = iod ? "knowing the IOD phase" : PHRASE[version];

  return (
    <div className="card rel-card">
      <div className="card-head">
        <h3 style={{ margin: 0 }}>Are the chances honest?</h3>
        <DownloadCsv name="track-record-reliability" params={{ season: o.season }} label="CSV" what="the chances grouped by size, against how often each came" />
      </div>
      {o.reliability_iod && (
        <div className="scope-toggle rel-ocean" role="group" aria-label="Ocean driving the outlook">
          {(["enso", "iod"] as const).map((k) => (
            <button key={k} className={ocean === k ? "active" : ""} aria-pressed={ocean === k} onClick={() => setChosen(k)}>
              {OCEAN_LABEL[k]}{o.driver === k ? " · live" : ""}
            </button>
          ))}
        </div>
      )}
      <p className="hint rel-lead">
        Every chance the outlook gave for {seasonShort} {first}–{o.last_year} (each category, Ethiopia and {o.reliability_note.areas - 1} regions),
        grouped by size: when it said about X%, did that category come about X% of the time?{" "}
        {iod ? (
          <>(Knowing the IOD phase: there are no IOD odds from before the season until NMME&apos;s 2018 archive, so this is the best case.)</>
        ) : (
          <>({VERSION_LABEL[version]}.)</>
        )}
        {ocean !== o.driver && <> The live {seasonShort} outlook uses {o.driver === "enso" ? "ENSO" : "the Indian Ocean Dipole"}; this is for comparison.</>}
      </p>
      {fav && fav.observed_pct != null && (
        <p className="rel-lead">
          When it gave a category {o.likely_min_pct}% or more (on average {fav.mean_pct}%), that category came{" "}
          <b>{fav.observed_pct}%</b> of the time
          {fav.observed_lo90 != null && <> (90% range {fav.observed_lo90}–{fav.observed_hi90}%)</>}:{" "}
          {favVerdict === "sure" ? (
            <>
              too sure. Read its favoured chances as nearer {fav.observed_pct}%.
              <SureNote ocean={ocean} o={o} seasonShort={seasonShort} />
            </>
          ) : favVerdict === "timid" ? (
            <>too timid: the favoured category came more often than it said.</>
          ) : favVerdict === "right" ? (
            <>about right.</>
          ) : (
            <>too few seasons to tell.</>
          )}
        </p>
      )}
      <ReliabilityChart bins={bins} label={`${seasonShort}, ${which}`} />
      <p className="hint" style={{ marginTop: 6 }}>
        The ranges come from resampling whole seasons, as the areas in one season share its rain, so they are wider than the count of
        chances suggests. Part of any shortfall is the strict test: leaving each season out of its own odds tips them away from what it
        brought.
      </p>
      <details className="rel-table">
        <summary>The figures</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="The chances grouped by size">
          <table className="regions-table">
            <thead>
              <tr>
                <th>Chance given</th>
                <th className="num">Chances</th>
                <th className="num">Seasons</th>
                <th className="num">Average</th>
                <th className="num">Came</th>
                <th className="num">90% range</th>
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {bins.filter((b) => b.n > 0).map((b) => (
                <tr key={b.lo}>
                  <td>{b.lo}–{b.hi}%</td>
                  <td className="num">{b.n}</td>
                  <td className="num">{b.seasons}</td>
                  <td className="num">{b.mean_pct}%</td>
                  <td className="num"><b>{b.observed_pct}%</b></td>
                  <td className="num">{b.observed_lo90 == null ? "–" : `${b.observed_lo90}–${b.observed_hi90}%`}</td>
                  <td>{VERDICT_TEXT[verdict(b)]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
