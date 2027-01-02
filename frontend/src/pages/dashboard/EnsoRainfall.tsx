import { useCallback, useMemo, useRef } from "react";
import { useFetch } from "../../hooks/useFetch";
import { useReducedMotion } from "../../hooks/useMediaQuery";
import { SEASON_KIREMT } from "../../hooks/useSeasonParams";
import { intOrNull, oneOf, useUrlPatch, useUrlPoint, useUrlState, yearsOrNull } from "../../hooks/useUrlState";
import { ShareLink } from "../../components/ui/ShareLink";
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
import { StatTile } from "../../components/ui/StatTile";
import { ControlBar } from "../../components/ui/ControlBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { Verdict } from "../../components/ui/Verdict";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { evidence } from "../../i18n/tabs/evidence";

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


/**
 * ENSO & Rainfall tab: observed (CHIRPS) Ethiopian rainfall in past El Niño /
 * La Niña / neutral seasons, by IOD phase too; each location's year-by-year
 * record and odds; and the past years that best match this year's ENSO path.
 */
const ENSO_CHOICES: EnsoChoice[] = ["El Niño", "La Niña", "Neutral", "any"];
const STRENGTH_KEYS: EnsoStrength[] = ["weak", "moderate", "strong"];
const ENSO = oneOf(ENSO_CHOICES, "El Niño");
const STRENGTH = oneOf(STRENGTH_KEYS, "weak");
const IOD = oneOf<IodChoice>(["any", "Positive", "Neutral", "Negative"], "any");
const METRIC = oneOf<Metric>(["pct", "below", "above"], "pct");
const MATCH_YEAR = intOrNull(1950, 2200);

