import { useEffect, useRef, useState } from "react";
import { copyText } from "../../lib/clipboard";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";

/**
 * "Copy link": the address of this view, with every choice made on the tab,
 * so whoever opens it sees the same season, area and map.
 */
export function ShareLink({ ghost = false }: { ghost?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  const c = useMsgs(common);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await copyText(window.location.href);
    setState(ok ? "copied" : "failed");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  };

  return (
    <button
      type="button"
      className={ghost ? "btn btn-ghost share-link" : "btn share-link"}
      onClick={copy}
      title={c.copyLinkTitle}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
        <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      </svg>
      <span aria-live="polite">{state === "copied" ? c.linkCopied : state === "failed" ? c.copyFailed : c.copyLink}</span>
    </button>
  );
}
