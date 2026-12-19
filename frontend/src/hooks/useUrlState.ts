import { useCallback, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

/**
 * A tab's choices kept in the address (?season=belg&year=2024&region=ETH.002),
 * so reloading the page, the back button or a shared link opens the same view.
 * The address is the only copy of each choice: values are read from it on
 * every render and every change rewrites it in place (no new history entry
 * per click). A choice left at its default is left out of the address, and a
 * missing or malformed value falls back to the default.
 */

export interface Codec<T> {
  /** The value for this raw string; null when the key is absent. */
  parse: (raw: string | null) => T;
  /** The string to put in the address; null leaves the key out (the default). */
  format: (value: T) => string | null;
}

type Patch = Record<string, string | null>;

// Changes made in the same event (pick a season, then reset the year) build
// on each other rather than on the address React last rendered.
let pending: string | null = null;

function current(): URLSearchParams {
  return new URLSearchParams(pending ?? window.location.search);
}

/** Change several keys of the address at once; null removes a key. */
export function useUrlPatch(): (patch: Patch) => void {
  const navigate = useNavigate();
  return useCallback(
    (patch: Patch) => {
      const before = current();
      const next = new URLSearchParams(before);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const search = next.toString();
      if (search === before.toString()) return;
      pending = search ? `?${search}` : "";
      queueMicrotask(() => {
        pending = null;
      });
      navigate({ search: pending, hash: window.location.hash }, { replace: true, preventScrollReset: true });
    },
    [navigate],
  );
}

/**
 * One choice kept in the address under `key`. `codec` must be stable
 * (defined once, outside the component) so the setter keeps its identity.
 */
export function useUrlState<T>(key: string, codec: Codec<T>): [T, (value: T | ((prev: T) => T)) => void] {
  const [params] = useSearchParams();
  const raw = params.get(key);
  const value = useMemo(() => codec.parse(raw), [codec, raw]);
  const patch = useUrlPatch();
  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      const next = typeof v === "function" ? (v as (prev: T) => T)(codec.parse(current().get(key))) : v;
      patch({ [key]: codec.format(next) });
    },
    [codec, key, patch],
  );
  return [value, set];
}

// --------------------------------------------------------------------------
// Codecs

/** One of a fixed list of strings, the default left out of the address. */
export function oneOf<T extends string>(allowed: readonly T[], fallback: T): Codec<T> {
  return {
    parse: (raw) => (raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback),
    format: (v) => (v === fallback ? null : v),
  };
}

/** One of a fixed list of strings, or null (absent) for the page's own default. */
export function oneOfOrNull<T extends string>(allowed: readonly T[]): Codec<T | null> {
  return {
    parse: (raw) => (raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : null),
    format: (v) => v,
  };
}

/** A whole number in [min, max], or null (absent) for the page's own default. */
export function intOrNull(min: number, max: number): Codec<number | null> {
  return {
    parse: (raw) => {
      if (raw === null || !/^-?\d+$/.test(raw)) return null;
      const n = Number(raw);
      return n >= min && n <= max ? n : null;
    },
    format: (v) => (v === null ? null : String(v)),
  };
}

/** One of a fixed list of numbers, the default left out of the address. */
export function numberOf<T extends number>(allowed: readonly T[], fallback: T): Codec<T> {
  return {
    parse: (raw) => {
      const n = Number(raw);
      return raw !== null && (allowed as readonly number[]).includes(n) ? (n as T) : fallback;
    },
    format: (v) => (v === fallback ? null : String(v)),
  };
}

/** Free text (a search box), empty left out of the address. */
export const text: Codec<string> = {
  parse: (raw) => (raw ?? "").slice(0, 200),
  format: (v) => (v.trim() ? v : null),
};

/** A year-month like 2026-10, or null (absent) for the latest. */
export const monthOrNull: Codec<string | null> = {
  parse: (raw) => (raw !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null),
  format: (v) => v,
};

