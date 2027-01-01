import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { OceanIndices } from "../../api/drivers";
import type { EnsoOutlook } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { signed } from "../../lib/oceanFormat";
import { months, useLang, useT } from "../../i18n";
import { useReducedMotion } from "../../hooks/useMediaQuery";

type Load<T> = { data: T | null; loading: boolean; error: string | null };
type Key = "nino34" | "dmi";
type Series = (number | null)[];

/** What the chart draws; every number in it eases from one ocean to the other. */
interface Frame {
  obs: Series;
  mean: Series;
  models: Series[];
  lo: Series;
  hi: Series;
  thr: number;
  top: number;
}

const N_OBS = 24; // months of observations before the forecast
const W = 640;
const H = 290;
const PAD = { l: 38, r: 14, t: 14, b: 28 };
const TWEEN_MS = 450;

const monthIndex = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return y * 12 + m - 1;
};

function buildFrame(obs: Series, mean: Series, models: Series[], thr: number): Frame {
  const lo = mean.map((_, j) => {
    const vs = models.map((s) => s[j]).filter((v): v is number => v != null);
    return vs.length ? Math.min(...vs) : null;
  });
  const hi = mean.map((_, j) => {
    const vs = models.map((s) => s[j]).filter((v): v is number => v != null);
    return vs.length ? Math.max(...vs) : null;
  });
  const all = [...obs, ...mean, ...lo, ...hi].filter((v): v is number => v != null).map(Math.abs);
  // Symmetric about zero, to the next half degree, never tighter than the threshold plus a margin.
  const top = Math.max(Math.ceil(Math.max(0, ...all) * 2) / 2, Math.ceil((thr + 0.5) * 2) / 2);
  return { obs, mean, models, lo, hi, thr, top };
}

const mix = (a: number | null, b: number | null, e: number) => (a == null || b == null ? b : a + (b - a) * e);
const mixS = (a: Series, b: Series, e: number) => b.map((v, i) => mix(a[i] ?? null, v, e));

function sameShape(a: Frame, b: Frame) {
  return a.obs.length === b.obs.length && a.mean.length === b.mean.length && a.models.length === b.models.length;
}

