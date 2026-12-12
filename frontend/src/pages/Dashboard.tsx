import { Link, NavLink, Outlet } from "react-router-dom";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { ApiHealthBanner } from "../components/ui/ApiHealthBanner";

const TABS: { to: string; label: string; icon: string }[] = [
  { to: "decisions", label: "Decisions", icon: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>' },
  { to: "anomaly", label: "Anomaly Evidence", icon: '<path d="M12 3v11"/><path d="M7 9l5 5 5-5"/><path d="M5 21h14"/>' },
  { to: "atmospheric", label: "Atmospheric Evidence", icon: '<path d="M3 10c2-3.5 4-3.5 6 0s4 3.5 6 0 4-3.5 6 0"/><path d="M3 16c2-3.5 4-3.5 6 0s4 3.5 6 0 4-3.5 6 0"/>' },
  { to: "oceanic", label: "Oceanic Evidence", icon: '<path d="M2 15c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6-1"/><circle cx="17" cy="6" r="3"/>' },
  { to: "drivers", label: "Oceanic Drivers", icon: '<path d="M3 17l5-6 4 3 5-7 4 4"/><circle cx="21" cy="11" r="0.6"/><path d="M3 21h18"/>' },
  { to: "enso-outlook", label: "ENSO Outlook", icon: '<path d="M3 12h4l3-7 4 14 3-7h4"/>' },
  { to: "enso-rainfall", label: "ENSO & Rainfall", icon: '<path d="M7 16a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.5 3.5 0 0 1 0 6.5"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/>' },
  { to: "track-record", label: "Track record", icon: '<path d="M4 12l4 4 8-9"/><path d="M14 17h6M17 14v6"/>' },
  { to: "season", label: "Season so far", icon: '<path d="M4 20V10M9 20v-6M14 20V8M19 20V4"/><path d="M3 20h18"/>' },
  { to: "onset", label: "Season onset", icon: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4"/><circle cx="12" cy="12" r="2.5"/>' },
  { to: "dry-spells", label: "Dry spells", icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>' },
  { to: "drought", label: "Drought Monitor", icon: '<path d="M12 3c-3 4.5-6 8-6 11a6 6 0 0 0 12 0c0-3-3-6.5-6-11z"/><path d="M9 15l2 2 4-5"/>' },
  { to: "regions", label: "Regions", icon: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>' },
  { to: "alerts", label: "Alerts", icon: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>' },
  { to: "matrix", label: "Integrated Evidence Matrix", icon: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>' },
  { to: "maps", label: "Maps & Diagnostics", icon: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 15l5-4 4 3 4-5 5 4"/>' },
  { to: "methodology", label: "Methodology & Data", icon: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>' },
];

export function Dashboard() {
  return (
    <div>
      <div className="topbar">
        <div className="wrap topbar-inner">
          <Link to="/" className="back-link">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M19 12H5M11 18l-6-6 6-6" />
            </svg>
            Overview
          </Link>
          <Link to="/dashboard" className="brand">
            <svg className="mark" viewBox="0 0 24 24" fill="none" strokeWidth="1.6">
              <path d="M3 14c2-4 4-4 6 0s4 4 6 0 4-4 6 0" stroke="var(--wet)" />
              <path d="M4 18c2-3 4-3 6 0s4 3 6 0 4-3 6 0" stroke="var(--dry)" />
            </svg>
            Forecast Evidence &amp; Diagnostic System
          </Link>
          <div className="topbar-meta">
            <span>NMME ENSMEAN</span>
            <ThemeToggle />
          </div>
        </div>
      </div>

      <div className="tabs">
        <div className="wrap tabs-inner">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab-btn${isActive ? " active" : ""}`}>
              <span dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>` }} />
              <span>{t.label}</span>
            </NavLink>
          ))}
        </div>
      </div>

      <div className="wrap">
        <ApiHealthBanner />
        <Outlet />
      </div>
    </div>
  );
}
