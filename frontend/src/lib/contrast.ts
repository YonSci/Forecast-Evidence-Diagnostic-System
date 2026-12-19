// Readable text on colour-mixed cells (ENSO strength chips, anomaly heat
// tables, the ENSO/IOD odds grid). A cell's colour is a pole colour mixed
// into the theme's neutral gray or surface; its text must reach WCAG AA
// (4.5:1) at every strength. A fixed switch to white text cannot: in the
// middle of the scale neither white nor the theme's ink passes. So the mix
// is worked out here for both themes (as the CSS color-mix(in oklab) does)
// and each gets the first of the theme's ink, white or black that passes.
// The text colour then follows the theme through --dark (tokens.css).
import type { CSSProperties } from "react";

// The mix bases, as in tokens.css: --neutral-soft and --surface-2, light and dark.
const BASES = {
  neutral: { light: "#E9ECEF", dark: "#1B2434" },
  surface: { light: "#FFFFFF", dark: "#141D2E" },
} as const;
const INK = { light: "#0E1420", dark: "#EAF0F6" } as const;
const AA = 4.5;

type Rgb = [number, number, number];

function hexRgb(h: string): Rgb {
  const s = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as Rgb;
}

function rgbHex(c: Rgb): string {
  return "#" + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function toOklab(rgb: Rgb): Rgb {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]: Rgb): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => toSrgb(Math.min(1, Math.max(0, v)))) as Rgb;
}

/** `color-mix(in oklab, a t, b)` as a hex colour (t from 0 to 1). */
export function mixOklab(a: string, b: string, t: number): string {
  const A = toOklab(hexRgb(a));
  const B = toOklab(hexRgb(b));
  return rgbHex(fromOklab([0, 1, 2].map((i) => A[i] * t + B[i] * (1 - t)) as Rgb));
}

function luminance(h: string): number {
  const [r, g, b] = hexRgb(h).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two hex colours. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** The first of `prefer`, white or black that reaches AA on `bg` (else the better of white and black). */
export function readableOn(bg: string, prefer: string): string {
  for (const c of [prefer, "#FFFFFF", "#000000"]) if (contrast(c, bg) >= AA) return c;
  return contrast("#FFFFFF", bg) >= contrast("#000000", bg) ? "#FFFFFF" : "#000000";
}

/**
 * Background and text for `pole` mixed `t` (0–1) into the theme's neutral
 * gray or surface: the background as CSS color-mix (it follows the theme),
 * the text the readable colour for that mix in each theme.
 */
export function mixFill(pole: string, t: number, base: keyof typeof BASES = "neutral"): CSSProperties {
  const pct = Math.round(Math.min(Math.max(t, 0), 1) * 100);
  const light = readableOn(mixOklab(pole, BASES[base].light, pct / 100), INK.light);
  const dark = readableOn(mixOklab(pole, BASES[base].dark, pct / 100), INK.dark);
  return {
    background: `color-mix(in oklab, ${pole} ${pct}%, var(--${base === "neutral" ? "neutral-soft" : "surface-2"}))`,
    color: light === dark ? light : `color-mix(in srgb, ${dark} calc(var(--dark) * 100%), ${light})`,
  };
}
