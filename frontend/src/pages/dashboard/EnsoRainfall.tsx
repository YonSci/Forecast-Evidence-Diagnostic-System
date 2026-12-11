import { useCallback, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { EnsoPhase, EnsoStrength } from "../../api/drivers";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { IodPhase, RainComposite, RainHistory, RainSeason } from "../../api/rainfall";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { BinnedLegend } from "../../components/maps/BinnedLegend";
import { RainHistoryStrip } from "../../components/rainfall/RainHistoryStrip";
import { AnalogFinder } from "../../components/rainfall/AnalogFinder";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import { PROB_ABOVE_SCALE, PROB_BELOW_SCALE, RAIN_PCT_SCALE } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";

type Metric = "pct" | "below" | "above";
type EnsoChoice = EnsoPhase | "any";
type IodChoice = IodPhase | "any";

const METRICS: { key: Metric; label: string }[] = [
  { key: "pct", label: "% of normal" },
  { key: "below", label: "Chance below normal" },
  { key: "above", label: "Chance above normal" },
];
const STRENGTHS: { label: string; min: EnsoStrength }[] = [
  { label: "All", min: "weak" },
  { label: "Moderate+", min: "moderate" },
  { label: "Strong+", min: "strong" },
];

function StatTile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rain-stat">
      <div className="rain-stat-value">{value}</div>
      <div className="rain-stat-label">{label}</div>
    </div>
  );
}

/**
 * ENSO & Rainfall tab: observed (CHIRPS) Ethiopian rainfall in past El Niño /
 * La Niña / neutral seasons, by IOD phase too; each location's year-by-year
 * record and odds; and the past years that best match this year's ENSO path.
 */
const SEASON_KEYS: RainSeason[] = RAIN_SEASONS.map((s) => s.key);
const ENSO_CHOICES: EnsoChoice[] = ["El Niño", "La Niña", "Neutral", "any"];
const STRENGTH_KEYS: EnsoStrength[] = ["weak", "moderate", "strong"];

