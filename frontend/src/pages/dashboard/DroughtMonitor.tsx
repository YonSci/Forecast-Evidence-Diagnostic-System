import { useMemo, useRef } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { useFetch } from "../../hooks/useFetch";
import { monthOrNull, numberOf, oneOf, useUrlPoint, useUrlState } from "../../hooks/useUrlState";
import type { SpiMap, SpiPoint, SpiScale, SpiSeries } from "../../api/drought";
import { SPI_SCALES, addMonths, windowLabel } from "../../api/drought";
import { monthLabel } from "../../api/outlook";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { DroughtEvents, DroughtHistory, SpiLegend, SpiPointChart } from "../../components/drought/DroughtCharts";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import { SPI_SCALE } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";
import { DataProblemsNote } from "../../components/status/DataProblemsNote";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";

const SCALE_HELP: Record<SpiScale, string> = {
  1: "one month: short dry spells",
  3: "three months: soil moisture and crops",
  4: "four months: a whole Belg (to May) or Kiremt (to September)",
  6: "six months: pasture, rivers and reservoirs",
  12: "twelve months: groundwater and long droughts",
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Range = "all" | "10y";
const SCALE = numberOf<SpiScale>(SPI_SCALES, 3);
const RANGE = oneOf<Range>(["all", "10y"], "all");

/** The latest month <= last that ends a season (e.g. May for Belg). */
function latestEnding(last: string, monthNum: number): string {
  const [y, m] = last.split("-").map(Number);
  const yr = m >= monthNum ? y : y - 1;
  return `${yr}-${String(monthNum).padStart(2, "0")}`;
}

function StatTile({ value, label, tone }: { value: string; label: string; tone?: "dry" | "wet" }) {
  return (
    <div className={`rain-stat${tone ? ` drought-tile-${tone}` : ""}`}>
      <div className="rain-stat-value">{value}</div>
      <div className="rain-stat-label">{label}</div>
    </div>
  );
}

/**
 * Drought monitor: the Standardized Precipitation Index (SPI) over Ethiopia
 * from CHIRPS, at 1- to 12-month timescales, for any month since 1981; how
 * much of the country has been in drought over time (with ENSO periods); the
 * worst droughts on record; and any location's SPI history.
 */
export function DroughtMonitor() {
  // All kept in the address, so a shared link opens this view.
  const [scale, setScale] = useUrlState("scale", SCALE);
  const [month, setMonth] = useUrlState("month", monthOrNull); // null = latest
  const [point, setPoint, pointName] = useUrlPoint();
  const [range, setRange] = useUrlState("range", RANGE);
  const mapRef = useRef<HTMLDivElement | null>(null);

  const map = useFetch<SpiMap>("/api/rainfall/spi", { scale: String(scale), month: month ?? undefined });
  const series = useFetch<SpiSeries>("/api/rainfall/spi/series", { scale: String(scale) });
  const pt = useFetch<SpiPoint>(point ? "/api/rainfall/spi/point" : null, point ? { scale: String(scale), lat: point[0].toFixed(3), lon: point[1].toFixed(3) } : undefined);

  const m = map.data;
  const s = series.data && series.data.scale === scale ? series.data : null;
  const last = s?.last_month ?? m?.last_month ?? null;
  const first = s?.months[0] ?? m?.first_month ?? null;
  const shown = month ?? last ?? "";
  const from = range === "10y" && last ? addMonths(last, -119) : null;

  const overlay: OverlayInfo | null = useMemo(
    () => (m ? { available: true, url: renderRaster(m.values, m.lats, m.lons, m.bounds, SPI_SCALE, 10), bounds: m.bounds, unit: "" } : null),
    [m],
  );
  const grid: GridResponse | null = useMemo(() => (m ? { lats: m.lats, lons: m.lons, values: m.values, unit: "" } : null), [m]);

  const pick = (ym: string, scroll = true) => {
    setMonth(ym === last ? null : ym);
    if (scroll) mapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const step = (n: number) => {
    if (!shown || !first || !last) return;
    const next = addMonths(shown, n);
    if (next < first || next > last) return;
    setMonth(next === last ? null : next);
  };
  const years = useMemo(() => {
    if (!first || !last) return [];
    const out: number[] = [];
    for (let y = Number(last.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) out.push(y);
    return out;
  }, [first, last]);
  const setYM = (y: number, mo: number) => {
    let ym = `${y}-${String(mo).padStart(2, "0")}`;
    if (last && ym > last) ym = last;
    if (first && ym < first) ym = first;
    setMonth(ym === last ? null : ym);
  };

  const e = m?.ethiopia;
  const shortcuts = last
    ? [
        { label: "Latest month", scale: scale, month: null as string | null },
        { label: `Last Belg (SPI-4 to May)`, scale: 4 as SpiScale, month: latestEnding(last, 5) },
        { label: `Last Kiremt (SPI-4 to Sep)`, scale: 4 as SpiScale, month: latestEnding(last, 9) },
        { label: `Last Bega (SPI-3 to Dec)`, scale: 3 as SpiScale, month: latestEnding(last, 12) },
      ]
    : [];

  return (
    <div className="tabpanel">
      <div className="panel-head outlook-head">
        <div>
          <h2>Drought monitor</h2>
          <p className="sub">
            Where Ethiopia is drier or wetter than normal, measured by the Standardized Precipitation Index (SPI) from CHIRPS satellite
            rainfall. An SPI of −1 means about a 1-in-6 dry spell for that place and time of year; −2 about 1-in-40. Pick a timescale
            and any month since 1981, compare it with past droughts, and click the map or find a town for a location&apos;s history.
          </p>
        </div>
        <div className="head-actions">
          <ShareLink />
          <DownloadCsv name="spi" params={{ scale }} label={`Download SPI-${scale} (CSV)`} what={`Ethiopia's monthly SPI-${scale} since 1981`} />
        </div>
      </div>

      <DataProblemsNote tab="Drought monitor" />

      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Timescale</label>
          <div className="scope-toggle" role="group" aria-label="Timescale">
            {SPI_SCALES.map((k) => (
              <button key={k} className={scale === k ? "active" : ""} aria-pressed={scale === k} onClick={() => setScale(k)} title={SCALE_HELP[k]}>
                SPI-{k}
              </button>
            ))}
          </div>
          <span className="hint drought-scale-help">{SCALE_HELP[scale]}</span>
        </div>
        <div className="control-field sst-control-narrow">
          <label htmlFor="spi-year">Month</label>
          <div className="drought-month-picker">
            <button type="button" className="btn btn-sm" onClick={() => step(-1)} disabled={!first || shown <= first} aria-label="Previous month">◀</button>
            <select className="control-select" aria-label="Month of the year" value={shown ? Number(shown.slice(5, 7)) : ""} onChange={(ev) => setYM(Number(shown.slice(0, 4)), Number(ev.target.value))}>
              {MONTH_NAMES.map((n, i) => (
                <option key={n} value={i + 1}>{n}</option>
              ))}
            </select>
            <select id="spi-year" className="control-select" value={shown ? Number(shown.slice(0, 4)) : ""} onChange={(ev) => setYM(Number(ev.target.value), Number(shown.slice(5, 7)))}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => step(1)} disabled={!last || shown >= last} aria-label="Next month">▶</button>
          </div>
        </div>
        <div className="control-field">
          <label>Jump to</label>
          <div className="chip-toggle" role="group" aria-label="Shortcuts">
            {shortcuts.map((c) => {
              const on = c.scale === scale && (c.month ?? last) === shown;
              return (
                <button key={c.label} className={on ? "on" : undefined} aria-pressed={on}
                  onClick={() => { setScale(c.scale); setMonth(c.month === last ? null : c.month); }}>
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <PlaceSearch onPick={(t) => setPoint([t.lat, t.lon], t.name)} />
        </div>
      </div>

      <div ref={mapRef} style={{ scrollMarginTop: 150 }}>
        {map.error ? (
          <div className="card map-empty-card">
            <p>{map.error.includes("404") ? `No SPI-${scale} for ${monthLabel(shown)}: it needs ${scale} months of data.` : `Could not load the drought map (${map.error}).`}</p>
          </div>
        ) : !m ? (
          <p className="hint">Loading the drought map…</p>
        ) : (
          <>
            <div className="rain-summary">
              <div className="rain-summary-text">
                <b>{monthLabel(m.month)}, SPI-{m.scale}</b> (rainfall over {windowLabel(m.month, m.scale)} against {m.base})
                {e ? (
                  <>
                    : <b>{e.d1}%</b> of Ethiopia&apos;s rainy area in drought
                    {m.drought_rank && rankText(m.drought_rank, MONTH_NAMES[Number(m.month.slice(5, 7)) - 1])}
                    .
                  </>
                ) : (
                  ": most of Ethiopia is in its dry season at this timescale, so there is no country summary."
                )}
                {m.enso && m.enso !== "Neutral" && <> ENSO at the time: <b>{m.enso}</b>.</>}
                {map.loading && <span className="hint"> Updating…</span>}
              </div>
              {e && (
                <div className="rain-stats">
                  <StatTile tone="dry" value={`${e.d1}%`} label="in drought (SPI ≤ −1)" />
                  <StatTile tone="dry" value={`${e.d15}% / ${e.d2}%`} label="severe or worse (≤ −1.5) / extreme (≤ −2)" />
                  <StatTile tone="wet" value={`${e.w1}%`} label="unusually wet (SPI ≥ +1)" />
                  <StatTile value={signed(e.mean, 2)} label={`average SPI; assessed over ${Math.round(e.assessed)}% of Ethiopia`} />
                </div>
              )}
            </div>
            <AnomalyLeafletMap
              showRegions
              overlay={overlay}
              grid={grid}
              height={520}
              hideLegend
              signedValues
              onMapClick={(lat, lon) => setPoint([lat, lon])}
              marker={point}
              emptyReason="No map for this month."
            />
            <div className="leaflet-map-card" style={{ marginTop: 10 }}>
              <SpiLegend />
            </div>
            <p className="hint" style={{ marginTop: 6 }}>
              Hover for the SPI; click a location for its history below. Blank: sea, or the dry season there (under {m.min_mm_per_month} mm a
              month normally falls over the window).
            </p>
          </>
        )}
      </div>

      <div className="card-head" style={{ marginTop: 26 }}>
        <h3>How much of Ethiopia was in drought, month by month</h3>
        <div className="scope-toggle" role="group" aria-label="Period shown">
          <button className={range === "all" ? "active" : ""} aria-pressed={range === "all"} onClick={() => setRange("all")}>Since 1981</button>
          <button className={range === "10y" ? "active" : ""} aria-pressed={range === "10y"} onClick={() => setRange("10y")}>Last 10 years</button>
        </div>
      </div>
      {series.error ? (
        <p className="hint">Not available ({series.error}).</p>
      ) : !s ? (
        <p className="hint">Loading…</p>
      ) : (
        <div className="card drought-card">
          <DroughtHistory series={s} from={from} selected={shown} onPick={(ym) => pick(ym, false)} />
          <p className="hint">
            Share of the part of Ethiopia in its rainy season at SPI-{scale} with SPI ≤ −1 (up) or ≥ +1 (down). In a typical month
            about 16% is at each. Gaps: most of the country in its dry season. The band along the top marks NOAA El Niño and La Niña
            episodes. Click a month to map it.
          </p>
        </div>
      )}

      <div className="card-head" style={{ marginTop: 26 }}>
        <h3>Worst droughts on record (SPI-{scale})</h3>
        <span className="hint">The months with the most area in drought, one per 12 months</span>
      </div>
      {s && <DroughtEvents events={s.events} scale={scale} widespread={s.widespread_pct} onPick={(ym) => pick(ym)} />}

      <div className="card-head" style={{ marginTop: 26 }}>
        <h3>
          {point && pt.data ? `SPI-${scale} at ${pointName ?? `${pt.data.lat.toFixed(2)}°N, ${pt.data.lon.toFixed(2)}°E`}` : "A location's history"}
        </h3>
        {point && (
          <button type="button" className="btn btn-sm" onClick={() => setPoint(null)}>
            Clear
          </button>
        )}
      </div>
      {!point ? (
        <p className="hint">Click the map, or find a town above, to see the SPI at that location for every month since 1981.</p>
      ) : pt.error ? (
        <p className="hint">{pt.error.includes("404") ? "No SPI there: sea, outside the map, or too dry all year at this timescale." : pt.error}</p>
      ) : !pt.data ? (
        <p className="hint">Loading…</p>
      ) : (
        <div className="card drought-card">
          <SpiPointChart point={pt.data} from={from} selected={shown} />
          {pt.data.mean_monthly_mm.some((v) => v != null) && (
            <p className="hint">
              Normal rainfall here (mm per month, Jan–Dec):{" "}
              {pt.data.mean_monthly_mm.map((v) => (v == null ? "–" : v)).join(" · ")}
              {!pt.data.in_ethiopia && ". This point is outside Ethiopia."}
            </p>
          )}
        </div>
      )}

      <Callout title="Reading the SPI.">
        The SPI compares rainfall with what is normal for that place and time of year, so a dry spell in a dry region counts as much as
        one in a wet region. It measures rainfall only, not temperature, soil or crop conditions, and CHIRPS can miss very local rain.
        Use it with field reports, the Ethiopian Meteorology Institute&apos;s bulletins and FEWS NET.
      </Callout>
      <p className="hint">
        Source: {m?.source ?? "CHIRPS v2.0"}. SPI by a gamma fit at each 0.25° cell for each calendar month (McKee et al. 1993; WMO
        2012), zero totals following Stagge et al. (2015).
        {m?.live_from && ` Months from ${monthLabel(m.live_from)} were added automatically from the IRI Data Library.`} CHIRPS for a
        month usually appears in the third week of the next month.
      </p>
    </div>
  );
}

/** ", the 3rd-largest for October in 46 years" near the top or bottom; nothing in between. */
function rankText(r: { rank: number; of: number }, monthName: string): string {
  if (r.rank === 1) return `, the largest for ${monthName} in ${r.of} years`;
  if (r.rank <= 10) return `, the ${ordinal(r.rank)}-largest for ${monthName} in ${r.of} years`;
  if (r.rank > r.of - 10) return `, less than in most years for ${monthName} (${ordinal(r.rank)} of ${r.of})`;
  return "";
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
