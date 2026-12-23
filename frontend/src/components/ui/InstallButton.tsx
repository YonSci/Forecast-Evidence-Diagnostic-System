import { useInstallPrompt } from "../../lib/offline";
import { useT } from "../../i18n";

/** "Install app", shown only when the browser offers to install the site. */
export function InstallButton() {
  const install = useInstallPrompt();
  const m = useT();
  if (!install) return null;
  return (
    <button type="button" className="btn btn-ghost btn-sm install-btn" onClick={() => void install()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
      </svg>
      {m.installApp}
    </button>
  );
}
