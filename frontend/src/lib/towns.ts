// Ethiopian towns for the "Find a town" search: public/towns.json, built by
// scripts/38_build_towns.py from Wikidata (CC0) and GeoNames (CC BY 4.0).
// Downloaded the first time a search box is used, then kept.

export interface Town {
  name: string;
  lat: number;
  lon: number;
  /** Region name, or null in the area OCHA marks as contested. */
  region: string | null;
  pop: number;
  alts: string[];
}

export interface TownMatch {
  town: Town;
  /** The other spelling that matched, when the shown name did not. */
  via: string | null;
}

interface TownFile {
  regions: string[];
  towns: [string, number, number, number, number, string][];
}

type Indexed = Town & { keys: string[] };

let loading: Promise<Indexed[]> | null = null;

/** Lower case, no accents, letters and digits only: "Mek'ele" -> "mekele". */
export function norm(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function loadTowns(): Promise<Indexed[]> {
  loading ??= fetch("/towns.json")
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<TownFile>;
    })
    .then((f) =>
      f.towns.map(([name, lat, lon, region, pop, alts]) => {
        const other = alts ? alts.split("|") : [];
        return { name, lat, lon, region: region >= 0 ? f.regions[region] : null, pop, alts: other, keys: [name, ...other].map(norm) };
      }),
    )
    .catch((e: unknown) => {
      loading = null; // try again next time
      throw e;
    });
  return loading;
}

/**
 * Towns matching what was typed, best first: the name itself, then another
 * spelling, each starting with the text before containing it; larger towns
 * first within each. At most `limit`.
 */
export function searchTowns(towns: Indexed[], query: string, limit = 8): TownMatch[] {
  const q = norm(query);
  if (!q) return [];
  const scored: { t: Indexed; rank: number; via: string | null }[] = [];
  for (const t of towns) {
    let best = 99;
    let via: string | null = null;
    t.keys.forEach((k, i) => {
      const words = i === 0 ? t.name : t.alts[i - 1];
      const r = k === q ? 0 : k.startsWith(q) ? 1 : words.split(/[\s-]+/).some((w) => norm(w).startsWith(q)) ? 2 : k.includes(q) ? 3 : 99;
      const rank = r + (i === 0 ? 0 : 0.5); // the shown name wins a tie
      if (rank < best) {
        best = rank;
        via = i === 0 ? null : t.alts[i - 1];
      }
    });
    if (best < 99) scored.push({ t, rank: best, via });
  }
  scored.sort((a, b) => a.rank - b.rank || b.t.pop - a.t.pop || a.t.name.localeCompare(b.t.name));
  return scored.slice(0, limit).map(({ t, via }) => ({ town: t, via }));
}

/** A series for a point picked by name, shown under that name instead of its coordinates. */
export function named<T extends { place: { kind: string; name: string } }>(s: T | null, name: string | null | undefined): T | null {
  return s && name && s.place.kind === "point" ? { ...s, place: { ...s.place, name } } : s;
}
