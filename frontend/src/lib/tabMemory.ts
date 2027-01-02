// What the dashboard remembers between tabs for the session: each tab's
// address when last left (so the menu returns to the view left there), and
// the choices the four Season monitoring tabs share, so a season, year,
// region or place picked on one opens the others on it.
//
// Season so far, Onset and Dry spells share season, year, region and place.
// The Drought monitor has no season or region view (its SPI is by month and
// point), so it shares only a point or town; a region picked elsewhere is
// kept while it is open and handed on to the other three.

const lastSearch: Record<string, string> = {};

const SEASON_TABS = new Set(["season", "onset", "dry-spells"]);
const DROUGHT = "drought";
const PLACE_KEYS = ["region", "lat", "lon", "place"] as const;
const SEASON_KEYS = ["season", "year", ...PLACE_KEYS] as const;
const POINT_KEYS = ["lat", "lon", "place"] as const;

type Key = (typeof SEASON_KEYS)[number];
let carried: Partial<Record<Key, string>> = {};
// Nothing is carried until one of the four tabs has been opened.
let seen = false;

/** Whether the tab takes part in the shared Season choices. */
export function sharesSeasonChoices(tab: string): boolean {
  return SEASON_TABS.has(tab) || tab === DROUGHT;
}

/**
 * Note the address of the tab in view. Idempotent, so the shell can call it
 * while drawing, and its menu links are right in the same pass.
 */
export function rememberTab(tab: string, search: string): void {
  lastSearch[tab] = search;
  if (!sharesSeasonChoices(tab)) return;
  const q = new URLSearchParams(search);
  const next = { ...carried };
  const take = (k: Key) => {
    const v = q.get(k);
    if (v) next[k] = v;
    else delete next[k];
  };
  if (tab === DROUGHT) {
    if (q.get("lat") && q.get("lon")) {
      delete next.region;
      POINT_KEYS.forEach(take);
    } else if (next.lat) {
      // The point was cleared here; a region chosen elsewhere stays.
      POINT_KEYS.forEach((k) => delete next[k]);
    }
  } else {
    SEASON_KEYS.forEach(take);
  }
  carried = next;
  seen = true;
}

/** The address to open a tab with: as last left, with the shared Season choices on it. */
export function tabSearch(tab: string): string {
  const base = lastSearch[tab] ?? "";
  if (!seen || !sharesSeasonChoices(tab)) return base;
  const q = new URLSearchParams(base);
  const keys = tab === DROUGHT ? POINT_KEYS : SEASON_KEYS;
  for (const k of keys) {
    q.delete(k);
    const v = carried[k];
    if (v) q.set(k, v);
  }
  // Drought has no region view: a region passes through it, not into its address.
  if (tab === DROUGHT) q.delete("region");
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** A link target for a dashboard tab, e.g. from one Season tab's text to another. */
export function tabLink(tab: string): { pathname: string; search: string } {
  return { pathname: `/dashboard/${tab}`, search: tabSearch(tab) };
}
