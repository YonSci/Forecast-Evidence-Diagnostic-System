// The landing page below the fold, loaded as its own chunk when the reader
// scrolls near it: the feature explorer and the track record band.
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { DecisionRecord, LevelKey } from "../../api/decision";
import type { SeasonProgress } from "../../api/seasonProgress";
import type { OnsetOverview } from "../../api/onset";
import type { SpellOverview } from "../../api/drySpells";
import type { SpiMap } from "../../api/drought";
import type { TrackOverview } from "../../api/trackRecord";
import { monthLabel } from "../../api/outlook";
import { LEVEL_HEX } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";
import { months, regionName, useLang, useT } from "../../i18n";
import type { Messages } from "../../i18n/en";

const TABS = ["outlook", "season", "decide", "reports"] as const;
type TabKey = (typeof TABS)[number];

const LINK: Record<TabKey, string> = {
  outlook: "/dashboard/enso-outlook",
  season: "/dashboard/season",
  decide: "/dashboard/decisions",
  reports: "/bulletin",
};

const ICON: Record<TabKey | "briefing" | "bulletin" | "advisory" | "policy", string> = {
  outlook: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  season: '<path d="M4 20V10M9 20v-6M14 20V8M19 20V4"/><path d="M3 20h18"/>',
  decide: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  reports: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>',
  briefing: '<path d="M2 15c2.5-2 4.5-2 7 0s4.5 2 7 0 4.5-2 6-1"/><circle cx="17" cy="6" r="3.2"/>',
  bulletin: '<path d="M7 16a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.5 3.5 0 0 1 0 6.5"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/>',
  advisory: '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M9 12l2 2 4-4"/>',
  policy: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
};

function Icon({ name }: { name: keyof typeof ICON }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICON[name] }}
    />
  );
}

type Load<T> = { data: T | null; error: string | null };

/** The usual waiting text, or a dash when the request failed. */
function Wait({ load }: { load: Load<unknown> }) {
  const m = useT();
  return <p className="ex-wait">{load.error ? "–" : m.loading}</p>;
}

// As on the Decisions tab: refetch while a newer record is being built, and wait out a 503.
const DECISION_OPTS = { refreshWhile: (r: DecisionRecord) => r.freshness?.updating, retryUnavailable: true };