/** A list of years, comma-separated, or null (absent). */
export const yearsOrNull: Codec<number[] | null> = {
  parse: (raw) => {
    if (!raw) return null;
    const ys = raw.split(",").map(Number);
    return ys.length && ys.length <= 80 && ys.every((y) => Number.isInteger(y) && y >= 1850 && y <= 2200) ? ys : null;
  },
  format: (v) => (v && v.length ? v.join(",") : null),
};

/** An administrative region code (ETH.001), or "ET" (absent) for all of Ethiopia. */
export const regionCode: Codec<string> = {
  parse: (raw) => (raw && /^ETH\.\d{3}$/.test(raw) ? raw : "ET"),
  format: (v) => (v === "ET" ? null : v),
};

/** A region code, or null (absent) for none picked. */
export const regionOrNull: Codec<string | null> = {
  parse: (raw) => (raw && /^ETH\.\d{3}$/.test(raw) ? raw : null),
  format: (v) => v,
};

// --------------------------------------------------------------------------
// A clicked point on a map: ?lat=9.012&lon=38.746

function coord(raw: string | null, lim: number): number | null {
  if (raw === null || !/^-?\d+(\.\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Math.abs(n) <= lim ? n : null;
}

const round3 = (n: number) => String(Math.round(n * 1000) / 1000);

/** A town's name for a point picked by name (?place=Gondar): letters, spaces and ' . ( ) - only. */
function placeName(raw: string | null): string | null {
  return raw && raw.length <= 60 && /^[\p{L}\p{M}][\p{L}\p{M} '\u2019.()-]*$/u.test(raw) ? raw : null;
}

/**
 * A map point kept as lat & lon, or null when none is picked, and the town's
 * name when it was picked by name (a map click clears the name).
 */
export function useUrlPoint(): [[number, number] | null, (p: [number, number] | null, name?: string) => void, string | null] {
  const [params] = useSearchParams();
  const lat = coord(params.get("lat"), 90);
  const lon = coord(params.get("lon"), 180);
  const point = useMemo<[number, number] | null>(() => (lat !== null && lon !== null ? [lat, lon] : null), [lat, lon]);
  const name = point ? placeName(params.get("place")) : null;
  const patch = useUrlPatch();
  const set = useCallback(
    (p: [number, number] | null, n?: string) =>
      patch(p ? { lat: round3(p[0]), lon: round3(p[1]), place: n ?? null } : { lat: null, lon: null, place: null }),
    [patch],
  );
  return [point, set, name];
}

export interface Place {
  region?: string;
  lat?: number;
  lon?: number;
  /** The town's name, for a point picked by name. */
  name?: string;
}

/**
 * Ethiopia ({}), one region ({region}) or a point ({lat, lon}, with the
 * town's name when picked by name), kept as ?region= or ?lat=&lon=[&place=]
 * (never both).
 */
export function useUrlPlace(): [Place, (p: Place) => void] {
  const [params] = useSearchParams();
  const region = regionOrNull.parse(params.get("region"));
  const lat = coord(params.get("lat"), 90);
  const lon = coord(params.get("lon"), 180);
  const name = placeName(params.get("place"));
  const place = useMemo<Place>(() => {
    if (region) return { region };
    if (lat !== null && lon !== null) return name ? { lat, lon, name } : { lat, lon };
    return {};
  }, [region, lat, lon, name]);
  const patch = useUrlPatch();
  const set = useCallback(
    (p: Place) =>
      patch({
        region: p.region ?? null,
        lat: p.region === undefined && p.lat !== undefined ? round3(p.lat) : null,
        lon: p.region === undefined && p.lon !== undefined ? round3(p.lon) : null,
        place: p.region === undefined && p.lat !== undefined && p.name ? p.name : null,
      }),
    [patch],
  );
  return [place, set];
}

/**
 * A short key (letters, digits, . _ -) from a list only known at run time
 * (e.g. from /api/meta), the default left out of the address. The page
 * still checks it against that list.
 */
export function word(fallback: string): Codec<string> {
  return {
    parse: (raw) => (raw !== null && /^[\w.-]{1,40}$/.test(raw) ? raw : fallback),
    format: (v) => (v === fallback ? null : v),
  };
}
