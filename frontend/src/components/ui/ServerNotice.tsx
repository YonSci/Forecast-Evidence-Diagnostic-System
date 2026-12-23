import { useEffect, useState } from "react";
import { useOffline } from "../../lib/offline";
import { useServerWake } from "../../lib/serverWake";
import { dateTime, useLang, useT } from "../../i18n";

const USUAL_S = 60;

function useSeconds(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since == null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since == null ? 0 : Math.max(0, Math.round((now - since) / 1000));
}

/**
 * A slim bar while the free server wakes up (about a minute after a quiet
 * spell), while a freshly started server is still on the stored copy of
 * the data and checking for newer, and when newer data is in.
 */
export function ServerNotice() {
  const { phase, since, startup, newer } = useServerWake();
  const { online, savedAt } = useOffline();
  const secs = useSeconds(phase === "waking" ? since : null);
  const m = useT();
  const lang = useLang();
  if (!online) return null; // the offline bar says it

  if (phase === "waking") {
    const share = Math.min(secs / USUAL_S, 0.95);
    return (
      <div className="offline-bar server-bar no-print" role="status">
        <div className="wrap offline-bar-inner">
          <span>
            <b>{m.waking}</b> {m.wakingWhy} {savedAt ? m.wakingSaved(dateTime(savedAt, lang)) : m.wakingFills}
            {secs > 2 * USUAL_S && ` ${m.wakingLong}`}
          </span>
          <span className="server-wait" aria-hidden="true">
            <span className="server-wait-bar"><span style={{ width: `${share * 100}%` }} /></span>
            <span className="server-wait-s">{m.seconds(secs)}</span>
          </span>
        </div>
      </div>
    );
  }

  if (phase === "up" && newer) {
    return (
      <div className="offline-bar server-bar no-print" role="status">
        <div className="wrap offline-bar-inner">
          <span>
            <b>{m.newerIn}</b> {m.newerRuns(newer)}
          </span>
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            {m.reloadPage}
          </button>
        </div>
      </div>
    );
  }

  if (phase === "up" && startup?.checking && startup.rain_from_seed !== false) {
    return (
      <div className="offline-bar server-bar no-print" role="status">
        <div className="wrap offline-bar-inner">
          <span>
            <b>{m.justStarted}</b> {m.justStartedChecking}{" "}
            {startup.rain_through ? m.justStartedThrough(startup.rain_through) : m.justStartedSome}
          </span>
        </div>
      </div>
    );
  }
  return null;
}
