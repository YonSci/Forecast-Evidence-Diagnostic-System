import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import type { EnsoEvents, OceanIndices } from "../../api/drivers";
import type { EnsoOutlook } from "../../api/outlook";
import { monthLabel } from "../../api/outlook";
import { chancePct, signed } from "../../lib/oceanFormat";
import { longDate, months, useLang, useT } from "../../i18n";
import type { Messages } from "../../i18n/en";

type Load<T> = { data: T | null; error: string | null };
/** The phase colour of a card: warm for El Niño and a positive IOD, cool for La Niña and a negative IOD. */
type Tone = "warm" | "cool" | "neutral";

const toneOf = (s: string | null | undefined): Tone =>
  !s ? "neutral" : /El Niño|Positive|el_nino/.test(s) ? "warm" : /La Niña|Negative|la_nina/.test(s) ? "cool" : "neutral";

/** One live figure: what it is, its value and where it comes from; opens the page behind it. */
function Card({ k, v, sub, to, tone }: { k: string; v: ReactNode; sub?: string; to: string; tone: Tone }) {
  return (
    <Link className={`snap-card tone-${tone}`} to={to}>
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {sub && <span className="s">{sub}</span>}
    </Link>
  );
}

const ENSO_KEYS = [
  ["el_nino", "El Niño"],
  ["neutral", "Neutral"],
  ["la_nina", "La Niña"],
] as const;

function phaseName(m: Messages, phase: string, strength: string | null) {
  return phase === "Neutral" ? m.phase_neutral : m.phase(phase, strength);
}

/** The ocean now, from the same live endpoints as the dashboard. */
export function SnapCards({ ev, ix, out }: { ev: Load<EnsoEvents>; ix: Load<OceanIndices>; out: Load<EnsoOutlook> }) {
  const m = useT();
  const lang = useLang();
  const st = ev.data?.stage;
  const alert = ev.data?.alert;
  const iod = ix.data?.state.iod;
  const next = out.data?.ethiopia_seasons[0];
  const wait = (err: string | null) => (err ? "–" : <span className="snap-wait">{m.loading}</span>);
  let odds: ReactNode = wait(out.error);
  let nextTone: Tone = "neutral";
  if (next) {
    const [key, name] = [...ENSO_KEYS].sort((a, b) => next.probs[b[0]] - next.probs[a[0]])[0];
    odds = m.ensoOdds(phaseName(m, name, null), chancePct(next.probs[key], true));
    nextTone = toneOf(key);
  }
  const iodKnown = iod && iod.phase !== "unknown";
  return (
    <div className="snap-cards" role="group" aria-label={m.snapLabel}>
      <Card
        k={m.snapEnso}
        to="/dashboard/drivers"
        tone={toneOf(st?.phase)}
        v={st ? phaseName(m, st.phase, st.strength) : wait(ev.error)}
        sub={st ? m.snapEnsoSub(signed(st.oni.value, 1), st.oni.season, m.stage(st.stage_label)) : undefined}
      />
      <Card
        k={m.snapNoaa}
        to="/briefing"
        tone={toneOf(alert?.status)}
        v={alert?.status ? m.noaaStatus(alert.status) : wait(ev.error)}
        sub={alert?.issued ? m.snapNoaaSub(longDate(lang, new Date(`${alert.issued}T12:00:00`))) : undefined}
      />
      <Card
        k={m.snapIod}
        to="/dashboard/drivers"
        tone={iodKnown ? toneOf(iod.phase) : "neutral"}
        v={iodKnown ? m.iodPhase(iod.phase) : wait(ix.error)}
        sub={iodKnown ? m.snapIodSub(signed(iod.value, 1), months(iod.period, lang)) : undefined}
      />
      <Card
        k={m.snapNext(next ? `${m.seasonName(next.label.split(" ")[0])} ${next.year}` : "…")}
        to="/dashboard/enso-outlook"
        tone={nextTone}
        v={odds}
        sub={out.data ? m.snapNextSub(months(monthLabel(out.data.run), lang)) : undefined}
      />
    </div>
  );
}
