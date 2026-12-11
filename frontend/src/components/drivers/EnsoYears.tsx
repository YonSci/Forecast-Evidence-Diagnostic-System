import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { FIRST_MAP_YEAR } from "../../api/drivers";
import type { EnsoEvents, EnsoPhase, EnsoSeasonClass, EnsoSeasonKey, EnsoStrength } from "../../api/drivers";
import { signed } from "../../lib/oceanFormat";

const PHASES: EnsoPhase[] = ["El Niño", "La Niña", "Neutral"];
const STRENGTH_ORDER: EnsoStrength[] = ["weak", "moderate", "strong", "very strong"];
const STRENGTH_ABBR: Record<EnsoStrength, string> = { weak: "W", moderate: "M", strong: "S", "very strong": "VS" };
const STRENGTH_FILTERS: { label: string; min: EnsoStrength }[] = [
  { label: "All", min: "weak" },
  { label: "Moderate+", min: "moderate" },
  { label: "Strong+", min: "strong" },
];
// Same warm/cool poles and neutral midpoint as the page's 12-month grid;
// the shade steps with strength, which is also written on each chip.
const WARM = "#b8292a";
const COOL = "#1757ac";
const SHADE: Record<EnsoStrength, number> = { weak: 0.22, moderate: 0.42, strong: 0.68, "very strong": 0.92 };

function phaseStrengthLabel(c: EnsoSeasonClass | null): string {
  if (!c) return "not yet";
  if (c.phase === "Neutral") return c.transition ? `Neutral (${c.transition})` : "Neutral";
  return `${c.strength ? c.strength[0].toUpperCase() + c.strength.slice(1) + " " : ""}${c.phase}`;
}

function chipStyle(c: EnsoSeasonClass): CSSProperties {
  if (c.phase === "Neutral" || !c.strength) return { background: "var(--neutral-soft)", color: "var(--ink)" };
  const t = SHADE[c.strength];
  return {
    background: `color-mix(in oklab, ${c.phase === "El Niño" ? WARM : COOL} ${Math.round(t * 100)}%, var(--neutral-soft))`,
    color: t > 0.55 ? "#ffffff" : "var(--ink)",
  };
}

function chipTitle(year: number, c: EnsoSeasonClass, seasonName: string, mappable: boolean): string {
  const ep = c.episode && c.phase !== "Neutral" ? ` · ${c.episode} episode` : c.episode ? ` (${c.episode} episode)` : "";
  const action = mappable ? "Click to add to the SST map comparison." : `Before ${FIRST_MAP_YEAR}: no OISST map.`;
  return `${year} ${seasonName}: ${phaseStrengthLabel(c)}, Niño 3.4 ${signed(c.value)} °C${ep}. ${action}`;
}

/**
 * Historical El Niño / La Niña / neutral years, classified separately for
 * Kiremt (JJAS) and Belg (FMAM) from NOAA's ONI, with a table view and the
 * NOAA episode list. Clicking a mappable year hands it to the SST maps.
 */
