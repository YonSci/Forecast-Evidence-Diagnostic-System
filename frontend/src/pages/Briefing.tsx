import { Link } from "react-router-dom";
import { DataProblemsNote } from "../components/status/DataProblemsNote";
import { useFetch } from "../hooks/useFetch";
import type { EnsoEvents } from "../api/drivers";
import type { EnsoDiagnostics, EnsoOutlook } from "../api/outlook";
import { monthLabel } from "../api/outlook";
import { EnsoTracker } from "../components/drivers/EnsoTracker";
import { OutlookProbabilities } from "../components/outlook/OutlookProbabilities";
import { TercileBar, TercileLegend } from "../components/outlook/RainfallOutlook";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { WhatChanged } from "../components/changes/WhatChanged";
import { IodBar, IodLegend } from "../components/outlook/IodOutlook";
import type { Changes } from "../api/changes";
import { LangToggle } from "../components/ui/LangToggle";
import type { RainOutlookSummary, RainSeason } from "../api/rainfall";
import { combineEthiopia, likelyText } from "../lib/rainOutlook";
import { signed } from "../lib/oceanFormat";
import { longDate, useLang, useT } from "../i18n";
import type { Messages } from "../i18n/en";

function headline(data: EnsoEvents | null, m: Messages): string {
  const st = data?.stage;
  if (!st) return m.briefStatus;
  if (st.phase === "Neutral") return st.stage === "neutral" ? m.phase_neutral : `${m.phase_neutral} (${m.stage(st.stage_label)})`;
  return `${m.phase(st.phase, st.strength)}${m.comma}${m.stage(st.stage_label)}`;
}

/** One season's rainfall odds (Ethiopia average), if NMME covers it, from
 * the ocean with the better record for that season (driver=auto). */
function RainOdds({ season }: { season: RainSeason }) {
  const r = useFetch<RainOutlookSummary>("/api/rainfall/outlook", { season, driver: "auto", summary: "1" });
  const o = r.data;
  if (!o || !o.nmme) return null;
  const t = combineEthiopia(o.conditional, o.nmme);
  const sk = o.skill.ethiopia;
  return (
    <div className="briefing-rain-row">
      <div>
        <b>{o.season_label.split(" ")[0]} {o.nmme.year}</b>: {likelyText(t)}
        {o.driver === "iod" && <span className="hint"> · IOD-based (the better record for this season)</span>}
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


const CHANGES_OPTS = { retryUnavailable: true };

/** The IOD now (latest DMI, the event under way) and NMME's IOD odds for the coming seasons. */
function IodSection({ out }: { out: EnsoOutlook | null }) {
  const m = useT();
  const c = useFetch<Changes>("/api/changes", undefined, CHANGES_OPTS);
  const iod = c.data?.iod;
  const seasons = (out?.ethiopia_seasons ?? []).filter((s) => s.iod_probs);
  if (!iod && !seasons.length) return null;
  const month = (ym: string) => monthLabel(ym);
  return (
    <section className="briefing-section briefing-iod">
      <h2>{m.briefIod}</h2>
      {iod && (
        <p className="briefing-note">
          {m.briefIodNow(signed(iod.dmi.value, 2), month(iod.dmi.month), iod.event ? null : iod.phase)}
          {iod.event && <> {m.briefIodEvent(iod.event.phase, month(iod.event.start), signed(iod.event.peak, 2), month(iod.event.peak_month))}</>}
        </p>
      )}
      {out && seasons.length > 0 && (
        <div className="briefing-rain">
          <div className="briefing-note">{m.briefIodOdds(month(out.run))}</div>
          {seasons.map((s) => (
            <div className="briefing-rain-row" key={`${s.season}${s.year}`}>
              <div>
                <b>{m.seasonName(s.label)}{"\u00a0"}{s.year}</b>
                <span className="hint"> · DMI{"\u00a0"}{signed(s.dmi ?? 0, 1)}{"\u00a0"}°C</span>
              </div>
              <IodBar probs={s.iod_probs!} compact name={m.iodPhase} />
            </div>
          ))}
          <IodLegend name={m.iodPhase} />
        </div>
      )}
      <p className="hint">{m.briefIodNote}</p>
    </section>
  );
}

/**
 * One-page ENSO briefing for Ethiopia: current state and stage, NOAA's
 * alert, what the models expect for the coming seasons and what those
 * phases have meant for rainfall, plus the ocean-atmosphere checks and the
 * Indian Ocean Dipole. Built
 * from the same live endpoints as the dashboard; print or save as PDF.
 */
export function Briefing() {
  const ev = useFetch<EnsoEvents>("/api/drivers/enso-events");
  const out = useFetch<EnsoOutlook>("/api/drivers/enso-outlook");
  const diag = useFetch<EnsoDiagnostics>("/api/drivers/enso-diagnostics");
  const loading = ev.loading || out.loading || diag.loading;
  const d = diag.data;
  const hc = d?.heat_content;
  const m = useT();
  const lang = useLang();
  const today = () => longDate(lang);

  return (
    <main className="briefing">
      <div className="briefing-bar no-print">
        <Link to="/dashboard/enso-outlook" className="back-link">{m.briefBack}</Link>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <LangToggle />
          <ThemeToggle />
          <button type="button" className="btn" onClick={() => window.print()} disabled={loading}>
            {loading ? m.loading : m.briefPrint}
          </button>
        </div>
      </div>

      <DataProblemsNote tab="Briefing" print />
      <header className="briefing-head">
        <div className="briefing-kicker">{m.briefKicker}</div>
        <h1>{headline(ev.data, m)}</h1>
        <div className="briefing-date">
          {today()}
          {ev.data?.alert?.status && <> · NOAA: <b>{ev.data.alert.status}</b></>}
        </div>
      </header>

      <section className="briefing-section">
        <h2>{m.briefNow}</h2>
        {ev.data ? <EnsoTracker data={ev.data} /> : <p className="hint">{ev.error ?? m.loading}</p>}
      </section>

      <WhatChanged place="briefing" />

      {d && (
        <section className="briefing-section">
          <h2>{m.briefOcean}</h2>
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
        <h2>{m.briefOutlook}</h2>
        {out.data ? (
          <>
            <p className="briefing-note">
              From the NMME run of {monthLabel(out.data.run)} ({out.data.models.length} models), with the observed rainfall in past seasons of
              the most likely phase (CHIRPS, Ethiopia average).
            </p>
            <OutlookProbabilities data={out.data} />
            <div className="briefing-rain">
              <div className="briefing-note">
                Chance of a below-, near- or above-normal season (Ethiopia average) from NMME&apos;s odds and past CHIRPS seasons
                of each phase, using ENSO, or the Indian Ocean Dipole for a season where it has the better record:
              </div>
              <RainOdds season="belg" />
              <RainOdds season="kiremt" />
              <RainOdds season="ond" />
              <TercileLegend />
            </div>
          </>
        ) : (
          <p className="hint">{out.error ?? m.loading}</p>
        )}
      </section>

      <IodSection out={out.data} />

      <footer className="briefing-foot">{m.briefFoot(today())}</footer>
    </main>
  );
}
