import { useState } from "react";
import { Link } from "react-router-dom";
import type { EnsoOutlook, IodProbs, OutlookEthiopiaSeason } from "../../api/outlook";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { RainComposite, RainOutlookSummary, RainSeason } from "../../api/rainfall";
import { useFetch } from "../../hooks/useFetch";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

type IodKey = keyof IodProbs;
const CATS: { key: IodKey; name: string; phase: "Negative" | "Neutral" | "Positive"; fill: string; ink: string }[] = [
  { key: "negative", name: "Negative IOD", phase: "Negative", fill: COOL, ink: "#ffffff" },
  { key: "neutral", name: "Neutral", phase: "Neutral", fill: "var(--neutral-soft)", ink: "var(--ink)" },
  { key: "positive", name: "Positive IOD", phase: "Positive", fill: WARM, ink: "#ffffff" },
];

const same = (n: string) => n;

/** One 100% stacked bar: negative | neutral | positive IOD. `name` translates the phase names. */
export function IodBar({ probs, compact = false, name = same }: { probs: IodProbs; compact?: boolean; name?: (n: string) => string }) {
  return (
    <div className={`prob-bar${compact ? " compact" : ""}`} role="img" aria-label={CATS.map((c) => `${name(c.name)} ${probs[c.key]}%`).join(", ")}>
      {CATS.map((c) =>
        probs[c.key] > 0 ? (
          <div key={c.key} className="prob-seg" style={{ flexGrow: probs[c.key], background: c.fill, color: c.ink }} title={`${name(c.name)}: ${probs[c.key]}%`}>
            {probs[c.key] >= (compact ? 12 : 9) ? `${probs[c.key]}%` : ""}
          </div>
        ) : null,
      )}
    </div>
  );
}

export function IodLegend({ name = same }: { name?: (n: string) => string }) {
  return (
    <div className="prob-legend">
      {CATS.map((c) => (
        <span key={c.key}>
          <i style={{ background: c.fill }} /> {name(c.name)}
        </span>
      ))}
    </div>
  );
}

function likely(p: IodProbs) {
  const best = [...CATS].sort((a, b) => p[b.key] - p[a.key])[0];
  return p[best.key] >= 50 ? best : null;
}

const seasonName = (s: RainSeason) => RAIN_SEASONS.find((x) => x.key === s)!.short;

