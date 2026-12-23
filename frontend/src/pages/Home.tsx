import { Link } from "react-router-dom";
import { useFetch } from "../hooks/useFetch";
import { WhatChanged } from "../components/changes/WhatChanged";
import type { EvidenceSummaryRow } from "../api/types";
import { LangToggle } from "../components/ui/LangToggle";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { useT } from "../i18n";

function HeroBands() {
  return (
    <svg className="hero-bands" viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="bandA" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="bandB" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--wet)" stopOpacity="0.14" />
          <stop offset="100%" stopColor="var(--wet)" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="bandC" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--dry)" stopOpacity="0.13" />
          <stop offset="100%" stopColor="var(--dry)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <g strokeWidth="1.4" fill="none">
        <path d="M -50 90 C 150 40, 350 140, 550 85 S 950 40, 1250 95" stroke="url(#bandA)" />
        <path d="M -50 130 C 180 190, 340 70, 560 135 S 940 190, 1250 140" stroke="url(#bandA)" />
        <path d="M -50 170 C 160 120, 380 210, 600 160 S 980 120, 1250 175" stroke="url(#bandA)" />
        <path d="M -50 260 C 170 320, 360 220, 580 275 S 960 330, 1250 265" stroke="url(#bandB)" />
        <path d="M -50 300 C 190 240, 350 340, 570 295 S 930 240, 1250 305" stroke="url(#bandB)" />
        <path d="M -50 340 C 150 400, 380 300, 600 355 S 970 400, 1250 345" stroke="url(#bandB)" />
        <path d="M -50 430 C 160 380, 340 470, 560 420 S 950 380, 1250 435" stroke="url(#bandC)" />
        <path d="M -50 470 C 190 520, 360 430, 580 475 S 930 520, 1250 465" stroke="url(#bandC)" />
      </g>
    </svg>
  );
}

export function Home() {
  const { data: summary } = useFetch<EvidenceSummaryRow[]>("/api/evidence/summary");
  const jjas = summary?.find((r) => r.period === "JJAS");
  const m = useT();

  return (
    <div>
      <main id="main">
      <div className="hero">
        <HeroBands />
        <div className="wrap hero-tools">
          <LangToggle />
          <ThemeToggle />
        </div>
        <div className="wrap hero-inner">
          <div className="eyebrow">
            <span className="dot" />
            {m.homeEyebrow}
          </div>
          <h1>{m.homeTitle}</h1>
          <p className="lede">{m.homeLede}</p>
          <div className="hero-cta-row">
            <Link className="btn btn-primary" to="/dashboard">
              {m.openDashboard}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Link>
            <a className="btn btn-ghost" href="#purpose">
              {m.howBuilt}
            </a>
          </div>

          <div className="hero-snapshot">
            <div className="snap-cell">
              <div className="k">{m.snapInit}</div>
              <div className="v">{m.snapInitV}</div>
            </div>
            <div className="snap-cell">
              <div className="k">{m.snapSeason}</div>
              <div className="v">{m.snapSeasonV}</div>
            </div>
            <div className="snap-cell">
              <div className="k">{m.snapCoverage}</div>
              <div className="v">{m.snapCoverageV}</div>
            </div>
            <div className="snap-cell">
              <div className="k">{m.snapSignal}</div>
              <div className="v">
                <span className="pill pill-dry">{jjas ? m.category(jjas.overall_category) : m.loading}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <WhatChanged place="home" />

      <section className="section" id="purpose">
        <div className="wrap">
          <div className="section-head">
            <span className="kicker">{m.whyKicker}</span>
            <h2>{m.whyTitle}</h2>
            <p className="sub">{m.whySub}</p>
          </div>

          <div className="pillars">
            <div className="pillar-card">
              <div className="pillar-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v11" />
                  <path d="M7 9l5 5 5-5" />
                  <path d="M5 21h14" />
                </svg>
              </div>
              <h3>{m.pAnomalyTitle}</h3>
              <p>{m.pAnomalyText}</p>
              <div className="pillar-tag">{m.pAnomalyTag}</div>
            </div>
            <div className="pillar-card">
              <div className="pillar-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0" />
                  <path d="M3 18c2-4 4-4 6 0s4 4 6 0 4-4 6 0" />
                </svg>
              </div>
              <h3>{m.pAtmosTitle}</h3>
              <p>{m.pAtmosText}</p>
              <div className="pillar-tag">{m.pAtmosTag}</div>
            </div>
            <div className="pillar-card">
              <div className="pillar-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 15c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6-1" />
                  <circle cx="17" cy="6" r="3.2" />
                </svg>
              </div>
              <h3>{m.pOceanTitle}</h3>
              <p>{m.pOceanText}</p>
              <div className="pillar-tag">{m.pOceanTag}</div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="section-head">
            <span className="kicker">{m.methodKicker}</span>
            <h2>{m.methodTitle}</h2>
          </div>
          <div className="howitworks">
            <div className="step">
              <div className="num">01</div>
              <h3>{m.step1Title}</h3>
              <p>{m.step1Text}</p>
            </div>
            <div className="step">
              <div className="num">02</div>
              <h3>{m.step2Title}</h3>
              <p>{m.step2Text}</p>
            </div>
            <div className="step">
              <div className="num">03</div>
              <h3>{m.step3Title}</h3>
              <p>{m.step3Text}</p>
            </div>
            <div className="step">
              <div className="num">04</div>
              <h3>{m.step4Title}</h3>
              <p>{m.step4Text}</p>
            </div>
          </div>
        </div>
      </section>

      </main>
      <footer className="landing-footer">
        <div className="wrap cols">
          <div>
            <h2>{m.homeTitle}</h2>
            <p style={{ maxWidth: "44ch" }}>{m.footAbout}</p>
          </div>
          <div>
            <h2>{m.footSources}</h2>
            <ul>
              <li>CPC NMME ENSMEAN (May/Jun/Jul 2026 init.)</li>
              <li>ECMWF ERA5 (1991&ndash;2020)</li>
              <li>NOMADS CFSv2 (June 2026 init.)</li>
            </ul>
          </div>
          <div>
            <h2>{m.footCoverage}</h2>
            <ul>
              <li>{m.footEthiopia}</li>
              <li>{m.footHorn}</li>
              <li>{m.footSeason}</li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
