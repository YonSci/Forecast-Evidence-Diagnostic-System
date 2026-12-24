import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { EnsoDiagnostics, EnsoOutlook as Outlook } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { NmmePlume } from "../../components/outlook/NmmePlume";
import { OutlookProbabilities } from "../../components/outlook/OutlookProbabilities";
import { CouplingMeter } from "../../components/outlook/CouplingMeter";
import { HeatContent, RoniChart } from "../../components/outlook/SubsurfaceCharts";
import { Hovmoller } from "../../components/outlook/Hovmoller";
import { WalkerExplainer } from "../../components/outlook/WalkerExplainer";
import { RainfallOutlook } from "../../components/outlook/RainfallOutlook";
import { IodOutlook } from "../../components/outlook/IodOutlook";
import { Callout } from "../../components/ui/Callout";
import { ShareLink } from "../../components/ui/ShareLink";

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="outlook-section">
      <div className="card-head">
        <h3>{title}</h3>
        {hint && <span className="hint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/**
 * ENSO Outlook tab: where the models expect ENSO and the IOD to go (NMME),
 * whether the atmosphere is backing the ocean, the warm water below the
 * surface, an equatorial time-longitude section, and an explainer.
 */
export function EnsoOutlook() {
  const out = useFetch<Outlook>("/api/drivers/enso-outlook");
  const diag = useFetch<EnsoDiagnostics>("/api/drivers/enso-diagnostics");
  const o = out.data;
  const d = diag.data;

  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>ENSO &amp; Indian Ocean outlook</h2>
          <p className="sub">
            Where the forecast models expect El Niño, La Niña and the Indian Ocean Dipole to go over the coming seasons, and the
            ocean and atmosphere signals forecasters watch to judge whether an event will grow, hold or fade. Every chart updates
            from NOAA automatically.
          </p>
        </div>
        <div className="head-actions">
          <ShareLink />
          <Link to="/briefing" className="btn" target="_blank" rel="noopener">
            One-page ENSO briefing (print / PDF)
          </Link>
        </div>
      </div>

      <nav className="outlook-toc" aria-label="On this page">
        <a href="#outlook-forecast">Model outlook</a>
        <a href="#outlook-iod">Indian Ocean</a>
        <a href="#outlook-rainfall">Rainfall outlook</a>
        <a href="#outlook-coupling">Atmosphere</a>
        <a href="#outlook-subsurface">Below the surface</a>
        <a href="#outlook-hovmoller">Along the equator</a>
        <a href="#outlook-explainer">How ENSO works</a>
      </nav>

      <Section id="outlook-forecast" title="What the models expect"
        hint={o ? `NMME run of ${monthLabel(o.run)}, ${o.models.length} models` : undefined}>
        {out.error ? (
          <p className="hint">The NMME outlook is not available yet ({out.error}).</p>
        ) : !o ? (
          <p className="hint">Loading the NMME outlook…</p>
        ) : (
          <>
            <OutlookProbabilities data={o} />
            <NmmePlume data={o} />
          </>
        )}
      </Section>

      <Section id="outlook-iod" title="The Indian Ocean Dipole"
        hint={o ? `NMME run of ${monthLabel(o.run)}; matters most for the Bega in the south and southeast` : undefined}>
        {out.error ? (
          <p className="hint">The NMME outlook is not available yet ({out.error}).</p>
        ) : !o ? (
          <p className="hint">Loading the NMME outlook…</p>
        ) : (
          <IodOutlook data={o} />
        )}
      </Section>

      <Section id="outlook-rainfall" title="What it could mean for Ethiopia's rains"
        hint="Chance of a below-, near- or above-normal season from the ENSO or IOD odds and past CHIRPS seasons">
        <RainfallOutlook />
      </Section>

      <Section id="outlook-coupling" title="Is the atmosphere responding?"
        hint="An event lasts when winds, pressure and rain lock onto the ocean's warmth">
        {diag.error ? <p className="hint">Not available yet ({diag.error}).</p> : !d ? <p className="hint">Loading…</p> : <CouplingMeter data={d} />}
      </Section>

      <Section id="outlook-subsurface" title="Below the surface, and against the warming tropics">
        {d && (
          <div className="sub-grid">
            <HeatContent diag={d} />
            <RoniChart diag={d} />
          </div>
        )}
      </Section>

      <Section id="outlook-hovmoller" title="Along the equator, month by month" hint="Equatorial SST anomaly, Indonesia to South America">
        {d?.hovmoller ? <Hovmoller data={d.hovmoller} /> : d ? <p className="hint">The equatorial section is not available yet.</p> : null}
      </Section>

      <Section id="outlook-explainer" title="How El Niño and La Niña work">
        <WalkerExplainer />
      </Section>

      <Callout title="Using these outlooks.">
        ENSO forecasts made before the northern spring (March–May) are less reliable, so the Kiremt outlook will sharpen with
        each monthly NMME run. IOD forecasts are least reliable from runs started February–May, and the IOD matters mostly for the
        Bega. Combine the ENSO and IOD probabilities with the observed rainfall on the ENSO &amp; Rainfall tab and the
        official outlooks from the Ethiopian Meteorology Institute and ICPAC.
      </Callout>
      <p className="hint">
        Sources: {o?.source ?? "NOAA CPC NMME"} (<a href={o?.source_url} target="_blank" rel="noreferrer">files</a>); SOI, OLR,
        850-hPa trade-wind index, relative ONI and equatorial heat content from NOAA CPC; equatorial SST from NOAA ERSSTv5.
        {d?.generated_at && ` Diagnostics last updated ${d.generated_at.slice(0, 10)}.`}
      </p>
    </div>
  );
}
