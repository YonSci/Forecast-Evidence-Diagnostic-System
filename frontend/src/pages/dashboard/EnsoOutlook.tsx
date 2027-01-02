import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { EnsoDiagnostics, EnsoOutlook as Outlook } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { NmmePlume } from "../../components/outlook/NmmePlume";
import { OutlookProbabilities } from "../../components/outlook/OutlookProbabilities";
import { likelyPhase, strongChance } from "../../lib/ensoOdds";
import { CouplingMeter } from "../../components/outlook/CouplingMeter";
import { HeatContent, RoniChart } from "../../components/outlook/SubsurfaceCharts";
import { Hovmoller } from "../../components/outlook/Hovmoller";
import { WalkerExplainer } from "../../components/outlook/WalkerExplainer";
import { RainfallOutlook } from "../../components/outlook/RainfallOutlook";
import { IodOutlook } from "../../components/outlook/IodOutlook";
import { Callout } from "../../components/ui/Callout";
import { ShareLink } from "../../components/ui/ShareLink";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { SectionNav } from "../../components/ui/SectionNav";
import { Verdict } from "../../components/ui/Verdict";
import { chancePct } from "../../lib/oceanFormat";
import { useMsgs } from "../../i18n";
import { evidence } from "../../i18n/tabs/evidence";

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

  const t = useMsgs(evidence);

  return (
    <div className="tabpanel">
      <PageHeader
        title={t.outTitle}
        summary={t.outSummary}
        actions={
          <>
            <ShareLink />
            <Link to="/briefing" className="btn" target="_blank" rel="noopener">
              {t.briefing}
            </Link>
          </>
        }
        howTo={
          <>
            <p>
              Where the forecast models expect El Niño, La Niña and the Indian Ocean Dipole to go over the coming seasons, and the
              ocean and atmosphere signals forecasters watch to judge whether an event will grow, hold or fade. Every chart updates
              from NOAA automatically.
            </p>
            <Callout title="Using these outlooks.">
              ENSO forecasts made before the northern spring (March–May) are less reliable, so the Kiremt outlook will sharpen with
              each monthly NMME run. IOD forecasts are least reliable from runs started February–May, and the IOD matters mostly for the
              Bega. Combine the ENSO and IOD probabilities with the observed rainfall on the ENSO &amp; Rainfall tab and the
              official outlooks from the Ethiopian Meteorology Institute and ICPAC.
            </Callout>
          </>
        }
      />

      {out.error ? null : !o ? <Verdict loading /> : o.ethiopia_seasons.length > 0 ? <OutlookVerdict o={o} /> : null}

      <SectionNav
        items={[
          { id: "outlook-forecast", label: t.navModels },
          { id: "outlook-rainfall", label: t.navRain },
          { id: "outlook-iod", label: t.navIod },
          { id: "outlook-coupling", label: t.navAtmos },
          { id: "outlook-subsurface", label: t.navSub },
          { id: "outlook-hovmoller", label: t.navHov },
          { id: "outlook-explainer", label: t.navHow },
        ]}
      />

      <Section id="outlook-forecast" className="outlook-section" title="What the models expect"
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

      <Section id="outlook-rainfall" className="outlook-section" title="What it could mean for Ethiopia's rains"
        hint="Chance of a below-, near- or above-normal season from the ENSO or IOD odds and past CHIRPS seasons">
        <RainfallOutlook />
      </Section>

      <Section id="outlook-iod" className="outlook-section" title="The Indian Ocean Dipole"
        hint={o ? `NMME run of ${monthLabel(o.run)}; matters most for the Bega in the south and southeast` : undefined}>
        {out.error ? (
          <p className="hint">The NMME outlook is not available yet ({out.error}).</p>
        ) : !o ? (
          <p className="hint">Loading the NMME outlook…</p>
        ) : (
          <IodOutlook data={o} />
        )}
      </Section>

      <Section id="outlook-coupling" className="outlook-section" title="Is the atmosphere responding?"
        hint="An event lasts when winds, pressure and rain lock onto the ocean's warmth">
        {diag.error ? <p className="hint">Not available yet ({diag.error}).</p> : !d ? <p className="hint">Loading…</p> : <CouplingMeter data={d} />}
      </Section>

      <Section id="outlook-subsurface" className="outlook-section" title="Below the surface, and against the warming tropics">
        {d ? (
          <div className="sub-grid">
            <HeatContent diag={d} />
            <RoniChart diag={d} />
          </div>
        ) : diag.error ? (
          <p className="hint">Not available yet ({diag.error}).</p>
        ) : (
          <p className="hint">Loading…</p>
        )}
      </Section>

      <Section id="outlook-hovmoller" className="outlook-section" title="Along the equator, month by month" hint="Equatorial SST anomaly, Indonesia to South America">
        {d?.hovmoller ? <Hovmoller data={d.hovmoller} /> : d ? <p className="hint">The equatorial section is not available yet.</p> : null}
      </Section>

      <Section id="outlook-explainer" className="outlook-section" title="How El Niño and La Niña work">
        <WalkerExplainer />
      </Section>

      <p className="hint source-note">
        Sources: {o?.source ?? "NOAA CPC NMME"} (<a href={o?.source_url} target="_blank" rel="noreferrer">files</a>); SOI, OLR,
        850-hPa trade-wind index, relative ONI and equatorial heat content from NOAA CPC; equatorial SST from NOAA ERSSTv5.
        {d?.generated_at && ` Diagnostics last updated ${d.generated_at.slice(0, 10)}.`}
      </p>
    </div>
  );
}

/**
 * The next Ethiopian season's ENSO odds from the NMME run, named with the
 * season cards' own rule (a phase is "most likely" at 50% or more).
 */
function OutlookVerdict({ o }: { o: Outlook }) {
  const t = useMsgs(evidence);
  const s = o.ethiopia_seasons[0];
  const phase = likelyPhase(s.probs);
  const name = `${s.label} ${s.year}`;
  const key = phase === "El Niño" ? "el_nino" : phase === "La Niña" ? "la_nina" : "neutral";
  const strong = strongChance(s);
  return (
    <Verdict
      // Neutral tone: an ENSO phase is not a rainfall call (El Niño can bring a wet Bega).
      kicker={phase ? t.outLikelyKicker : t.outNoSignalKicker}
      detail={
        <>
          {t.outOdds(chancePct(s.probs.la_nina), chancePct(s.probs.neutral), chancePct(s.probs.el_nino))}
          <br />
          {t.outRun(monthLabel(o.run), o.models.length, Math.round(s.lead))}
          {s.partial && <> {t.outPartial(s.covered)}</>}
        </>
      }
    >
      {phase ? t.outLikely(name, phase, chancePct(s.probs[key])) : t.outNoSignal(name)}
      {phase && phase !== "Neutral" && strong >= 5 ? t.outStrong(strong) : ""}
    </Verdict>
  );
}
