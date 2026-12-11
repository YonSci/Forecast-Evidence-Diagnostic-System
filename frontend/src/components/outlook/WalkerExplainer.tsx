import { useState } from "react";
import type { RainComposite } from "../../api/rainfall";
import { RAIN_SEASONS } from "../../api/rainfall";
import { useFetch } from "../../hooks/useFetch";
import { COOL, WARM } from "../../lib/ensoStyle";
import { signed } from "../../lib/oceanFormat";

type State = "La Niña" | "Neutral" | "El Niño";

interface Geometry {
  thermoWest: number; // thermocline depth (y) at the west / east edge
  thermoEast: number;
  warmEast: number; // x where the warm surface pool ends
  cloudX: number; // centre of the main rain cloud
  cloudScale: number;
  // Walker circulation cells: air rises at `rise`, flows aloft at height
  // `top`, sinks at `sink` (and returns along the surface as the winds).
  cells: { rise: number; sink: number; top: number }[];
  cellWidth: number;
  trades: { x: number; dir: 1 | -1; len: number }[]; // surface wind arrows (dir -1 = blowing west)
  text: { winds: string; ocean: string; rain: string };
}

const G: Record<State, Geometry> = {
  "La Niña": {
    thermoWest: 300, thermoEast: 196, warmEast: 300, cloudX: 120, cloudScale: 1.25,
    cells: [{ rise: 120, sink: 640, top: 46 }],
    cellWidth: 4,
    trades: [{ x: 560, dir: -1, len: 70 }, { x: 430, dir: -1, len: 70 }, { x: 300, dir: -1, len: 70 }],
    text: {
      winds: "Trade winds blow harder than usual from east to west.",
      ocean: "Warm water piles up near Indonesia; cold deep water wells up off South America. The thermocline tilts steeply.",
      rain: "Rising air and heavy rain concentrate over Indonesia and Australia; the central and eastern Pacific stay dry.",
    },
  },
  Neutral: {
    thermoWest: 285, thermoEast: 214, warmEast: 400, cloudX: 150, cloudScale: 1,
    cells: [{ rise: 150, sink: 620, top: 56 }],
    cellWidth: 2.5,
    trades: [{ x: 540, dir: -1, len: 52 }, { x: 400, dir: -1, len: 52 }, { x: 270, dir: -1, len: 52 }],
    text: {
      winds: "Trade winds blow steadily from east to west along the equator.",
      ocean: "The warm pool sits in the western Pacific; the thermocline is deep in the west and shallow in the east.",
      rain: "The Walker circulation rises over the warm pool near Indonesia and sinks over the cool eastern Pacific.",
    },
  },
  "El Niño": {
    thermoWest: 262, thermoEast: 246, warmEast: 690, cloudX: 420, cloudScale: 1.15,
    cells: [{ rise: 420, sink: 660, top: 60 }, { rise: 420, sink: 110, top: 60 }],
    cellWidth: 2.5,
    trades: [{ x: 300, dir: 1, len: 46 }, { x: 560, dir: -1, len: 30 }],
    text: {
      winds: "Trade winds weaken, and bursts of westerly wind blow in the western Pacific.",
      ocean: "Warm water spreads east to South America; the thermocline flattens and the cold upwelling off Peru shuts down.",
      rain: "The rising branch moves to the central Pacific; Indonesia and Australia dry out while Peru and Ecuador flood.",
    },
  },
};

function Cloud({ x, s }: { x: number; s: number }) {
  return (
    <g className="wx-cloud" style={{ transform: `translate(${x}px, 0px) scale(${s})` }}>
      <path d="M -40 52 a 18 18 0 0 1 10 -30 a 26 26 0 0 1 48 -6 a 20 20 0 0 1 28 22 a 14 14 0 0 1 -4 14 z" className="wx-cloud-body" />
      {[-24, -8, 8, 24].map((dx) => (
        <line key={dx} x1={dx} y1={60} x2={dx - 6} y2={78} className="wx-rain" />
      ))}
    </g>
  );
}

/** One Walker cell: rising leg, flow aloft, sinking leg, with arrowheads. */
function Cell({ rise, sink, top, width }: { rise: number; sink: number; top: number; width: number }) {
  const base = 140;
  const d = sink > rise ? 1 : -1;
  const r = 26;
  const path = `M ${rise} ${base} L ${rise} ${top + r} Q ${rise} ${top} ${rise + d * r} ${top} L ${sink - d * r} ${top} Q ${sink} ${top} ${sink} ${top + r} L ${sink} ${base}`;
  const midY = (base + top + r) / 2;
  const head = (x: number, y: number, angle: number) => (
    <path d="M -7 -6 L 3 0 L -7 6" transform={`translate(${x} ${y}) rotate(${angle})`} className="wx-cell-head" />
  );
  return (
    <g>
      <path d={path} className="wx-cell" style={{ strokeWidth: width }} />
      {head(rise, midY, -90)}
      {head((rise + sink) / 2, top, d > 0 ? 0 : 180)}
      {head(sink, midY, 90)}
      <text x={sink} y={base - 6} className="wx-label wx-dry" textAnchor={d > 0 ? "end" : "start"} dx={d > 0 ? -8 : 8}>
        sinking air: dry
      </text>
    </g>
  );
}

function Arrow({ x, y, dir, len }: { x: number; y: number; dir: 1 | -1; len: number }) {
  const x2 = x + dir * len;
  const h = 7 * dir;
  return (
    <g className="wx-trade">
      <line x1={x} y1={y} x2={x2} y2={y} />
      <path d={`M ${x2} ${y} l ${-h} -5 M ${x2} ${y} l ${-h} 5`} />
    </g>
  );
}

