import { useEffect, useMemo, useState } from "react";
import type { ExposureMapData, ExposureRow } from "../../api/decision";
import { useFetch } from "../../hooks/useFetch";
import { areaText, peopleText } from "../../lib/exposure";
import { loadRegions } from "../../lib/regionsGeo";
import { BinnedLegend } from "../maps/BinnedLegend";
import { FreshnessNote } from "./FreshnessNote";

type Key = ExposureRow["key"];
type Measure = "people" | "cropland";
type Ring = [number, number][];

const SHORT: Record<Key, string> = {
  dry_now: "Dry now",
  season_dry: "Rain in driest third",
  spi3: "SPI-3 at or below −1",
  spi12: "SPI-12 at or below −1",
  onset_late: "Rains started late",
  dry_spell: "Had a dry spell",
  season_wet: "Rain in wettest third",
};

// Bin edges per 0.25° cell (about 770 km²), chosen so the cells spread
// fairly evenly over the five bins.
const EDGES: Record<Measure, number[]> = {
  people: [5000, 25000, 100000, 250000],
  cropland: [5, 50, 200, 400],
};
const ramp = (kind: "dry" | "wet") => [1, 2, 3, 4, 5].map((i) => `var(--expo-${kind}-${i})`);

const OPTS = { refreshWhile: (r: ExposureMapData) => r.freshness?.updating, retryUnavailable: true };

function rings(g: GeoJSON.Geometry): Ring[] {
  if (g.type === "Polygon") return g.coordinates as Ring[];
  if (g.type === "MultiPolygon") return (g.coordinates as Ring[][]).flat();
  return [];
}

function bin(v: number, edges: number[]): number {
  let i = 0;
  while (i < edges.length && v >= edges[i]) i++;
  return i;
}

const short = (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v));

/** When each condition was last observed, for the caption. */
function asOf(key: Key, d: ExposureMapData): string {
  const rain = d.as_of.rain_to ? `rain to ${d.as_of.rain_to}` : null;
  const spi = d.as_of.spi_month ? `SPI to ${d.as_of.spi_month}` : null;
  const parts = key === "dry_now" ? [rain, spi] : key === "spi3" || key === "spi12" ? [spi] : [rain];
  return parts.filter(Boolean).join(", ");
}

/**
 * People or cropland in each 0.25° cell, coloured by amount where the chosen
 * rainfall condition holds and grey where it does not: the cells behind the
 * record's exposure counts. Click a cell (Ethiopia view) to open its region.
 */
