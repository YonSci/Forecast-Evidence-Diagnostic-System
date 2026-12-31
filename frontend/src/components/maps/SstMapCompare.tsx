import { useEffect, useMemo, useState } from "react";
import { useFetch } from "../../hooks/useFetch";
import { FIRST_MAP_YEAR } from "../../api/drivers";
import type { EnsoEvents, EnsoPhase, EnsoSeasonKey, OceanIndexKey, SstMap, SstMapDomain, SstMapPeriods, SstMapRes } from "../../api/drivers";
import type { OverlayInfo, GridResponse } from "../../api/types";
import { AnomalyLeafletMap } from "./AnomalyLeafletMap";
import type { IndexBox } from "./AnomalyLeafletMap";
import { ANOMALY_SCALE, SST_SCALE, renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { Pill } from "../ui/Pill";
import { BinnedLegend } from "./BinnedLegend";
import { SstAnimation } from "./SstAnimation";
import { signed } from "../../lib/oceanFormat";

type Field = "anom" | "sst";

// Index boxes in the 0-360 frame the grids use (same as the Oceanic Evidence map).
const BOX_RECTS: Record<Exclude<OceanIndexKey, "dmi">, { name: string; rect: [[number, number], [number, number]] }> = {
  nino12: { name: "Niño 1+2", rect: [[-10, 270], [0, 280]] },
  nino3: { name: "Niño 3", rect: [[-5, 210], [5, 270]] },
  nino34: { name: "Niño 3.4", rect: [[-5, 190], [5, 240]] },
  nino4: { name: "Niño 4", rect: [[-5, 160], [5, 210]] },
  iod_west: { name: "IOD West", rect: [[-10, 50], [10, 70]] },
  iod_east: { name: "IOD East", rect: [[-10, 90], [0, 110]] },
};
const TABLE_KEYS: OceanIndexKey[] = ["nino12", "nino3", "nino34", "nino4", "iod_west", "iod_east", "dmi"];
const KEY_NAME: Record<OceanIndexKey, string> = {
  nino12: "Niño 1+2", nino3: "Niño 3", nino34: "Niño 3.4", nino4: "Niño 4", iod_west: "IOD West", iod_east: "IOD East", dmi: "DMI",
};

// Per-domain map height: roughly the domain's own aspect ratio at full width.
const MAP_HEIGHT: Record<SstMapDomain, number> = { pacific: 380, indian: 440, tropics: 280 };
const MAX_COMPARE = 2;
const SCALES: Record<Field, BinScale> = { anom: ANOMALY_SCALE, sst: SST_SCALE };

function fmtDay(iso: string, withYear = false): string {
  return new Date(iso + "T00:00:00Z").toLocaleString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

function periodTitle(m: SstMap): string {
  if (m.res === "month") {
    return new Date(m.start + "T00:00:00Z").toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  }
  return `Week of ${fmtDay(m.label_date, true)}`;
}

function isLeap(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** The selected date's month/day in another year (Feb 29 -> Feb 28). */
function inYear(iso: string, year: number): string {
  const [, mm, dd] = iso.split("-");
  const day = mm === "02" && dd === "29" && !isLeap(year) ? "28" : dd;
  return `${year}-${mm}-${day}`;
}

function YearMap({
  year,
  state,
  field,
  domain,
  scale,
}: {
  year: number;
  state: { data: SstMap | null; loading: boolean; error: string | null };
  field: Field;
  domain: SstMapDomain;
  scale: BinScale;
}) {
  const { data, loading, error } = state;
  const overlay: OverlayInfo | null = useMemo(() => {
    if (!data) return null;
    return { available: true, url: renderRaster(data[field], data.lats, data.lons, data.bounds, scale), bounds: data.bounds, unit: "°C" };
  }, [data, field, scale]);
  const grid: GridResponse | null = useMemo(
    () => (data ? { lats: data.lats, lons: data.lons, values: data[field], unit: "°C" } : null),
    [data, field],
  );
  const boxes: IndexBox[] = useMemo(() => {
    if (!data) return [];
    return (Object.keys(BOX_RECTS) as (keyof typeof BOX_RECTS)[])
      .filter((k) => data.box_means[k])
      .map((k) => {
        const v = data.box_means[k]![field];
        const val = v == null ? "" : field === "anom" ? ` ${signed(v, 1)}°C` : ` ${v.toFixed(1)}°C`;
        return { name: `${BOX_RECTS[k].name}${val}`, rects: [BOX_RECTS[k].rect] };
      });
  }, [data, field]);

  return (
    <div className="sst-year-map">
      <div className="sst-year-head">
        <span className="sst-year-badge">{year}</span>
        {data && (
          <span className="sst-year-period">
            {periodTitle(data)}
            <span className="hint">
              {" "}
              · {fmtDay(data.start)}–{fmtDay(data.end, true)}
            </span>
          </span>
        )}
        {loading && data && (
          <Pill tone="neutral" small>
            Updating…
          </Pill>
        )}
        {data?.partial && (
          <Pill tone="outline" small>
            Partial: {data.days} of {data.expected_days} days
          </Pill>
        )}
      </div>
      {loading && !data ? (
        <div className="card map-empty-card" style={{ height: MAP_HEIGHT[domain] }}>
          <p>Fetching {year} from NOAA OISST…</p>
          <p>A period nobody has viewed yet takes roughly 10–40 seconds; after that it loads instantly.</p>
        </div>
      ) : error ? (
        <div className="card map-empty-card">
          <p>{error.includes("404") ? `No OISST data for this period in ${year}.` : `Could not load ${year} (${error}).`}</p>
          <p>{error.includes("404") ? "OISST v2.1 starts in September 1981 and is current to within about two days." : "NOAA can be slow or briefly unavailable; try again shortly."}</p>
        </div>
      ) : (
        <AnomalyLeafletMap
          overlay={overlay}
          grid={grid}
          indexBoxes={boxes}
          height={MAP_HEIGHT[domain]}
          hideLegend
          signedValues={field === "anom"}
          label={`Sea surface temperature${field === "anom" ? " anomaly" : ""}, ${year}${data ? ` (${fmtDay(data.start)}–${fmtDay(data.end, true)})` : ""}`}
          emptyReason="No map for this period."
        />
      )}
    </div>
  );
}

/** A year handed over from the ENSO year list; `n` makes repeat picks of the same year count. */
export interface YearPick {
  year: number;
  n: number;
}

/**
 * Weekly or monthly OISST maps (anomaly or absolute SST) for a chosen period,
 * stacked for up to three years on the same fixed color scale, with the
 * Niño / IOD box means written on the boxes and tabulated underneath. With
 * `events`, the comparison-year lists are grouped by that year's ENSO phase
 * in `season`; `pick` adds a year to the comparison.
 */
export function SstMapCompare({ events, season = "kiremt", pick }: { events?: EnsoEvents | null; season?: EnsoSeasonKey; pick?: YearPick | null }) {
  const { data: periods, error: periodsError } = useFetch<SstMapPeriods>("/api/drivers/sst-map/periods");
  const [field, setField] = useState<Field>("anom");
  const [res, setRes] = useState<SstMapRes>("week");
  const [domain, setDomain] = useState<SstMapDomain>("pacific");
  const [weekDate, setWeekDate] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [compare, setCompare] = useState<(number | null)[] | null>(null);
  // Off shows only the selected year; the chosen comparison years are kept
  // and come back when it's switched on again.
  const [compareOn, setCompareOn] = useState(true);
  // "animate" plays the last weeks/months up to the chosen period instead.
  const [view, setView] = useState<"still" | "animate">("still");
  const animating = view === "animate";

  const day = weekDate ?? periods?.default_week ?? null;
  const mon = month ?? periods?.latest_month ?? null;
  const selected = res === "week" ? day : mon ? `${mon}-01` : null;
  const primaryYear = selected ? Number(selected.slice(0, 4)) : null;
  const compareYears = compare ?? periods?.compare_years ?? [];
  const years: number[] = primaryYear
    ? [primaryYear, ...(compareOn && !animating ? compareYears.filter((y): y is number => y != null && y !== primaryYear) : [])]
    : [];
  const scale = field === "anom" ? ANOMALY_SCALE : SST_SCALE;

  const params = (y: number | undefined) => (selected && y ? { res, start: inYear(selected, y), domain } : undefined);
  const s0 = useFetch<SstMap>(years[0] ? "/api/drivers/sst-map" : null, params(years[0]));
  const s1 = useFetch<SstMap>(years[1] ? "/api/drivers/sst-map" : null, params(years[1]));
  const s2 = useFetch<SstMap>(years[2] ? "/api/drivers/sst-map" : null, params(years[2]));
  const states = [s0, s1, s2];

  const latestYear = periods ? Number(periods.latest_day.slice(0, 4)) : new Date().getUTCFullYear();
  const yearOptions = useMemo(() => Array.from({ length: latestYear - FIRST_MAP_YEAR + 1 }, (_, i) => latestYear - i), [latestYear]);
  // Comparison years grouped by their ENSO phase in the chosen season.
  const yearGroups = useMemo(() => {
    if (!events) return [{ label: null as string | null, years: yearOptions.map((y) => ({ y, text: String(y) })) }];
    const byYear = new Map(events.years.map((r) => [r.year, r[season]]));
    const groups: { label: string | null; years: { y: number; text: string }[] }[] = [];
    const order: (EnsoPhase | null)[] = ["El Niño", "La Niña", "Neutral", null];
    for (const ph of order) {
      const ys = yearOptions.filter((y) => (byYear.get(y)?.phase ?? null) === ph);
      if (!ys.length) continue;
      groups.push({
        label: ph ? `${ph} ${events.seasons[season].label}` : "Not yet classified",
        years: ys.map((y) => {
          const c = byYear.get(y);
          return { y, text: c?.strength ? `${y} · ${c.strength}` : c?.transition ? `${y} · ${c.transition}` : String(y) };
        }),
      });
    }
    return groups;
  }, [events, season, yearOptions]);

  // A year clicked in the ENSO list goes into the first comparison slot (the
  // previous first moves down) and comparison is switched on.
  useEffect(() => {
    if (!pick) return;
    setCompareOn(true);
    setCompare((prev) => {
      const cur = prev ?? periods?.compare_years ?? [];
      if (cur.includes(pick.year)) return [...cur];
      return [pick.year, cur[0] ?? null].slice(0, MAX_COMPARE);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.n]);

  if (periodsError) {
    return (
      <div className="card map-empty-card">
        <p>The SST maps need NOAA OISST, which the API can&apos;t reach right now.</p>
        <p>{periodsError}</p>
      </div>
    );
  }
  if (!periods || !selected) return <p className="hint">Loading SST map periods…</p>;

  const domainBoxes = TABLE_KEYS.filter((k) => states.some((s) => s.data?.box_means[k]));

  return (
    <div>
      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Field</label>
          <div className="scope-toggle" role="group" aria-label="Field">
            <button className={field === "anom" ? "active" : ""} aria-pressed={field === "anom"} onClick={() => setField("anom")}>Anomaly</button>
            <button className={field === "sst" ? "active" : ""} aria-pressed={field === "sst"} onClick={() => setField("sst")}>Absolute SST</button>
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Period</label>
          <div className="scope-toggle" role="group" aria-label="Period">
            <button className={res === "week" ? "active" : ""} aria-pressed={res === "week"} onClick={() => setRes("week")}>Weekly</button>
            <button className={res === "month" ? "active" : ""} aria-pressed={res === "month"} onClick={() => setRes("month")}>Monthly</button>
          </div>
        </div>
        <div className="control-field">
          <label htmlFor="sst-period">{res === "week" ? "Week containing" : "Month"}</label>
          {res === "week" ? (
            <input
              id="sst-period"
              className="control-select sst-date"
              type="date"
              min={periods.first_day}
              max={periods.latest_day}
              value={day ?? ""}
              onChange={(e) => e.target.value && setWeekDate(e.target.value)}
            />
          ) : (
            <input
              id="sst-period"
              className="control-select sst-date"
              type="month"
              min={periods.first_day.slice(0, 7)}
              max={periods.latest_day.slice(0, 7)}
              value={mon ?? ""}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          )}
        </div>
        <div className="control-field">
          <label htmlFor="sst-domain">Region</label>
          <select id="sst-domain" className="control-select" value={domain} onChange={(e) => setDomain(e.target.value as SstMapDomain)}>
            {periods.domains.map((d) => (
              <option key={d.key} value={d.key}>{d.label}</option>
            ))}
          </select>
        </div>
        <div className="control-field sst-control-narrow">
          <label>View</label>
          <div className="scope-toggle" role="group" aria-label="View">
            <button className={!animating ? "active" : ""} aria-pressed={!animating} onClick={() => setView("still")}>Maps</button>
            <button className={animating ? "active" : ""} aria-pressed={animating} onClick={() => setView("animate")}>▶ Animation</button>
          </div>
        </div>
        <div className={`control-field sst-control-narrow${animating ? " is-disabled" : ""}`}>
          <label id="sst-cmp-label">Compare years</label>
          <button
            type="button"
            role="switch"
            aria-checked={compareOn}
            aria-labelledby="sst-cmp-label"
            disabled={animating}
            className={`switch${compareOn ? " on" : ""}`}
            onClick={() => setCompareOn((v) => !v)}
          >
            <span className="switch-track" aria-hidden="true">
              <span className="switch-thumb" />
            </span>
            {compareOn ? "On" : "Off"}
          </button>
        </div>
        {Array.from({ length: MAX_COMPARE }, (_, i) => (
          <div className={`control-field sst-control-narrow${compareOn && !animating ? "" : " is-disabled"}`} key={i}>
            <label htmlFor={`sst-cmp-${i}`}>Compare with</label>
            <select
              id={`sst-cmp-${i}`}
              className="control-select"
              disabled={!compareOn || animating}
              value={compareYears[i] ?? ""}
              onChange={(e) => {
                const next = [...compareYears];
                while (next.length < MAX_COMPARE) next.push(null);
                next[i] = e.target.value ? Number(e.target.value) : null;
                setCompare(next);
              }}
            >
              <option value="">None</option>
              {yearGroups.map((g) =>
                g.label ? (
                  <optgroup key={g.label} label={g.label}>
                    {g.years.map(({ y, text }) => (
                      <option key={y} value={y}>{text}</option>
                    ))}
                  </optgroup>
                ) : (
                  g.years.map(({ y, text }) => (
                    <option key={y} value={y}>{text}</option>
                  ))
                ),
              )}
            </select>
          </div>
        ))}
      </div>
      <p className="hint" style={{ margin: "8px 0 16px" }}>
        {res === "week"
          ? "Weeks run Sunday–Saturday and are named by their middle Wednesday, as in NOAA CPC's weekly SST updates" + (compareOn ? "; each comparison year shows the week containing the same calendar date." : ".")
          : "Monthly means; the current month, before NOAA publishes its mean, is built from the daily fields so far and marked partial."}{" "}
        {animating
          ? `The animation runs up to the ${res === "week" ? "week" : "month"} chosen above, on one fixed color scale. `
          : compareOn ? "All maps share one fixed color scale. " : ""}Hover for values.
      </p>

      {animating ? (
        <SstAnimation res={res} end={selected} domain={domain} field={field} scales={SCALES} height={MAP_HEIGHT[domain]} />
      ) : (
        <div className="sst-stack">
          {years.map((y, i) => (
            <YearMap key={y} year={y} state={states[i]} field={field} domain={domain} scale={scale} />
          ))}
        </div>
      )}
      <div className="leaflet-map-card" style={{ marginTop: 10 }}>
        <BinnedLegend scale={scale} title={field === "anom" ? "SST anomaly vs 1991–2020 (°C); within ±0.5 °C left clear" : "Sea surface temperature (°C)"} />
      </div>

      {domainBoxes.length > 0 && !animating && (
        <div className="table-scroll" style={{ marginTop: 18 }} tabIndex={0} role="region" aria-label="Box means by year">
          <table className="data-table" style={{ minWidth: 0 }}>
            <thead>
              <tr>
                <th>Box mean ({field === "anom" ? "anomaly" : "SST"}, °C)</th>
                {years.map((y, i) => (
                  <th key={y} style={{ textAlign: "right" }}>
                    {y}
                    {states[i].data ? ` · ${states[i].data!.res === "week" ? "wk of " + fmtDay(states[i].data!.label_date) : periodTitle(states[i].data!)}` : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {domainBoxes.map((k) => (
                <tr key={k}>
                  <td className="diag">{KEY_NAME[k]}</td>
                  {years.map((y, i) => {
                    const v = states[i].data?.box_means[k]?.[field];
                    return (
                      <td key={y} className="num">
                        {v == null ? "—" : field === "anom" ? signed(v) : v.toFixed(2)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint" style={{ marginTop: 8 }}>
        Source: NOAA OISST v2.1 daily and monthly means, read at every other 0.25° grid point; anomalies against OISST&apos;s own
        1991–2020 climatology. Box means are OISST-based, so they can differ by a few tenths from the CPC/ERSSTv5 monthly values in
        the table above.
      </p>
    </div>
  );
}
