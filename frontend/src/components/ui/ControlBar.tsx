import { useEffect, useRef, type ReactNode } from "react";
import { useT } from "../../i18n";
import { useMediaQuery } from "../../hooks/useMediaQuery";

const PHONE = "(max-width: 600px)";

/**
 * A tab's choices: the main ones (season, year, area) always in sight, the
 * rest under "More options", which says how many of them differ from their
 * defaults, so no choice is hidden without a sign. On a phone the whole bar
 * folds into one button that names the current choices and opens them in a
 * sheet from the bottom of the screen (the browser's own modal dialog,
 * which keeps the keyboard inside it and closes with Esc).
 *
 * The controls are drawn once, in whichever of the two is in use, so ids
 * and labels stay unique.
 */
export function ControlBar({
  children,
  more,
  changed = 0,
  summary,
  className,
}: {
  /** The main controls (control-field elements). */
  children: ReactNode;
  /** The other controls, behind "More options". */
  more?: ReactNode;
  /** How many of `more` are away from their defaults. */
  changed?: number;
  /** The current choices in a few words, for the phone button ("Kiremt 2026 · Amhara"). */
  summary?: string;
  className?: string;
}) {
  const m = useT();
  const phone = useMediaQuery(PHONE);
  const sheet = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  // Leaving phone width with the sheet open: close it (the bar shows instead).
  useEffect(() => {
    if (!phone && sheet.current?.open) sheet.current.close();
  }, [phone]);

  const bar = className ? `control-bar ${className}` : "control-bar";
  if (!phone) {
    return (
      <div className={`${bar} ui-controls`}>
        {children}
        {more != null && (
          <details className="control-more">
            <summary>
              {m.moreOptions}
              {changed > 0 && <span className="chip chip-accent">{m.moreOptionsChanged(changed)}</span>}
            </summary>
            <div className="control-more-body">{more}</div>
          </details>
        )}
      </div>
    );
  }

  const close = () => sheet.current?.close();
  return (
    <>
      <button
        ref={opener}
        type="button"
        className="btn btn-ghost control-open ui-controls"
        aria-haspopup="dialog"
        onClick={() => sheet.current?.showModal()}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="10" cy="17" r="2" />
        </svg>
        <span>
          {m.options}
          {summary && <span className="control-open-sum">{summary}</span>}
        </span>
        {changed > 0 && <span className="chip chip-accent">{m.moreOptionsChanged(changed)}</span>}
      </button>
      <dialog
        ref={sheet}
        className="control-sheet"
        aria-label={m.options}
        // A tap on the dimmed page around the sheet closes it.
        onClick={(ev) => { if (ev.target === ev.currentTarget) close(); }}
        onClose={() => opener.current?.focus()}
      >
        <div className="control-sheet-body">
          <div className="control-sheet-head">
            <b>{m.options}</b>
            <button type="button" className="btn btn-ghost btn-sm" onClick={close}>{m.closeOptions}</button>
          </div>
          <div className={bar}>
            {children}
            {more}
          </div>
        </div>
      </dialog>
    </>
  );
}