function SeasonFacts({ state }: { state: State }) {
  const q = (season: string) => ({ season, enso: state, min_strength: "weak" });
  const belg = useFetch<RainComposite>("/api/rainfall/enso-composite", q("belg"));
  const kiremt = useFetch<RainComposite>("/api/rainfall/enso-composite", q("kiremt"));
  const ond = useFetch<RainComposite>("/api/rainfall/enso-composite", q("ond"));
  const rows = [
    { s: RAIN_SEASONS.find((x) => x.key === "belg"), f: belg },
    { s: RAIN_SEASONS.find((x) => x.key === "kiremt"), f: kiremt },
    { s: RAIN_SEASONS.find((x) => x.key === "ond"), f: ond },
  ];
  return (
    <ul className="wx-eth">
      {rows.map(({ s, f }) => (
        <li key={s?.key}>
          <b>{s?.label}</b>{" "}
          {f.data ? (
            <>
              averaged <b>{signed(f.data.ethiopia.anom_pct, 0)}%</b> of normal across Ethiopia in {f.data.n} past {state === "Neutral" ? "neutral" : state}{" "}
              seasons; {f.data.ethiopia.below} below normal, {f.data.ethiopia.above} above.
            </>
          ) : f.error ? (
            <span className="hint">unavailable</span>
          ) : (
            <span className="hint">loading…</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The Pacific in La Niña / neutral / El Niño: trade winds, the Walker
 * circulation, the warm pool and the thermocline, with what each state has
 * meant for Ethiopia's rains (live from the ENSO & Rainfall data).
 */
export function WalkerExplainer() {
  const [state, setState] = useState<State>("Neutral");
  const g = G[state];

  return (
    <div className="card wx-card">
      <div className="card-head">
        <div className="scope-toggle" role="group" aria-label="Pacific state">
          {(["La Niña", "Neutral", "El Niño"] as State[]).map((s) => (
            <button key={s} className={state === s ? "active" : ""} aria-pressed={state === s} onClick={() => setState(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="wx-layout">
        <svg viewBox="0 0 760 340" className={`wx-svg wx-${state === "El Niño" ? "nino" : state === "La Niña" ? "nina" : "neutral"}`} role="img"
          aria-label={`Cross-section of the equatorial Pacific during ${state}: ${g.text.winds} ${g.text.ocean} ${g.text.rain}`}>
          <defs>
            <linearGradient id="wx-sea" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor={WARM} stopOpacity="0.55" />
              <stop offset={String(Math.min(0.98, g.warmEast / 760))} stopColor={WARM} stopOpacity="0.32" />
              <stop offset={String(Math.min(1, g.warmEast / 760 + 0.12))} stopColor={COOL} stopOpacity="0.22" />
              <stop offset="1" stopColor={COOL} stopOpacity="0.3" />
            </linearGradient>
          </defs>
          {/* sky labels */}
          <text x={14} y={22} className="wx-label">West Pacific</text>
          <text x={746} y={22} className="wx-label" textAnchor="end">East Pacific</text>
          {/* Walker cell */}
          {g.cells.map((c, i) => (
            <Cell key={`${state}${i}`} {...c} width={g.cellWidth} />
          ))}
          <Cloud x={g.cloudX} s={g.cloudScale} />
          {/* ocean */}
          <rect x={0} y={170} width={760} height={170} className="wx-deep" />
          <path d={`M 0 170 L 760 170 L 760 ${g.thermoEast} L 0 ${g.thermoWest} Z`} fill="url(#wx-sea)" />
          <path d={`M 0 ${g.thermoWest} L 760 ${g.thermoEast}`} className="wx-thermo" />
          <text x={380} y={(g.thermoWest + g.thermoEast) / 2 + 18} className="wx-label" textAnchor="middle">thermocline</text>
          <line x1={0} y1={170} x2={760} y2={170} className="wx-surface" />
          {/* land */}
          <path d="M 0 150 L 60 150 L 74 170 L 74 340 L 0 340 Z" className="wx-land" />
          <text x={8} y={142} className="wx-label">Indonesia</text>
          <path d="M 760 120 L 712 120 L 700 170 L 700 340 L 760 340 Z" className="wx-land" />
          <text x={752} y={112} className="wx-label" textAnchor="end">S. America</text>
          {/* trade winds just above the sea */}
          {g.trades.map((t, i) => (
            <Arrow key={i} x={t.x} y={158} dir={t.dir} len={t.len} />
          ))}
        </svg>
        <p className="wx-key hint">
          Looking along the equator. Loop: the Walker circulation (rising air brings cloud and rain). Arrows at sea level: surface
          winds. Red: warm surface water; blue: cold water below the dashed thermocline.
        </p>
        <div className="wx-text">
          <h4>{state}</h4>
          <p><b>Winds.</b> {g.text.winds}</p>
          <p><b>Ocean.</b> {g.text.ocean}</p>
          <p><b>Rain.</b> {g.text.rain}</p>
          <h4 style={{ marginTop: 12 }}>For Ethiopia (observed, CHIRPS 1981 on)</h4>
          <SeasonFacts state={state} />
          <p className="hint">
            The shift in the Walker circulation also changes the winds over the Indian Ocean and East Africa, which is how a
            Pacific event reaches Ethiopia&apos;s rains.
          </p>
        </div>
      </div>
    </div>
  );
}
