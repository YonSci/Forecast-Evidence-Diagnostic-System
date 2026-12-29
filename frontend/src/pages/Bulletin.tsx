import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFetch } from "../hooks/useFetch";
import type { Bulletin as BulletinData, BulletinOutlook } from "../api/bulletin";
import type { OnsetAreaSeries, OnsetOverview } from "../api/onset";
import { ONSET_STATUSES } from "../api/onset";
import type { ProgressSeries, SeasonProgress } from "../api/seasonProgress";
import { dekadText } from "../api/seasonProgress";
import { StaticRegionMap } from "../components/bulletin/StaticRegionMap";
import { BinnedLegend } from "../components/maps/BinnedLegend";
import { TercileBar, TercileLegend } from "../components/outlook/RainfallOutlook";
import { OnsetSpreadChart } from "../components/season/OnsetCharts";
import { SeasonProgressChart } from "../components/season/SeasonProgressChart";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import type { BinScale } from "../lib/sstRaster";
import { ONSET_HEX, RAIN_PCT_SCALE } from "../lib/rainScales";
import { signed } from "../lib/oceanFormat";

const ONSET_SCALE: BinScale = {
  edges: ONSET_STATUSES.slice(1).map((_, k) => k + 0.5),
  colors: ONSET_STATUSES.map((s) => ONSET_HEX[s]),
  signed: false,
};
const ONSET_LEGEND: [keyof typeof ONSET_HEX, string][] = [
  ["early", "Early"],
  ["normal", "On time"],
  ["late", "Late"],
  ["late_waiting", "Not started, late"],
  ["failed", "No onset"],
  ["pending", "Possible start"],
  ["waiting", "Not due yet"],
  ["continuing", "Rains already under way"],
];

const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const short = (label: string) => label.split(" ")[0];

function spiText(v: number | null): string {
  return v == null ? "–" : signed(v, 1);
}

const PHASE_LABELS: Record<string, [string, string][]> = {
  enso: [["el_nino", "El Niño"], ["neutral", "neutral"], ["la_nina", "La Niña"]],
  iod: [["positive", "positive IOD"], ["neutral", "neutral"], ["negative", "negative IOD"]],
};

function OutlookRow({ r }: { r: BulletinOutlook }) {
  const odds = PHASE_LABELS[r.driver].map(([k, name]) => `${name} ${r.phase_probs[k]}%`).join(", ");
  return (
    <div className="briefing-rain-row">
      <div>
        <b>{short(r.season_label)} {r.year}</b>: {r.favoured
          ? `${r.favoured} normal favoured (${r.favoured_pct}%)`
          : r.favoured_tie
            ? `${r.favoured_tie.join(" and ")} normal tie (${r.favoured_pct}% each), so no single category favoured`
            : "no category favoured"}
        <span className="hint">
          {" "}· NMME {r.run}{r.driver === "iod" ? " (IOD, the better record for this season)" : ""}: {odds}{r.partial ? ` (covers ${r.covered} only)` : ""}
          {r.skill && ` · past skill ${signed(r.skill.rpss * 100, 0)}%${r.skill.rpss < 0.05 ? " (weak)" : ""}`}
          {r.minor && " · minor season here"}
        </span>
      </div>
      <TercileBar t={r.probs} compact />
    </div>
  );
}

/**
 * One-page rainfall bulletin for Ethiopia or one region: key messages, the
 * season so far (map and running total), when the rains started, drought
 * now, ENSO now and the ENSO- or IOD-based odds for the coming seasons. Built from
 * the live endpoints; print or save as PDF.
 */
