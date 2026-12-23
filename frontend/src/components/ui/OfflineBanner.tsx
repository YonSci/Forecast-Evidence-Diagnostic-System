import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { clearSaved, useOffline } from "../../lib/offline";
import { useServerWake } from "../../lib/serverWake";
import { dateTime, useLang, useT } from "../../i18n";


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
  const m = useT();
  const lang = useLang();
  if (online && !savedAt) return null;
  if (online && phase === "waking") return null; // the server bar says it
  const when = savedAt ? dateTime(savedAt, lang, true) : null;
  return (
    <div className="offline-bar no-print" role="status">
      <div className="wrap offline-bar-inner">
        <span>
          <b>{!online ? m.offline : phase === "up" ? m.serverBack : m.serverNotAnswering}</b>{" "}
          {when ? m.showingSaved(when) : m.offlinePages}
        </span>
        {online && when && (
          <button type="button" className="link-btn" onClick={() => window.location.reload()}>
            {m.loadLatest}
          </button>
        )}
      </div>
    </div>
  );
}