export function EnsoRainfall() {
  // All kept in the address (?season=&enso=&min_strength=&iod=…), so links
  // such as the ENSO Outlook tab's season cards, and shared links, open this view.
  const [season, setSeason] = useUrlState("season", SEASON_KIREMT);
  const [enso, setEnso] = useUrlState("enso", ENSO);
  const [minStrength, setMinStrength] = useUrlState("min_strength", STRENGTH);
  const [iod, setIod] = useUrlState("iod", IOD);
  const [years] = useUrlState("years", yearsOrNull);
  const [matchYear] = useUrlState("match", MATCH_YEAR);
  const [metric, setMetric] = useUrlState("layer", METRIC);
  const [point, setPoint] = useUrlPoint();
  const patch = useUrlPatch();
  // Chosen years instead of a phase: the ENSO analogs of matchYear.
  const explicit = useMemo(() => {
    if (!years) return null;
    const short = RAIN_SEASONS.find((x) => x.key === season)!.short;
    const label = matchYear ? `${short} after the ${years.length} closest matches to ${matchYear}` : `${short} in the chosen years`;
    return { years, label };
  }, [years, matchYear, season]);
  const mapRef = useRef<HTMLDivElement | null>(null);
  const reduce = useReducedMotion();
  const t = useMsgs(evidence);
  const c0 = useMsgs(common);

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

  const clearExplicit = () => patch({ years: null, match: null });
  const pickCell = useCallback((e: EnsoChoice, i: IodChoice) => {
    patch({ years: null, match: null });
    setEnso(e);
    setIod(i);
    setMinStrength("weak");
    mapRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [patch, setEnso, setIod, setMinStrength, reduce]);
  const mapAnalogs = useCallback((s: RainSeason, ys: number[], match: number) => {
    setSeason(s);
    patch({ years: yearsOrNull.format(ys), match: String(match) });
    setMetric("pct");
    mapRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [patch, setSeason, setMetric, reduce]);

  const seasonShort = RAIN_SEASONS.find((x) => x.key === season)!.short;
  const filterText = explicit
    ? explicit.label
    : `${enso === "any" ? "All" : enso} ${seasonShort} seasons${enso === "El Niño" || enso === "La Niña" ? (minStrength === "weak" ? "" : ` (${minStrength} or stronger)`) : ""}${iod === "any" ? "" : ` with a ${iod.toLowerCase()} IOD`}`;
  const legendTitle =
    metric === "pct"
      ? "Rainfall vs the 1991–2020 normal (%); within ±10% left clear"
      : `Share of these years ${metric === "below" ? "below" : "above"} normal (%); the usual chance is 33%, so less is left clear`;

  const e = c?.ethiopia;
  const verdictTone = e ? (e.below > e.above ? "dry" : e.above > e.below ? "wet" : "neutral") : "neutral";
  const placeName = hist.data?.where.label ?? (point ? t.thisLocation : t.ethAverage);
  const summary = `${RAIN_SEASONS.find((x) => x.key === season)!.label} · ${explicit ? explicit.label : enso === "any" ? "Any ENSO" : enso}${!explicit && iod !== "any" ? ` · ${iod} IOD` : ""}`;

  return (
    <div className="tabpanel">
      <PageHeader
        title={t.rainTitle}
        summary={t.rainSummary}
        actions={<ShareLink />}
        howTo={
          <>
            <p>
              What El Niño, La Niña and the Indian Ocean Dipole have meant for Ethiopia&apos;s rains in the past: observed CHIRPS rainfall
              for every Belg, Kiremt and Bega season since 1981, grouped by that season&apos;s ENSO and IOD phase. Use it to see where and
              how often a phase has brought a dry or wet season, then compare with the forecast tabs.
            </p>
            <Callout title="How to read this page.">
              These are observed past seasons, not a forecast. ENSO shifts the odds rather than deciding a season: even in El Niño Kiremts
              some places were wet, and the Ethiopia average hides big regional differences, which is why the map and the per-location
              view matter. Samples are small (roughly 7–16 seasons per phase since 1981), so treat percentages as how often something
              happened. Use them alongside the NMME forecast on the other tabs and the official outlooks.
            </Callout>
          </>
        }
      />

      {comp.error ? null : !c || !e ? (
        <Verdict loading />
      ) : (
        <Verdict
          tone={verdictTone}
          kicker={verdictTone === "dry" ? t.rainDrier : verdictTone === "wet" ? t.rainWetter : t.rainMixed}
          detail={t.rainArea(e.area_mostly_below_pct, e.area_mostly_above_pct)}
        >
          {t.rainVerdict(filterText, Math.round(e.anom_pct), e.below, e.above, c.n)}
        </Verdict>
      )}

      <ControlBar className="sst-controls" summary={summary}>
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle" role="group" aria-label="Season">
            {RAIN_SEASONS.map((s) => (
              <button key={s.key} className={season === s.key ? "active" : ""} aria-pressed={season === s.key} onClick={() => { setSeason(s.key); clearExplicit(); }}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className={`control-field sst-control-narrow${explicit ? " is-disabled" : ""}`}>
          <label htmlFor="rain-enso">ENSO phase</label>
          <select id="rain-enso" className="control-select" value={enso} disabled={!!explicit} onChange={(ev) => setEnso(ev.target.value as EnsoChoice)}>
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
          <select id="rain-iod" className="control-select" value={iod} disabled={!!explicit} onChange={(ev) => setIod(ev.target.value as IodChoice)}>
            <option value="any">Any</option>
            <option value="Positive">Positive</option>
            <option value="Neutral">Neutral</option>
            <option value="Negative">Negative</option>
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle" role="group" aria-label="Map shows">
            {METRICS.map((m) => (
              <button key={m.key} className={metric === m.key ? "active" : ""} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </ControlBar>

      {/* The one selection the map, the year strip and the analog finder all show. */}
      <div className="rain-selection" aria-label={t.showing} role="group">
        <span className="rain-selection-k">{t.showing}</span>
        <span className="rain-selection-item">
          <b>{t.seasons}:</b> {filterText}
          {c && <> ({c.years.join(", ")})</>}
          {explicit && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={clearExplicit}>
              {t.backToFilter}
            </button>
          )}
        </span>
        <span className="rain-selection-item">
          <b>{c0.place}:</b> {placeName}
          {point && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPoint(null)}>
              {t.backToEthiopia}
            </button>
          )}
        </span>
        {comp.loading && c && <span className="hint">{c0.updating}</span>}
      </div>

      <div ref={mapRef} className="rain-map-anchor">
        {comp.error ? (
          <div className="card map-empty-card">
            <p>{comp.error.includes("404") ? "No past seasons match this choice." : `Could not load the rainfall map (${comp.error}).`}</p>
            <p>Try a wider choice: any IOD phase, or all strengths.</p>
          </div>
        ) : !c ? (
          <p className="hint">Loading rainfall…</p>
        ) : (
          <>
            <div className="rain-stats rain-stats-gap">
              <StatTile value={`${signed(c.ethiopia.anom_pct, 0)}%`} label="Ethiopia average vs normal" />
              <StatTile value={`${c.ethiopia.below} of ${c.n}`} label="below normal (Ethiopia average)" />
              <StatTile value={`${c.ethiopia.above} of ${c.n}`} label="above normal (Ethiopia average)" />
              <StatTile
                value={`${c.ethiopia.area_mostly_below_pct}% / ${c.ethiopia.area_mostly_above_pct}%`}
                label="of the rainy area: mostly below / mostly above normal"
              />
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
            <div className="leaflet-map-card map-legend-gap">
              <BinnedLegend scale={scale} title={legendTitle} format={metric === "pct" ? (v) => `${signed(v, 0)}%` : (v) => `${v}%`} />
            </div>
            <p className="hint map-note">
              Click anywhere on the map for that location&apos;s rainfall in every year below. Blank: sea, or the dry season there
              (normal under {c.min_clim_mm} mm). Hover for values.
            </p>
          </>
        )}
      </div>

      <Section id="rain-years" title={`Every year at ${hist.data?.where.label ?? (point ? "this location" : "Ethiopia average")}`}>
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
      </Section>

      <Section id="rain-analogs" title="Past years most like this one" hint="Matched on the recent ENSO path (ONI)">
        <AnalogFinder onMap={mapAnalogs} shown={explicit && matchYear ? { season, years: explicit.years } : null} />
      </Section>

      <p className="hint source-note">
        Sources: rainfall {c?.source ?? "CHIRPS v3.0"} (data through {c?.last_month ?? "—"}); ENSO phase per season from NOAA CPC&apos;s
        ONI (see the Oceanic Drivers tab); IOD phase from the season-mean Dipole Mode Index (ERSSTv5, 1982 on, ±0.4 °C). The Ethiopia
        average is area-weighted over the parts of the country where the season is a rainy one.
      </p>
    </div>
  );
}