export function Bulletin() {
  const [params, setParams] = useSearchParams();
  const pcode = params.get("region") || "ET";
  const b = useFetch<BulletinData>("/api/rainfall/bulletin", { region: pcode });
  const d = b.data && b.data.pcode === pcode ? b.data : null;
  const q = d ? { season: d.season.season, year: String(d.season.year) } : undefined;
  const region = pcode === "ET" ? undefined : pcode;
  const prog = useFetch<SeasonProgress>(d ? "/api/rainfall/season-progress" : null, q);
  const progSer = useFetch<ProgressSeries>(d ? "/api/rainfall/season-progress/series" : null, q && { ...q, region });
  const ons = useFetch<OnsetOverview>(d?.onset ? "/api/rainfall/onset" : null, q);
  const onsSer = useFetch<OnsetAreaSeries>(d?.onset ? "/api/rainfall/onset/series" : null, q && { ...q, region });
  const loading = b.loading || prog.loading || progSer.loading || ons.loading || onsSer.loading;

  const p = prog.data;
  const ps = progSer.data && d && progSer.data.season === d.season.season && progSer.data.year === d.season.year ? progSer.data : null;
  const o = ons.data;
  const os = onsSer.data && d && onsSer.data.season === d.season.season && onsSer.data.year === d.season.year ? onsSer.data : null;
  const s = d?.season;
  const st = s?.stats ?? null;
  const seasonName = s ? `${short(s.season_label)} ${s.year}` : "";
  const legendStatuses = useMemo(() => {
    const done = s ? s.reached >= s.n_dekads : false;
    return ONSET_LEGEND.filter(([k]) => !done || !["pending", "waiting", "late_waiting"].includes(k));
  }, [s]);

  return (
    <main className="briefing bulletin">
      <div className="briefing-bar no-print">
        <Link to="/dashboard/season" className="back-link">← Season so far</Link>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <select className="control-select" aria-label="Region" value={pcode} onChange={(ev) => setParams(ev.target.value === "ET" ? {} : { region: ev.target.value })}>
            {(d?.regions ?? b.data?.regions ?? [{ pcode: "ET", name: "Ethiopia" }]).map((r) => (
              <option key={r.pcode} value={r.pcode}>{r.name}</option>
            ))}
          </select>
          <ThemeToggle />
          <button type="button" className="btn" onClick={() => window.print()} disabled={loading}>
            {loading ? "Loading…" : "Print / save as PDF"}
          </button>
        </div>
      </div>

      {b.error ? (
        <p className="hint">{b.error.includes("404") ? "No bulletin for that region." : `Could not load the bulletin (${b.error}).`}</p>
      ) : !d || !s ? (
        <p className="hint">Loading the bulletin…</p>
      ) : (
        <>
          <header className="briefing-head">
            <div className="briefing-kicker">Rainfall bulletin · {d.name}</div>
            <h1>{d.headline}</h1>
            <div className="briefing-date">
              {today()} · rainfall to {s.through}
              {s.prelim_from != null && s.prelim_from < s.reached && " (latest dekads preliminary)"}
              {d.enso?.alert?.status && <> · NOAA: <b>{d.enso.alert.status}</b></>}
            </div>
          </header>

          <section className="briefing-section">
            <h2>Key messages</h2>
            <ul className="briefing-list bulletin-messages">
              {d.messages.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </section>

          <section className="briefing-section">
            <h2>{seasonName} so far: rainfall against normal</h2>
            <div className="bulletin-grid">
              <div>
                {p && p.season === s.season && p.year === s.year ? (
                  <StaticRegionMap values={p.anom_pct} lats={p.lats} lons={p.lons} bounds={p.bounds} scale={RAIN_PCT_SCALE} pcode={pcode} label={`Rainfall so far vs normal, ${d.name}`} />
                ) : (
                  <div className="bulletin-map" />
                )}
                <BinnedLegend scale={RAIN_PCT_SCALE} title={`Since ${s.first_dekad.split("–")[0]} ${s.first_dekad.split(" ")[1]}, % vs the ${s.season_label.split(" ")[0]} normal (1991–2020) for the same dekads; blank: not a rainy season`} format={(v) => `${signed(v, 0)}%`} />
              </div>
              <div>
                {st ? (
                  <>
                    <div className="rain-stats bulletin-stats">
                      <div className="rain-stat"><div className="rain-stat-value">{st.pct_of_normal}%</div><div className="rain-stat-label">of normal ({st.mm} of {st.normal_mm} mm)</div></div>
                      <div className="rain-stat"><div className="rain-stat-value">{st.rank_driest} of {st.of}</div><div className="rain-stat-label">from the driest {st.complete ? "season" : "start"}</div></div>
                      {!st.complete && (s.end ? (
                        <div className="rain-stat"><div className="rain-stat-value">{s.end.median_pct}%</div><div className="rain-stat-label">likely end ({s.end.p10_pct}–{s.end.p90_pct}%)</div></div>
                      ) : (
                        <div className="rain-stat"><div className="rain-stat-value">{st.projected_pct_of_normal}%</div><div className="rain-stat-label">at the end if the rest is normal</div></div>
                      ))}
                    </div>
                    {ps ? <SeasonProgressChart s={ps} /> : <p className="hint">Loading…</p>}
                  </>
                ) : (
                  <p className="hint">{short(s.season_label)} is not a rainy season in {d.name}.</p>
                )}
              </div>
            </div>
          </section>

          {d.onset && (
            <section className="briefing-section">
              <h2>When the rains started</h2>
              <div className="bulletin-grid">
                <div>
                  {o && o.season === s.season && o.year === s.year ? (
                    <StaticRegionMap values={o.status} lats={o.lats} lons={o.lons} bounds={o.bounds} scale={ONSET_SCALE} pcode={pcode} label={`Onset compared with the usual date, ${d.name}`} />
                  ) : (
                    <div className="bulletin-map" />
                  )}
                  <div className="prob-legend onset-legend">
                    {legendStatuses.map(([k, name]) => <span key={k}><i style={{ background: ONSET_HEX[k] }} /> {name}</span>)}
                  </div>
                </div>
                <div>
                  <p className="briefing-note">
                    Share of the area with a regular onset where the rains had started, by dekad. Onset: {d.onset.rule.charAt(0).toLowerCase() + d.onset.rule.slice(1)};
                    early or late: more than a dekad from the 1991–2020 median.
                  </p>
                  {os ? <OnsetSpreadChart s={os} /> : <p className="hint">Loading…</p>}
                </div>
              </div>
            </section>
          )}

          <section className="briefing-section">
            <div className="bulletin-grid">
              <div>
                <h2>Drought now</h2>
                <div className="rain-stats bulletin-stats">
                  <div className="rain-stat"><div className="rain-stat-value">{spiText(d.drought.spi3)}</div><div className="rain-stat-label">SPI-3, 3 months to {dekadText(`${d.drought.month}-1`).split(" ").slice(1).join(" ")}</div></div>
                  <div className="rain-stat"><div className="rain-stat-value">{d.drought.pct_in_drought ?? "–"}%</div><div className="rain-stat-label">of the area at SPI-3 ≤ −1</div></div>
                  <div className="rain-stat"><div className="rain-stat-value">{spiText(d.drought.spi12)}</div><div className="rain-stat-label">SPI-12, the last 12 months</div></div>
                </div>
                <p className="hint">Area-average Standardized Precipitation Index (CHIRPS monthly, 1991–2020 base): below −1 is moderately dry, below −1.5 severely, below −2 extremely.</p>
              </div>
              <div>
                <h2>Outlook for the coming seasons</h2>
                {d.outlook.length ? (
                  <div className="briefing-rain">
                    <div className="briefing-note">Chance of a below-, near- or above-normal season in {d.name}, from NMME&apos;s odds for the ocean with the better record for each season (ENSO, or the Indian Ocean Dipole) and the rainfall of past seasons of each phase:</div>
                    {d.outlook.map((r) => <OutlookRow key={r.season} r={r} />)}
                    <TercileLegend />
                  </div>
                ) : (
                  <p className="hint">No NMME forecast covers a coming season yet.</p>
                )}
              </div>
            </div>
          </section>

          <footer className="briefing-foot">
            The season-so-far and onset figures use CHIRPS dekads; the latest are preliminary and may change. ENSO and the IOD shift the odds of a
            dry or wet season, not the outcome, and local conditions differ from area averages. Use with the official forecasts and advisories
            of the Ethiopian Meteorology Institute and ICPAC. Sources: {d.sources.join("; ")}. Final dekads to {dekadText(s.last_final_dekad)}
            {s.last_dekad !== s.last_final_dekad && `, preliminary to ${dekadText(s.last_dekad)}`}. Generated by the Oceanic Forecast Evidence and Diagnostic
            System from live data on {today()}.
          </footer>
        </>
      )}
    </main>
  );
}
