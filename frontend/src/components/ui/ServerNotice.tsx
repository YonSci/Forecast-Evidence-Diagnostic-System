import { useEffect, useState } from "react";
import { useOffline } from "../../lib/offline";
import { useServerWake } from "../../lib/serverWake";

const USUAL_S = 60;
const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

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
  if (!online) return null; // the offline bar says it

  if (phase === "waking") {
    const share = Math.min(secs / USUAL_S, 0.95);
    return (
      <div className="offline-bar server-bar no-print" role="status">
        <div className="wrap offline-bar-inner">
          <span>
            <b>Starting the server…</b> It sleeps after a quiet spell and takes about a minute to wake.
            {savedAt ? ` Showing data saved on ${WHEN.format(savedAt)} meanwhile.` : " The page fills in once it answers."}
            {secs > 2 * USUAL_S && " This is taking longer than usual."}
          </span>
          <span className="server-wait" aria-hidden="true">
            <span className="server-wait-bar"><span style={{ width: `${share * 100}%` }} /></span>
            <span className="server-wait-s">{secs} s</span>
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
            <b>Newer data is in:</b> rainfall now runs to {newer}.
          </span>
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            Reload the page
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
            <b>The server has just started</b> and is checking for newer data, which takes a few minutes.{" "}
            {startup.rain_through
              ? `Until then rainfall runs to ${startup.rain_through}, the copy stored with the app.`
              : "Until then some figures may be from the copy stored with the app."}
          </span>
        </div>
      </div>
    );
  }
  return null;
}
