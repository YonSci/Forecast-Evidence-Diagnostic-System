import { Link } from "react-router-dom";
import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import { useFetch } from "../hooks/useFetch";
import { WhatChanged } from "../components/changes/WhatChanged";
import { HomeNav } from "../components/home/HomeNav";
import { OceanChart } from "../components/home/OceanChart";
import { SnapCards } from "../components/home/SnapCards";
import { useSeen } from "../components/home/useReveal";
import type { EnsoEvents, OceanIndices } from "../api/drivers";
import type { EnsoOutlook } from "../api/outlook";
import { useT } from "../i18n";

// Below the fold, in its own chunk: fetched when the reader scrolls near it.
const FeatureExplorer = lazy(() => import("../components/home/HomeBelow").then((x) => ({ default: x.FeatureExplorer })));
const TrackRecordBand = lazy(() => import("../components/home/HomeBelow").then((x) => ({ default: x.TrackRecordBand })));

/** A section that fades in as it scrolls into view (at once with reduced motion). */
function Reveal({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  const [ref, seen] = useSeen<HTMLElement>();
  return (
    <section ref={ref} id={id} className={`section reveal${seen ? " is-in" : ""}${className ? ` ${className}` : ""}`}>
      {children}
    </section>
  );
}

/** Renders `children` (lazy) once the spot is within a screen or so of the view; holds its place until then. */
function Later({ children, minHeight }: { children: ReactNode; minHeight: number }) {
  const [ref, near] = useSeen<HTMLDivElement>("600px 0px");
  const m = useT();
  const hold = (
    <div className="later-hold" style={{ minHeight }}>
      <span className="snap-wait">{m.loading}</span>
    </div>
  );
  return <div ref={ref}>{near ? <Suspense fallback={hold}>{children}</Suspense> : hold}</div>;
}

const STEPS = [
  ["step1Title", "step1Text"],
  ["step2Title", "step2Text"],
  ["step3Title", "step3Text"],
  ["step4Title", "step4Text"],
] as const;

const ARROW = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

export function Home() {
  const m = useT();
  // Fetched once here and shared by the chart and the snapshot cards.
  const ev = useFetch<EnsoEvents>("/api/drivers/enso-events");
  const ix = useFetch<OceanIndices>("/api/drivers/indices");
  const out = useFetch<EnsoOutlook>("/api/drivers/enso-outlook");

  return (
    <div className="home">
      <HomeNav />
      <main id="main">
        <div className="hero">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <h1>{m.homeTitle}</h1>
              <p className="lede">{m.homeLede}</p>
              <div className="hero-cta-row">
                <Link className="btn btn-primary" to="/dashboard">
                  {m.openDashboard}
                  {ARROW}
                </Link>
                <Link className="btn btn-ghost" to="/briefing">
                  {m.openBriefing}
                </Link>
              </div>
            </div>
            <OceanChart ix={ix} out={out} />
          </div>
          <div className="wrap">
            <SnapCards ev={ev} ix={ix} out={out} />
          </div>
        </div>

        <Reveal id="explore">
          <div className="wrap">
            <div className="section-head">
              <span className="kicker">{m.exKicker}</span>
              <h2>{m.exTitle}</h2>
            </div>
            <Later minHeight={360}>
              <FeatureExplorer />
            </Later>
          </div>
        </Reveal>

        <Reveal id="record" className="section-band">
          <div className="wrap">
            <div className="section-head">
              <span className="kicker">{m.trKicker}</span>
              <h2>{m.trTitle}</h2>
            </div>
            <Later minHeight={200}>
              <TrackRecordBand />
            </Later>
          </div>
        </Reveal>

        <div id="changes" className="home-changes">
          <WhatChanged place="home" />
        </div>

        <Reveal id="how">
          <div className="wrap">
            <div className="section-head">
              <span className="kicker">{m.methodKicker}</span>
              <h2>{m.methodTitle}</h2>
            </div>
            <ol className="howitworks">
              {STEPS.map(([title, text], i) => (
                <li key={title} className="step">
                  <span className="num" aria-hidden="true">
                    0{i + 1}
                  </span>
                  <h3>{m[title]}</h3>
                  <p>{m[text]}</p>
                </li>
              ))}
            </ol>
            <ul className="home-chips">
              <li>{m.factLang}</li>
              <li>{m.factOffline}</li>
              <li>{m.factLinks}</li>
              <li>
                <Link to="/docs">{m.factApi}</Link>
              </li>
            </ul>
          </div>
        </Reveal>

        <Reveal className="cta-section">
          <div className="wrap">
            <div className="cta-band">
              <div>
                <h2>{m.ctaTitle}</h2>
                <p>{m.ctaText}</p>
              </div>
              <div className="hero-cta-row">
                <Link className="btn btn-primary" to="/dashboard">
                  {m.openDashboard}
                  {ARROW}
                </Link>
                <Link className="btn btn-ghost" to="/briefing">
                  {m.openBriefing}
                </Link>
              </div>
            </div>
          </div>
        </Reveal>
      </main>
      <footer className="landing-footer">
        <div className="wrap cols">
          <div>
            <h2>{m.siteName}</h2>
            <p style={{ maxWidth: "48ch" }}>{m.footAbout}</p>
          </div>
          <div>
            <h2>{m.footSources}</h2>
            <ul>
              <li>NOAA CPC (ONI, Niño 3.4, ENSO alerts)</li>
              <li>NOAA OISST v2.1</li>
              <li>CPC NMME</li>
              <li>CHIRPS v3.0 (UCSB Climate Hazards Center)</li>
            </ul>
          </div>
          <div>
            <h2>{m.footCoverage}</h2>
            <ul>
              <li>{m.footEthiopia}</li>
              <li>{m.footSeasons}</li>
              <li>{m.footOceans}</li>
              <li>
                <Link to="/docs">{m.footDocs}</Link>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
