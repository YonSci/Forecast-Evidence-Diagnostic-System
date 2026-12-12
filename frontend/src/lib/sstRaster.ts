// Client-side rendering of the OISST map grids (GET /api/drivers/sst-map)
// into a PNG data URL for Leaflet's ImageOverlay, plus the binned color
// scales and their legends. Drawn here rather than server-side so the
// anomaly/absolute toggle is instant and the backend needs no plotting stack.

export interface BinScale {
  /** Bin edges, ascending. Values below edges[0] / at or above the last edge
   * fall in the open-ended first / last bin, so colors.length === edges.length + 1. */
  edges: number[];
  colors: string[];
  /** Bin index drawn fully transparent (the near-zero anomaly band), if any. */
  clearBin?: number;
  signed: boolean;
}

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: number[]): string {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

/** `n` colors evenly spaced along a piecewise-linear ramp through `stops`. */
export function ramp(stops: string[], n: number): string[] {
  const rgb = stops.map(hexToRgb);
  return Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * (rgb.length - 1);
    const k = Math.min(Math.floor(t), rgb.length - 2);
    const f = t - k;
    return rgbToHex(rgb[k].map((a, c) => a + (rgb[k + 1][c] - a) * f));
  });
}

// Diverging blue <- clear -> red (ColorBrewer RdBu poles, extended one step
// each way so a +6 °C coastal Niño 1+2 still reads darker than +4). Same
// fixed scale for every year and week, so stacked maps compare directly.
export const ANOMALY_SCALE: BinScale = {
  edges: [-5, -4, -3, -2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2, 3, 4, 5],
  colors: [
    "#04224a", "#0b3a73", "#2166ac", "#4393c3", "#7ab4d6", "#a9cfe5", "#d6e7f2",
    "#f7f7f7",
    "#fddbc7", "#f6b394", "#ef8a62", "#d6604d", "#b2182b", "#860c22", "#560516",
  ],
  clearBin: 7,
  signed: true,
};

// Sequential, one direction of lightness (yellow -> deep red); 1 °C bins.
export const SST_SCALE: BinScale = {
  edges: Array.from({ length: 17 }, (_, i) => 16 + i), // 16 ... 32
  colors: ramp(["#ffffd4", "#fee391", "#fec44f", "#fe9929", "#ec7014", "#cc4c02", "#993404", "#5c1f02"], 18),
  signed: false,
};

export function binIndex(v: number, scale: BinScale): number {
  let i = 0;
  while (i < scale.edges.length && v >= scale.edges[i]) i++;
  return i;
}

const mercY = (latDeg: number) => Math.log(Math.tan(Math.PI / 4 + (latDeg * Math.PI) / 360));
const invMercY = (y: number) => (Math.atan(Math.sinh(y)) * 180) / Math.PI;

/**
 * Paints `values` (rows = ascending `lats`, cols = ascending `lons`, regular
 * spacing) into a PNG whose pixel rows are spaced in Web Mercator, so Leaflet's
 * linear ImageOverlay stretch puts every row at its true latitude. A plain
 * equirectangular image would sit up to ~1° off at 15° latitude.
 */
export function renderRaster(
  values: (number | null)[][],
  lats: number[],
  lons: number[],
  bounds: [[number, number], [number, number]],
  scale: BinScale,
  /** Image pixels per grid column: 2 suits the wide SST grids; a small
   * national grid needs more, or the browser's smoothing blurs the cells. */
  pxPerCell = 2,
): string {
  const [[south], [north]] = bounds;
  const dLat = lats.length > 1 ? lats[1] - lats[0] : 0.5;
  const width = Math.min(lons.length * pxPerCell, 1600);
  const lonSpanRad = ((lons[lons.length - 1] - lons[0] + (lons[1] - lons[0])) * Math.PI) / 180;
  const yN = mercY(north);
  const yS = mercY(south);
  const height = Math.max(1, Math.round((width * (yN - yS)) / lonSpanRad));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(width, height);
  const palette = scale.colors.map(hexToRgb);

  for (let r = 0; r < height; r++) {
    const lat = invMercY(yN - ((r + 0.5) / height) * (yN - yS));
    const i = Math.round((lat - lats[0]) / dLat);
    if (i < 0 || i >= lats.length) continue;
    const row = values[i];
    for (let c = 0; c < width; c++) {
      const v = row[Math.min(Math.floor((c * lons.length) / width), lons.length - 1)];
      if (v == null) continue;
      const b = binIndex(v, scale);
      if (b === scale.clearBin) continue;
      const [R, G, B] = palette[b];
      const o = (r * width + c) * 4;
      img.data[o] = R;
      img.data[o + 1] = G;
      img.data[o + 2] = B;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}
