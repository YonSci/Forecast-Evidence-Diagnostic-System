import { Link } from "react-router-dom";
import type { ChangeDirection, ChangeItem, Changes, NowBefore } from "../../api/changes";
import { useFetch } from "../../hooks/useFetch";
import { months, useLang, useT } from "../../i18n";
import type { Messages } from "../../i18n/en";
import { signed } from "../../lib/oceanFormat";
import { monthLabel } from "../../api/outlook";

const FETCH_OPTS = { retryUnavailable: true };
const MARK: Record<ChangeDirection, string> = { worse: "▲", better: "✓", news: "●" };
const category = (m: Messages, c: number) => (c < 0 ? m.cat_m1 : c > 0 ? m.cat_1 : m.cat_0);

function pct(v: number | null | undefined) {
  return v == null ? "—" : `${v}%`;
}

function Cell({ k, v, was }: { k: string; v: string; was?: string }) {
  return (
    <div className="changes-cell">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {was && <div className="was">{was}</div>}
    </div>
  );
}

function dekadEarlier(m: Messages, p: NowBefore | null) {
  return p?.before == null ? undefined : m.chDekadEarlier(pct(p.before));
}

/** Ethiopia's numbers now and a dekad (or a month) earlier. */
function Strip({ c }: { c: Changes }) {
  const m = useT();
  const lang = useLang();
  const e = c.ethiopia;
  const dr = "month" in c.drought ? c.drought : null;
  const enso = c.enso;
  const iod = c.iod;
  const rainWas = e.rain
    ? [e.rain.category.now != null ? category(m, e.rain.category.now) : null, dekadEarlier(m, e.rain.pct_of_normal)].filter(Boolean).join(m.semi)
    : undefined;
  const short = (s: string) => s.split(" ")[0];
  return (
    <div className="changes-strip" role="group" aria-label={m.chStripLabel}>
      {e.rain && <Cell k={m.chRain} v={m.chOfNormal(pct(e.rain.pct_of_normal.now))} was={rainWas || undefined} />}
      {e.onset_started_pct && <Cell k={m.chStarted} v={m.chOfOnset(pct(e.onset_started_pct.now))} was={dekadEarlier(m, e.onset_started_pct)} />}
      {e.dry_spell_pct && <Cell k={m.chSpell} v={pct(e.dry_spell_pct.now)} was={dekadEarlier(m, e.dry_spell_pct)} />}
      {e.drought_pct && dr && (
        <Cell
          k={m.chDrought(dr.month_label)}
          v={pct(e.drought_pct.now)}
          was={e.drought_pct.before == null ? undefined : m.chInMonth(pct(e.drought_pct.before), months(short(dr.previous_label), lang))}
        />
      )}
      {enso?.oni && (
        <Cell
          k={m.chEnso(enso.oni.season)}
          v={
            !enso.phase || enso.phase === "Neutral"
              ? m.phase_neutral
              : `${m.phase(enso.phase, null)}${enso.stage_label ? `${m.comma}${m.stage(enso.stage_label)}` : ""}`
          }
          was={m.chOni(signed(enso.oni.value, 1), enso.oni_before ? signed(enso.oni_before.value, 1) : null, enso.oni_before ? short(enso.oni_before.season) : null)}
        />
      )}
      {iod && (
        <Cell
          k={m.chIod(monthLabel(iod.dmi.month))}
          v={m.chIodPhase(iod.event?.phase ?? iod.phase, iod.event ? monthLabel(iod.event.start, true).split(" ")[0] : null)}
          was={m.chDmi(signed(iod.dmi.value, 2), iod.dmi_before ? signed(iod.dmi_before.value, 2) : null, iod.dmi_before ? monthLabel(iod.dmi_before.month).split(" ")[0] : null)}
        />
      )}
    </div>
  );
}

function period(m: Messages, p: string) {
  if (p === "New") return m.periodNew;
  const [a, b] = p.split(" vs ");
  return b ? m.periodVs(a, b) : p;
}

function Item({ i }: { i: ChangeItem }) {
  const m = useT();
  const words = m.chItem(i) ?? { title: i.title, text: i.text };
  const external = /^https?:/.test(i.link);
  return (
    <li className={`changes-item is-${i.direction}`}>
      <span className="changes-mark" aria-hidden="true">{MARK[i.direction]}</span>
      <div>
        <span className="sr-only">{m[i.direction]}: </span>
        {external ? (
          <a href={i.link} target="_blank" rel="noreferrer">{words.title}</a>
        ) : (
          <Link to={i.link}>{words.title}</Link>
        )}
        <span className="changes-period">{period(m, i.period)}</span>
        <div className="changes-text">{words.text}</div>
      </div>
    </li>
  );
}

/**
 * What moved since the previous dekad, for Ethiopia and each region: rain
 * so far changing tercile, the rains starting, dry spells, drought (month
 * on month) and ENSO and IOD news. On the home page and in the briefing.
 */
export function WhatChanged({ place }: { place: "home" | "briefing" }) {
  const { data: c, error, waiting } = useFetch<Changes>("/api/changes", undefined, FETCH_OPTS);
  const m = useT();
  const head = (
    <>
      <h2 id={`changes-${place}`}>{m.chTitle}</h2>
      {c && (
        <p className="changes-sub">
          {m.chDekad(c.dekad_label, c.preliminary, c.previous_label)}
          {c.in_season && c.season_dekads != null ? m.chSeason(c.season_label.split(" ")[0], c.year, c.season_dekads) : ""}
        </p>
      )}
    </>
  );
  let body;
  if (!c) {
    body = <p className="hint">{error ? m.chLoadFailed : waiting ? m.chWaking : m.loading}</p>;
  } else {
    body = (
      <>
        <Strip c={c} />
        {c.items.length ? (
          <ul className="changes-list">
            {c.items.map((i) => (
              <Item key={`${i.topic}-${i.pcode ?? ""}-${i.title}`} i={i} />
            ))}
          </ul>
        ) : (
          <p className="changes-none">{m.chNone}</p>
        )}
        <p className="changes-note">
          {c.more > 0 && m.chMore(c.more)}
          {m.chRules(c.rules)}
          <Link to="/dashboard/alerts">{m.allAlerts}</Link>
        </p>
      </>
    );
  }
  if (place === "briefing") {
    return (
      <section className="briefing-section changes changes-briefing" aria-labelledby="changes-briefing">
        {head}
        {body}
      </section>
    );
  }
  return (
    <section className="section changes changes-home" aria-labelledby="changes-home">
      <div className="wrap">
        <span className="kicker">{m.chKicker}</span>
        {head}
        {body}
      </div>
    </section>
  );
}