export function EnsoRainfall() {
  // Optional starting choice from the URL (?season=&enso=&min_strength=),
  // e.g. from the ENSO Outlook tab's season cards.
  const [search] = useSearchParams();
  const pick = <T extends string>(key: string, allowed: T[], fallback: T): T => {
    const v = search.get(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  };
  const [season, setSeason] = useState<RainSeason>(() => pick("season", SEASON_KEYS, "kiremt"));
  const [enso, setEnso] = useState<EnsoChoice>(() => pick("enso", ENSO_CHOICES, "El Niño"));
  const [minStrength, setMinStrength] = useState<EnsoStrength>(() => pick("min_strength", STRENGTH_KEYS, "weak"));
  const [iod, setIod] = useState<IodChoice>("any");
  const [explicit, setExplicit] = useState<{ years: number[]; label: string } | null>(null);
  const [metric, setMetric] = useState<Metric>("pct");
  const [point, setPoint] = useState<[number, number] | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);

  const params = explicit
    ? { season, years: explicit.years.join(",") }
    : { season, enso, min_strength: enso === "El Niño" || enso === "La Niña" ? minStrength : "weak", iod };
  const comp = useFetch<RainComposite>("/api/rainfall/enso-composite", params);
  const hist = useFetch<RainHistory>("/api/rainfall/history", point ? { season, lat: point[0].toFixed(3), lon: point[1].toFixed(3) } : { season });

  const c = comp.data;
  const values = c ? (metric === "pct" ? c.anom_pct : metric === "below" ? c.p_below : c.p_above) : null;
  const scale = metric === "pct" ? RAIN_PCT_SCALE : metric === "below" ? PROB_BELOW_SCALE : PROB_ABOVE_SCALE;
  const overlay: OverlayInfo | null = useMemo(
    () => (c && values ? { available: true, url: renderRaster(values, c.lats, c.lons, c.bounds, scale, 10), bounds: c.bounds, unit: "%" } : null),
    [c, values, scale],
  );
  const grid: GridResponse | null = useMemo(() => (c && values ? { lats: c.lats, lons: c.lons, values, unit: "%" } : null), [c, values]);

  const clearExplicit = () => setExplicit(null);
  const pickCell = useCallback((e: EnsoChoice, i: IodChoice) => {
    setExplicit(null);
    setEnso(e);
    setIod(i);
    setMinStrength("weak");
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const mapAnalogs = useCallback((s: RainSeason, years: number[], label: string) => {
    setSeason(s);
    setExplicit({ years, label });
    setMetric("pct");
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const seasonShort = RAIN_SEASONS.find((x) => x.key === season)!.short;
  const filterText = explicit
    ? explicit.label
    : `${enso === "any" ? "All" : enso} ${seasonShort} seasons${enso === "El Niño" || enso === "La Niña" ? (minStrength === "weak" ? "" : ` (${minStrength} or stronger)`) : ""}${iod === "any" ? "" : ` with a ${iod.toLowerCase()} IOD`}`;
  const legendTitle =
    metric === "pct"
      ? "Rainfall vs the 1991–2020 normal (%); within ±10% left clear"
      : `Share of these years ${metric === "below" ? "below" : "above"} normal (%); the usual chance is 33%, so less is left clear`;

  return (
    <div className="tabpanel">
      <div className="panel-head">
        <h2>ENSO &amp; rainfall (observed)</h2>
        <p className="sub">
          What El Niño, La Niña and the Indian Ocean Dipole have meant for Ethiopia&apos;s rains in the past: observed CHIRPS rainfall
          for every Belg, Kiremt and Bega season since 1981, grouped by that season&apos;s ENSO and IOD phase. Use it to see where and
          how often a phase has brought a dry or wet season, then compare with the forecast tabs.
        </p>
      </div>

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle">
            {RAIN_SEASONS.map((s) => (
              <button key={s.key} className={season === s.key ? "active" : ""} aria-pressed={season === s.key} onClick={() => { setSeason(s.key); setExplicit(null); }}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className={`control-field sst-control-narrow${explicit ? " is-disabled" : ""}`}>
          <label htmlFor="rain-enso">ENSO phase</label>
          <select id="rain-enso" className="control-select" value={enso} disabled={!!explicit} onChange={(e) => setEnso(e.target.value as EnsoChoice)}>
            <option value="El Niño">El Niño</option>
            <option value="La Niña">La Niña</option>
            <option value="Neutral">Neutral</option>
            <option value="any">Any</option>
          </select>
        </div>
        <div className={`control-field sst-control-narrow${explicit || !(enso === "El Niño" || enso === "La Niña") ? " is-disabled" : ""}`}>
          <label>Strength</label>
          <div className="chip-toggle" role="group" aria-label="Minimum strength">
            {STRENGTHS.map((s) => (
              <button key={s.label} className={minStrength === s.min ? "on" : undefined} aria-pressed={minStrength === s.min}
                disabled={!!explicit || !(enso === "El Niño" || enso === "La Niña")} onClick={() => setMinStrength(s.min)}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className={`control-field sst-control-narrow${explicit ? " is-disabled" : ""}`}>
          <label htmlFor="rain-iod">IOD phase</label>
          <select id="rain-iod" className="control-select" value={iod} disabled={!!explicit} onChange={(e) => setIod(e.target.value as IodChoice)}>
            <option value="any">Any</option>
            <option value="Positive">Positive</option>
            <option value="Neutral">Neutral</option>
            <option value="Negative">Negative</option>
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle">
            {METRICS.map((m) => (
              <button key={m.key} className={metric === m.key ? "active" : ""} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div ref={mapRef} style={{ scrollMarginTop: 150 }}>
        {explicit && (
          <div className="rain-explicit">
            Showing: <b>{explicit.label}</b> ({explicit.years.join(", ")}).{" "}
            <button type="button" className="btn btn-sm" onClick={clearExplicit}>
              Back to the ENSO / IOD filter
            </button>
          </div>
        )}
        {comp.error ? (
          <div className="card map-empty-card">
            <p>{comp.error.includes("404") ? "No past seasons match this choice." : `Could not load the rainfall map (${comp.error}).`}</p>
            <p>Try a wider choice: any IOD phase, or all strengths.</p>
          </div>
        ) : !c ? (
          <p className="hint">Loading rainfall…</p>
        ) : (
          <>
            <div className="rain-summary">
              <div className="rain-summary-text">
                <b>{filterText}</b>: {c.n} year{c.n === 1 ? "" : "s"} with CHIRPS data ({c.years.join(", ")}).
                {comp.loading && <span className="hint"> Updating…</span>}
              </div>
              <div className="rain-stats">
                <StatTile value={`${signed(c.ethiopia.anom_pct, 0)}%`} label="Ethiopia average vs normal" />
                <StatTile value={`${c.ethiopia.below} of ${c.n}`} label="below normal (Ethiopia average)" />
                <StatTile value={`${c.ethiopia.above} of ${c.n}`} label="above normal (Ethiopia average)" />
                <StatTile
                  value={`${c.ethiopia.area_mostly_below_pct}% / ${c.ethiopia.area_mostly_above_pct}%`}
                  label="of the rainy area: mostly below / mostly above normal"
                />
              </div>
            </div>
            <AnomalyLeafletMap
              showRegions
              overlay={overlay}
              grid={grid}
              height={520}
              hideLegend
              signedValues={metric === "pct"}
              onMapClick={(lat, lon) => setPoint([lat, lon])}
              marker={point}
              emptyReason="No map for this choice."
            />
            <div className="leaflet-map-card" style={{ marginTop: 10 }}>
              <BinnedLegend scale={scale} title={legendTitle} format={metric === "pct" ? (v) => `${signed(v, 0)}%` : (v) => `${v}%`} />
            </div>
            <p className="hint" style={{ marginTop: 6 }}>
              Click anywhere on the map for that location&apos;s rainfall in every year below. Blank: sea, or the dry season there
              (normal under {c.min_clim_mm} mm). Hover for values.
            </p>
          </>
        )}
      </div>

      <div className="card-head" style={{ marginTop: 26 }}>
        <h3>Every year at {hist.data?.where.label ?? (point ? "this location" : "Ethiopia average")}</h3>
        {point && (
          <button type="button" className="btn btn-sm" onClick={() => setPoint(null)}>
            Back to the Ethiopia average
          </button>
        )}
      </div>
      {hist.error ? (
        <p className="hint">
          {hist.error.includes("404") ? "This is the dry season at that location, or it's outside the map. Pick another point." : hist.error}
        </p>
      ) : hist.data ? (
        <RainHistoryStrip
          history={hist.data}
          highlight={c?.years ?? []}
          current={explicit ? null : { enso, iod }}
          onPickCell={pickCell}
        />
      ) : (
        <p className="hint">Loading…</p>
      )}

      <div className="card-head" style={{ marginTop: 30 }}>
        <h3>Past years most like this one</h3>
        <span className="hint">Matched on the recent ENSO path (ONI)</span>
      </div>
      <AnalogFinder onMap={mapAnalogs} />

      <Callout title="How to read this page.">
        These are observed past seasons, not a forecast. ENSO shifts the odds rather than deciding a season: even in El Niño Kiremts
        some places were wet, and the Ethiopia average hides big regional differences, which is why the map and the per-location
        view matter. Samples are small (roughly 7–16 seasons per phase since 1981), so treat percentages as how often something
        happened. Use them alongside the NMME forecast on the other tabs and the official outlooks.
      </Callout>
      <p className="hint">
        Sources: rainfall {c?.source ?? "CHIRPS v2.0"} (data through {c?.last_month ?? "—"}); ENSO phase per season from NOAA CPC&apos;s
        ONI (see the Oceanic Drivers tab); IOD phase from the season-mean Dipole Mode Index (ERSSTv5, 1982 on, ±0.4 °C). The Ethiopia
        average is area-weighted over the parts of the country where the season is a rainy one.
      </p>
    </div>
  );
}
