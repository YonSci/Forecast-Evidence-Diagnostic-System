import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { Codec } from "../../hooks/useUrlState";
import { oneOf, useUrlPoint, useUrlState } from "../../hooks/useUrlState";
import { Pill } from "../ui/Pill";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { DriverComparison, DriverMethod, OutlookDriver, OutlookDrivers, RainOutlook, RainSeason } from "../../api/rainfall";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { monthLabel } from "../../api/outlook";
import { AnomalyLeafletMap } from "../maps/AnomalyLeafletMap";
import { BinnedLegend } from "../maps/BinnedLegend";
import { renderRaster } from "../../lib/sstRaster";
import type { BinScale } from "../../lib/sstRaster";
import { DRY_HEX, OUTLOOK_BINS, OUTLOOK_NEAR_HEX, OUTLOOK_SCALE, PROB_ABOVE_SCALE, PROB_BELOW_SCALE, SKILL_SCALE, WET_HEX } from "../../lib/rainScales";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";
import { LIKELY_MIN, favouredOf, likelyText } from "../../lib/rainOutlook";
import type { Tercile } from "../../lib/rainOutlook";

type Metric = "likely" | "below" | "above" | "skill";
/** Chances (%, sum 100) of the warm phase (El Niño / positive IOD), neutral and the cool phase. */
type Slot = "warm" | "neutral" | "cool";
type Weights = Record<Slot, number>;
const SEASON = oneOf<RainSeason>(RAIN_SEASONS.map((x) => x.key), "belg");
const METRIC = oneOf<Metric>(["likely", "below", "above", "skill"], "likely");
// The ocean picked by hand; absent = the one with the better record for the season.
const DRIVER: Codec<OutlookDriver | null> = {
  parse: (raw) => (raw === "enso" || raw === "iod" ? raw : null),
  format: (v) => v,
};
// Odds set by hand: ?odds=60-30-10 (warm, neutral, cool phase, %); absent = NMME's.
const ODDS: Codec<Weights | null> = {
  parse: (raw) => {
    const m = raw ? /^(\d{1,3})-(\d{1,3})-(\d{1,3})$/.exec(raw) : null;
    if (!m) return null;
    const [e, n, l] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return e + n + l === 100 ? { warm: e, neutral: n, cool: l } : null;
  },
  format: (w) => (w ? `${w.warm}-${w.neutral}-${w.cool}` : null),
};

type PhaseDef = { key: string; slot: Slot; name: string; color: string };
const DRIVERS: Record<OutlookDriver, { short: string; button: string; since: number; warm: string; cool: string; plain: [string, string]; phases: PhaseDef[] }> = {
  enso: {
    short: "ENSO",
    button: "ENSO (Pacific)",
    since: 1981,
    warm: "El Niño",
    cool: "La Niña",
    plain: ["El Niño", "La Niña"],
    phases: [
      { key: "la_nina", slot: "cool", name: "La Niña", color: COOL },
      { key: "neutral", slot: "neutral", name: "Neutral", color: "var(--neutral-soft)" },
      { key: "el_nino", slot: "warm", name: "El Niño", color: WARM },
    ],
  },
  iod: {
    short: "IOD",
    button: "IOD (Indian Ocean)",
    since: 1982,
    warm: "Positive IOD",
    cool: "Negative IOD",
    plain: ["positive-IOD", "negative-IOD"],
    phases: [
      { key: "negative", slot: "cool", name: "Negative IOD", color: COOL },
      { key: "neutral", slot: "neutral", name: "Neutral", color: "var(--neutral-soft)" },
      { key: "positive", slot: "warm", name: "Positive IOD", color: WARM },
    ],
  },
};
type AnyOutlook = RainOutlook<string>;

const METRICS: { key: Metric; label: string }[] = [
  { key: "likely", label: "Most likely" },
  { key: "below", label: "Chance below normal" },
  { key: "above", label: "Chance above normal" },
  { key: "skill", label: "Past skill" },
];
const EQUAL: Weights = { warm: 33, neutral: 34, cool: 33 };
const presets = (warm: string, cool: string): { label: string; w: Weights }[] => [
  { label: `${warm} certain`, w: { warm: 100, neutral: 0, cool: 0 } },
  { label: "Neutral certain", w: { warm: 0, neutral: 100, cool: 0 } },
  { label: `${cool} certain`, w: { warm: 0, neutral: 0, cool: 100 } },
  { label: "Equal odds", w: EQUAL },
];
const SEASON_KEYS: RainSeason[] = RAIN_SEASONS.map((s) => s.key);