function scrollToRain() {
  window.setTimeout(() => document.getElementById("outlook-rainfall")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}

function SeasonCard({ s, spring }: { s: OutlookEthiopiaSeason & { iod_probs: IodProbs }; spring: boolean }) {
  const best = likely(s.iod_probs);
  const active = best && best.key !== "neutral" ? best : null;
  const comp = useFetch<RainComposite>(active ? "/api/rainfall/enso-composite" : null, active ? { season: s.season, enso: "any", iod: active.phase } : undefined);
  const sk = useFetch<RainOutlookSummary>("/api/rainfall/outlook", { season: s.season, driver: "iod", summary: "1" });
  const c = comp.data;
  const skill = sk.data?.skill;
  const useful = skill?.ethiopia != null && skill.ethiopia.rpss >= 0.05;
  return (
    <div className="card outlook-season-card">
      <div className="outlook-season-title">
        {s.label} {s.year} <span className="hint">({s.months_label})</span>
      </div>
      <div className="outlook-season-call">
        {best ? (
          <>
            <b>{best.key === "neutral" ? "Neutral IOD" : best.name}</b> most likely ({s.iod_probs[best.key]}%)
          </>
        ) : (
          <b>No clear IOD signal</b>
        )}
      </div>
      <IodBar probs={s.iod_probs} />
      <div className="outlook-season-facts">
        NMME DMI {signed(s.dmi ?? 0, 1)} °C{s.partial ? ` (${s.covered} only)` : ""}. Forecast {Math.round(s.lead)} months ahead
        {spring ? ", from a run started in February–May, when NMME's IOD forecasts have been least accurate" : ""}.
      </div>
      <div className="outlook-season-rain">
        {active &&
          (c ? (
            <>
              In the {c.n} past {active.name.replace("IOD", "").trim().toLowerCase()}-IOD {seasonName(s.season)} seasons since 1982, Ethiopia&apos;s rainfall
              averaged <b>{signed(c.ethiopia.anom_pct, 0)}%</b> of normal: {c.ethiopia.below} below normal, {c.ethiopia.near} near, {c.ethiopia.above} above.{" "}
            </>
          ) : comp.error ? (
            <span className="hint">Past-season rainfall unavailable. </span>
          ) : (
            <span className="hint">Loading past-season rainfall… </span>
          ))}
        {skill?.ethiopia &&
          (useful ? (
            <>The IOD has helped forecast the {seasonName(s.season)} before (beat climatology over {skill.area_positive_pct}% of the rainy area). </>
          ) : (
            <>On its own, the IOD has not helped forecast the {seasonName(s.season)} across Ethiopia (it beat climatology over only {skill.area_positive_pct}% of the rainy area). </>
          ))}
        <Link to={`?driver=iod&season=${s.season}`} onClick={scrollToRain}>See the map →</Link>
      </div>
    </div>
  );
}

type JointRow = { enso: string; iod: string; n: number; years: number[]; anom_pct?: number; below?: number; near?: number; above?: number };
type Joint = { season: RainSeason; season_label: string; rows: JointRow[]; method: string; source: string };

const ENSO_ROWS = ["El Niño", "Neutral", "La Niña", "any"] as const;
const IOD_COLS = ["Positive", "Neutral", "Negative", "any"] as const;
const rowName = (e: string) => (e === "any" ? "Any ENSO" : e === "Neutral" ? "ENSO-neutral" : e);
const colName = (i: string) => (i === "any" ? "Any IOD" : i === "Neutral" ? "Neutral IOD" : `${i} IOD`);

/** The phase NMME favours (≥ 50 %), in the joint table's names. */
function nmmePhases(o: EnsoOutlook, season: RainSeason): { enso: string | null; iod: string | null; year: number } | null {
  const s = o.ethiopia_seasons.find((e) => e.season === season);
  if (!s) return null;
  const e = Object.entries({ "El Niño": s.probs.el_nino, Neutral: s.probs.neutral, "La Niña": s.probs.la_nina }).sort((a, b) => b[1] - a[1])[0];
  const i = s.iod_probs ? Object.entries({ Positive: s.iod_probs.positive, Neutral: s.iod_probs.neutral, Negative: s.iod_probs.negative }).sort((a, b) => b[1] - a[1])[0] : null;
  return { enso: e[1] >= 50 ? e[0] : null, iod: i && i[1] >= 50 ? i[0] : null, year: s.year };
}

function JointTable({ outlook }: { outlook: EnsoOutlook }) {
  const [season, setSeason] = useState<RainSeason>("ond");
  const res = useFetch<Joint>("/api/rainfall/enso-iod", { season });
  const j = res.data && res.data.season === season ? res.data : null;
  const cell = (e: string, i: string) => j?.rows.find((r) => r.enso === e && r.iod === i);
  const now = nmmePhases(outlook, season);
  const name = seasonName(season);
  return (
    <div className="card iod-joint-card">
      <div className="card-head">
        <h3>Both oceans together: past {name} seasons</h3>
        <div className="scope-toggle" role="group" aria-label="Season">
          {(["ond", "kiremt", "belg"] as RainSeason[]).map((k) => (
            <button key={k} className={season === k ? "active" : ""} aria-pressed={season === k} onClick={() => setSeason(k)}>
              {RAIN_SEASONS.find((x) => x.key === k)!.label}
            </button>
          ))}
        </div>
      </div>
      {res.error ? (
        <p className="hint">Not available right now ({res.error}).</p>
      ) : !j ? (
        <p className="hint">Loading past seasons…</p>
      ) : (
        <>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Rainfall by ENSO and IOD phase">
            <table className="iod-joint">
              <caption className="sr-only">
                Ethiopia-average {name} rainfall in past seasons of each ENSO and IOD phase, since 1982
              </caption>
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">ENSO phase</span></th>
                  {IOD_COLS.map((i) => (
                    <th key={i} scope="col" className={i === "any" ? "iod-joint-total" : undefined}>{colName(i)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ENSO_ROWS.map((e) => (
                  <tr key={e} className={e === "any" ? "iod-joint-total" : undefined}>
                    <th scope="row">{rowName(e)}</th>
                    {IOD_COLS.map((i) => {
                      const r = cell(e, i);
                      const isNow = now != null && e === now.enso && i === now.iod;
                      const tone = r?.anom_pct == null ? "" : r.anom_pct >= 10 ? " wet" : r.anom_pct <= -10 ? " dry" : "";
                      return (
                        <td key={i} className={`${i === "any" ? "iod-joint-total" : ""}${tone}${isNow ? " now" : ""}`}
                          title={r && r.n ? `${r.years.join(", ")}` : undefined}>
                          {!r || r.n === 0 ? (
                            <span className="hint">none since 1982</span>
                          ) : (
                            <>
                              <b>{signed(r.anom_pct ?? 0, 0)}%</b>
                              <span className="iod-joint-n">
                                {r.n} season{r.n === 1 ? "" : "s"}: {r.below} below, {r.near} near, {r.above} above
                              </span>
                              {isNow && <span className="iod-joint-now">NMME&apos;s call for {now.year}</span>}
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>
            Ethiopia-average {name} rainfall vs the 1991–2020 normal, with how many of those seasons were below, near or above
            normal. Hover a cell for its years. {j.method}{" "}
            {now && (now.enso || now.iod)
              ? `The outlined cell is the combination NMME favours for ${name} ${now.year}.`
              : now
                ? `NMME favours no single combination for ${name} ${now.year} yet.`
                : `NMME does not reach ${name} yet.`}{" "}
            With so few seasons in some cells, read the pattern, not the exact numbers.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Indian Ocean outlook: NMME's chances of a positive, neutral or negative
 * IOD for the coming Ethiopian seasons and each 3-month season, what such
 * seasons brought before, and the ENSO x IOD table of past seasons.
 */
export function IodOutlook({ data }: { data: EnsoOutlook }) {
  const eth = data.ethiopia_seasons.filter((s): s is OutlookEthiopiaSeason & { iod_probs: IodProbs } => !!s.iod_probs);
  const seasons = data.seasons.filter((s) => s.iod_probs);
  return (
    <>
      <p className="iod-intro">
        The Indian Ocean Dipole (IOD) compares the sea temperature of the western Indian Ocean, off East Africa, with the
        eastern part near Indonesia. In a <b>positive IOD</b> the west is warmer than usual and the short rains of the south and
        southeast usually come heavier; a <b>negative IOD</b> tends to bring a drier Bega. The IOD usually forms in June–August,
        peaks in September–November and fades by January.
      </p>
      {eth.length > 0 && (
        <div className="outlook-seasons">
          {eth.map((s) => (
            <SeasonCard key={`${s.season}${s.year}`} s={s} spring={!!data.iod_spring_run} />
          ))}
        </div>
      )}
      {seasons.length > 0 && (
        <div className="card outlook-prob-card">
          <div className="card-head">
            <h3>Chance of a positive, neutral or negative IOD, season by season</h3>
            <IodLegend />
          </div>
          <div className="prob-table" role="table" aria-label="IOD category probabilities by season">
            {seasons.map((s) => (
              <div key={s.centre} className="prob-row" role="row">
                <div className="prob-label" role="rowheader">
                  {s.label}
                  <span className="hint">{signed(s.dmi ?? 0, 1)} °C</span>
                </div>
                <div role="cell" style={{ minWidth: 0 }}>
                  <IodBar probs={s.iod_probs!} compact />
                </div>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 10 }}>
            {data.iod_method} Values next to each season: the NMME-mean DMI for those three months.{" "}
            <Link to="/dashboard/track-record?of=ocean&season=ond">How NMME&apos;s IOD forecasts and odds have done →</Link>
          </p>
        </div>
      )}
      <JointTable outlook={data} />
    </>
  );
}
