import { Link } from "react-router-dom";
import { useFetch } from "../hooks/useFetch";
import type { EnsoEvents } from "../api/drivers";
import type { EnsoDiagnostics, EnsoOutlook } from "../api/outlook";
import { monthLabel } from "../api/outlook";
import { EnsoTracker } from "../components/drivers/EnsoTracker";
import { OutlookProbabilities } from "../components/outlook/OutlookProbabilities";
import { TercileBar, TercileLegend } from "../components/outlook/RainfallOutlook";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { WhatChanged } from "../components/changes/WhatChanged";
import type { RainOutlookSummary, RainSeason } from "../api/rainfall";
import { combineEthiopia, likelyText, nmmeWeights } from "../lib/rainOutlook";
import { signed } from "../lib/oceanFormat";
import { phaseName } from "../lib/ensoStyle";

function headline(data: EnsoEvents | null): string {
  const st = data?.stage;
  if (!st) return "El Niño / La Niña status";
  if (st.phase === "Neutral") return st.stage === "neutral" ? "ENSO-neutral" : `ENSO-neutral (${st.stage_label.toLowerCase()})`;
  return `${phaseName(st.phase, st.strength)}, ${st.stage_label.toLowerCase()}`;
}

/** One season's ENSO-based rainfall odds (Ethiopia average), if NMME covers it. */
function RainOdds({ season }: { season: RainSeason }) {
  const r = useFetch<RainOutlookSummary>("/api/rainfall/outlook", { season, summary: "1" });
  const o = r.data;
  const w = o ? nmmeWeights(o) : null;
  if (!o || !w || !o.nmme) return null;
  const t = combineEthiopia(o.conditional, w);
  const sk = o.skill.ethiopia;
  return (
    <div className="briefing-rain-row">
      <div>
        <b>{o.season_label.split(" ")[0]} {o.nmme.year}</b>: {likelyText(t)}
        {sk && (
          <span className="hint">
            {" "}· past skill {signed(sk.rpss * 100, 0)}%{sk.rpss < 0.05 ? " (weak: close to climatology)" : ""}
          </span>
        )}
      </div>
      <TercileBar t={t} compact />
    </div>
  );
}

const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/**
 * One-page ENSO briefing for Ethiopia: current state and stage, NOAA's
 * alert, what the models expect for the coming seasons and what those
 * phases have meant for rainfall, plus the ocean-atmosphere checks. Built
 * from the same live endpoints as the dashboard; print or save as PDF.
 */
export function Briefing() {
  const ev = useFetch<EnsoEvents>("/api/drivers/enso-events");
  const out = useFetch<EnsoOutlook>("/api/drivers/enso-outlook");
  const diag = useFetch<EnsoDiagnostics>("/api/drivers/enso-diagnostics");
  const loading = ev.loading || out.loading || diag.loading;
  const d = diag.data;
  const hc = d?.heat_content;

  return (
    <main className="briefing">
      <div className="briefing-bar no-print">
        <Link to="/dashboard/enso-outlook" className="back-link">← ENSO Outlook</Link>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <ThemeToggle />
          <button type="button" className="btn" onClick={() => window.print()} disabled={loading}>
            {loading ? "Loading…" : "Print / save as PDF"}
          </button>
        </div>
      </div>

      <header className="briefing-head">
        <div className="briefing-kicker">ENSO briefing · Ethiopia</div>
        <h1>{headline(ev.data)}</h1>
        <div className="briefing-date">
          {today()}
          {ev.data?.alert?.status && <> · NOAA: <b>{ev.data.alert.status}</b></>}
        </div>
      </header>

      <section className="briefing-section">
        <h2>Now</h2>
        {ev.data ? <EnsoTracker data={ev.data} /> : <p className="hint">{ev.error ?? "Loading…"}</p>}
      </section>

      <WhatChanged place="briefing" />

      {d && (
        <section className="briefing-section">
          <h2>Ocean and atmosphere</h2>
          <ul className="briefing-list">
            <li>
              <b>Coupling:</b> {d.coupling.text}{" "}
              {d.coupling.items.length > 0 && (
                <span className="hint">
                  ({d.coupling.items.map((i) => `${d.atmosphere.find((a) => a.key === i.key)?.short} ${signed(i.value_3m ?? 0, 1)}σ`).join(", ")}; 3-month means
                  to {monthLabel(d.coupling.items[0].through)})
                </span>
              )}
            </li>
            {hc?.latest != null && (
              <li>
                <b>Heat below the surface:</b> {signed(hc.latest, 2)} °C in {hc.latest_month && monthLabel(hc.latest_month)}
                {hc.peak_month && hc.peak != null && hc.peak_month !== hc.latest_month ? `, down from ${signed(hc.peak, 2)} °C in ${monthLabel(hc.peak_month)}` : ""}
                {hc.change_3m != null && hc.change_3m <= -0.2 ? ": draining, an early sign the event will weaken." : "."}
              </li>
            )}
            {d.roni && (
              <li>
                <b>Relative ONI</b> ({d.roni.latest_season}): {signed(d.roni.latest ?? 0, 1)} °C against an ONI of {signed(d.roni.latest_oni ?? 0, 1)} °C.
              </li>
            )}
          </ul>
        </section>
      )}

      <section className="briefing-section">
        <h2>Outlook for Ethiopia&apos;s seasons</h2>
        {out.data ? (
          <>
            <p className="briefing-note">
              From the NMME run of {monthLabel(out.data.run)} ({out.data.models.length} models), with the observed rainfall in past seasons of
              the most likely phase (CHIRPS, Ethiopia average).
            </p>
            <OutlookProbabilities data={out.data} />
            <div className="briefing-rain">
              <div className="briefing-note">
                Chance of a below-, near- or above-normal season (Ethiopia average) from these ENSO odds and past CHIRPS
                seasons of each phase:
              </div>
              <RainOdds season="belg" />
              <RainOdds season="kiremt" />
              <TercileLegend />
            </div>
          </>
        ) : (
          <p className="hint">{out.error ?? "Loading…"}</p>
        )}
      </section>

      <footer className="briefing-foot">
        ENSO affects the odds of a dry or wet season, not the outcome; local conditions can differ from the Ethiopia average. Use with
        the official forecasts from the Ethiopian Meteorology Institute and ICPAC. Sources: NOAA CPC (ONI, weekly Niño 3.4, ENSO
        discussion, SOI, OLR, trade winds, heat content, NMME), CHIRPS v2.0 rainfall. Generated by the Forecast Evidence Diagnostic
        System from live data on {today()}.
      </footer>
    </main>
  );
}
