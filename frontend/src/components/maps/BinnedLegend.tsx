import type { BinScale } from "../../lib/sstRaster";
import { signed } from "../../lib/oceanFormat";

/** Discrete color-bin legend: one swatch per bin, the bin edges between them. */
export function BinnedLegend({ scale, title, format }: { scale: BinScale; title: string; format?: (v: number) => string }) {
  const label = format ?? ((v: number) => (scale.signed ? signed(v, Number.isInteger(v) ? 0 : 1) : String(v)));
  return (
    <div className="binned-legend" aria-label="Color scale">
      <div className="binned-legend-title">{title}</div>
      <div className="binned-legend-row">
        {scale.colors.map((c, i) => (
          <div key={i} className="binned-legend-cell">
            <span
              className="binned-legend-swatch"
              style={i === scale.clearBin ? { background: "var(--surface)", outline: "1px solid var(--hairline)", outlineOffset: -1 } : { background: c }}
            />
            {i < scale.edges.length && <span className="binned-legend-tick">{label(scale.edges[i])}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