/** The NMME odds of each phase for the season, if NMME reaches it. */
function nmmeSlots(o: AnyOutlook, phases: PhaseDef[]): Weights | null {
  const n = o.nmme;
  if (!n) return null;
  const w = { warm: 0, neutral: 0, cool: 0 };
  for (const p of phases) w[p.slot] = n[p.key] ?? 0;
  return w;
}

/** Σ P(phase) × P(category | phase) for Ethiopia (linear, as per cell): the chance for its average rainfall
 * ("ethiopia"), or the expected share of the rainy area in each local category ("area_share"). */
function combineEth(o: AnyOutlook, phases: PhaseDef[], w: Weights, field: "ethiopia" | "area_share" = "ethiopia"): Tercile {
  const t = { below: 0, near: 0, above: 0 };
  for (const p of phases) {
    const e = o.conditional[p.key][field];
    t.below += (w[p.slot] / 100) * e.below;
    t.near += (w[p.slot] / 100) * e.near;
    t.above += (w[p.slot] / 100) * e.above;
  }
  return t;
}

/** P(category) = Σ P(phase) × P(category | phase), at every cell. */
function combine(o: AnyOutlook, phases: PhaseDef[], w: Weights): { below: (number | null)[][]; near: (number | null)[][]; above: (number | null)[][] } {
  const cs = phases.map((p) => ({ f: w[p.slot] / 100, c: o.conditional[p.key] }));
  const one = (k: "p_below" | "p_near" | "p_above") =>
    o.lats.map((_, i) =>
      o.lons.map((_, j) => {
        let s = 0;
        for (const { f, c } of cs) {
          const v = c[k][i][j];
          if (v == null) return null;
          s += f * v;
        }
        return s;
      }),
    );
  return { below: one("p_below"), near: one("p_near"), above: one("p_above") };
}

function nearest(arr: number[], v: number): number {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (Math.abs(arr[i] - v) < Math.abs(arr[best] - v)) best = i;
  return best;
}

/** 100% stacked bar: below | near | above normal. */
export function TercileBar({ t, compact = false }: { t: Tercile; compact?: boolean }) {
  const c = useMsgs(common);
  const segs = [
    { k: "below", name: c.catName.below, v: t.below, bg: DRY_HEX, ink: "#0e1420" },
    { k: "near", name: c.catName.near, v: t.near, bg: OUTLOOK_NEAR_HEX, ink: "#1f2328" },
    { k: "above", name: c.catName.above, v: t.above, bg: WET_HEX, ink: "#0e1420" },
  ];
  return (
    <div className={`prob-bar${compact ? " compact" : ""}`} role="img" aria-label={segs.map((s) => `${s.name} ${Math.round(s.v)}%`).join(", ")}>
      {segs.map((s) => (
        <div key={s.k} className="prob-seg" style={{ flexGrow: Math.max(s.v, 0.5), background: s.bg, color: s.ink }} title={`${s.name}: ${Math.round(s.v)}%`}>
          {s.v >= (compact ? 14 : 10) ? `${Math.round(s.v)}%` : ""}
        </div>
      ))}
    </div>
  );
}

export function TercileLegend() {
  const c = useMsgs(common);
  return (
    <div className="prob-legend">
      <span><i style={{ background: DRY_HEX }} /> {c.legBelow}</span>
      <span><i style={{ background: OUTLOOK_NEAR_HEX }} /> {c.legNear}</span>
      <span><i style={{ background: WET_HEX }} /> {c.legAbove}</span>
    </div>
  );
}