export function ExposureMap({ pcode, onPick, height = 500 }: { pcode: string; onPick?: (pcode: string) => void; height?: number }) {
  const res = useFetch<ExposureMapData>("/api/decision/exposure-map", { region: pcode }, OPTS);
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [key, setKey] = useState<Key>("dry_now");
  const [measure, setMeasure] = useState<Measure>("people");
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    loadRegions().then((g) => live && setGeo(g)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const d = res.data && res.data.pcode === pcode ? res.data : null;

  const view = useMemo(() => {
    if (!geo || !d) return null;
    const feats = geo.features.filter((f) => f.geometry);
    const focus = pcode === "ET" ? feats : feats.filter((f) => String(f.properties?.pcode) === pcode);
    let [w, s, e, n] = [180, 90, -180, -90];
    for (const f of focus.length ? focus : feats) for (const r of rings(f.geometry)) for (const [x, y] of r) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    }
    const g = d.grid;
    if (pcode !== "ET") {  // a region's border cells reach past its outline: frame them too
      for (const c of d.cells) {
        const lat = g.lat0 + c[0] * g.dlat, lon = g.lon0 + c[1] * g.dlon;
        w = Math.min(w, lon - g.dlon / 2); e = Math.max(e, lon + g.dlon / 2);
        s = Math.min(s, lat - g.dlat / 2); n = Math.max(n, lat + g.dlat / 2);
      }
    }
    const pad = Math.max(e - w, n - s) * 0.04;
    [w, s, e, n] = [w - pad, s - pad, e + pad, n + pad];
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const X = (x: number) => (x - w) * k;
    const Y = (y: number) => n - y;
    const path = (f: GeoJSON.Feature) =>
      rings(f.geometry).map((r) => "M" + r.map(([x, y]) => `${X(x).toFixed(3)},${Y(y).toFixed(3)}`).join("L") + "Z").join("");
    return {
      width: (e - w) * k,
      height: n - s,
      outlines: feats.map((f) => ({ key: String(f.properties?.pcode), d: path(f) })),
      cells: d.cells.map((c) => {
        const lat = g.lat0 + c[0] * g.dlat;
        const lon = g.lon0 + c[1] * g.dlon;
        return { x: X(lon - g.dlon / 2), y: Y(lat + g.dlat / 2), w: g.dlon * k, h: g.dlat, lat, lon };
      }),
    };
  }, [geo, d, pcode]);

  if (res.error) return <p className="hint">Could not load the exposure map ({res.error}).</p>;
  if (!d || !view) return <div className="exposure-map" style={{ height }} aria-busy="true" />;

  const keys = d.keys;
  const active = keys.includes(key) ? key : keys[0];
  const bit = 1 << keys.indexOf(active);
  const row = d.conditions.find((c) => c.key === active);
  const kind = row?.kind ?? "dry";
  const colors = ramp(kind);
  const edges = EDGES[measure];
  const vi = measure === "people" ? 2 : 3;
  const stroke = view.width / 320;
  const hc = hover !== null ? d.cells[hover] : null;
  const regionName = (c: ExposureMapData["cells"][number]) => d.regions[c[5]]?.name ?? "";

  return (
    <div className="exposure-map-wrap">
      <FreshnessNote freshness={d.freshness} />
      <div className="exposure-map-controls">
        <div className="exposure-map-seg" role="group" aria-label="Rainfall condition">
          {keys.map((k) => (
            <button key={k} type="button" className={`btn btn-sm ${k === active ? "btn-primary" : "btn-ghost"}`}
              aria-pressed={k === active} onClick={() => { setKey(k); setHover(null); }}>{SHORT[k]}</button>
          ))}
        </div>
        <div className="exposure-map-seg" role="group" aria-label="Measure">
          {(["people", "cropland"] as Measure[]).map((m) => (
            <button key={m} type="button" className={`btn btn-sm ${m === measure ? "btn-primary" : "btn-ghost"}`}
              aria-pressed={m === measure} onClick={() => { setMeasure(m); setHover(null); }}>{m === "people" ? "People" : "Cropland"}</button>
          ))}
        </div>
      </div>
      {row && (
        <p className="exposure-map-sum">
          <b>{measure === "people" ? `${peopleText(row.people)} people` : `${areaText(row.cropland_km2)} of cropland`}</b>{" "}
          ({measure === "people" ? row.people_pct : row.cropland_pct}% of {d.name}) in the coloured cells: {row.label.charAt(0).toLowerCase() + row.label.slice(1)}.{" "}
          <span className="hint">Data: {asOf(active, d)}.</span>
        </p>
      )}
      <svg className="exposure-map" viewBox={`0 0 ${view.width} ${view.height}`} style={{ height }} role="img"
        aria-label={`${measure === "people" ? "People" : "Cropland"} per 0.25° cell in ${d.name}, coloured where ${row?.label.toLowerCase() ?? "the condition holds"}`}
        preserveAspectRatio="xMidYMid meet"
        onMouseLeave={() => setHover(null)}
        onMouseOver={(e) => {
          const i = (e.target as Element).getAttribute("data-i");
          setHover(i === null ? null : Number(i));
        }}
        onClick={(e) => {
          const i = (e.target as Element).getAttribute("data-i");
          if (i !== null && onPick && pcode === "ET") onPick(d.regions[d.cells[Number(i)][5]].pcode);
        }}
      >
        {view.cells.map((c, i) => {
          const cell = d.cells[i];
          const v = cell[vi];
          if (v <= 0) return null;
          const on = (cell[4] & bit) !== 0;
          return (
            <rect key={i} data-i={i} x={c.x} y={c.y} width={c.w} height={c.h}
              fill={on ? colors[bin(v, edges)] : "var(--expo-off)"}
              style={{ cursor: onPick && pcode === "ET" ? "pointer" : undefined }} />
          );
        })}
        {view.outlines.map((r) => (
          <path key={r.key} d={r.d} fill="none" pointerEvents="none" strokeLinejoin="round"
            stroke={r.key === pcode ? "var(--ink)" : "var(--expo-line)"} strokeWidth={stroke * (r.key === pcode ? 2.4 : 1)} />
        ))}
        {hc && view.cells[hover!] && (
          <rect x={view.cells[hover!].x} y={view.cells[hover!].y} width={view.cells[hover!].w} height={view.cells[hover!].h}
            fill="none" stroke="var(--ink)" strokeWidth={stroke * 1.6} pointerEvents="none" />
        )}
      </svg>
      <div className="decision-map-tip" aria-live="polite">
        {hc ? (
          <>
            <b>{view.cells[hover!].lat.toFixed(2)}°N {view.cells[hover!].lon.toFixed(2)}°E</b>, {regionName(hc)}:{" "}
            {peopleText(hc[2])} people, {areaText(hc[3])} cropland.{" "}
            {keys.filter((_, n) => hc[4] & (1 << n)).map((k) => SHORT[k]).join("; ") || "None of the conditions holds here."}
          </>
        ) : pcode === "ET" && onPick ? "Hover a cell for its numbers; click it to open its region." : "Hover a cell for its numbers."}
      </div>
      <div className="exposure-map-legend">
        <BinnedLegend
          scale={{ edges, colors, signed: false }}
          title={measure === "people" ? "People per cell (0.25°, about 770 km²), where the condition holds" : "Cropland per cell, km², where the condition holds"}
          format={short}
        />
        <span className="exposure-map-key"><span className="swatch-dot" style={{ background: "var(--expo-off)" }} /> Condition does not hold</span>
        <span className="exposure-map-key"><span className="swatch-dot exposure-map-blank" /> Blank: no {measure === "people" ? "people" : "cropland"}</span>
      </div>
      <p className="hint">
        Cells are coloured where the cell's own value meets the condition; everyone living in it is counted. These are people
        living where the condition holds, not people affected. Population: WorldPop {d.population_year} projection; cropland:
        ESA WorldCover 2021. {pcode !== "ET" && "Cells on the region's border hold only the region's share."}
      </p>
    </div>
  );
}
