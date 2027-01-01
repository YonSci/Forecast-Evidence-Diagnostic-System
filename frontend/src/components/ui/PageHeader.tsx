import type { ReactNode } from "react";
import { useT } from "../../i18n";

/**
 * A tab's opening: its title, one sentence on what it answers, its actions
 * (share, download) and, closed until asked for, the longer "how to read
 * this" text. The shell's h1 names the page for screen readers, so the
 * title here is an h2.
 */
export function PageHeader({
  title,
  summary,
  actions,
  meta,
  howTo,
}: {
  title: ReactNode;
  /** One sentence, at most 25 words. */
  summary: ReactNode;
  actions?: ReactNode;
  /** A small line under the summary (dates, the data behind it). */
  meta?: ReactNode;
  /** The full explanation, shown when the reader opens it. */
  howTo?: ReactNode;
}) {
  const m = useT();
  if (import.meta.env.DEV && typeof summary === "string" && summary.trim().split(/\s+/).length > 25) {
    console.warn(`PageHeader: the summary has more than 25 words: "${summary}"`);
  }
  return (
    <header className="page-head">
      <div className="page-head-text">
        <h2>{title}</h2>
        <p className="page-head-sum">{summary}</p>
        {meta != null && <p className="page-head-meta">{meta}</p>}
      </div>
      {actions != null && <div className="head-actions">{actions}</div>}
      {howTo != null && (
        <details className="how-to">
          <summary>{m.howToRead}</summary>
          <div className="how-to-body">{howTo}</div>
        </details>
      )}
    </header>
  );
}
