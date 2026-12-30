import { Link } from "react-router-dom";
import type { CategoryProbs, EnsoOutlook, OutlookEthiopiaSeason } from "../../api/outlook";
import type { RainComposite } from "../../api/rainfall";
import { useFetch } from "../../hooks/useFetch";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed, chancePct } from "../../lib/oceanFormat";

const CATS: { key: "la_nina" | "neutral" | "el_nino"; name: string; fill: string; ink: string }[] = [
  { key: "la_nina", name: "La Niña", fill: COOL, ink: "#ffffff" },
  { key: "neutral", name: "Neutral", fill: "var(--neutral-soft)", ink: "var(--ink)" },
  { key: "el_nino", name: "El Niño", fill: WARM, ink: "#ffffff" },
];

/** One 100% stacked bar: La Niña | neutral | El Niño. */
export function ProbBar({ probs, compact = false }: { probs: CategoryProbs; compact?: boolean }) {
  return (
    <div className={`prob-bar${compact ? " compact" : ""}`} role="img"
      aria-label={CATS.map((c) => `${c.name} ${chancePct(probs[c.key])}`).join(", ")}>
      {CATS.map((c) =>
        probs[c.key] > 0 ? (
          <div key={c.key} className="prob-seg" style={{ flexGrow: probs[c.key], background: c.fill, color: c.ink }}
            title={`${c.name}: ${chancePct(probs[c.key])}`}>
            {probs[c.key] >= (compact ? 12 : 9) ? chancePct(probs[c.key], true) : ""}
          </div>
        ) : null,
      )}
    </div>
  );
}

export function ProbLegend() {
  return (
    <div className="prob-legend">
      {CATS.map((c) => (
        <span key={c.key}>
          <i style={{ background: c.fill }} /> {c.name}
        </span>
      ))}
    </div>
  );
}

/** Most likely category, if one has at least half the probability. */
function likelyPhase(p: CategoryProbs): "El Niño" | "La Niña" | "Neutral" | null {
  const best = [...CATS].sort((a, b) => p[b.key] - p[a.key])[0];
  return p[best.key] >= 50 ? (best.name as "El Niño" | "La Niña" | "Neutral") : null;
}

function strengthFor(nino34: number | null): "weak" | "moderate" {
  return nino34 != null && Math.abs(nino34) >= 1.0 ? "moderate" : "weak";
}

function SeasonCard({ s }: { s: OutlookEthiopiaSeason }) {
  const phase = likelyPhase(s.probs);
  const minStrength = phase && phase !== "Neutral" ? strengthFor(s.nino34) : "weak";
  const comp = useFetch<RainComposite>(phase ? "/api/rainfall/enso-composite" : null, phase ? { season: s.season, enso: phase, min_strength: minStrength } : undefined);
  const c = comp.data;
  const strongPct = s.nino34 != null && s.nino34 >= 0 ? s.probs.strong_el_nino : s.probs.strong_la_nina;
  const link = phase ? `/dashboard/enso-rainfall?season=${s.season}&enso=${encodeURIComponent(phase)}&min_strength=${minStrength}` : "/dashboard/enso-rainfall";
  return (
    <div className="card outlook-season-card">
      <div className="outlook-season-title">
        {s.label} {s.year} <span className="hint">({s.months_label})</span>
      </div>
      <div className="outlook-season-call">
        {phase ? (
          <>
            <b>{phase}</b> most likely ({chancePct(s.probs[phase === "El Niño" ? "el_nino" : phase === "La Niña" ? "la_nina" : "neutral"])})
          </>
        ) : (
          <b>No clear signal</b>
        )}
      </div>
      <ProbBar probs={s.probs} />
      <div className="outlook-season-facts">
        NMME Niño 3.4 {signed(s.nino34 ?? 0, 1)} °C{s.partial ? ` (${s.covered} only: the rest of the season is beyond NMME's 9-month range)` : ""}.
        {phase !== "Neutral" && strongPct >= 5 ? ` Chance of a strong (±1.5 °C) event: ${strongPct}%.` : ""} Forecast {Math.round(s.lead)} months ahead.
      </div>
      {phase && (
        <div className="outlook-season-rain">
          {c ? (
            <>
              In the {c.n} past {phase === "Neutral" ? "neutral" : `${minStrength === "moderate" ? "moderate-or-stronger " : ""}${phase}`} {s.label} seasons since 1981, Ethiopia&apos;s
              rainfall averaged <b>{signed(c.ethiopia.anom_pct, 0)}%</b> of normal: {c.ethiopia.below} below normal, {c.ethiopia.near} near,
              {" "}{c.ethiopia.above} above.
            </>
          ) : comp.error ? (
            <span className="hint">Past-season rainfall unavailable.</span>
          ) : (
            <span className="hint">Loading past-season rainfall…</span>
          )}{" "}
          <Link to={link}>See the map →</Link>
        </div>
      )}
    </div>
  );
}

/** Ethiopian-season cards plus a probability bar per 3-month season. */
export function OutlookProbabilities({ data }: { data: EnsoOutlook }) {
  return (
    <>
      {data.ethiopia_seasons.length > 0 && (
        <div className="outlook-seasons">
          {data.ethiopia_seasons.map((s) => (
            <SeasonCard key={`${s.season}${s.year}`} s={s} />
          ))}
        </div>
      )}
      <div className="card outlook-prob-card">
        <div className="card-head">
          <h3>Chance of El Niño, neutral or La Niña, season by season</h3>
          <ProbLegend />
        </div>
        <div className="prob-table" role="table" aria-label="ENSO category probabilities by season">
          {data.seasons.map((s) => (
            <div key={s.centre} className="prob-row" role="row">
              <div className="prob-label" role="rowheader">
                {s.label}
                <span className="hint">{signed(s.nino34 ?? 0, 1)} °C</span>
              </div>
              <div role="cell" style={{ minWidth: 0 }}>
                <ProbBar probs={s.probs} compact />
              </div>
            </div>
          ))}
        </div>
        <p className="hint" style={{ marginTop: 10 }}>
          {data.method} Values next to each season: the NMME-mean Niño 3.4 for those three months. These are objective model
          probabilities; NOAA&apos;s official outlook (on the Oceanic Drivers tab) also weighs forecaster judgement. They are{" "}
          <b>threshold chances</b>: that one season&apos;s mean Niño 3.4 is beyond ±0.5 °C, not that an El Niño or La Niña event
          is declared, which by NOAA&apos;s definition needs five overlapping seasons in a row. A chance that rounds to 100% is
          shown as over 99%.
        </p>
      </div>
    </>
  );
}
