import { useEffect, useMemo, useRef, useState } from "react";
import { getJson } from "../../api/client";
import type { SstMap, SstMapDomain, SstMapRes } from "../../api/drivers";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "./AnomalyLeafletMap";
import { renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { signed } from "../../lib/oceanFormat";

type Field = "anom" | "sst";
interface Frame {
  start: string;
  map: SstMap;
  url: { anom: string; sst: string };
}

const LENGTHS: Record<SstMapRes, number[]> = { week: [8, 13, 26], month: [6, 12, 24] };
const SPEEDS = [
  { label: "Slow", ms: 1400 },
  { label: "Normal", ms: 800 },
  { label: "Fast", ms: 400 },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shiftDay(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function shiftMonth(iso: string, months: number): string {
  const [y, m] = iso.split("-").map(Number);
  const i = y * 12 + (m - 1) + months;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
}

function frameLabel(m: SstMap): string {
  const [y, mo, d] = m.label_date.split("-").map(Number);
  return m.res === "week" ? `Week of ${d} ${MONTHS[mo - 1]} ${y}` : `${MONTHS[mo - 1]} ${y}`;
}

/**
 * The SST map as an animation: the last N weeks or months up to `end`,
 * loaded one frame at a time (each new period is fetched from NOAA once,
 * then cached by the API), drawn once per frame, then played, paused or
 * scrubbed.
 */
export function SstAnimation({ res, end, domain, field, scales, height }: {
  res: SstMapRes;
  end: string;
  domain: SstMapDomain;
  field: Field;
  scales: Record<Field, BinScale>;
  height: number;
}) {
  const [length, setLength] = useState(LENGTHS[res][1]);
  const [frames, setFrames] = useState<(Frame | null)[]>([]);
  const [failed, setFailed] = useState(0);
  const [loadingIdx, setLoadingIdx] = useState<number | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);
  const timer = useRef<number | null>(null);

  const n = LENGTHS[res].includes(length) ? length : LENGTHS[res][1];
  // Oldest first.
  const starts = useMemo(
    () => Array.from({ length: n }, (_, k) => (res === "week" ? shiftDay(end, -7 * (n - 1 - k)) : shiftMonth(end, -(n - 1 - k)))),
    [res, end, n],
  );

  // Load frames in order; each one is usable as soon as it arrives.
  useEffect(() => {
    let cancelled = false;
    setFrames(Array(starts.length).fill(null));
    setFailed(0);
    setPos(starts.length - 1);
    setPlaying(false);
    (async () => {
      // newest first, so the current period appears straight away
      for (let k = starts.length - 1; k >= 0; k--) {
        if (cancelled) return;
        setLoadingIdx(k);
        try {
          const map = await getJson<SstMap>("/api/drivers/sst-map", { res, start: starts[k], domain });
          if (cancelled) return;
          const url = {
            anom: renderRaster(map.anom, map.lats, map.lons, map.bounds, scales.anom),
            sst: renderRaster(map.sst, map.lats, map.lons, map.bounds, scales.sst),
          };
          setFrames((prev) => {
            const next = [...prev];
            next[k] = { start: starts[k], map, url };
            return next;
          });
        } catch {
          if (!cancelled) setFailed((f) => f + 1);
        }
      }
      if (!cancelled) setLoadingIdx(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [starts, res, domain, scales]);

  const ready = frames.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  const loaded = ready.length;

  useEffect(() => {
    if (!playing || loaded < 2) return;
    timer.current = window.setTimeout(() => {
      // next loaded frame after pos, wrapping
      const next = ready.find((i) => i > pos) ?? ready[0];
      setPos(next);
    }, pos === ready[ready.length - 1] ? speed * 2 : speed);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [playing, pos, ready, loaded, speed]);

  const frame = frames[pos] ?? (ready.length ? frames[ready[ready.length - 1]] : null);
  const overlay: OverlayInfo | null = frame ? { available: true, url: frame.url[field], bounds: frame.map.bounds, unit: "°C" } : null;
  const grid: GridResponse | null = useMemo(
    () => (frame ? { lats: frame.map.lats, lons: frame.map.lons, values: frame.map[field], unit: "°C" } : null),
    [frame, field],
  );
  const n34 = frame?.map.box_means.nino34?.[field];

  return (
    <div className="sst-anim">
      <div className="sst-anim-bar">
        <button type="button" className="btn sst-anim-play" onClick={() => setPlaying((p) => !p)} disabled={loaded < 2}
          aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚ Pause" : "▶ Play"}
        </button>
        <input type="range" min={0} max={starts.length - 1} step={1} value={pos} aria-label="Frame"
          onChange={(e) => { setPlaying(false); setPos(Number(e.target.value)); }} />
        <div className="sst-anim-label">
          <b>{frame ? frameLabel(frame.map) : "Loading…"}</b>
          {n34 != null && <span className="hint"> · Niño 3.4 {field === "anom" ? `${signed(n34, 1)} °C` : `${n34.toFixed(1)} °C`}</span>}
        </div>
      </div>
      <div className="sst-anim-opts">
        <div className="chip-toggle" role="group" aria-label="Length">
          {LENGTHS[res].map((l) => (
            <button key={l} className={n === l ? "on" : undefined} aria-pressed={n === l} onClick={() => setLength(l)}>
              Last {l} {res === "week" ? "weeks" : "months"}
            </button>
          ))}
        </div>
        <div className="chip-toggle" role="group" aria-label="Speed">
          {SPEEDS.map((s) => (
            <button key={s.label} className={speed === s.ms ? "on" : undefined} aria-pressed={speed === s.ms} onClick={() => setSpeed(s.ms)}>
              {s.label}
            </button>
          ))}
        </div>
        <span className="hint" aria-live="polite">
          {loadingIdx != null
            ? `Loading ${loaded + failed + 1} of ${starts.length}… periods nobody has viewed yet take 10–40 s each; play starts with what has loaded.`
            : `${loaded} of ${starts.length} frames${failed ? ` (${failed} unavailable)` : ""}.`}
        </span>
      </div>
      <div className="sst-anim-ticks" aria-hidden="true">
        {frames.map((f, i) => (
          <span key={i} className={`${f ? "ok" : ""}${i === pos ? " cur" : ""}`} />
        ))}
      </div>
      <AnomalyLeafletMap overlay={overlay} grid={grid} height={height} hideLegend signedValues={field === "anom"} label={`Animated sea surface temperature${field === "anom" ? " anomaly" : ""} map`} emptyReason="Loading the first frame…" />
    </div>
  );
}
