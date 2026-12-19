import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import { loadRegions } from "../../lib/regionsGeo";
import { MapContainer, TileLayer, ImageOverlay, GeoJSON, Rectangle, Tooltip, LayersControl, Pane, useMap, useMapEvents, CircleMarker } from "react-leaflet";
import L from "leaflet";
import type { LatLngBoundsExpression, LeafletMouseEvent } from "leaflet";
import type { OverlayInfo, GridResponse } from "../../api/types";
import { assetUrl } from "../../api/client";
import { fmt } from "../../lib/format";

// A named reference box that may need more than one rectangle (e.g. Nino4
// straddles the antimeridian at 180deg, which Leaflet can't express as a
// single lon-wrapping rectangle).
export interface IndexBox {
  name: string;
  rects: LatLngBoundsExpression[];
}

const INDEX_BOX_STYLE: L.PathOptions = { color: "#1f2430", weight: 1.5, fill: false, dashArray: "4 3" };

function IndexBoxesOverlay({ boxes }: { boxes: IndexBox[] }) {
  if (boxes.length === 0) return null;
  return (
    <LayersControl.Overlay name="Index boxes" checked>
      {/* Above the country-borders pane (450) so box outlines/labels never
          get hidden behind them. */}
      <Pane name="index-boxes-pane" style={{ zIndex: 460 }}>
        <>
          {boxes.map((box) =>
            box.rects.map((rect, i) => (
              <Rectangle key={`${box.name}-${i}`} bounds={rect} pathOptions={INDEX_BOX_STYLE}>
                <Tooltip permanent direction="center" className="index-box-label" opacity={0.9}>
                  {box.name}
                </Tooltip>
              </Rectangle>
            )),
          )}
        </>
      </Pane>
    </LayersControl.Overlay>
  );
}

// Static reference layer (Natural Earth 50m, simplified) -- fetched once
// and reused across every map instance/page, since it never changes.
let countryBordersPromise: Promise<GeoJSON.FeatureCollection> | null = null;
function loadCountryBorders(): Promise<GeoJSON.FeatureCollection> {
  if (!countryBordersPromise) {
    countryBordersPromise = fetch("/country_borders.geojson").then((r) => r.json());
  }
  return countryBordersPromise;
}

