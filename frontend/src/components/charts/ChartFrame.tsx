import type { ReactNode } from "react";

/**
 * A chart as one image for screen readers: `summary` says what it shows in
 * words (the chart's SVG, axis ticks and all, is not read). Charts inside
 * set accessibilityLayer={false}, so nothing in the image takes focus; the
 * same figures are in the tables and text around each chart.
 */
export function ChartFrame({ summary, children, className }: { summary: string; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `chart-frame ${className}` : "chart-frame"} role="img" aria-label={summary}>
      {children}
    </div>
  );
}

