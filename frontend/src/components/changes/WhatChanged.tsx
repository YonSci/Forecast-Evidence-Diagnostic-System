import { Link } from "react-router-dom";
import type { ChangeDirection, ChangeItem, Changes, NowBefore } from "../../api/changes";
import { useFetch } from "../../hooks/useFetch";
import { signed } from "../../lib/oceanFormat";

const FETCH_OPTS = { retryUnavailable: true };
const CATEGORY = { [-1]: "driest third", 0: "near normal", 1: "wettest third" } as Record<number, string>;
const MARK: Record<ChangeDirection, { sign: string; label: string }> = {
  worse: { sign: "▲", label: "Worse" },
  better: { sign: "✓", label: "Better" },
  news: { sign: "●", label: "News" },
};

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

function wasText(p: NowBefore | null, when = "a dekad earlier") {
  return p?.before == null ? undefined : `${pct(p.before)} ${when}`;
}

/** Ethiopia's numbers now and a dekad (or a month) earlier. */
function Strip({ c }: { c: Changes }) {
  const e = c.ethiopia;
  const dr = "month" in c.drought ? c.drought : null;
  const enso = c.enso;
  return (
    <div className="changes-strip" role="group" aria-label="Ethiopia now and before">
      {e.rain && (
        <Cell
          k="Rain so far"
          v={`${pct(e.rain.pct_of_normal.now)} of normal`}
          was={
            e.rain.category.now != null
              ? `${CATEGORY[e.rain.category.now]}${e.rain.pct_of_normal.before != null ? `; ${pct(e.rain.pct_of_normal.before)} a dekad earlier` : ""}`
              : wasText(e.rain.pct_of_normal)
          }
        />
      )}
      {e.onset_started_pct && <Cell k="Rains started" v={`${pct(e.onset_started_pct.now)} of onset area`} was={wasText(e.onset_started_pct)} />}
      {e.dry_spell_pct && <Cell k="In a dry spell" v={pct(e.dry_spell_pct.now)} was={wasText(e.dry_spell_pct)} />}
      {e.drought_pct && dr && (
        <Cell k={`In drought, ${dr.month_label}`} v={pct(e.drought_pct.now)} was={wasText(e.drought_pct, `in ${dr.previous_label.split(" ")[0]}`)} />
      )}
      {enso?.oni && (
        <Cell
          k={`ENSO, ${enso.oni.season}`}
          v={`${enso.phase === "Neutral" || !enso.phase ? "Neutral" : enso.phase}${enso.stage_label && enso.phase !== "Neutral" ? `, ${enso.stage_label.toLowerCase()}` : ""}`}
          was={`ONI ${signed(enso.oni.value, 1)} °C${enso.oni_before ? `; ${signed(enso.oni_before.value, 1)} in ${enso.oni_before.season.split(" ")[0]}` : ""}`}
        />
      )}
    </div>
  );
}

function Item({ i }: { i: ChangeItem }) {
  const m = MARK[i.direction];
  const external = /^https?:/.test(i.link);
  return (
    <li className={`changes-item is-${i.direction}`}>
      <span className="changes-mark" aria-hidden="true">{m.sign}</span>
      <div>
        <span className="sr-only">{m.label}: </span>
        {external ? (
          <a href={i.link} target="_blank" rel="noreferrer">{i.title}</a>
        ) : (
          <Link to={i.link}>{i.title}</Link>
        )}
        <span className="changes-period">{i.period}</span>
        <div className="changes-text">{i.text}</div>
      </div>
    </li>
  );
}

/**
 * What moved since the previous dekad, for Ethiopia and each region: rain
 * so far changing tercile, the rains starting, dry spells, drought (month
 * on month) and ENSO news. On the home page and in the briefing.
 */
export function WhatChanged({ place }: { place: "home" | "briefing" }) {
  const { data: c, error, waiting } = useFetch<Changes>("/api/changes", undefined, FETCH_OPTS);
  const head = (
    <>
      <h2 id={`changes-${place}`}>Since the last update</h2>
      {c && (
        <p className="changes-sub">
          CHIRPS dekad {c.dekad_label}
          {c.preliminary ? " (preliminary)" : ""} against {c.previous_label}
          {c.in_season ? ` · ${c.season_label.split(" ")[0]} ${c.year}, dekad ${c.season_dekads}` : ""}
        </p>
      )}
    </>
  );
  let body;
  if (!c) {
    body = <p className="hint">{error ? "The latest changes could not be loaded." : waiting ? "The server is starting up…" : "Loading…"}</p>;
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
          <p className="changes-none">No area moved past a threshold since the previous dekad.</p>
        )}
        <p className="changes-note">
          {c.more > 0 && <>And {c.more} smaller {c.more === 1 ? "change" : "changes"}. </>}
          Listed when rain so far moves into another third of 1991–2020 (from the season&apos;s {c.rules.min_dekads}th dekad), the rains
          start over half the onset area or {c.rules.onset_step} points more of it, the started area in a dry spell crosses{" "}
          {c.rules.spell_share_pct}% or moves {c.rules.spell_step} points, the area in drought (SPI-3 ≤ −1) crosses half or moves{" "}
          {c.rules.drought_step} points, or a new ONI season or NOAA alert is out. Both sides use today&apos;s data.{" "}
          <Link to="/dashboard/alerts">All alerts</Link>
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
        <span className="kicker">What moved</span>
        {head}
        {body}
      </div>
    </section>
  );
}
