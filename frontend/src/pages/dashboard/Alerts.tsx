import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import type { AlertEntry, AlertKind, AlertsFeed } from "../../api/alerts";
import { ALERT_GROUPS, feedUrl } from "../../api/alerts";
import { dekadText } from "../../api/seasonProgress";
import { Callout } from "../../components/ui/Callout";
import { Pill } from "../../components/ui/Pill";
import type { PillTone } from "../../components/ui/Pill";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import { DataProblemsNote } from "../../components/status/DataProblemsNote";
import { ControlBar } from "../../components/ui/ControlBar";
import { PageHeader } from "../../components/ui/PageHeader";
import { Verdict } from "../../components/ui/Verdict";
import { oneOf, useUrlState } from "../../hooks/useUrlState";
import { useMsgs } from "../../i18n";
import { decide } from "../../i18n/tabs/decide";

// The filter is kept in the address (?show=dry), so a shared link keeps it.
const SHOW = oneOf(ALERT_GROUPS.map((g) => g.key), "all");

const TONE: Record<AlertKind, PillTone> = {
  enso_start: "outline",
  enso_strength: "outline",
  enso_end: "outline",
  noaa_alert: "outline",
  iod_start: "outline",
  iod_end: "outline",
  iod_outlook: "neutral",
  outlook: "neutral",
  season_dry: "dry",
  season_ended_dry: "dry",
  onset_late: "dry",
  dry_spell: "dry",
  data_late: "neutral",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function dayText(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
}

function monthKey(iso: string): string {
  const [y, m] = iso.slice(0, 7).split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function EntryLink({ e }: { e: AlertEntry }) {
  if (e.link.startsWith("http")) {
    return (
      <a href={e.link} target="_blank" rel="noopener noreferrer">
        NOAA discussion ↗
      </a>
    );
  }
  const tab = e.link.startsWith("/dashboard/onset")
    ? "Season onset"
    : e.link.startsWith("/dashboard/dry-spells")
      ? "Dry spells"
      : e.link.startsWith("/dashboard/methodology")
        ? "Data status"
        : e.link.startsWith("/dashboard/season")
        ? "Season so far"
        : e.link.startsWith("/dashboard/enso-rainfall") ? "ENSO & Rainfall" : "ENSO & IOD outlook";
  return <Link to={e.link}>Open in {tab} →</Link>;
}

/**
 * Alerts: an entry each time ENSO changes phase or strength, NOAA issues
 * its ENSO status, an Indian Ocean Dipole begins or ends or NMME calls one,
 * a new NMME outlook comes out, a season's rain so far
 * falls into the driest third, or the rains start late, for Ethiopia or a
 * region, and the same list as an Atom feed for a feed reader.
 */
export function Alerts() {
  const [params, setParams] = useSearchParams();
  const regionParam = params.get("region");
  const region = regionParam && /^ETH\.\d{3}$/.test(regionParam) ? regionParam : undefined;
  const [group, setGroup] = useUrlState("show", SHOW);
  const t = useMsgs(decide);
  const [copied, setCopied] = useState(false);

  const res = useFetch<AlertsFeed>("/api/alerts", { region });
  const f = res.data;
  const kinds = useMemo(() => ALERT_GROUPS.find((g) => g.key === group)?.kinds ?? [], [group]);
  const entries = useMemo(() => (f ? f.entries.filter((e) => !kinds.length || kinds.includes(e.kind)) : []), [f, kinds]);
  const byMonth = useMemo(() => {
    const out: { month: string; items: AlertEntry[] }[] = [];
    for (const e of entries) {
      const m = monthKey(e.date);
      if (out.length && out[out.length - 1].month === m) out[out.length - 1].items.push(e);
      else out.push({ month: m, items: [e] });
    }
    return out;
  }, [entries]);
  const url = feedUrl(region, kinds);

  const pickRegion = (code: string) => {
    const next = new URLSearchParams(params);
    if (code === "ET") next.delete("region");
    else next.set("region", code);
    setParams(next, { replace: true });
  };
  const copy = () => {
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }, () => setCopied(false));
  };

  const newest = f?.entries[0];
  const phrase = (() => { const g = ALERT_GROUPS.find((x) => x.key === group); return g?.phrase ?? g?.label.toLowerCase(); })();

  return (
    <div className="tabpanel">
      <PageHeader
        title={t.alTitle}
        summary={t.alSummary}
        actions={
          <>
            <button className="btn btn-ghost btn-sm" onClick={copy}>{copied ? t.copied : t.copyFeed}</button>
            <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noopener noreferrer">{t.openFeed}</a>
            <DownloadCsv name="alerts" params={{ region, kinds: kinds.join(",") }} what="these alerts" ghost small />
          </>
        }
        howTo={
          <>
            <p>
              What has changed, newest first: ENSO starting, strengthening or ending, NOAA’s latest ENSO status, an Indian Ocean Dipole
              beginning or ending (and NMME calling one for a coming season), each new NMME outlook, a
              season’s rain so far falling into the driest third, rains starting late and dry spells, for Ethiopia or one region. Follow it in any feed
              reader with the Atom feed. For what they mean for preparedness, see the{" "}
              <Link to={`/dashboard/decisions${region ? `?region=${region}` : ""}`}>Decisions tab</Link>.
            </p>
            <p>
              <b>Atom feed</b>{" "}
              {region ? `for ${f?.name ?? "this region"}` : "for Ethiopia and every region"}
              {kinds.length ? `, ${phrase} only` : ""}: paste the link into a feed reader to get each new alert.
              <code className="alerts-url">{url}</code>
            </p>
            <Callout title="How alerts are dated.">
              Each alert carries the date it could first have been known: an ONI season once its last month has ended (NOAA publishes a
              few days later), a dekad once it has ended (CHIRPS publishes a few days later), NOAA’s status on its issue date, a new NMME
              run when this dashboard picked it up. ENSO episodes follow NOAA’s rule (five overlapping 3-month seasons at or beyond
              ±0.5 °C); an IOD event, two months running with the monthly Dipole Mode Index beyond ±0.4 °C, the first between May and
              November when IOD events form, known once the second month has ended, and over once a month falls back inside; an IOD
              outlook alert, NMME&apos;s latest run giving a positive or negative IOD at least a 60% chance for a coming season; “driest third” means below the lower tercile of 1991–2020 for the same stretch of the season, from the third dekad
              on; “late” means that a dekad after the usual date (1991–2020) the rains had begun over less than half of the area where
              they usually start; a dry spell alert, that a third or more of the area where the rains had started was in a dry spell at once (see the Dry spells tab). Rainfall alerts cover this season year and the last; ENSO and IOD alerts, the last four years. NOAA’s earlier
              statuses are not kept, so only its latest is listed. Rainfall data through {f?.last_dekad ? dekadText(f.last_dekad) : "—"}.
            </Callout>
          </>
        }
      />
      <DataProblemsNote tab="Alerts" />

      {res.error && !f ? null : !f ? (
        <Verdict loading />
      ) : (
        <Verdict tone={newest && TONE[newest.kind] === "dry" ? "dry" : "neutral"} asOf={f.updated ? dayText(f.updated) : undefined}>
          {newest ? t.latest(dayText(newest.date), newest.title) : t.noAlerts}
        </Verdict>
      )}

      <ControlBar className="sst-controls" summary={f?.name ?? "Ethiopia"}>
        <div className="control-field sst-control-narrow">
          <label htmlFor="alerts-region">Area</label>
          <select id="alerts-region" className="control-select" value={region ?? "ET"} onChange={(ev) => pickRegion(ev.target.value)}>
            <option value="ET">Ethiopia and every region</option>
            {[...(f?.areas ?? [])].filter((a) => a.pcode !== "ET").sort((a, b) => a.name.localeCompare(b.name)).map((a) => (
              <option key={a.pcode} value={a.pcode}>{a.name}</option>
            ))}
          </select>
        </div>
      </ControlBar>

      <div className="chip-toggle alerts-filter" role="group" aria-label={t.show}>
        {ALERT_GROUPS.map((g) => (
          <button key={g.key} type="button" className={group === g.key ? "on" : undefined} aria-pressed={group === g.key} onClick={() => setGroup(g.key)}>
            {g.label}
          </button>
        ))}
      </div>

      {res.error ? (
        <div className="card map-empty-card">
          <p>Could not load the alerts ({res.error}).</p>
        </div>
      ) : !f ? (
        <div className="card map-empty-card"><p>Loading alerts…</p></div>
      ) : (
        <>
          {f.problems.length > 0 && (
            <Callout tone="warn" title="Some alerts are missing.">
              Could not work out: {f.problems.join(", ")}. The rest of the list stands.
            </Callout>
          )}
          {entries.length === 0 ? (
            <div className="card map-empty-card"><p>No alerts of this kind{region ? ` for ${f.name}` : ""} in the period covered.</p></div>
          ) : (
            <div className="alerts-list alerts-timeline" aria-busy={res.loading}>
              {byMonth.map(({ month, items }) => (
                <section key={month}>
                  <h3 className="alerts-month">{month}</h3>
                  <ol>
                    {items.map((e) => (
                      <li key={e.id} className={`card alerts-entry tone-${TONE[e.kind] === "dry" ? "dry" : TONE[e.kind] === "neutral" ? "neutral" : "ocean"}`}>
                        <div className="alerts-meta">
                          <time dateTime={e.date}>{dayText(e.date)}</time>
                          <Pill tone={TONE[e.kind]} small>{e.category}</Pill>
                          {e.preliminary && <Pill tone="outline" small>Preliminary data</Pill>}
                        </div>
                        <h4>{e.title}</h4>
                        <p>{e.summary}</p>
                        <EntryLink e={e} />
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
