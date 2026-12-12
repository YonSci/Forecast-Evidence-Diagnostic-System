import type { CSSProperties } from "react";
import type { EnsoPhase, EnsoStrength } from "../api/drivers";

// Warm/cool poles shared with the 12-month grid and the state cards; the
// neutral midpoint is the theme's soft gray, so it works in dark mode too.
export const WARM = "#b8292a";
export const COOL = "#1757ac";
export const STRENGTH_ORDER: EnsoStrength[] = ["weak", "moderate", "strong", "very strong"];
/** Mix of the pole into the neutral gray per strength class. */
export const SHADE: Record<EnsoStrength, number> = { weak: 0.22, moderate: 0.42, strong: 0.68, "very strong": 0.92 };

/** Background + readable text color for a phase at a strength. */
export function phaseFill(phase: EnsoPhase, strength: EnsoStrength | null): CSSProperties {
  if (phase === "Neutral" || !strength) return { background: "var(--neutral-soft)", color: "var(--ink)" };
  const t = SHADE[strength];
  return {
    background: `color-mix(in oklab, ${phase === "El Niño" ? WARM : COOL} ${Math.round(t * 100)}%, var(--neutral-soft))`,
    color: t > 0.55 ? "#ffffff" : "var(--ink)",
  };
}

export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "Very strong El Niño", "Neutral". */
export function phaseName(phase: EnsoPhase, strength: EnsoStrength | null): string {
  return phase === "Neutral" ? "Neutral" : `${strength ? capitalize(strength) + " " : ""}${phase}`;
}

/** A season's ENSO phase as a color (neutral and unknown in the neutral ink). */
export function ensoColor(e: string | null): string {
  return e === "El Niño" ? WARM : e === "La Niña" ? COOL : "var(--neutral-ev)";
}