/** Eases from the frame on screen to `target` (a jump with reduced motion or a different shape). */
function useTween(target: Frame | null, reduce: boolean): Frame | null {
  const [cur, setCur] = useState<Frame | null>(target);
  const shown = useRef<Frame | null>(target);
  useEffect(() => {
    const from = shown.current;
    if (!target || !from || reduce || !sameShape(from, target)) {
      shown.current = target;
      setCur(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / TWEEN_MS);
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      const f: Frame = {
        obs: mixS(from.obs, target.obs, e),
        mean: mixS(from.mean, target.mean, e),
        models: target.models.map((s, i) => mixS(from.models[i], s, e)),
        lo: mixS(from.lo, target.lo, e),
        hi: mixS(from.hi, target.hi, e),
        thr: from.thr + (target.thr - from.thr) * e,
        top: from.top + (target.top - from.top) * e,
      };
      shown.current = f;
      setCur(f);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, reduce]);
  return cur;
}

/** A path through the points, broken where a value is missing. */
function line(xs: number[], ys: (number | null)[]): string {
  let d = "";
  let pen = false;
  ys.forEach((y, i) => {
    if (y == null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${xs[i].toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  });
  return d;
}

/**
 * The landing page's live chart: the last two years of Niño 3.4 (or the DMI)
 * with NMME's forecast plume -- each model, their range and their mean --
 * against the El Niño / La Niña (positive / negative IOD) thresholds.
 */
export function OceanChart({ ix, out }: { ix: Load<OceanIndices>; out: Load<EnsoOutlook> }) {
  const m = useT();
  const lang = useLang();
  const reduce = useReducedMotion();
  const [pacific, setPacific] = useState(true);
  const [sel, setSel] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const readoutId = useId();
  const key: Key = pacific ? "nino34" : "dmi";

  // Observed months: the monthly indices, or the outlook's own observed months if they did not load.
  const observed = useMemo(() => {
    if (ix.data) return { months: ix.data.monthly.months.slice(-N_OBS), nino34: ix.data.monthly.anom.nino34.slice(-N_OBS), dmi: ix.data.monthly.anom.dmi.slice(-N_OBS) };
    const o = out.data?.observed;
    return o ? { months: o.months, nino34: o.nino34, dmi: o.dmi } : null;
  }, [ix.data, out.data]);

  const fc = out.data;
  const target = useMemo(() => {
    if (!observed) return null;
    const thr = (pacific ? fc?.threshold : fc?.iod_threshold) ?? 0;
    return buildFrame(observed[key], fc ? fc.mean[key] : [], fc ? fc.models.map((s) => s[key]) : [], thr);
  }, [observed, fc, key, pacific]);
  const f = useTween(target, reduce);

  if (!observed || !f) {
    return (
      <div className="ocean-card ocean-card-wait">
        <span className="snap-wait">{ix.error && out.error ? "–" : m.loading}</span>
      </div>
    );
  }

  // Where each month sits: observed months then the forecast's target months.
  const targets = fc?.targets ?? [];
  const allMonths = [...observed.months, ...targets];
  const m0 = monthIndex(allMonths[0]);
  const m1 = Math.max(monthIndex(allMonths[allMonths.length - 1]), m0 + 1);
  const xOf = (ym: string) => PAD.l + ((monthIndex(ym) - m0) / (m1 - m0)) * (W - PAD.l - PAD.r);
  const yOf = (v: number) => PAD.t + ((f.top - v) / (2 * f.top)) * (H - PAD.t - PAD.b);
  const yN = (v: number | null) => (v == null ? null : yOf(v));
  const xo = observed.months.map(xOf);
  const xt = targets.map(xOf);
  // The forecast starts from the last observation, so the two join.
  const lastAt = (s: Series) => s.reduce<number>((k, v, i) => (v != null ? i : k), -1);
  const lastObsAt = lastAt(f.obs);
  const lastObs = lastObsAt >= 0 ? f.obs[lastObsAt] : null;
  const joinX = lastObsAt >= 0 ? [xo[lastObsAt]] : [];
  const joinY: Series = lastObsAt >= 0 ? [lastObs] : [];
  const bx = [...joinX, ...xt];
  const bHi = [...joinY, ...f.hi];
  const bLo = [...joinY, ...f.lo];
  const inBand = bx.map((_, i) => i).filter((i) => bHi[i] != null && bLo[i] != null);
  const pt = (i: number, v: number | null) => `${bx[i].toFixed(1)} ${yOf(v as number).toFixed(1)}`;
  const band =
    inBand.length > 1
      ? `M${inBand.map((i) => pt(i, bHi[i])).join("L")}L${[...inBand].reverse().map((i) => pt(i, bLo[i])).join("L")}Z`
      : "";
  const nowX = xt.length && joinX.length ? (joinX[0] + xt[0]) / 2 : null;

  const step = f.top > 2 ? 1 : 0.5;
  const ticks: number[] = [];
  for (let v = -Math.floor(f.top / step) * step; v <= f.top + 1e-9; v += step) ticks.push(Number(v.toFixed(2)));
  const xLabels = allMonths.filter((ym) => ym.endsWith("-01") || ym.endsWith("-07"));

  // The points the crosshair steps through: every observed month, then every target month.
  const pts = [
    ...observed.months.map((ym, i) => ({ ym, x: xo[i], v: target?.obs[i] ?? null, obs: true, lo: null as number | null, hi: null as number | null })),
    ...targets.map((ym, j) => ({ ym, x: xt[j], v: target?.mean[j] ?? null, obs: false, lo: target?.lo[j] ?? null, hi: target?.hi[j] ?? null })),
  ].filter((p) => p.v != null);
  const cur = sel != null ? pts[Math.min(sel, pts.length - 1)] : null;
  const mon = (ym: string) => months(monthLabel(ym), lang);
  const fmt = (v: number | null) => signed(v, 1);

  const name = pacific ? "Niño 3.4" : "DMI";
  const tObs = target ? lastAt(target.obs) : -1;
  const tEnd = target ? lastAt(target.mean) : -1;
  const summary = m.chartSummary(
    name,
    fmt(tObs >= 0 ? target!.obs[tObs] : null),
    tObs >= 0 ? mon(observed.months[tObs]) : "",
    tEnd >= 0 ? fmt(target!.mean[tEnd]) : null,
    tEnd >= 0 ? mon(targets[tEnd]) : "",
  );

  const near = (clientX: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !pts.length) return;
    const px = ((clientX - r.left) / r.width) * W;
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(p.x - px) < Math.abs(pts[best].x - px)) best = i;
    });
    setSel(best);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!pts.length) return;
    const at = sel ?? pts.findIndex((p) => !p.obs) - 1;
    const go = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: pts.length - 1 }[e.key];
    if (go == null) return;
    e.preventDefault();
    setSel(Math.max(0, Math.min(pts.length - 1, go)));
  };

  return (
    <figure className="ocean-card">
      <div className="ocean-head">
        <figcaption>{m.chartTitle(pacific)}</figcaption>
        <div className="seg" role="group" aria-label={m.chartToggle}>
          <button type="button" aria-pressed={pacific} onClick={() => setPacific(true)}>
            {m.chartPacific}
          </button>
          <button type="button" aria-pressed={!pacific} onClick={() => setPacific(false)}>
            {m.chartIndian}
          </button>
        </div>
      </div>
      <svg
        ref={svgRef}
        className="ocean-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={summary}
        aria-describedby={readoutId}
        tabIndex={0}
        onKeyDown={onKey}
        onFocus={() => setSel((s) => s ?? Math.max(0, pts.findIndex((p) => !p.obs) - 1))}
        onBlur={() => setSel(null)}
        onPointerMove={(e: PointerEvent) => near(e.clientX)}
        onPointerLeave={() => setSel(null)}
      >
        {fc && (
          <>
            <rect className="oc-warm" x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={Math.max(0, yOf(f.thr) - PAD.t)} />
            <rect className="oc-cool" x={PAD.l} y={yOf(-f.thr)} width={W - PAD.l - PAD.r} height={Math.max(0, H - PAD.b - yOf(-f.thr))} />
          </>
        )}
        {ticks.map((v) => (
          <g key={v}>
            <line className={v === 0 ? "oc-zero" : "oc-grid"} x1={PAD.l} x2={W - PAD.r} y1={yOf(v)} y2={yOf(v)} />
            <text className="oc-tick" x={PAD.l - 6} y={yOf(v) + 4} textAnchor="end">
              {signed(v, step < 1 ? 1 : 0)}
            </text>
          </g>
        ))}
        {fc && (
          <>
            <line className="oc-thr" x1={PAD.l} x2={W - PAD.r} y1={yOf(f.thr)} y2={yOf(f.thr)} />
            <line className="oc-thr" x1={PAD.l} x2={W - PAD.r} y1={yOf(-f.thr)} y2={yOf(-f.thr)} />
            <text className="oc-thr-label warm" x={PAD.l + 6} y={yOf(f.thr) - 5}>
              {m.chartWarm(pacific)} ≥ {signed(target?.thr ?? f.thr, 1)}
            </text>
            <text className="oc-thr-label cool" x={PAD.l + 6} y={yOf(-f.thr) + 14}>
              {m.chartCool(pacific)} ≤ {signed(-(target?.thr ?? f.thr), 1)}
            </text>
          </>
        )}
        {nowX != null && <line className="oc-now" x1={nowX} x2={nowX} y1={PAD.t} y2={H - PAD.b} />}
        {xLabels.map((ym) => (
          <text key={ym} className="oc-tick" x={xOf(ym)} y={H - 8} textAnchor="middle">
            {months(monthLabel(ym, true), lang)}
          </text>
        ))}
        {band && <path className="oc-band" d={band} />}
        {f.models.map((s, i) => (
          <path key={i} className="oc-model" d={line([...joinX, ...xt], [...joinY, ...s].map(yN))} />
        ))}
        <path className="oc-mean" d={line([...joinX, ...xt], [...joinY, ...f.mean].map(yN))} />
        <path className="oc-obs" d={line(xo, f.obs.map(yN))} />
        {lastObs != null && <circle className="oc-dot" cx={xo[lastObsAt]} cy={yOf(lastObs)} r={4.5} />}
        {cur && (
          <g className="oc-cross" aria-hidden="true">
            <line x1={cur.x} x2={cur.x} y1={PAD.t} y2={H - PAD.b} />
            <circle cx={cur.x} cy={yOf(cur.v as number)} r={5} />
          </g>
        )}
      </svg>
      <p className="ocean-readout" id={readoutId} aria-live="polite">
        {cur ? m.chartReadout(mon(cur.ym), fmt(cur.v), cur.obs, cur.lo != null ? fmt(cur.lo) : null, cur.hi != null ? fmt(cur.hi) : null) : m.chartHint}
      </p>
      <div className="ocean-foot">
        <ul className="ocean-legend">
          <li>
            <span className="lg lg-obs" aria-hidden="true" />
            {m.chartObserved}
          </li>
          <li>
            <span className="lg lg-mean" aria-hidden="true" />
            {m.chartForecast}
          </li>
          <li>
            <span className="lg lg-band" aria-hidden="true" />
            {m.chartModels}
          </li>
        </ul>
        {fc && <span className="ocean-src">{m.chartRun(months(monthLabel(fc.run), lang), ix.data?.baseline ?? fc.base)}</span>}
      </div>
    </figure>
  );
}
