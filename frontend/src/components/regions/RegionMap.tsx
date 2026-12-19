import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import { GeoJSON, MapContainer, TileLayer } from "react-leaflet";
import type L from "leaflet";
import { loadRegions } from "../../lib/regionsGeo";

export interface RegionValue {
  /** Fill colour, or null for no data (outline only). */
  color: string | null;
  /** Shown on hover after the region's name. */
  text: string;
  /** Drawn faint (e.g. the season is a minor one there). */
  faint?: boolean;
}

const BOUNDS: L.LatLngBoundsExpression = [[3.3, 32.9], [15.0, 48.1]];
const TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const ATTR = "Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors; regions &copy; OCHA (CC BY-IGO)";

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/**
 * Ethiopia's regions filled by a value; hover for the value, click to select.
 * `version` must change whenever `values` does (react-leaflet's GeoJSON
 * binds tooltips and styles once, so it is remounted on a new version).
 */
export function RegionMap({
  values,
  selected,
  onSelect,
  version,
  height = 460,
  label = "Map of Ethiopia's regions",
}: {
  values: Record<string, RegionValue>;
  selected: string | null;
  onSelect: (pcode: string) => void;
  version: string;
  height?: number;
  /** What the map shows, for screen readers. */
  label?: string;
}) {
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  useEffect(() => {
    let live = true;
    loadRegions().then((g) => live && setGeo(g));
    return () => {
      live = false;
    };
  }, []);

  const style = (f?: GeoJSON.Feature): L.PathOptions => {
    const p = f?.properties ?? {};
    if (p.contested) return { color: "#3d4350", weight: 1, dashArray: "1 4", fill: false };
    const v = values[p.pcode];
    const sel = p.pcode === selected;
    return {
      color: sel ? "#0e1420" : "#3d4350",
      weight: sel ? 3 : 1,
      opacity: 0.9,
      fillColor: v?.color ?? "#ffffff",
      fillOpacity: v?.color ? (v.faint ? 0.35 : 0.85) : 0,
    };
  };

  return (
    <div className="leaflet-map-wrap region-map" style={{ height }} role="region" aria-label={`${label}. Hover a region for its value, click to select it; the same values are in the table.`}>
      <MapContainer bounds={BOUNDS} style={{ height: "100%", width: "100%" }} scrollWheelZoom={false} zoomSnap={0.25}>
        <TileLayer url={TILES} attribution={ATTR} />
        {geo && (
          <GeoJSON
            key={`${version}|${selected}`}
            data={geo}
            style={style}
            onEachFeature={(f, layer) => {
              const p = f.properties ?? {};
              const v = values[p.pcode];
              const body = p.contested
                ? "Marked as contested by OCHA; not included in the summaries"
                : v?.text ?? "No data";
              layer.bindTooltip(`<b>${esc(String(p.name))}</b><br/>${esc(body)}`, { sticky: true, direction: "top" });
              // Leaflet makes each region focusable: name it, and let Enter or Space select it.
              layer.on("add", () => {
                const el = (layer as L.Path).getElement();
                if (!el) return;
                if (p.contested) {
                  el.setAttribute("aria-hidden", "true");
                  return;
                }
                el.setAttribute("role", "button");
                el.setAttribute("aria-label", `${p.name}: ${body}`);
                el.setAttribute("aria-pressed", String(p.pcode === selected));
                el.addEventListener("keydown", (e) => {
                  if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") {
                    e.preventDefault();
                    onSelect(String(p.pcode));
                  }
                });
              });
              if (!p.contested) {
                layer.on("click", () => onSelect(String(p.pcode)));
                layer.on("mouseover", () => (layer as L.Path).setStyle({ weight: 2.5 }));
                layer.on("mouseout", () => (layer as L.Path).setStyle({ weight: p.pcode === selected ? 3 : 1 }));
              }
            }}
          />
        )}
      </MapContainer>
    </div>
  );
}
