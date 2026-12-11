import { useEffect, useMemo, useRef, useState } from "react";
import type { Hovmoller as HovData } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { BinnedLegend } from "../maps/BinnedLegend";
import { ANOMALY_SCALE, binIndex } from "../../lib/sstRaster";
import { signed } from "../../lib/oceanFormat";

const WINDOWS = [12, 24, 48];
const LON_TICKS = [120, 150, 180, 210, 240, 270];
const NINO34: [number, number] = [190, 240];

function lonLabel(lon: number): string {
  if (lon === 180) return "180°";
  return lon < 180 ? `${lon}°E` : `${360 - lon}°W`;
}

/**
 * Equatorial SST anomaly by longitude (x) and month (y, newest at the
 * bottom): warm and cool water moving along the equator. Hover for values;
 * pick how many months to show.
 */
export function Hovmoller({ data }: { data: HovData }) {
  const [win, setWin] = useState(24);
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const n = Math.min(win, data.months.length);
  const months = useMemo(() => data.months.slice(-n), [data.months, n]);
  const grid = useMemo(() => data.anom.slice(-n), [data.anom, n]);
  const lons = data.lons;
  const lon0 = lons[0];
  const lon1 = lons[lons.length - 1];
  const dLon = lons.length > 1 ? lons[1] - lons[0] : 2;
  const xPct = (lon: number) => ((lon - (lon0 - dLon / 2)) / (lon1 - lon0 + dLon)) * 100;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    cv.width = lons.length;
    cv.height = grid.length;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(cv.width, cv.height);
    grid.forEach((row, r) =>
      row.forEach((v, c) => {
        const o = (r * cv.width + c) * 4;
        if (v == null) return; // land: transparent
        const bin = binIndex(v, ANOMALY_SCALE);
        if (bin === ANOMALY_SCALE.clearBin) return;
        const h = ANOMALY_SCALE.colors[bin];
        img.data[o] = parseInt(h.slice(1, 3), 16);
        img.data[o + 1] = parseInt(h.slice(3, 5), 16);
        img.data[o + 2] = parseInt(h.slice(5, 7), 16);
        img.data[o + 3] = 255;
      }),
    );
    ctx.putImageData(img, 0, 0);
  }, [grid, lons.length]);

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const c = Math.floor(((e.clientX - box.left) / box.width) * lons.length);
    const r = Math.floor(((e.clientY - box.top) / box.height) * grid.length);
    if (r >= 0 && r < grid.length && c >= 0 && c < lons.length) setHover({ r, c });
  };
  const hv = hover ? grid[hover.r]?.[hover.c] : null;
  const yearStarts = months.map((m, i) => ({ m, i })).filter(({ m }) => m.endsWith("-01"));
  const labelEvery = n > 24 ? 6 : 3;

  return (
    <div className="card hov-card">
      <div className="card-head">
        <div className="scope-toggle" role="group" aria-label="Months shown">
          {WINDOWS.filter((w) => w <= data.months.length).map((w) => (
            <button key={w} className={win === w ? "active" : ""} aria-pressed={win === w} onClick={() => setWin(w)}>
              {w} months
            </button>
          ))}
        </div>
        <div className="hov-readout" aria-live="polite">
          {hover && hv !== undefined ? (
            <>
              <b>{monthLabel(months[hover.r])}</b>, {lonLabel(lons[hover.c])}: {hv == null ? "land" : `${signed(hv, 1)} °C`}
            </>
          ) : (
            <span className="hint">Hover the chart for values</span>
          )}
        </div>
      </div>
      <div className="hov-frame">
        <div className="hov-yaxis" aria-hidden="true">
          {months.map((m, i) =>
            i % labelEvery === (n - 1) % labelEvery ? (
              <span key={m} style={{ top: `${((i + 0.5) / n) * 100}%` }}>{monthLabel(m, true)}</span>
            ) : null,
          )}
        </div>
        <div className="hov-plot" onMouseMove={onMove} onMouseLeave={() => setHover(null)}
          role="img" aria-label={`Equatorial SST anomaly by longitude, ${monthLabel(months[0])} to ${monthLabel(months[months.length - 1])}`}>
          <canvas ref={canvasRef} className="hov-canvas" />
          <div className="hov-nino" style={{ left: `${xPct(NINO34[0])}%`, width: `${xPct(NINO34[1]) - xPct(NINO34[0])}%` }}>
            <span>Niño 3.4</span>
          </div>
          <div className="hov-vline" style={{ left: `${xPct(180)}%` }} />
          {yearStarts.map(({ m, i }) => (
            <div key={m} className="hov-hline" style={{ top: `${(i / n) * 100}%` }} />
          ))}
          {hover && (
            <div className="hov-cursor" style={{ left: `${((hover.c + 0.5) / lons.length) * 100}%`, top: `${((hover.r + 0.5) / n) * 100}%` }} />
          )}
        </div>
        <div />
        <div className="hov-xaxis" aria-hidden="true">
          {LON_TICKS.filter((l) => l >= lon0 && l <= lon1).map((l) => (
            <span key={l} style={{ left: `${xPct(l)}%` }}>{lonLabel(l)}</span>
          ))}
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <BinnedLegend scale={ANOMALY_SCALE} title="SST anomaly, °C" />
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Sea-surface temperature anomaly averaged over {data.lat_band}, from Indonesia (left) to South America (right); newest month at
        the bottom ({data.source}, {data.base} base). Warm water spreading east along the equator is the signature of a growing
        El Niño; cool water returning from the west signals its end. Dashed lines: the Niño 3.4 region; solid line: the date line.
        Blank: within ±0.5 °C of normal.
      </p>
    </div>
  );
}
