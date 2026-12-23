import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { clearSaved, useOffline } from "../../lib/offline";
import { useServerWake } from "../../lib/serverWake";

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * A slim bar when the page shows saved data (the service worker's copies)
 * or the browser is offline: what is shown and when it was saved.
 */
export function OfflineBanner() {
  const { online, savedAt } = useOffline();
  const { pathname } = useLocation();
  // A new page fetches its own answers: forget the last page's saved copies.
  useEffect(() => clearSaved(), [pathname]);
  const { phase } = useServerWake();
  if (online && !savedAt) return null;
  if (online && phase === "waking") return null; // the server bar says it
  const when = savedAt ? WHEN.format(savedAt) : null;
  return (
    <div className="offline-bar no-print" role="status">
      <div className="wrap offline-bar-inner">
        <span>
          <b>{!online ? "You're offline." : phase === "up" ? "The server is back." : "The server is not answering."}</b>{" "}
          {when
            ? `Showing data saved on ${when}.`
            : "Pages you opened before are available; others need a connection."}
        </span>
        {online && when && (
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            Load the latest
          </button>
        )}
      </div>
    </div>
  );
}
