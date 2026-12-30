import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { useFetch } from "../hooks/useFetch";
import { WhatChanged } from "../components/changes/WhatChanged";
import type { EnsoEvents, OceanIndices } from "../api/drivers";
import type { EnsoOutlook } from "../api/outlook";
import { monthLabel } from "../api/outlook";
import { chancePct, signed } from "../lib/oceanFormat";
import { LangToggle } from "../components/ui/LangToggle";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { longDate, months, useLang, useT } from "../i18n";
import type { Messages } from "../i18n/en";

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

/** One live figure in the hero: what it is, its value and where it comes from; opens the page behind it. */
function Snap({ k, v, sub, to }: { k: string; v: ReactNode; sub?: string; to: string }) {
  return (
    <Link className="snap-cell" to={to}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {sub && <div className="s">{sub}</div>}
    </Link>
  );
}

const ENSO_KEYS = [
  ["el_nino", "El Niño"],
  ["neutral", "Neutral"],
  ["la_nina", "La Niña"],
] as const;

function phaseName(m: Messages, phase: string, strength: string | null) {
  return phase === "Neutral" ? m.phase_neutral : m.phase(phase, strength);
}

/** The ocean now, from the same live endpoints as the dashboard. */
function Snapshot() {
  const m = useT();
  const lang = useLang();
  const ev = useFetch<EnsoEvents>("/api/drivers/enso-events");
  const ix = useFetch<OceanIndices>("/api/drivers/indices");
  const out = useFetch<EnsoOutlook>("/api/drivers/enso-outlook");
  const st = ev.data?.stage;
  const alert = ev.data?.alert;
  const iod = ix.data?.state.iod;
  const next = out.data?.ethiopia_seasons[0];
  const wait = (err: string | null) => (err ? "–" : <span className="snap-wait">{m.loading}</span>);
  let odds: ReactNode = wait(out.error);
  if (next) {
    const [key, name] = [...ENSO_KEYS].sort((a, b) => next.probs[b[0]] - next.probs[a[0]])[0];
    odds = m.ensoOdds(phaseName(m, name, null), chancePct(next.probs[key], true));
  }
  return (
    <div className="hero-snapshot" role="group" aria-label={m.snapLabel}>
      <Snap
        k={m.snapEnso}
        to="/dashboard/drivers"
        v={st ? phaseName(m, st.phase, st.strength) : wait(ev.error)}
        sub={st ? m.snapEnsoSub(signed(st.oni.value, 1), st.oni.season, m.stage(st.stage_label)) : undefined}
      />
      <Snap
        k={m.snapNoaa}
        to="/briefing"
        v={alert?.status ? m.noaaStatus(alert.status) : wait(ev.error)}
        sub={alert?.issued ? m.snapNoaaSub(longDate(lang, new Date(`${alert.issued}T12:00:00`))) : undefined}
      />
      <Snap
        k={m.snapIod}
        to="/dashboard/drivers"
        v={iod && iod.phase !== "unknown" ? m.iodPhase(iod.phase) : wait(ix.error)}
        sub={iod && iod.phase !== "unknown" ? m.snapIodSub(signed(iod.value, 1), months(iod.period, lang)) : undefined}
      />
      <Snap
        k={m.snapNext(next ? `${m.seasonName(next.label.split(" ")[0])} ${next.year}` : "…")}
        to="/dashboard/enso-outlook"
        v={odds}
        sub={out.data ? m.snapNextSub(months(monthLabel(out.data.run), lang)) : undefined}
      />
    </div>
  );
}

const ICON = {
  drivers: '<path d="M2 15c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6-1"/><circle cx="17" cy="6" r="3.2"/>',
  outlook: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  history: '<path d="M7 16a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.5 3.5 0 0 1 0 6.5"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/>',
  season: '<path d="M4 20V10M9 20v-6M14 20V8M19 20V4"/><path d="M3 20h18"/>',
  decide: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  reports: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>',
};

type Feature = { icon: keyof typeof ICON; title: string; text: string; links: [string, string][] };

/** The six groups of pages, each with its links. */
function features(m: Messages): Feature[] {
  const tab = (t: string): [string, string] => [`/dashboard/${t}`, m[`tab_${t}` as "tab_drivers"]];
  return [
    { icon: "drivers", title: m.fDriversTitle, text: m.fDriversText, links: [tab("drivers")] },
    { icon: "outlook", title: m.fOutlookTitle, text: m.fOutlookText, links: [tab("enso-outlook"), ["/briefing", m.linkBriefing]] },
    { icon: "history", title: m.fHistoryTitle, text: m.fHistoryText, links: [tab("enso-rainfall"), tab("track-record"), tab("matrix")] },
    { icon: "season", title: m.fSeasonTitle, text: m.fSeasonText, links: [tab("season"), tab("onset"), tab("dry-spells"), tab("drought")] },
    { icon: "decide", title: m.fDecideTitle, text: m.fDecideText, links: [tab("decisions"), tab("regions"), tab("alerts")] },
    {
      icon: "reports",
      title: m.fReportsTitle,
      text: m.fReportsText,
      links: [
        ["/briefing", m.linkBriefing],
        ["/bulletin", m.linkBulletin],
        ["/advisory", m.linkAdvisory],
        ["/policy-brief", m.linkPolicy],
      ],
    },
  ];
}

const STEPS = [
  ["step1Title", "step1Text"],
  ["step2Title", "step2Text"],
  ["step3Title", "step3Text"],
  ["step4Title", "step4Text"],
] as const;

export function Home() {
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
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </Link>
              <Link className="btn btn-ghost" to="/briefing">
                {m.openBriefing}
              </Link>
              <a className="btn btn-ghost" href="#inside">
                {m.howBuilt}
              </a>
            </div>

            <Snapshot />
          </div>
        </div>

        <WhatChanged place="home" />

        <section className="section" id="inside">
          <div className="wrap">
            <div className="section-head">
              <span className="kicker">{m.featKicker}</span>
              <h2>{m.featTitle}</h2>
              <p className="sub">{m.featSub}</p>
            </div>

            <div className="pillars">
              {features(m).map((f) => (
                <div key={f.icon} className="pillar-card">
                  <div className="pillar-icon">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{ __html: ICON[f.icon] }}
                    />
                  </div>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <div className="pillar-links">
                    {f.links.map(([to, label]) => (
                      <Link key={to} to={to}>
                        {label}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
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
              {STEPS.map(([title, text], i) => (
                <div key={title} className="step">
                  <div className="num">0{i + 1}</div>
                  <h3>{m[title]}</h3>
                  <p>{m[text]}</p>
                </div>
              ))}
            </div>
            <ul className="home-facts">
              <li>{m.factLang}</li>
              <li>{m.factOffline}</li>
              <li>{m.factLinks}</li>
              <li>
                <Link to="/docs">{m.factApi}</Link>
              </li>
            </ul>
          </div>
        </section>
      </main>
      <footer className="landing-footer">
        <div className="wrap cols">
          <div>
            <h2>{m.homeTitle}</h2>
            <p style={{ maxWidth: "48ch" }}>{m.footAbout}</p>
          </div>
          <div>
            <h2>{m.footSources}</h2>
            <ul>
              <li>NOAA CPC (ONI, Niño 3.4, ENSO alerts)</li>
              <li>NOAA OISST v2.1</li>
              <li>CPC NMME</li>
              <li>CHIRPS v2.0 (UCSB Climate Hazards Center)</li>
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
