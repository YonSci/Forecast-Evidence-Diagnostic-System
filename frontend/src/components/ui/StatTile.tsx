import type { ReactNode } from "react";

export type Tone = "dry" | "wet" | "neutral";

/**
 * One figure with its label: the tile used by the landing page and every
 * dashboard tab. The bar on the left carries the tone (drier, wetter or
 * neither); the label and value say the same in words, so the colour is
 * never the only sign. On the dashboard the value comes first, because the
 * labels carry on from it ("85%" / "of normal"); the landing page puts a
 * short title first (`labelFirst`).
 */
export function StatTile({
  value,
  label,
  sub,
  tone = "neutral",
  swatch,
  labelFirst = false,
}: {
  value: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  /** A colour dot before the value (a tercile's colour, say). */
  swatch?: string;
  labelFirst?: boolean;
}) {
  const v = (
    <span className="tile-v">
      {swatch && <i className="tile-swatch" style={{ background: swatch }} aria-hidden="true" />}
      {value}
    </span>
  );
  const k = <span className="tile-k">{label}</span>;
  return (
    <div className={`tile tile-${tone}${labelFirst ? "" : " tile-value-first"}`}>
      {labelFirst ? k : v}
      {labelFirst ? v : k}
      {sub != null && <span className="tile-s">{sub}</span>}
    </div>
  );
}
