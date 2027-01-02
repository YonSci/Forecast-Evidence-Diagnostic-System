import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { LangToggle } from "../components/ui/LangToggle";
import { messages, useT } from "../i18n";
import type { Messages } from "../i18n/en";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { ApiHealthBanner } from "../components/ui/ApiHealthBanner";
import { InstallButton } from "../components/ui/InstallButton";
import { PageBoundary } from "../components/ui/PageBoundary";
import { rememberTab, tabSearch } from "../lib/tabMemory";
import { prefetchTab } from "./load";

type Tab = { to: string; label: string; icon: string };
type Group = { key: string; label: "groupDecide" | "groupEvidence" | "groupSeason" | "groupReference"; tabs: Tab[] };

// Grouped so every tab is visible: the group row picks a group, the row below
// lists its tabs. Paths are unchanged, so existing links keep working.
const GROUPS: Group[] = [
  {
    key: "decide",
    label: "groupDecide",
    tabs: [
      { to: "decisions", label: "Decisions", icon: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>' },
      { to: "regions", label: "Regions", icon: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>' },
      { to: "alerts", label: "Alerts", icon: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>' },
    ],
  },
  {
    key: "evidence",
    label: "groupEvidence",
    tabs: [
      { to: "drivers", label: "Oceanic drivers", icon: '<path d="M3 17l5-6 4 3 5-7 4 4"/><circle cx="21" cy="11" r="0.6"/><path d="M3 21h18"/>' },
      { to: "enso-outlook", label: "ENSO & IOD outlook", icon: '<path d="M3 12h4l3-7 4 14 3-7h4"/>' },
      { to: "enso-rainfall", label: "ENSO & rainfall", icon: '<path d="M7 16a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.5 3.5 0 0 1 0 6.5"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/>' },
      { to: "track-record", label: "Track record", icon: '<path d="M4 12l4 4 8-9"/><path d="M14 17h6M17 14v6"/>' },
    ],
  },
  {
    key: "monitoring",
    label: "groupSeason",
    tabs: [
      { to: "season", label: "Season so far", icon: '<path d="M4 20V10M9 20v-6M14 20V8M19 20V4"/><path d="M3 20h18"/>' },
      { to: "onset", label: "Season onset", icon: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4"/><circle cx="12" cy="12" r="2.5"/>' },
      { to: "dry-spells", label: "Dry spells", icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>' },
      { to: "drought", label: "Drought monitor", icon: '<path d="M12 3c-3 4.5-6 8-6 11a6 6 0 0 0 12 0c0-3-3-6.5-6-11z"/><path d="M9 15l2 2 4-5"/>' },
    ],
  },
  {
    key: "reference",
    label: "groupReference",
    tabs: [
      { to: "maps", label: "Maps & diagnostics", icon: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 15l5-4 4 3 4-5 5 4"/>' },
      { to: "methodology", label: "Methodology & data", icon: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>' },
      { to: "matrix", label: "Kiremt 2026 case study", icon: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>' },
    ],
  },
];

// Returning to a group reopens the tab last used in it (kept for the session).
const lastTab: Record<string, string> = {};
// Each tab's choices (its address query) when last left, so going back to a
// tab from the menu returns to the view left there; the Season tabs also
// take the season, year and place chosen on one another (lib/tabMemory).
const withSearch = (to: string) => ({ pathname: to, search: tabSearch(to) });

// Tabs whose own text is translated (the others note they're in English).
const TRANSLATED = new Set(["season", "onset", "dry-spells", "drought"]);

function groupOf(pathname: string): { group: Group; tab?: string } {
  const seg = pathname.replace(/^\/dashboard\/?/, "").split("/")[0];
  for (const group of GROUPS) {
    if (group.tabs.some((t) => t.to === seg)) return { group, tab: seg };
  }
  return { group: GROUPS[0] };
}

/**
 * Only the row of tabs stays on screen while scrolling: the top bar and the
 * row of groups scroll away (the nav sticks at minus the groups' height).
 * The heights are measured, as both rows wrap on narrow screens, and given
 * to the stylesheet: --groups-h for that offset, --tabbar-h for what sits
 * under the stuck row (a tab's SectionNav).
 */
function useStickyHeights() {
  const nav = useRef<HTMLElement>(null);
  const groups = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const n = nav.current;
    const g = groups.current;
    if (!n || !g || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement.style;
    const set = () => {
      root.setProperty("--groups-h", `${g.offsetHeight}px`);
      root.setProperty("--tabbar-h", `${n.offsetHeight - g.offsetHeight}px`);
    };
    const ro = new ResizeObserver(set);
    ro.observe(n);
    ro.observe(g);
    set();
    return () => {
      ro.disconnect();
      root.removeProperty("--groups-h");
      root.removeProperty("--tabbar-h");
    };
  }, []);
  return { nav, groups };
}

/** Every group and its tabs, from the stuck tab row, so no one has to scroll back up to switch group. */
function TabMenu({ current, name }: { current: Group; name: (t: Tab) => string }) {
  const m = useT();
  const ref = useRef<HTMLDetailsElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const d = ref.current;
    if (d) d.open = false;
  }, [pathname]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const away = (ev: PointerEvent) => {
      if (d.open && !d.contains(ev.target as Node)) d.open = false;
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  const onKey = (ev: KeyboardEvent<HTMLDetailsElement>) => {
    if (ev.key === "Escape" && ref.current?.open) {
      ref.current.open = false;
      ref.current.querySelector("summary")?.focus();
    }
  };
  return (
    <details className="tab-menu" ref={ref} onKeyDown={onKey}>
      <summary aria-label={m.tabMenu(m[current.label])} title={m.tabMenu(m[current.label])}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </summary>
      <div className="tab-menu-pop">
        {GROUPS.map((g) => (
          <div key={g.key} className="tab-menu-group">
            <p className="tab-menu-title">{m[g.label]}</p>
            <ul>
              {g.tabs.map((t) => (
                <li key={t.to}>
                  <NavLink to={withSearch(t.to)} className={({ isActive }) => (isActive ? "active" : undefined)} onFocus={() => prefetchTab(t.to)} onPointerEnter={() => prefetchTab(t.to)}>
                    {name(t)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

export function Dashboard() {
  const { pathname, search } = useLocation();
  const sticky = useStickyHeights();
  const { group, tab } = groupOf(pathname);

  useEffect(() => {
    if (tab) lastTab[group.key] = tab;
  }, [group.key, tab]);
  // Noted while drawing (it is idempotent), so the links below already carry it.
  if (tab) rememberTab(tab, search);
  const m = useT();
  const tabName = (t: Tab) => (m[`tab_${t.to}` as keyof Messages] as string | undefined) ?? t.label;
  const current = group.tabs.find((t) => t.to === tab);
  const tabLabel = current ? tabName(current) : m.dashboard;
  useEffect(() => {
    document.title = `${tabLabel} · ${m.siteName}`;
    return () => { document.title = messages().siteName; };
  }, [tabLabel, m.siteName]);

  return (
    <div>
      <a href="#main" className="skip-link">{m.skipToContent}</a>
      <header className="topbar dash-topbar">
        <div className="wrap topbar-inner">
          <Link to="/" className="back-link">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M19 12H5M11 18l-6-6 6-6" />
            </svg>
            {m.overview}
          </Link>
          <Link to="/dashboard" className="brand">
            <svg className="mark" viewBox="0 0 24 24" fill="none" strokeWidth="1.6">
              <path d="M3 14c2-4 4-4 6 0s4 4 6 0 4-4 6 0" stroke="var(--wet)" />
              <path d="M4 18c2-3 4-3 6 0s4 3 6 0 4-3 6 0" stroke="var(--dry)" />
            </svg>
            {m.siteName}
          </Link>
          <div className="topbar-meta">
            <span>NMME ENSMEAN</span>
            <InstallButton />
            <LangToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <nav className="tabs" aria-label={m.dashboardSections} ref={sticky.nav}>
        <div className="wrap tab-groups" ref={sticky.groups}>
          {GROUPS.map((g) => (
            <Link
              key={g.key}
              to={withSearch((g.key === group.key ? tab : lastTab[g.key]) ?? g.tabs[0].to)}
              className={`tab-group${g.key === group.key ? " active" : ""}`}
              aria-current={g.key === group.key ? "true" : undefined}
              onPointerEnter={() => prefetchTab(lastTab[g.key] ?? g.tabs[0].to)}
              onFocus={() => prefetchTab(lastTab[g.key] ?? g.tabs[0].to)}
            >
              {m[g.label]}
              <span className="tab-group-count" aria-hidden="true">{g.tabs.length}</span>
            </Link>
          ))}
        </div>
        <div className="wrap tabs-inner">
          <TabMenu current={group} name={tabName} />
          {group.tabs.map((t) => (
            <NavLink key={t.to} to={t.to === tab ? { pathname: t.to, search } : withSearch(t.to)} className={({ isActive }) => `tab-btn${isActive ? " active" : ""}`}
              onPointerEnter={() => prefetchTab(t.to)} onFocus={() => prefetchTab(t.to)}>
              <span dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>` }} />
              <span>{tabName(t)}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <main id="main" className="wrap" tabIndex={-1}>
        {/* Each tab's own title is an h2; this names the page for screen readers. */}
        <h1 className="sr-only">{tabLabel}</h1>
        {m.englishOnly && !TRANSLATED.has(tab ?? "") && <p className="lang-note">{m.englishOnly}</p>}
        <ApiHealthBanner />
        <PageBoundary resetKey={pathname}>
          <Outlet />
        </PageBoundary>
      </main>
    </div>
  );
}