const BORDER_STYLE: L.PathOptions = { color: "#5b6270", weight: 1, opacity: 0.85, fill: false };
// Ethiopia is the primary subject of this dashboard, so its outline reads
// heavier than every other country's -- a plain style object can't
// distinguish features, so this is a per-feature style function instead.
const ETHIOPIA_BORDER_STYLE: L.PathOptions = { color: "#14161c", weight: 1.7, opacity: 0.95, fill: false };
function countryBorderStyle(feature?: GeoJSON.Feature): L.PathOptions {
  return feature?.properties?.name === "Ethiopia" ? ETHIOPIA_BORDER_STYLE : BORDER_STYLE;
}
const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function CountryBordersOverlay() {
  // LayersControl only picks up an overlay it sees on its first render, so
  // <LayersControl.Overlay> and its <GeoJSON> child must be mounted from the
  // start (react-leaflet's GeoJSON also doesn't react to a changed `data`
  // prop after mount) -- start empty and populate the layer imperatively
  // via the ref once the fetch resolves.
  const geoJsonRef = useRef<L.GeoJSON | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadCountryBorders().then((d) => {
      if (cancelled || !geoJsonRef.current) return;
      geoJsonRef.current.clearLayers();
      geoJsonRef.current.addData(d);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <LayersControl.Overlay name="Country borders" checked>
      {/* Own pane (z-index above the default overlayPane's 400) so the
          borders reliably paint above the anomaly ImageOverlay regardless
          of which mounts first -- more robust than relying on JSX order. */}
      <Pane name="country-borders-pane" style={{ zIndex: 450 }}>
        <GeoJSON ref={geoJsonRef} data={EMPTY_FEATURE_COLLECTION} style={countryBorderStyle} interactive={false} />
      </Pane>
    </LayersControl.Overlay>
  );
}

const REGION_STYLE: L.PathOptions = { color: "#3d4350", weight: 0.9, opacity: 0.8, dashArray: "3 3", fill: false };
const CONTESTED_STYLE: L.PathOptions = { color: "#3d4350", weight: 0.9, opacity: 0.8, dashArray: "1 4", fill: false };

function RegionBordersOverlay() {
  const geoJsonRef = useRef<L.GeoJSON | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadRegions().then((d) => {
      if (cancelled || !geoJsonRef.current) return;
      geoJsonRef.current.clearLayers();
      geoJsonRef.current.addData(d);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <LayersControl.Overlay name="Ethiopia's regions" checked>
      <Pane name="region-borders-pane" style={{ zIndex: 445 }}>
        <GeoJSON
          ref={geoJsonRef}
          data={EMPTY_FEATURE_COLLECTION}
          style={(f) => (f?.properties?.contested ? CONTESTED_STYLE : REGION_STYLE)}
          interactive={false}
        />
      </Pane>
    </LayersControl.Overlay>
  );
}

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ESRI_CANVAS_ATTR = "Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community";
const ESRI_ATTR = "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS user community";

const BASEMAPS: { name: string; url: string; attribution: string; checked?: boolean }[] = [
  // CARTO's basemaps now require an API key (every keyless tile comes back as
  // an "API KEY REQUIRED" watermark), so Light/Dark use Esri's keyless
  // gray canvases instead.
  {
    name: "Light",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_CANVAS_ATTR,
    checked: true,
  },
  {
    name: "Dark",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_CANVAS_ATTR,
  },
  { name: "Streets", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attribution: OSM_ATTR },
  {
    name: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
  },
  {
    name: "Terrain",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Physical_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: ESRI_ATTR,
  },
];

function FitBounds({ bounds, cover = false }: { bounds: LatLngBoundsExpression; cover?: boolean }) {
  const map = useMap();
  useEffect(() => {
    // animate:false -- this fires on every region/period/init switch, and an
    // in-flight animated fitBounds getting interrupted by the next one (e.g.
    // overlay data arriving mid-transition) left Leaflet's zoom animation in
    // an inconsistent state, settling on the wrong zoom/center (reproduced:
    // selecting Global then Greater Horn left the map stuck at zoom 0).
    // A synchronous jump has no such race and is appropriate for a
    // programmatic region switch anyway.
    map.fitBounds(bounds, { animate: false });
    if (cover) {
      // fitBounds ("contain") picks the tightest zoom where BOTH dimensions
      // still fit, constrained by whichever axis is closer to the
      // container's aspect ratio -- the other axis is then under-filled,
      // leaving blank map canvas as padding. For a country-sized region
      // (Ethiopia, Greater Horn, Africa) that constrained axis is real
      // content (the region's own north/south extent), so cropping it would
      // crop the region itself -- not used there. "Global" is the one case
      // where the under-filled axis is left/right basemap padding (the
      // constrained axis is latitude near the poles, which is fine to
      // crop), so compute the exact extra zoom needed to fill it too.
      const zoom = map.getZoom();
      const b = bounds instanceof L.LatLngBounds ? bounds : L.latLngBounds(bounds);
      const nePx = map.project(b.getNorthEast(), zoom);
      const swPx = map.project(b.getSouthWest(), zoom);
      const boundsPx = { x: Math.abs(nePx.x - swPx.x), y: Math.abs(nePx.y - swPx.y) };
      const mapPx = map.getSize();
      const scale = Math.max(mapPx.x / boundsPx.x, mapPx.y / boundsPx.y);
      if (scale > 1.001) {
        map.setZoom(zoom + Math.log2(scale), { animate: false });
      }
    }
  }, [map, JSON.stringify(bounds), cover]);
  return null;
}

/** Rounds a lat/lon tick spacing to a "nice" number (1/2/5 * 10^n) close
 * to `range / targetTicks`, the same convention cartopy/matplotlib
 * gridline pickers use, so ticks land on round degree values instead of
 * odd fractions. */
function niceStep(range: number, targetTicks = 6): number {
  const raw = range / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  let step: number;
  if (norm < 1.5) step = 1;
  else if (norm < 3) step = 2;
  else if (norm < 7) step = 5;
  else step = 10;
  return step * mag;
}

function computeTicks(min: number, max: number, targetTicks = 6): number[] {
  const step = niceStep(max - min, targetTicks);
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + 1e-9; v += step) {
    ticks.push(Math.round(v / step) * step);
  }
  return ticks;
}

function formatDegree(v: number, axis: "lat" | "lon"): string {
  const rounded = Math.round(v * 100) / 100;
  if (rounded === 0) return "0°";
  const hemi = axis === "lat" ? (rounded > 0 ? "N" : "S") : rounded > 0 ? "E" : "W";
  return `${Math.abs(rounded)}°${hemi}`;
}

/** Leaflet has no native axis-tick concept -- everything renders on the
 * map canvas itself, so these labels sit just inside the map edges
 * rather than outside it (the closest practical equivalent to a
 * cartopy-style labeled gridline in a web map). Dashed lines + divIcon
 * labels, imperative (like CountryBordersOverlay/GridHoverTooltip
 * above) since react-leaflet has no declarative way to manage a
 * variable-count set of layers computed from the current bounds. */
function Graticule({ bounds }: { bounds: LatLngBoundsExpression }) {
  const map = useMap();
  const groupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!groupRef.current) {
      groupRef.current = L.layerGroup().addTo(map);
    }
    const group = groupRef.current;
    group.clearLayers();

    const b = bounds instanceof L.LatLngBounds ? bounds : L.latLngBounds(bounds);
    const latMin = b.getSouth();
    const latMax = b.getNorth();
    const lonMin = b.getWest();
    const lonMax = b.getEast();

    const lineStyle: L.PolylineOptions = {
      color: "#8a8f9a", weight: 0.6, opacity: 0.55, dashArray: "3 4", interactive: false,
    };

    for (const lat of computeTicks(latMin, latMax)) {
      L.polyline([[lat, lonMin], [lat, lonMax]], lineStyle).addTo(group);
      L.marker([lat, lonMin], {
        icon: L.divIcon({ className: "graticule-label", html: formatDegree(lat, "lat"), iconAnchor: [-4, 8] }),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }

    for (const lon of computeTicks(lonMin, lonMax)) {
      L.polyline([[latMin, lon], [latMax, lon]], lineStyle).addTo(group);
      L.marker([latMin, lon], {
        icon: L.divIcon({ className: "graticule-label", html: formatDegree(lon, "lon"), iconAnchor: [-14, -2] }),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }

    return () => {
      group.clearLayers();
    };
  }, [map, JSON.stringify(bounds)]);

  return null;
}

/** Decimal places for the legend's numeric end labels, scaled to the
 * overlay's own magnitude -- a fixed 0-decimal count reads fine for
 * rainfall (mm) or u200 (m/s) but rounds a small field like omega500
 * (+-0.15 Pa/s) down to "-0"/"0", which isn't a real value. Fields tiny
 * enough to need scientific notation are already handled by fmt()'s own
 * exponential fallback below 0.001, so this only needs to cover the
 * 0.01-10 range in between. */
function legendDecimals(maxAbs: number): number {
  if (maxAbs >= 10) return 0;
  if (maxAbs >= 1) return 1;
  return 2;
}

function nearestIndex(sortedOrUnsorted: number[], target: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < sortedOrUnsorted.length; i++) {
    const dist = Math.abs(sortedOrUnsorted[i] - target);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/** Exact-value hover tooltip driven by the raw grid backing the overlay
 * image (not the image's pixel colors), so the number shown is the real
 * anomaly at the nearest grid cell rather than a decoded/approximated one. */
function GridHoverTooltip({ grid, signed = true, format }: { grid: GridResponse | null; signed?: boolean; format?: (value: number, i: number, j: number) => string | null }) {
  const map = useMap();
  const tooltipRef = useRef<L.Tooltip | null>(null);

  useEffect(() => {
    if (!tooltipRef.current) {
      tooltipRef.current = L.tooltip({ direction: "top", sticky: true, opacity: 0.95 });
    }
    const tooltip = tooltipRef.current;

    if (!grid || grid.lats.length === 0 || grid.lons.length === 0) {
      map.closeTooltip(tooltip);
      return;
    }

    const latMin = Math.min(...grid.lats);
    const latMax = Math.max(...grid.lats);
    const lonMin = Math.min(...grid.lons);
    const lonMax = Math.max(...grid.lons);

    function onMove(e: LeafletMouseEvent) {
      const { lat } = e.latlng;
      // Panning a world-wrapping map can push lng outside the grid's own
      // longitude range; fold back into [lonMin, lonMin+360) -- works for
      // both -180..180 (rainfall) and 0..360 Pacific-centered (SST) grids.
      const lon = (((e.latlng.lng - lonMin) % 360) + 360) % 360 + lonMin;

      if (lat < latMin || lat > latMax || lon < lonMin || lon > lonMax) {
        map.closeTooltip(tooltip);
        return;
      }

      const i = nearestIndex(grid!.lats, lat);
      const j = nearestIndex(grid!.lons, lon);
      const value = grid!.values[i]?.[j];
      if (value == null) {
        map.closeTooltip(tooltip);
        return;
      }

      const text = format ? format(value, i, j) : `${signed && value > 0 ? "+" : ""}${value.toFixed(1)} ${grid!.unit}`;
      if (text == null) {
        map.closeTooltip(tooltip);
        return;
      }
      tooltip.setContent(
        `<strong>${text}</strong>` +
          `<br/><span style="opacity:.7">${grid!.lats[i].toFixed(1)}°, ${grid!.lons[j].toFixed(1)}°</span>`,
      );
      tooltip.setLatLng(e.latlng);
      if (!map.hasLayer(tooltip)) tooltip.addTo(map);
    }

    function onLeave() {
      map.closeTooltip(tooltip);
    }

    map.on("mousemove", onMove);
    map.on("mouseout", onLeave);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      map.closeTooltip(tooltip);
    };
  }, [map, grid, signed, format]);

  return null;
}

function ClickHandler({ onClick }: { onClick: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (e) => onClick(e.latlng.lat, e.latlng.lng) });
  return null;
}

export function AnomalyLeafletMap({
  overlay,
  grid,
  region,
  emptyReason,
  indexBoxes = [],
  legendGradient = "linear-gradient(90deg, var(--dry), #f5f1ea, var(--wet))",
  legendTitle = "Anomaly",
  legendNote,
  height,
  hideLegend = false,
  signedValues = true,
  onMapClick,
  marker,
  showRegions = false,
  hoverFormat,
  label,
}: {
  overlay: OverlayInfo | null;
  grid?: GridResponse | null;
  region?: string;
  emptyReason?: string;
  /** Toggleable reference boxes drawn on top of the map (e.g. Nino3.4/IOD
   * index regions on the Oceanic Evidence SST map). Omit for none. */
  indexBoxes?: IndexBox[];
  /** CSS gradient for the legend bar -- defaults to the rainfall dry/wet
   * scheme; pass a blue-red gradient for temperature/SST overlays. Ignored
   * when overlay.legend_gradient is set (a discrete-bin gradient computed
   * server-side to match the raster's exact color bands). */
  legendGradient?: string;
  /** Label prefixed to the unit in the legend header -- defaults to
   * "Anomaly" (correct for the rainfall/SST/z200 overlays this was built
   * for), but a raw climatological field (e.g. u200) isn't an anomaly at
   * all, so callers showing one of those should override this. */
  legendTitle?: string;
  /** Optional one-line physical-meaning note under the legend's numeric
   * ends, e.g. "Easterly (←) / Westerly (→)" -- sign alone doesn't say
   * which direction it means for every variable. */
  legendNote?: string;
  /** Map height in px (default: the stylesheet's 440). */
  height?: number;
  /** Omit the built-in legend, e.g. when several maps share one. */
  hideLegend?: boolean;
  /** Prefix positive hover values with "+" (anomalies); off for absolute fields. */
  signedValues?: boolean;
  /** Called with the clicked point (e.g. to show that location's history). */
  onMapClick?: (lat: number, lon: number) => void;
  /** A point to mark on the map, [lat, lon]. */
  marker?: [number, number] | null;
  /** Draw Ethiopia's region outlines (a toggleable layer). */
  showRegions?: boolean;
  /** Hover text for a grid value (cell i, j) in place of "value unit";
   * null hides the tooltip. Plain text: it is inserted as HTML. */
  hoverFormat?: (value: number, i: number, j: number) => string | null;
  /** What the map shows, for screen readers; by default the legend title and range. */
  label?: string;
}) {
  if (!overlay || !overlay.available || !overlay.bounds) {
    return (
      <div className="card map-empty-card">
        <p>{emptyReason ?? "No rendered map for this combination in this build."}</p>
        <p>
          The statistics on this page are computed directly from the underlying NMME anomaly grid, cosine-latitude-weighted
          over this region&apos;s bounding box — only the map overlay is missing for this exact combination.
        </p>
      </div>
    );
  }

  const bounds = overlay.bounds as LatLngBoundsExpression;
  const range = overlay.vmin != null && overlay.vmax != null ? `, ${overlay.vmin} to ${overlay.vmax}${overlay.unit ? ` ${overlay.unit}` : ""}` : "";
  const name = `${label ?? `${legendTitle} map${range}`}. Hover the map for the value at a point${onMapClick ? ", click to pick a place" : ""}; the figures are also in the text on this page.`;

  return (
    <div className="leaflet-map-card">
      <div className="leaflet-map-wrap" style={height ? { height } : undefined} role="region" aria-label={name}>
        <MapContainer
          bounds={bounds}
          style={{ height: "100%", width: "100%" }}
          scrollWheelZoom={true}
          zoomSnap={0.1}
          zoomDelta={0.5}
        >
          <LayersControl position="topright">
            {BASEMAPS.map((b) => (
              <LayersControl.BaseLayer key={b.name} name={b.name} checked={b.checked}>
                <TileLayer url={b.url} attribution={b.attribution} />
              </LayersControl.BaseLayer>
            ))}
            <CountryBordersOverlay />
            {showRegions && <RegionBordersOverlay />}
            <IndexBoxesOverlay boxes={indexBoxes} />
          </LayersControl>
          {/* A data: URL (raster drawn client-side) is already absolute. */}
          <ImageOverlay url={overlay.url!.startsWith("data:") ? overlay.url! : assetUrl(overlay.url!)} bounds={bounds} opacity={0.82} />
          <FitBounds bounds={bounds} cover={region === "global"} />
          <Graticule bounds={bounds} />
          <GridHoverTooltip grid={grid ?? null} signed={signedValues} format={hoverFormat} />
          {onMapClick && <ClickHandler onClick={onMapClick} />}
          {marker && (
            <CircleMarker center={marker} radius={8} pathOptions={{ color: "#0e1420", weight: 2.5, fillColor: "#ffffff", fillOpacity: 0.9 }} />
          )}
        </MapContainer>
      </div>
      {!hideLegend && overlay.vmin != null && overlay.vmax != null && (
        <div className="leaflet-legend">
          <div>
            {legendTitle} ({overlay.unit})
          </div>
          <div className="bar" style={{ background: overlay.legend_gradient ?? legendGradient }} />
          <div className="ends">
            <span>{fmt(overlay.vmin, legendDecimals(Math.max(Math.abs(overlay.vmin), Math.abs(overlay.vmax))))}</span>
            <span>{fmt(overlay.vmax, legendDecimals(Math.max(Math.abs(overlay.vmin), Math.abs(overlay.vmax))))}</span>
          </div>
          {legendNote && <div className="legend-note">{legendNote}</div>}
        </div>
      )}
    </div>
  );
}