const season = (m: Messages, label: string) => m.seasonName(label.split(" ")[0]);
const pct = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v)}%`);

function OutlookPreview({ dec }: { dec: Load<DecisionRecord> }) {
  const m = useT();
  const o = dec.data?.outlooks[0];
  if (!dec.data) return <Wait load={dec} />;
  if (!o) return <p className="ex-wait">–</p>;
  const cats = [
    ["below", m.catBelow, "dry"],
    ["near", m.catNear, "near"],
    ["above", m.catAbove, "wet"],
  ] as const;
  const name = (k: string) => cats.find((c) => c[0] === k)?.[1] ?? k;
  const top: string[] = o.favoured ? [o.favoured] : (o.favoured_tie ?? []);
  const caption = o.favoured
    ? m.outlookFav(name(o.favoured))
    : o.favoured_tie?.length === 2
      ? m.outlookTie(name(o.favoured_tie[0]), name(o.favoured_tie[1]))
      : m.outlookEven;
  return (
    <div className="ex-card">
      <div className="ex-card-head">
        <h4>{m.outlookFor(season(m, o.season_label), o.year)}</h4>
        <span className={`pill pill-sm ${o.usefulness.counts ? "pill-wet" : "pill-neutral"}`}>{m[`useful_${o.usefulness.key}`]}</span>
      </div>
      <div className="odds">
        {cats.map(([k, label, tone]) => (
          <div key={k} className={`odds-row${top.includes(k) ? " is-top" : ""}`}>
            <span className="odds-label">{label}</span>
            <span className="odds-track">
              <span className={`odds-fill odds-${tone}`} style={{ width: `${o.probs[k]}%` }} />
              <span className="odds-third" aria-hidden="true" />
            </span>
            <span className="odds-val">{pct(o.probs[k])}</span>
          </div>
        ))}
      </div>
      <p className="ex-card-foot">
        <b>{caption}</b>
        <span className="odds-key">
          <span className="odds-third-key" aria-hidden="true" />
          {m.outlookThird}
        </span>
      </p>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: "dry" | "wet" | "neutral" }) {
  return (
    <div className={`tile tile-${tone}`}>
      <span className="tile-k">{label}</span>
      <span className="tile-v">{value}</span>
      <span className="tile-s">{sub}</span>
    </div>
  );
}

const sign = (v: number | null | undefined): "dry" | "wet" | "neutral" => (v == null || v === 0 ? "neutral" : v > 0 ? "dry" : "wet");

function SeasonPreview({ sp, on, ds, spi }: { sp: Load<SeasonProgress>; on: Load<OnsetOverview>; ds: Load<SpellOverview>; spi: Load<SpiMap> }) {
  const m = useT();
  const lang = useLang();
  if (!sp.data && !on.data && !ds.data && !spi.data) return <Wait load={sp} />;
  const rain = sp.data?.ethiopia.stats;
  const onset = on.data?.ethiopia.stats;
  const late = onset ? (onset.shares_pct.late ?? 0) + (onset.shares_pct.late_waiting ?? 0) + (onset.shares_pct.failed ?? 0) : null;
  const spell = ds.data?.ethiopia.stats;
  const dro = spi.data?.ethiopia;
  const head = sp.data ?? on.data ?? ds.data;
  const waitV = (l: Load<unknown>) => (l.error ? "–" : "…");
  return (
    <div className="ex-card">
      {head && (
        <div className="ex-card-head">
          <h4>{m.tilesFor(season(m, head.season_label), head.year, months(head.through, lang))}</h4>
        </div>
      )}
      <div className="tiles">
        <Tile
          label={m.tileRain}
          value={rain ? pct(rain.pct_of_normal) : waitV(sp)}
          sub={m.tileRainSub}
          tone={rain?.category === -1 ? "dry" : rain?.category === 1 ? "wet" : "neutral"}
        />
        <Tile label={m.tileOnset} value={onset ? pct(late) : waitV(on)} sub={m.tileOnsetSub} tone={sign(onset?.half_anom)} />
        <Tile
          label={m.tileDry}
          value={spell ? pct(spell.spell_pct) : waitV(ds)}
          sub={m.tileDrySub(pct(spell?.normal_spell_pct))}
          tone={spell?.spell_pct != null && spell.normal_spell_pct != null ? sign(spell.spell_pct - spell.normal_spell_pct) : "neutral"}
        />
        <Tile
          label={m.tileDrought}
          value={dro ? pct(dro.d1) : waitV(spi)}
          sub={m.tileDroughtSub(spi.data ? months(monthLabel(spi.data.month), lang) : "…")}
          tone="neutral"
        />
      </div>
    </div>
  );
}

function Level({ level, big }: { level: LevelKey; big?: boolean }) {
  const m = useT();
  return (
    <span className={`level-chip${big ? " big" : ""}`}>
      <span className="swatch" style={{ background: LEVEL_HEX[level] }} />
      {m[`level_${level}`]}
    </span>
  );
}

function DecidePreview({ dec }: { dec: Load<DecisionRecord> }) {
  const m = useT();
  const lang = useLang();
  const d = dec.data;
  if (!d) return <Wait load={dec} />;
  const top = [...d.priorities].sort((a, b) => a.rank - b.rank).slice(0, 5);
  return (
    <div className="ex-card">
      <div className="ex-card-head">
        <h4>{m.decideNow(season(m, d.assessment.season_label), d.assessment.year)}</h4>
      </div>
      <div className="dec-now">
        <Level level={d.level.key} big />
        <span className="ex-muted">{m.decideSignals(d.level.dry_signals)}</span>
      </div>
      <p className="dec-top-title">{m.decideTop}</p>
      <ol className="dec-top">
        {top.map((p) => (
          <li key={p.pcode}>
            <span>{regionName(p.name, lang)}</span>
            <Level level={p.level} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReportsPreview() {
  const m = useT();
  const reports = [
    ["/briefing", "briefing", m.linkBriefing, m.repBriefingText],
    ["/bulletin", "bulletin", m.linkBulletin, m.repBulletinText],
    ["/advisory", "advisory", m.linkAdvisory, m.repAdvisoryText],
    ["/policy-brief", "policy", m.linkPolicy, m.repPolicyText],
  ] as const;
  return (
    <div className="reports">
      {reports.map(([to, icon, title, text]) => (
        <Link key={to} to={to} className="report-card">
          <span className="report-icon">
            <Icon name={icon} />
          </span>
          <span className="report-title">{title}</span>
          <span className="report-text">{text}</span>
        </Link>
      ))}
    </div>
  );
}

/** Four tabs, each with one live preview and one link; a tab's data is fetched when it is first opened. */
export function FeatureExplorer() {
  const m = useT();
  const [sel, setSel] = useState<TabKey>("outlook");
  const [opened, setOpened] = useState<ReadonlySet<TabKey>>(() => new Set(["outlook"]));
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({ outlook: null, season: null, decide: null, reports: null });
  const choose = (t: TabKey, focus = false) => {
    setSel(t);
    setOpened((o) => (o.has(t) ? o : new Set([...o, t])));
    if (focus) tabRefs.current[t]?.focus();
  };
  const wantDecision = opened.has("outlook") || opened.has("decide");
  const wantSeason = opened.has("season");
  const dec = useFetch<DecisionRecord>(wantDecision ? "/api/decision" : null, undefined, DECISION_OPTS);
  const sp = useFetch<SeasonProgress>(wantSeason ? "/api/rainfall/season-progress" : null);
  const on = useFetch<OnsetOverview>(wantSeason ? "/api/rainfall/onset" : null);
  const ds = useFetch<SpellOverview>(wantSeason ? "/api/rainfall/dry-spells" : null);
  const spi = useFetch<SpiMap>(wantSeason ? "/api/rainfall/spi" : null, { scale: "3" });

  const onKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(sel);
    const go = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[e.key];
    if (go == null) return;
    e.preventDefault();
    choose(TABS[(go + TABS.length) % TABS.length], true);
  };

  const preview: Record<TabKey, ReactNode> = {
    outlook: <OutlookPreview dec={dec} />,
    season: <SeasonPreview sp={sp} on={on} ds={ds} spi={spi} />,
    decide: <DecidePreview dec={dec} />,
    reports: <ReportsPreview />,
  };

  return (
    <div className="explorer">
      <div className="ex-tabs" role="tablist" aria-label={m.exTabs} onKeyDown={onKey}>
        {TABS.map((t) => (
          <button
            key={t}
            ref={(el) => {
              tabRefs.current[t] = el;
            }}
            type="button"
            role="tab"
            id={`ex-tab-${t}`}
            aria-selected={sel === t}
            aria-controls={`ex-panel-${t}`}
            tabIndex={sel === t ? 0 : -1}
            className="ex-tab"
            onClick={() => choose(t)}
          >
            <span className="ex-tab-icon">
              <Icon name={t} />
            </span>
            {m[`exTab_${t}`]}
          </button>
        ))}
      </div>
      <div className="ex-panel" role="tabpanel" id={`ex-panel-${sel}`} aria-labelledby={`ex-tab-${sel}`} key={sel}>
        <div className="ex-copy">
          <h3>{m[`exTab_${sel}`]}</h3>
          <p>{m[`exText_${sel}`]}</p>
          <Link className="btn btn-ghost btn-sm" to={LINK[sel]}>
            {m[`exLink_${sel}`]}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
        </div>
        <div className="ex-preview">{preview[sel]}</div>
      </div>
    </div>
  );
}

/** Two or three honest numbers from the outlook's record over every past season, for Ethiopia. */
export function TrackRecordBand() {
  const m = useT();
  const tr = useFetch<TrackOverview>("/api/rainfall/track-record");
  const d = tr.data;
  if (!d) return <Wait load={tr} />;
  const et = d.areas.find((a) => a.pcode === "ET");
  const skill = (v: number | null | undefined) => (v == null ? "–" : `${signed(v * 100, 0)}%`);
  const b = et?.beforehand;
  const dots = b && b.below_calls > 0 && b.below_calls <= 40 ? b.below_calls : 0;
  return (
    <div className="tr-band">
      {d.first_year != null && d.last_year != null && <p className="tr-scope">{m.trScope(season(m, d.season_label), d.first_year, d.last_year)}</p>}
      <div className="tr-figs">
        <div className="tr-fig">
          <span className="tr-v">{skill(et?.knowing?.rpss)}</span>
          <span className="tr-k">{m.trKnowing}</span>
        </div>
        <div className="tr-fig">
          <span className="tr-v">{skill(b?.rpss)}</span>
          <span className="tr-k">{m.trBefore}</span>
        </div>
        <div className="tr-fig">
          <span className="tr-v">{b ? m.trOf(b.below_hits, b.below_calls) : "–"}</span>
          <span className="tr-k">{m.trWarnings}</span>
          {dots > 0 && (
            <span className="tr-dots" aria-hidden="true">
              {Array.from({ length: dots }, (_, i) => (
                <span key={i} className={i < (b?.below_hits ?? 0) ? "hit" : ""} />
              ))}
            </span>
          )}
        </div>
      </div>
      <p className="tr-note">
        {m.trZero}{" "}
        <Link to="/dashboard/track-record">{m.trLink}</Link>
      </p>
    </div>
  );
}
