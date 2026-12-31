import { Link } from "react-router-dom";
import { useT } from "../../i18n";
import { LangToggle } from "../ui/LangToggle";
import { ThemeToggle } from "../ui/ThemeToggle";

/** The landing page's sticky top bar: the name, links to its sections, the language and theme, and the dashboard. */
export function HomeNav() {
  const m = useT();
  const links: [string, string][] = [
    ["#explore", m.navExplore],
    ["#record", m.navRecord],
    ["#changes", m.navChanges],
    ["#how", m.navHow],
  ];
  return (
    <header className="home-nav">
      <div className="wrap home-nav-inner">
        <Link to="/" className="home-brand" aria-label={m.siteName}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M2 14c2.5-2.2 4.5-2.2 7 0s4.5 2.2 7 0 4.5-2.2 6-1" />
            <path d="M2 19c2.5-2.2 4.5-2.2 7 0s4.5 2.2 7 0 4.5-2.2 6-1" opacity="0.5" />
            <circle cx="17" cy="6" r="3" />
          </svg>
          <span>{m.siteName}</span>
        </Link>
        <nav className="home-nav-links" aria-label={m.navLabel}>
          {links.map(([href, label]) => (
            <a key={href} href={href}>
              {label}
            </a>
          ))}
        </nav>
        <div className="home-nav-tools">
          <LangToggle />
          <ThemeToggle />
          <Link className="btn btn-primary btn-sm" to="/dashboard">
            {m.dashboard}
          </Link>
        </div>
      </div>
    </header>
  );
}
