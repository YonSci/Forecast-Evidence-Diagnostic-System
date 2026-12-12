import { useEffect, useId, useMemo, useState } from "react";
import { loadRegions } from "../../lib/regionsGeo";
import { renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";

type Ring = [number, number][];

function rings(g: GeoJSON.Geometry): Ring[] {
  if (g.type === "Polygon") return g.coordinates as Ring[];
  if (g.type === "MultiPolygon") return (g.coordinates as Ring[][]).flat();
  return [];
}

/**
 * A print-friendly map without tiles: a gridded field drawn as an image,
 * clipped to Ethiopia, with the region outlines on top and one region
 * picked out. Zooms to that region (or all of Ethiopia), equirectangular
 * with the longitude scaled by cos(latitude).
 */
export function StaticRegionMap({
  values, lats, lons, bounds, scale, pcode, height = 340, label,
}: {
  values: (number | null)[][];
  lats: number[];
  lons: number[];
  bounds: [[number, number], [number, number]];
  scale: BinScale;
  /** Region to outline and zoom to; "ET" for the whole country. */
  pcode: string;
  height?: number;
  label: string;
}) {
  const clipId = useId().replace(/:/g, "");
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  useEffect(() => {
    let live = true;
    loadRegions().then((g) => live && setGeo(g)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const url = useMemo(() => renderRaster(values, lats, lons, bounds, scale, 10), [values, lats, lons, bounds, scale]);

  const view = useMemo(() => {
    if (!geo) return null;
    const feats = geo.features.filter((f) => f.geometry);
    const pick = pcode === "ET" ? feats : feats.filter((f) => f.properties?.pcode === pcode);
    let [w, s, e, n] = [180, 90, -180, -90];
    for (const f of pick) for (const r of rings(f.geometry)) for (const [x, y] of r) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    }
    const pad = Math.max(e - w, n - s) * 0.06;
    [w, s, e, n] = [w - pad, s - pad, e + pad, n + pad];
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const X = (lon: number) => (lon - w) * k;
    const Y = (lat: number) => n - lat;
    const path = (f: GeoJSON.Feature) => rings(f.geometry).map((r) => "M" + r.map(([x, y]) => `${X(x).toFixed(3)},${Y(y).toFixed(3)}`).join("L") + "Z").join("");
    return {
      width: (e - w) * k, height: n - s, X, Y,
      all: feats.map((f) => ({ key: String(f.properties?.pcode), d: path(f), sel: f.properties?.pcode === pcode, contested: !!f.properties?.contested })),
    };
  }, [geo, pcode]);

  if (!view) return <div className="bulletin-map" style={{ height }} />;
  const [[bs, bw], [bn, be]] = bounds;
  const stroke = view.width / 260; // ~1 px at the drawn size
  return (
    <svg className="bulletin-map" viewBox={`0 0 ${view.width} ${view.height}`} style={{ height }} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
      <defs>
        <clipPath id={clipId}>
          {view.all.map((r) => <path key={r.key} d={r.d} />)}
        </clipPath>
      </defs>
      {view.all.map((r) => <path key={`bg-${r.key}`} d={r.d} fill="var(--surface-3)" />)}
      <image
        href={url}
        x={view.X(bw)}
        y={view.Y(bn)}
        width={view.X(be) - view.X(bw)}
        height={view.Y(bs) - view.Y(bn)}
        preserveAspectRatio="none"
        clipPath={`url(#${clipId})`}
        style={{ imageRendering: "pixelated" }}
      />
      {[...view.all].sort((a, b) => Number(a.sel) - Number(b.sel)).map((r) => (
        <path
          key={`o-${r.key}`}
          d={r.d}
          fill="none"
          stroke={r.sel ? "var(--ink)" : "var(--ink-2)"}
          strokeWidth={r.sel ? stroke * 2.6 : stroke * 0.8}
          strokeDasharray={r.contested ? `${stroke * 3} ${stroke * 2}` : undefined}
          strokeOpacity={r.sel ? 1 : 0.6}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
