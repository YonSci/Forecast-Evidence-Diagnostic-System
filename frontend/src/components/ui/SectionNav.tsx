import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useT } from "../../i18n";
import { useReducedMotion } from "../../hooks/useMediaQuery";

export interface NavItem {
  /** The id of the Section (or any element) it jumps to. */
  id: string;
  label: string;
}

/**
 * The in-page menu of a long tab: a row of links to its sections that stays
 * under the tab row while scrolling and marks the section in view. Sections
 * that appear later (once their data loads) are picked up as they come, as
 * the one in view is worked out from the page's positions on each scroll.
 */
/** Open a disclosure that is the target, or is marked to open inside it, so a jump lands on its content. */
function openIn(el: HTMLElement) {
  if (el instanceof HTMLDetailsElement) el.open = true;
  el.querySelectorAll<HTMLDetailsElement>("details[data-open-on-jump]").forEach((d) => {
    d.open = true;
  });
}

export function SectionNav({ items }: { items: NavItem[] }) {
  const m = useT();
  const reduce = useReducedMotion();
  const [active, setActive] = useState<string | undefined>(items[0]?.id);
  const navRef = useRef<HTMLElement>(null);
  const ids = items.map((i) => i.id).join(" ");

  useEffect(() => {
    const list = ids.split(" ");
    let frame = 0;
    const measure = () => {
      frame = 0;
      const nav = navRef.current;
      // The line a section must pass to count as the one being read: a little below this menu.
      const line = (nav ? nav.getBoundingClientRect().bottom : 0) + Math.min(160, window.innerHeight * 0.25);
      let current = list[0];
      for (const id of list) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      // At the foot of the page the last section counts, even when it is too short to reach the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        const last = [...list].reverse().find((id) => document.getElementById(id));
        if (last) current = last;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ids]);

  // Opened from a link that names a section (…#id): wait for it to be drawn
  // (its data may still be loading), open it if it is closed, and go there.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id || !ids.split(" ").includes(id)) return;
    let tries = 0;
    let timer = 0;
    const go = () => {
      const el = document.getElementById(id);
      if (el) {
        openIn(el);
        el.scrollIntoView({ block: "start" });
        return;
      }
      if (++tries < 60) timer = window.setTimeout(go, 150);
    };
    go();
    return () => window.clearTimeout(timer);
  }, [ids]);

  // On a phone the row scrolls sideways: keep the marked link in sight.
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    const row = link?.parentElement?.parentElement;
    if (!link || !row || row.scrollWidth <= row.clientWidth) return;
    const left = link.offsetLeft - row.clientWidth / 2 + link.offsetWidth / 2;
    row.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
  }, [active, reduce]);

  const jump = (ev: MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    ev.preventDefault();
    openIn(el);
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    if (el.hasAttribute("tabindex")) el.focus({ preventScroll: true });
    // Keep the choices in the address and add the section, so the link can be shared.
    history.replaceState(history.state, "", `${location.pathname}${location.search}#${id}`);
    setActive(id);
  };

  if (items.length < 2) return null;
  return (
    <nav className="section-nav" aria-label={m.onThisPage} ref={navRef}>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} aria-current={i.id === active ? "location" : undefined} onClick={(ev) => jump(ev, i.id)}>
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
