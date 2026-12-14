/** 136 million, 2.1 million, 203,000, 9,800: as the backend words them. */
export function peopleText(n: number): string {
  if (n >= 1e6) return n < 1e8 ? `${(n / 1e6).toFixed(1)} million` : `${Math.round(n / 1e6)} million`;
  if (n >= 1000) {
    const step = n >= 1e5 ? 1000 : 100;
    return (Math.round(n / step) * step).toLocaleString("en-GB");
  }
  return Math.round(n >= 100 ? n / 10 : n) * (n >= 100 ? 10 : 1) + "";
}

/** Square kilometres to three significant figures: 191,000 km², 4,040 km², 87 km². */
export function areaText(km2: number): string {
  if (km2 >= 1000) {
    const step = 10 ** (String(Math.trunc(km2)).length - 3);
    return `${(Math.round(km2 / step) * step).toLocaleString("en-GB")} km²`;
  }
  return `${Math.round(km2).toLocaleString("en-GB")} km²`;
}