export function EnsoYears({
  data,
  season,
  onSeason,
  onPickYear,
}: {
  data: EnsoEvents;
  season: EnsoSeasonKey;
  onSeason: (s: EnsoSeasonKey) => void;
  onPickYear: (year: number) => void;
}) {
  const [minStrength, setMinStrength] = useState<EnsoStrength>("weak");
  const meta = data.seasons[season];
  const seasonName = `${meta.label} (${meta.months_label})`;

  const columns = useMemo(() => {
    const rank = STRENGTH_ORDER.indexOf(minStrength);
    const out: Record<EnsoPhase, { year: number; c: EnsoSeasonClass }[]> = { "El Niño": [], "La Niña": [], Neutral: [] };
    for (const row of [...data.years].reverse()) {
      const c = row[season];
      if (!c) continue;
      if (c.phase !== "Neutral" && c.strength && STRENGTH_ORDER.indexOf(c.strength) < rank) continue;
      out[c.phase].push({ year: row.year, c });
    }
    return out;
  }, [data, season, minStrength]);

  const first = data.years[0]?.year;
  const last = [...data.years].reverse().find((r) => r[season])?.year;

  return (
    <div>
      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle">
            {(Object.keys(data.seasons) as EnsoSeasonKey[]).map((k) => (
              <button key={k} className={season === k ? "active" : ""} aria-pressed={season === k} onClick={() => onSeason(k)}>
                {data.seasons[k].label} ({data.seasons[k].months_label})
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Strength</label>
          <div className="chip-toggle" role="group" aria-label="Minimum strength">
            {STRENGTH_FILTERS.map((f) => (
              <button key={f.label} className={minStrength === f.min ? "on" : undefined} aria-pressed={minStrength === f.min} onClick={() => setMinStrength(f.min)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="hint" style={{ margin: "8px 0 14px" }}>
        Each year&apos;s {meta.name} mean of NOAA&apos;s monthly Niño 3.4 (ONI basis), {first}–{last}. El Niño / La Niña when it is
        at or beyond ±{data.threshold} °C during a NOAA episode; the strength filter applies to those two. W weak · M moderate ·
        S strong · VS very strong. Click a year from {FIRST_MAP_YEAR} on to add it to the SST maps above.
      </p>

      <div className="enso-cols">
        {PHASES.map((ph) => (
          <section key={ph} className={`enso-col enso-col-${ph === "El Niño" ? "warm" : ph === "La Niña" ? "cool" : "neutral"}`} aria-label={`${ph} years`}>
            <header>
              <span className="enso-col-name">{ph === "Neutral" ? "Neutral" : ph}</span>
              <span className="enso-col-count">{columns[ph].length} years</span>
            </header>
            <div className="enso-chips">
              {columns[ph].map(({ year, c }) => {
                const mappable = year >= FIRST_MAP_YEAR;
                return (
                  <button
                    key={year}
                    type="button"
                    className={`enso-chip${c.transition ? " enso-chip-transition" : ""}`}
                    style={chipStyle(c)}
                    disabled={!mappable}
                    title={chipTitle(year, c, seasonName, mappable)}
                    onClick={() => onPickYear(year)}
                  >
                    {year}
                    {c.strength && <span className="enso-chip-tag">{STRENGTH_ABBR[c.strength]}</span>}
                  </button>
                );
              })}
              {columns[ph].length === 0 && <span className="hint">None at this strength.</span>}
            </div>
          </section>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Dashed outline = a neutral season in which an El Niño or La Niña episode starts or ends (hover for which). Years before{" "}
        {FIRST_MAP_YEAR} are listed but can&apos;t be mapped, as the satellite SST record starts in late 1981.
      </p>

      <details className="enso-details">
        <summary>Table: every year, both seasons</summary>
        <div className="table-scroll">
          <table className="data-table" style={{ minWidth: 0 }}>
            <thead>
              <tr>
                <th>Year</th>
                <th>Kiremt (JJAS)</th>
                <th style={{ textAlign: "right" }}>Niño 3.4 °C</th>
                <th>Belg (FMAM)</th>
                <th style={{ textAlign: "right" }}>Niño 3.4 °C</th>
                <th>NOAA episode</th>
              </tr>
            </thead>
            <tbody>
              {[...data.years].reverse().map((r) => (
                <tr key={r.year}>
                  <td className="num" style={{ textAlign: "left" }}>{r.year}</td>
                  <td>{phaseStrengthLabel(r.kiremt)}</td>
                  <td className="num">{r.kiremt ? signed(r.kiremt.value) : "—"}</td>
                  <td>{phaseStrengthLabel(r.belg)}</td>
                  <td className="num">{r.belg ? signed(r.belg.value) : "—"}</td>
                  <td>{[...new Set([r.belg?.episode, r.kiremt?.episode].filter(Boolean))].join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <details className="enso-details">
        <summary>NOAA ONI episodes since {first} ({data.episodes.length})</summary>
        <div className="table-scroll">
          <table className="data-table" style={{ minWidth: 0 }}>
            <thead>
              <tr>
                <th>Episode</th>
                <th>Phase</th>
                <th>From – to (ONI seasons)</th>
                <th style={{ textAlign: "right" }}>Seasons</th>
                <th style={{ textAlign: "right" }}>Peak ONI °C</th>
                <th>Strength at peak</th>
              </tr>
            </thead>
            <tbody>
              {[...data.episodes].reverse().map((e) => (
                <tr key={e.phase + e.start}>
                  <td>{e.name}</td>
                  <td>{e.phase}</td>
                  <td>
                    {e.start_season} – {e.ongoing ? "ongoing" : e.end_season}
                  </td>
                  <td className="num">{e.seasons}</td>
                  <td className="num">
                    {signed(e.peak, 1)} <span className="hint">({e.peak_season})</span>
                  </td>
                  <td>{e.strength}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <p className="hint" style={{ marginTop: 10 }}>
        Source: {data.source}. {data.method} This classifies the ocean only: ENSO&apos;s link to Belg rainfall is weaker and more
        regionally mixed than its link to Kiremt. Latest ONI {data.latest_oni.season}: {signed(data.latest_oni.value, 1)} °C.
      </p>
    </div>
  );
}
