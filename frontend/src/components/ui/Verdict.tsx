import type { ReactNode } from "react";
import { useT } from "../../i18n";
import type { Tone } from "./StatTile";

/**
 * The tab's conclusion in one line, at the top. The sentence comes from the
 * tab, built from what the server sent; this only lays it out. `kicker`
 * names the tone in words (a chip), so the colour is never the only sign.
 * While the data loads it keeps its height, so the page does not jump.
 */
export function Verdict({
  children,
  tone = "neutral",
  kicker,
  detail,
  asOf,
  loading = false,
  label,
}: {
  children?: ReactNode;
  tone?: Tone;
  kicker?: string;
  /** A small second line (counts, flags) under the sentence. */
  detail?: ReactNode;
  /** A date already formatted for the reader. */
  asOf?: string;
  loading?: boolean;
  /** The landmark's name; "In short" by default. */
  label?: string;
}) {
  const m = useT();
  return (
    <section className={`verdict tone-${tone}`} aria-label={label ?? m.verdict} aria-busy={loading || undefined}>
      {loading ? (
        <p className="verdict-text verdict-wait">
          <span className="sr-only">{m.loadingVerdict}</span>
        </p>
      ) : (
        <p className="verdict-text">
          {kicker && <span className={`chip chip-${tone}`}>{kicker}</span>}
          {children}
        </p>
      )}
      {detail != null && !loading && <div className="verdict-detail">{detail}</div>}
      {asOf && !loading && <p className="verdict-asof">{m.asOf(asOf)}</p>}
    </section>
  );
}
