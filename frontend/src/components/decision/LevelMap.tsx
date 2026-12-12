import { useEffect, useMemo, useState } from "react";
import type { Priority } from "../../api/decision";
import { LEVEL_NAME, LEVEL_ORDER } from "../../api/decision";
import { loadRegions } from "../../lib/regionsGeo";
import { LEVEL_HEX } from "../../lib/rainScales";

type Ring = [number, number][];

function rings(g: GeoJSON.Geometry): Ring[] {
  if (g.type === "Polygon") return g.coordinates as Ring[];
  if (g.type === "MultiPolygon") return (g.coordinates as Ring[][]).flat();
  return [];
}

/**
 * Regions filled by decision concern level (a count of dry-stress
 * signals), the picked region outlined; click a region to open its record.
 * Equirectangular with longitude scaled by cos(latitude), as the bulletin map.
 */
export function LevelMap({ rows, pcode, onPick, height = 360 }: {
  rows: Priority[];
  pcode: string;
  onPick: (pcode: string) => void;
  height?: number;
}) {
  const [geo, setGeo] = useState<GeoJSON.FeatureCollection | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadRegions().then((g) => live && setGeo(g)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const byCode = useMemo(() => new Map(rows.map((r) => [r.pcode, r])), [rows]);

  const view = useMemo(() => {
    if (!geo) return null;
    const feats = geo.features.filter((f) => f.geometry);
    let [w, s, e, n] = [180, 90, -180, -90];
    for (const f of feats) for (const r of rings(f.geometry)) for (const [x, y] of r) {
      w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
    }
    const pad = Math.max(e - w, n - s) * 0.03;
    [w, s, e, n] = [w - pad, s - pad, e + pad, n + pad];
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const path = (f: GeoJSON.Feature) =>
      rings(f.geometry).map((r) => "M" + r.map(([x, y]) => `${((x - w) * k).toFixed(3)},${(n - y).toFixed(3)}`).join("L") + "Z").join("");
    return {
      width: (e - w) * k,
      height: n - s,
      all: feats.map((f) => ({ key: String(f.properties?.pcode), d: path(f), contested: !!f.properties?.contested })),
    };
  }, [geo]);

  if (!view) return <div className="decision-map" style={{ height }} />;
  const stroke = view.width / 300;
  const hov = hover ? byCode.get(hover) : null;
  return (
    <div className="decision-map-wrap">
      <svg className="decision-map" viewBox={`0 0 ${view.width} ${view.height}`} style={{ height }} role="img"
        aria-label="Regions by decision concern level" preserveAspectRatio="xMidYMid meet">
        {view.all.map((r) => {
          const row = byCode.get(r.key);
          return (
            <path
              key={r.key}
              d={r.d}
              fill={row ? LEVEL_HEX[row.level] : "var(--surface-3)"}
              stroke="var(--surface)"
              strokeWidth={stroke * 1.6}
              strokeLinejoin="round"
              strokeDasharray={r.contested ? `${stroke * 3} ${stroke * 2}` : undefined}
              style={{ cursor: row ? "pointer" : undefined }}
              onMouseEnter={() => setHover(r.key)}
              onMouseLeave={() => setHover((h) => (h === r.key ? null : h))}
              onClick={() => row && onPick(r.key)}
            >
              {row && <title>{`${row.name}: ${row.level_label} (${row.dry_signals} dry-stress signal${row.dry_signals === 1 ? "" : "s"})`}</title>}
            </path>
          );
        })}
        {view.all.filter((r) => r.key === pcode || r.key === hover).map((r) => (
          <path key={`o-${r.key}`} d={r.d} fill="none" stroke="var(--ink)" strokeWidth={stroke * (r.key === pcode ? 2.6 : 1.4)}
            strokeLinejoin="round" pointerEvents="none" />
        ))}
      </svg>
      <div className="decision-map-tip" aria-live="polite">
        {hov ? (
          <><b>{hov.name}</b>: {hov.level_label}, {hov.dry_signals} dry-stress signal{hov.dry_signals === 1 ? "" : "s"}
            {hov.wet_watch ? "; wet watch" : ""}</>
        ) : "Hover a region; click it to open its record."}
      </div>
      <ul className="decision-legend" aria-label="Concern level">
        {LEVEL_ORDER.map((k) => (
          <li key={k}><span className="swatch" style={{ background: LEVEL_HEX[k] }} />{LEVEL_NAME[k]}</li>
        ))}
      </ul>
    </div>
  );
}