/** Legend of the "most likely" map: below bins | near | above bins. */
export function LikelyLegend() {
  const m = useMsgs(common);
  const below = OUTLOOK_SCALE.colors.slice(0, 4).reverse();
  const above = OUTLOOK_SCALE.colors.slice(5);
  const group = (title: string, colors: string[]) => (
    <div className="rain-outlook-legend-group">
      <div className="binned-legend-title">{title}</div>
      <div className="binned-legend-row">
        {colors.map((c, i) => (
          <div key={i} className="binned-legend-cell">
            <span className="binned-legend-swatch" style={{ background: c }} />
            <span className="binned-legend-tick rain-outlook-tick">{OUTLOOK_BINS[i]}</span>
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="binned-legend rain-outlook-legend" aria-label={m.colorScale}>
      {group(m.likelyBelow, below)}
      <div className="rain-outlook-legend-group">
        <div className="binned-legend-title">{m.legNear}</div>
        <div className="binned-legend-row">
          <div className="binned-legend-cell">
            <span className="binned-legend-swatch" style={{ background: OUTLOOK_NEAR_HEX }} />
            <span className="binned-legend-tick rain-outlook-tick">≥40</span>
          </div>
        </div>
      </div>
      {group(m.likelyAbove, above)}
      <div className="hint rain-outlook-legend-note">{m.likelyClear(LIKELY_MIN)}</div>
    </div>
  );
}

const METHOD_NAMES: Record<DriverMethod, string> = {
  enso: "ENSO alone",
  iod: "IOD alone",
  pairs: "Both: same ENSO & IOD phases",
  blend: "Both: half of each",
};
const pct = (x: number) => `${signed(x * 100, 0)}%`;

/**
 * Which ocean drives this season's outlook, and why: the leave-one-out skill
 * of ENSO alone, the IOD alone and two ways of using both, on the same seasons.
 */
function DriverChoice({ cmp, driver, chosen, onUse }: { cmp: DriverComparison; driver: OutlookDriver; chosen: boolean; onUse: (k: OutlookDriver) => void }) {
  const by = Object.fromEntries(cmp.methods.map((m) => [m.key, m])) as Record<DriverMethod, DriverComparison["methods"][number]>;
  const seasonShort = RAIN_SEASONS.find((x) => x.key === cmp.season)!.short;
  const other: OutlookDriver = driver === "enso" ? "iod" : "enso";
  const combo = by[cmp.best_combination];
  const single = cmp.best ? by[cmp.best] : by[by.enso.rpss_map >= by.iod.rpss_map ? "enso" : "iod"];
  const vs = (a: OutlookDriver, b: OutlookDriver) => `${pct(by[a].rpss_map)} past skill over the map, against ${pct(by[b].rpss_map)} for ${DRIVERS[b].short}`;
  return (
    <div className="rain-driver-choice" role="note">
      <b>Which ocean for the {seasonShort}?</b>{" "}
      {cmp.best == null ? (
        <>Neither has beaten climatology in past {seasonShort} seasons (ENSO {pct(by.enso.rpss_map)}, IOD {pct(by.iod.rpss_map)} over the map), so read this map as {DRIVERS[driver].short}&apos;s pull on the rains, not a forecast.</>
      ) : cmp.best === driver ? (
        <>{chosen ? "" : "Showing "}{DRIVERS[driver].short}{chosen ? " has" : ", which has"} the better record: {vs(driver, other)}.</>
      ) : (
        <>{DRIVERS[cmp.best].short} has the better record: {vs(cmp.best, driver)}.</>
      )}{" "}
      {cmp.combined_helps
        ? `Using both together did better (${pct(combo.rpss_map)}), which this outlook does not offer yet.`
        : cmp.best == null
          ? `Using both together did no better (at best ${pct(combo.rpss_map)}).`
          : `Using both together did no better (at best ${pct(combo.rpss_map)}, against ${pct(single.rpss_map)} for ${DRIVERS[cmp.best].short} alone).`}
      {cmp.best && cmp.best !== driver && (
        <>
          {" "}
          <button type="button" className="link-button" onClick={() => onUse(cmp.best!)}>Switch to {DRIVERS[cmp.best].short}</button>
        </>
      )}
      <details>
        <summary>Compare all four</summary>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Compare all four">
          <table className="rain-driver-table">
            <caption className="sr-only">Past skill of each way of forecasting the {seasonShort}, {cmp.first_year}–{cmp.last_year}</caption>
            <thead>
              <tr>
                <th scope="col">Method</th>
                <th scope="col" className="num">Past skill over the map</th>
                <th scope="col" className="num">Ethiopia average</th>
                <th scope="col" className="num">Area beating climatology</th>
              </tr>
            </thead>
            <tbody>
              {cmp.methods.map((m) => (
                <tr key={m.key} className={m.key === cmp.best ? "best" : undefined}>
                  <th scope="row">{METHOD_NAMES[m.key]}{m.key === cmp.best && <span className="hint"> · better record</span>}</th>
                  <td className="num">{pct(m.rpss_map)}</td>
                  <td className="num">{pct(m.rpss_ethiopia)}</td>
                  <td className="num">{m.area_positive_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">
          {cmp.years} {seasonShort} seasons, {cmp.first_year}–{cmp.last_year}. {cmp.method} Past skill is the RPSS against
          always forecasting a third each (0% = no better, 100% = perfect); as the phases were known, these are upper bounds.
          Seasons per ENSO and IOD pair range from {Math.min(...Object.values(cmp.pair_seasons))} to{" "}
          {Math.max(...Object.values(cmp.pair_seasons))}{cmp.combined_helps ? "." : ", too few for the pairs to learn much on their own."}
        </p>
      </details>
    </div>
  );
}

/**
 * Ocean-driver rainfall outlook: the chance of a below-, near- or above-normal
 * Belg / Kiremt / Bega at every location, from the chances of El Niño,
 * neutral and La Niña, or of a positive, neutral or negative Indian Ocean
 * Dipole (NMME by default, or set by hand), and how often each category came
 * in past seasons of each phase. Plus how well this would have worked in
 * past years (leave-one-out RPSS).
 */
export function RainfallOutlook() {
  // Kept in the address (?driver=&season=&layer=&odds=&lat=&lon=), so a
  // shared link opens this outlook with the same odds and map.
  const [chosen, setDriver] = useUrlState("driver", DRIVER);
  const [season, setSeason] = useUrlState("season", SEASON);
  // Unless an ocean was picked, wait for the comparison and open on the one
  // with the better record for this season (ENSO if it cannot be had).
  const drivers = useFetch<OutlookDrivers>("/api/rainfall/outlook/drivers");
  const cmp = drivers.data?.seasons.find((x) => x.season === season) ?? null;
  const driver: OutlookDriver = chosen ?? cmp?.best ?? "enso";
  const waiting = !chosen && drivers.loading;
  const [metric, setMetric] = useUrlState("layer", METRIC);
  const [point, setPoint] = useUrlPoint();
  const [oddsInAddress, setOddsInAddress] = useUrlState("odds", ODDS);
  // The sliders move the odds many times a second: hold them here and write
  // the address once they settle, as browsers limit how often it may change.
  const [custom, setCustom] = useState<Weights | null>(oddsInAddress);
  useEffect(() => {
    const t = window.setTimeout(() => setOddsInAddress(custom), 300);
    return () => window.clearTimeout(t);
  }, [custom, setOddsInAddress]);
  const res = useFetch<AnyOutlook>(waiting ? null : "/api/rainfall/outlook", { season, driver });
  const def = DRIVERS[driver];
  const PHASES = def.phases;
  const PRESETS = presets(def.warm, def.cool);
  // Ignore a response still in flight for the previous season or driver.
  const o = res.data && res.data.season === season && (res.data.driver ?? "enso") === driver ? res.data : null;

  const fromNmme = useMemo(() => (o ? nmmeSlots(o, DRIVERS[driver].phases) : null), [o, driver]);
  const w: Weights = custom ?? fromNmme ?? EQUAL;
  const usingNmme = !custom && !!fromNmme;

  const combined = useMemo(() => (o ? combine(o, DRIVERS[driver].phases, w) : null), [o, driver, w]);
  const eth = o ? combineEth(o, PHASES, w) : null;
  // Older responses (cached offline) have no area shares.
  const share = o && PHASES.every((p) => o.conditional[p.key].area_share) ? combineEth(o, PHASES, w, "area_share") : null;

  const { values, hover, scale, unit, signedHover } = useMemo(() => {
    const none = { values: null, hover: null, scale: OUTLOOK_SCALE as BinScale, unit: "%", signedHover: false };
    if (!o || !combined) return none;
    if (metric === "skill") {
      const v = o.skill.rpss.map((r) => r.map((x) => (x == null ? null : x * 100)));
      return { values: v, hover: v, scale: SKILL_SCALE, unit: "%", signedHover: true };
    }
    if (metric === "below") return { values: combined.below, hover: combined.below, scale: PROB_BELOW_SCALE, unit: "%", signedHover: false };
    if (metric === "above") return { values: combined.above, hover: combined.above, scale: PROB_ABOVE_SCALE, unit: "%", signedHover: false };
    const v: (number | null)[][] = [];
    const h: (number | null)[][] = [];
    combined.below.forEach((row, i) => {
      v.push([]);
      h.push([]);
      row.forEach((b, j) => {
        const n = combined.near[i][j];
        const a = combined.above[i][j];
        if (b == null || n == null || a == null) {
          v[i].push(null);
          h[i].push(null);
          return;
        }
        const top = Math.max(b, n, a);
        h[i].push(top);
        const f = favouredOf({ below: b, near: n, above: a });
        if (f.key == null) v[i].push(null);
        else if (f.key === "below") v[i].push(-b);
        else if (f.key === "above") v[i].push(a);
        else v[i].push(0);
      });
    });
    return { values: v, hover: h, scale: OUTLOOK_SCALE, unit: "%", signedHover: false };
  }, [o, combined, metric]);

  const overlay: OverlayInfo | null = useMemo(
    () => (o && values ? { available: true, url: renderRaster(values, o.lats, o.lons, o.bounds, scale, 10), bounds: o.bounds, unit } : null),
    [o, values, scale, unit],
  );
  const grid: GridResponse | null = useMemo(() => (o && hover ? { lats: o.lats, lons: o.lons, values: hover, unit } : null), [o, hover, unit]);

  // The clicked cell: combined odds, the odds in each phase, and past skill.
  const cell = useMemo(() => {
    if (!o || !combined || !point) return null;
    const i = nearest(o.lats, point[0]);
    const j = nearest(o.lons, point[1]);
    const b = combined.below[i][j];
    const n = combined.near[i][j];
    const a = combined.above[i][j];
    if (b == null || n == null || a == null) return { blank: true as const };
    return {
      blank: false as const,
      lat: o.lats[i],
      lon: o.lons[j],
      t: { below: b, near: n, above: a },
      phases: DRIVERS[driver].phases.map((p) => {
        const c = o.conditional[p.key];
        return { ...p, n: c.n, t: { below: c.p_below[i][j] ?? 0, near: c.p_near[i][j] ?? 0, above: c.p_above[i][j] ?? 0 } };
      }),
      rpss: o.skill.rpss[i][j],
      hit: o.skill.hit_pct[i][j],
    };
  }, [o, combined, point, driver]);

  const setPhase = (key: "warm" | "cool", v: number) => {
    const other = key === "warm" ? "cool" : "warm";
    const val = Math.max(0, Math.min(100, Math.round(v)));
    const otherVal = Math.min(w[other], 100 - val);
    setCustom({ [key]: val, [other]: otherVal, neutral: 100 - val - otherVal } as Weights);
  };

  const sk = o?.skill.ethiopia;
  const lowSkill = sk != null && sk.rpss < 0.05;
  const nWarm = o ? o.conditional[PHASES[2].key].n : 0;
  const nCool = o ? o.conditional[PHASES[0].key].n : 0;
  const fewSeasons = Math.min(nWarm, nCool) < 5;
  const seasonShort = RAIN_SEASONS.find((x) => x.key === season)!.short;
  const target = o?.nmme ? `${seasonShort} ${o.nmme.year}` : `the next ${seasonShort}`;

  const legendTitle =
    metric === "skill"
      ? "Past skill: RPSS vs always forecasting 1/3 each (%); gray = no better than that"
      : `Chance of a ${metric === "below" ? "below" : "above"}-normal season (%); the usual chance is 33%, so less is left clear`;

  return (
    <div className="rain-outlook">
      <div className="control-bar sst-controls">
        <div className="control-field sst-control-narrow">
          <label>Ocean driver</label>
          <div className="scope-toggle" role="group" aria-label="Ocean driver">
            {(Object.keys(DRIVERS) as OutlookDriver[]).map((k) => (
              <button key={k} className={driver === k ? "active" : ""} aria-pressed={driver === k}
                onClick={() => { setDriver(k); setCustom(null); setPoint(null); }}>
                {DRIVERS[k].button}
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Season</label>
          <div className="scope-toggle" role="group" aria-label="Season">
            {SEASON_KEYS.map((k) => (
              <button key={k} className={season === k ? "active" : ""} aria-pressed={season === k}
                onClick={() => { setSeason(k); setCustom(null); setPoint(null); }}>
                {RAIN_SEASONS.find((x) => x.key === k)!.label}
              </button>
            ))}
          </div>
        </div>
        <div className="control-field sst-control-narrow">
          <label>Map shows</label>
          <div className="scope-toggle" role="group" aria-label="Map shows">
            {METRICS.map((m) => (
              <button key={m.key} className={metric === m.key ? "active" : ""} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {cmp && <DriverChoice cmp={cmp} driver={driver} chosen={!!chosen} onUse={(k) => { setDriver(k); setCustom(null); setPoint(null); }} />}

      {res.error ? (
        <p className="hint">The rainfall outlook is not available right now ({res.error}).</p>
      ) : !o || !eth ? (
        <p className="hint">Loading the rainfall outlook…</p>
      ) : (
        <>
          <div className="rain-outlook-phases card">
            <div className="rain-outlook-phases-head">
              <b>{def.short} during {target}</b>
              <span className="hint">
                {usingNmme && o.nmme
                  ? `From the NMME run of ${monthLabel(o.nmme.run)} (${o.nmme.covered}${o.nmme.partial ? ", part of the season" : ""}). Drag to try other odds.`
                  : o.nmme
                    ? "Your own odds."
                    : `NMME does not reach ${seasonShort} yet, so the odds start equal. Set them by hand.`}
              </span>
            </div>
            <div className="prob-bar compact" role="img" aria-label={PHASES.map((p) => `${p.name} ${w[p.slot]}%`).join(", ")}>
              {PHASES.map((p) =>
                w[p.slot] > 0 ? (
                  <div key={p.key} className="prob-seg" style={{ flexGrow: w[p.slot], background: p.color, color: p.slot === "neutral" ? "var(--ink)" : "#ffffff" }}>
                    {w[p.slot] >= 35 ? `${p.name} ${w[p.slot]}%` : w[p.slot] >= 9 ? `${w[p.slot]}%` : ""}
                  </div>
                ) : null,
              )}
            </div>
            <div className="rain-outlook-sliders">
              <label>
                <span style={{ color: "var(--warm-text)" }}>{def.warm}</span>
                <input type="range" min={0} max={100} step={1} value={w.warm} onChange={(e) => setPhase("warm", +e.target.value)} />
                <b>{w.warm}%</b>
              </label>
              <label>
                <span style={{ color: "var(--cool-text)" }}>{def.cool}</span>
                <input type="range" min={0} max={100} step={1} value={w.cool} onChange={(e) => setPhase("cool", +e.target.value)} />
                <b>{w.cool}%</b>
              </label>
              <span className="hint">Neutral: {w.neutral}% (the rest)</span>
            </div>
            <div className="chip-toggle" role="group" aria-label={`Preset ${def.short} odds`}>
              {fromNmme && (
                <button className={usingNmme ? "on" : undefined} aria-pressed={usingNmme} onClick={() => setCustom(null)}>
                  NMME forecast
                </button>
              )}
              {PRESETS.map((p) => {
                const on = !usingNmme && p.w.warm === w.warm && p.w.cool === w.cool;
                return (
                  <button key={p.label} className={on ? "on" : undefined} aria-pressed={on} onClick={() => setCustom(p.w)}>
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {fewSeasons && (
            <div className="rain-outlook-warn" role="note">
              <b>Few past seasons to learn from.</b> Only {nWarm} {def.plain[0]} and {nCool} {def.plain[1]} {seasonShort} seasons since {def.since}, so the odds here stay close to a third each.
              {driver === "iod" && season === "belg" &&
                " The Indian Ocean Dipole usually forms in June–August and peaks in September–November, so it seldom matters for the Belg."}
            </div>
          )}

          {lowSkill && (
            <div className="rain-outlook-warn rain-outlook-usefulness" role="note">
              <b>Forecast usefulness: no demonstrated skill for {seasonShort} across Ethiopia.</b>{" "}
              {usingNmme && w.warm >= 80
                ? `${def.warm} is strongly indicated (${w.warm}% in NMME), but`
                : usingNmme && w.cool >= 80
                  ? `${def.cool} is strongly indicated (${w.cool}% in NMME), but`
                  : `Whatever the ${def.short} odds,`}{" "}
              the {def.short}-only method has not demonstrated reliable rainfall prediction for {seasonShort} across Ethiopia as a whole (past
              skill {sk ? `${signed(sk.rpss * 100, 0)}%` : "–"} against climatology). Prepare using local conditions, sector vulnerability
              and the latest EMI and ICPAC outlooks, and revise priorities as new evidence becomes available. Local skill differs: switch
              the map to <i>Past skill</i>, or see what this means for each region in the{" "}
              <Link to="/dashboard/decisions">Decisions tab</Link>.
            </div>
          )}

          <div className="rain-outlook-summary">
            <div className="rain-outlook-eth">
              <div className="rain-outlook-eth-head">
                Ethiopia average, {target}: <b>{likelyText(eth)}</b>{" "}
                <Pill tone="outline" small>{usingNmme ? `Historical ${def.short} relationship, NMME odds` : `Scenario: your ${def.short} odds`}</Pill>
              </div>
              <TercileBar t={eth} />
              <TercileLegend />
              {share && (
                <p className="hint">
                  That is the chance for Ethiopia&apos;s average rainfall. Locally, about <b>{share.below.toFixed(0)}%</b> of the
                  rainy area is expected to be below normal, <b>{share.near.toFixed(0)}%</b> near and{" "}
                  <b>{share.above.toFixed(0)}%</b> above (the map&apos;s chances averaged over the area). The two can differ when
                  wet and dry parts cancel in the average.
                </p>
              )}
            </div>
            <div className="rain-stats rain-outlook-skill">
              <div className="rain-stat">
                <div className="rain-stat-value">{sk ? `${signed(sk.rpss * 100, 0)}%` : "–"}</div>
                <div className="rain-stat-label">past skill (RPSS), Ethiopia average</div>
              </div>
              <div className="rain-stat">
                <div className="rain-stat-value">{sk?.hit_pct != null ? `${sk.hit_pct}%` : "–"}</div>
                <div className="rain-stat-label">of {sk?.hit_n ?? "past"} {driver === "enso" ? "El Niño and La Niña" : "positive and negative IOD"} seasons the favoured category came (chance: 33%)</div>
              </div>
              <div className="rain-stat">
                <div className="rain-stat-value">{o.skill.area_positive_pct}%</div>
                <div className="rain-stat-label">of the rainy area where it beat climatology</div>
              </div>
            </div>
          </div>


          <AnomalyLeafletMap
            showRegions
            overlay={overlay}
            grid={grid}
            height={520}
            hideLegend
            signedValues={signedHover}
            onMapClick={(lat, lon) => setPoint([lat, lon])}
            marker={point}
            emptyReason="No map for this choice."
          />
          <div className="leaflet-map-card" style={{ marginTop: 10 }}>
            {metric === "likely" ? (
              <LikelyLegend />
            ) : (
              <BinnedLegend scale={scale} title={legendTitle} format={(v) => (metric === "skill" ? `${signed(v, 0)}%` : `${v}%`)} />
            )}
          </div>
          <p className="hint" style={{ marginTop: 6 }}>
            {metric === "likely"
              ? `Hover for the chance of the most likely category; click a location for all three, and its odds in each ${def.short} phase.`
              : metric === "skill"
                ? `Hover for the skill score; click a location for details. Purple: the ${def.short} relation beat climatology there in past years.`
                : `Hover for values; click a location for all three categories and its odds in each ${def.short} phase.`}
          </p>

          {cell && (
            <div className="card rain-outlook-cell">
              {cell.blank ? (
                <p className="hint">That location is sea, outside the map, or in its dry season for {seasonShort}. Pick another point.</p>
              ) : (
                <>
                  <div className="rain-outlook-cell-head">
                    <span><b>{cell.lat.toFixed(2)}°N, {cell.lon.toFixed(2)}°E</b>: {likelyText(cell.t)}</span>
                    <button type="button" className="btn btn-sm" onClick={() => setPoint(null)}>Close</button>
                  </div>
                  <TercileBar t={cell.t} />
                  <table className="rain-outlook-cell-table">
                    <thead>
                      <tr>
                        <th>In past seasons of…</th>
                        <th>Below / near / above normal</th>
                        <th>Weight now</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cell.phases.map((p) => (
                        <tr key={p.key}>
                          <td>{p.name} <span className="hint">({p.n} seasons)</span></td>
                          <td style={{ minWidth: 200 }}><TercileBar t={p.t} compact /></td>
                          <td className="num">{w[p.slot]}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="hint">
                    Past skill here:{" "}
                    {cell.rpss == null
                      ? "too few scored seasons."
                      : `RPSS ${signed(cell.rpss * 100, 0)}% vs climatology${cell.hit != null ? `; in past ${driver === "enso" ? "El Niño and La Niña" : "positive and negative IOD"} seasons the favoured category came ${cell.hit}% of the time (chance: 33%)` : ""}.`}
                  </p>
                </>
              )}
            </div>
          )}

          <details className="rain-outlook-method">
            <summary>How this outlook is made, and its limits</summary>
            <p>
              <b>Method.</b> {o.method} Rainfall is {o.source}. Past seasons per phase:{" "}
              {PHASES.map((p) => `${p.name} ${o.conditional[p.key].n}`).join(", ")}.
            </p>
            <p>
              <b>Past skill.</b> Each of the {o.skill.years} past {seasonShort} seasons was &quot;forecast&quot; from all the others
              (leave-one-out), knowing its actual {def.short} phase, and scored with the ranked probability skill score (RPSS): 0% is no
              better than always forecasting a third each, 100% is perfect. Because the phase was known, this is an upper bound for
              a real forecast, which only has the odds of each phase. The hit rate counts {def.warm} and {def.cool} seasons only: in
              neutral seasons the odds stay close to a third each, so &quot;the favoured category&quot; means little there. When
              two categories tie as favoured, a season counts as half a hit if either came (a third for a three-way tie).
              {driver === "enso" && (
                <>
                  {" "}The <Link to={`/dashboard/track-record?season=${season}`}>Track record tab</Link> shows every past season,
                  including with only the ENSO odds known a month before.
                </>
              )}
            </p>
            <p>
              <b>Limits.</b>{" "}
              {driver === "enso"
                ? "It uses the ENSO phase only, not its strength or the Indian Ocean Dipole"
                : "It uses the IOD phase only, not ENSO. The two often come together (every positive-IOD Bega since 1982 was also an El Niño year), so the two outlooks overlap and should not be added up: the Indian Ocean section above shows them side by side"}
              {" "}(using both together has not done better in past seasons: see <i>Which ocean</i> above)
              , and there are only{" "}
              {Math.min(...PHASES.map((p) => o.conditional[p.key].n))}–{Math.max(...PHASES.map((p) => o.conditional[p.key].n))}{" "}
              past seasons per phase, so local odds are noisy (they are pulled towards a third each to damp this). It is a
              statistical guide to {def.short}&apos;s pull on the rains, not an official forecast. Compare it with the Ethiopian
              Meteorology Institute and ICPAC outlooks, and see the observed years behind it on the{" "}
              <Link to={`/dashboard/enso-rainfall?season=${season}`}>ENSO &amp; Rainfall tab</Link>.
            </p>
          </details>
        </>
      )}
    </div>
  );
}
