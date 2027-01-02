import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { getOceanIndices, getOceanStatus, requestOceanRefresh } from "../../api/drivers";
import type { EnsoEvents, EnsoSeasonKey, OceanIndexKey, OceanIndices, OceanStatus } from "../../api/drivers";
import { Callout } from "../../components/ui/Callout";
import { Pill } from "../../components/ui/Pill";
import type { PillTone } from "../../components/ui/Pill";
import { IndexHistoryChart } from "../../components/charts/IndexHistoryChart";
import { SstMapCompare } from "../../components/maps/SstMapCompare";
import type { YearPick } from "../../components/maps/SstMapCompare";
import { EnsoYears } from "../../components/drivers/EnsoYears";
import { EnsoTracker } from "../../components/drivers/EnsoTracker";
import { EnsoEventCompare } from "../../components/drivers/EnsoEventCompare";
import { EnsoAfterEvents } from "../../components/drivers/EnsoAfterEvents";
import { useFetch } from "../../hooks/useFetch";
import { useReducedMotion } from "../../hooks/useMediaQuery";
import type { IndexSeries } from "../../components/charts/IndexHistoryChart";
import { dayLabel, localDateTime, monthLabel, signed, timeAgo } from "../../lib/oceanFormat";
import { mixFill } from "../../lib/contrast";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";
import type { Codec } from "../../hooks/useUrlState";
import { oneOf, useUrlState } from "../../hooks/useUrlState";
import { PageHeader } from "../../components/ui/PageHeader";
import { Section } from "../../components/ui/Section";
import { SectionNav } from "../../components/ui/SectionNav";
import { Verdict } from "../../components/ui/Verdict";
import { useMsgs } from "../../i18n";
import { evidence } from "../../i18n/tabs/evidence";

// Re-read the cached indices this often while the page is open, so a month
// published by the API's background updater appears without a reload.
const PAGE_POLL_MS = 10 * 60 * 1000;
const STATUS_POLL_MS = 4000;
const REFRESH_GIVE_UP_MS = 5 * 60 * 1000;

// Categorical slots in fixed order, assigned per entity (validated against
// both chart surfaces with the dataviz palette checker; light-mode contrast
// relief = the values table + legend labels on this page).
const ENSO_SERIES: IndexSeries[] = [
  { key: "nino34", name: "Niño 3.4", color: "var(--cat-1)" },
  { key: "nino3", name: "Niño 3", color: "var(--cat-2)" },
  { key: "nino4", name: "Niño 4", color: "var(--cat-3)" },
  { key: "nino12", name: "Niño 1+2", color: "var(--cat-4)" },
];
const IOD_SERIES: IndexSeries[] = [
  { key: "dmi", name: "DMI", color: "var(--cat-1)" },
  { key: "iod_west", name: "IOD West", color: "var(--cat-2)" },
  { key: "iod_east", name: "IOD East", color: "var(--cat-3)" },
];
const TABLE_ORDER: OceanIndexKey[] = ["nino12", "nino3", "nino34", "nino4", "iod_west", "iod_east", "dmi"];
const HEADLINE: OceanIndexKey[] = ["nino34", "dmi"];

const RANGES = [
  { label: "12 mo", months: 12 },
  { label: "24 mo", months: 24 },
  { label: "5 yr", months: 60 },
  { label: "10 yr", months: 120 },
  { label: "All", months: Infinity },
];
// The chart range in the address: ?range=12m, 5y, all (24 months when absent).
const RANGE_KEYS: Record<string, number> = { "12m": 12, "24m": 24, "5y": 60, "10y": 120, all: Infinity };
const RANGE: Codec<number> = {
  parse: (raw) => (raw !== null && raw in RANGE_KEYS ? RANGE_KEYS[raw] : 24),
  format: (v) => (v === 24 ? null : Object.keys(RANGE_KEYS).find((k) => RANGE_KEYS[k] === v) ?? null),
};
const ENSO_SEASON = oneOf<EnsoSeasonKey>(["kiremt", "belg"], "kiremt");

// Diverging SST-anomaly fill for the 12-month grid: cool blue <- neutral -> warm red.
// The neutral midpoint is the theme's own soft gray, so it works in dark mode too.
const WARM = "#b8292a";
const COOL = "#1757ac";
function anomalyFill(v: number | null, scale: number): CSSProperties {
  if (v == null) return { background: "var(--surface-3)", color: "var(--muted)" };
  return mixFill(v >= 0 ? WARM : COOL, Math.min(Math.abs(v) / scale, 1));
}

// ---------------------------------------------------------------------------

function StatusBar({
  data,
  status,
  onRefresh,
  refreshing,
  refreshMsg,
}: {
  data: OceanIndices;
  status: OceanStatus;
  onRefresh: () => void;
  refreshing: boolean;
  refreshMsg: string | null;
}) {
  const prov = data.provisional;
  return (
    <div className="drivers-status">
      <span>
        <b>Data through {monthLabel(data.latest_month)}</b>
        {prov && <> · provisional {monthLabel(prov.month, "short")} to {dayLabel(prov.through)}</>}
      </span>
      <span title={status.last_checked ? `Last checked ${localDateTime(status.last_checked)}` : undefined}>
        NOAA checked {timeAgo(status.last_checked)}
      </span>
      <span>
        {status.auto_update_enabled
          ? `Auto-update every ${status.refresh_interval_hours} h${status.next_check ? ` · next ${localDateTime(status.next_check)}` : ""}`
          : "Auto-update off"}
      </span>
      <span className="drivers-status-action">
        {refreshMsg && <span role="status">{refreshMsg}</span>}
        <button className="btn btn-primary btn-sm" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? "Checking NOAA…" : "Check for updates"}
        </button>
      </span>
      {status.last_result === "error" && (
        <div className="drivers-status-error">
          Last update attempt failed ({localDateTime(status.last_finished)}): {status.last_error}. Showing the last good data.
        </div>
      )}
    </div>
  );
}

function StateCard({
  title,
  phase,
  tone,
  headline,
  lines,
  kiremt,
}: {
  title: string;
  phase: string;
  tone: "warm" | "cool" | "neutral";
  headline: string;
  lines: string[];
  kiremt: { tone: PillTone; label: string };
}) {
  return (
    <div className={`state-card state-${tone}`}>
      <div className="state-title">{title}</div>
      <div className="state-phase">{phase}</div>
      <div className="state-headline">{headline}</div>
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
      <div className="state-foot">
        <Pill tone={kiremt.tone} small>
          {kiremt.label}
        </Pill>
      </div>
    </div>
  );
}

function ChartCard({
  data,
  title,
  series,
  threshold,
  thresholdNote,
  months,
}: {
  data: OceanIndices;
  title: string;
  series: IndexSeries[];
  threshold: number;
  thresholdNote: string;
  months: number;
}) {
  const [hidden, setHidden] = useState<Set<OceanIndexKey>>(new Set());
  const prov = data.provisional;
  const visible = series.filter((s) => !hidden.has(s.key));
  return (
    <div className="chart-card drivers-chart">
      <div className="card-head">
        <h3>{title}</h3>
        <span className="hint">
          Monthly SST anomaly (°C) vs {data.baseline}; dashed lines {thresholdNote}
          {prov ? `; hollow point = provisional ${monthLabel(prov.month, "short")} (${prov.days} of ${prov.days_in_month} days)` : ""}
        </span>
      </div>
      <div className="series-toggle" role="group" aria-label={`${title} series`}>
        {series.map((s) => (
          <label key={s.key}>
            <input
              type="checkbox"
              checked={!hidden.has(s.key)}
              onChange={() =>
                setHidden((prev) => {
                  const next = new Set(prev);
                  if (next.has(s.key)) next.delete(s.key);
                  else next.add(s.key);
                  return next;
                })
              }
            />
            <span className="series-swatch" style={{ background: s.color }} />
            {s.name}
          </label>
        ))}
      </div>
      <IndexHistoryChart data={data} series={visible} threshold={threshold} months={months} />
    </div>
  );
}

function LatestTable({ data }: { data: OceanIndices }) {
  const prov = data.provisional;
  const byKey = Object.fromEntries(data.indices.map((i) => [i.key, i]));
  return (
    <div className="table-scroll drivers-latest" tabIndex={0} role="region" aria-label="Latest index values">
      <table className="data-table">
        <thead>
          <tr>
            <th>Index</th>
            <th>Region</th>
            <th style={{ textAlign: "right" }}>{monthLabel(data.latest_month, "short")} anomaly</th>
            <th style={{ textAlign: "right" }}>Change vs prev.</th>
            <th style={{ textAlign: "right" }}>SST</th>
            {prov && (
              <th style={{ textAlign: "right" }} title={prov.source}>
                {monthLabel(prov.month, "short")} to {dayLabel(prov.through)}*
              </th>
            )}
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {TABLE_ORDER.map((k) => {
            const i = byKey[k];
            if (!i) return null;
            const change = i.latest != null && i.previous != null ? i.latest - i.previous : null;
            const headline = HEADLINE.includes(k);
            return (
              <tr key={k}>
                <td className="diag" style={{ fontWeight: headline ? 700 : 600, whiteSpace: "nowrap" }}>
                  {i.name}
                </td>
                <td style={{ fontSize: "0.78rem" }}>{i.region}</td>
                <td className="num" style={{ fontWeight: 700 }}>
                  {signed(i.latest)} °C
                </td>
                <td className="num" style={{ color: "var(--ink-2)" }}>
                  {change == null ? "—" : `${change > 0 ? "▲" : change < 0 ? "▼" : ""} ${signed(change)}`}
                </td>
                <td className="num" style={{ color: "var(--ink-2)" }}>
                  {i.latest_sst == null ? "—" : `${i.latest_sst.toFixed(2)} °C`}
                </td>
                {prov && (
                  <td className="num" style={{ color: "var(--ink-2)", fontStyle: "italic" }}>
                    {signed(prov.anom[k])}
                  </td>
                )}
                <td style={{ fontSize: "0.74rem" }}>{i.source}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MonthlyGrid({ data }: { data: OceanIndices }) {
  const months = data.monthly.months.slice(-12);
  const offset = data.monthly.months.length - months.length;
  const names = Object.fromEntries(data.indices.map((i) => [i.key, i.name]));
  const prov = data.provisional;
  return (
    <div className="table-scroll heat-scroll" tabIndex={0} role="region" aria-label="Monthly index values">
      <table className="heat-table">
        <thead>
          <tr>
            <th className="heat-row-label">Index</th>
            {months.map((m) => (
              <th key={m}>{monthLabel(m, "short")}</th>
            ))}
            {prov && <th className="heat-prov-head">{monthLabel(prov.month, "short")}*</th>}
          </tr>
        </thead>
        <tbody>
          {TABLE_ORDER.map((k) => {
            const scale = k === "dmi" || k.startsWith("iod") ? 1.2 : 2.5;
            return (
              <tr key={k}>
                <th className="heat-row-label" scope="row">
                  {names[k]}
                </th>
                {months.map((m, j) => {
                  const v = data.monthly.anom[k][offset + j];
                  return (
                    <td key={m} title={`${names[k]} ${monthLabel(m)}: ${signed(v)} °C`} style={anomalyFill(v, scale)}>
                      {signed(v, 1)}
                    </td>
                  );
                })}
                {prov && (
                  <td
                    className="heat-prov"
                    title={`${names[k]} provisional to ${dayLabel(prov.through)}: ${signed(prov.anom[k])} °C`}
                    style={anomalyFill(prov.anom[k], scale)}
                  >
                    {signed(prov.anom[k], 1)}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function OceanicDrivers() {
  const [data, setData] = useState<OceanIndices | null>(null);
  const [status, setStatus] = useState<OceanStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Kept in the address, so a shared link opens this view.
  const [range, setRange] = useUrlState("range", RANGE);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const events = useFetch<EnsoEvents>("/api/drivers/enso-events");
  const [ensoSeason, setEnsoSeason] = useUrlState("season", ENSO_SEASON);
  const [pick, setPick] = useState<YearPick | null>(null);
  const t = useMsgs(evidence);
  const reduce = useReducedMotion();
  const pickYear = useCallback((year: number) => {
    setPick((p) => ({ year, n: (p?.n ?? 0) + 1 }));
    document.getElementById("drv-maps")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [reduce]);

  const stopPolling = () => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = null;
  };

  const load = useCallback(async () => {
    try {
      const d = await getOceanIndices();
      setData(d);
      setStatus(d.status);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      getOceanStatus().then(setStatus).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(load, PAGE_POLL_MS);
    return () => {
      window.clearInterval(id);
      stopPolling();
    };
  }, [load]);

  const onRefresh = useCallback(async () => {
    const before = status?.last_checked;
    const startedAt = Date.now();
    setRefreshing(true);
    setRefreshMsg(null);
    try {
      const res = await requestOceanRefresh();
      setStatus(res.status);
      if (!res.accepted) {
        setRefreshing(false);
        setRefreshMsg(res.detail ?? "Update not started.");
        return;
      }
    } catch (e) {
      setRefreshing(false);
      setRefreshMsg(`Could not start update: ${(e as Error).message}`);
      return;
    }
    stopPolling();
    pollRef.current = window.setInterval(async () => {
      if (Date.now() - startedAt > REFRESH_GIVE_UP_MS) {
        stopPolling();
        setRefreshing(false);
        setRefreshMsg("Still running on the server; this page will pick up the result on its next refresh.");
        return;
      }
      try {
        const s = await getOceanStatus();
        setStatus(s);
        if (!s.refreshing && s.last_checked && s.last_checked !== before) {
          stopPolling();
          setRefreshing(false);
          setRefreshMsg(
            s.last_result === "updated" ? "New data loaded." : s.last_result === "no_new_data" ? "Already up to date." : "Update failed (see below).",
          );
          await load();
        }
      } catch {
        /* keep polling; the API may be busy */
      }
    }, STATUS_POLL_MS);
  }, [status, load]);

  const header = (
    <PageHeader
      title={t.drvTitle}
      summary={t.drvSummary}
      actions={
        <>
          <ShareLink />
          <DownloadCsv name="ocean-indices" label="Download indices (CSV)" what="every monthly index value since 1982" />
        </>
      }
      howTo={
        <>
          <p>
            The current, observed state of ENSO and the Indian Ocean Dipole from NOAA, as context for the NMME forecast on the
            other tabs. Unlike the Oceanic Evidence tab (model proxies from the NMME tmpsfc field), these are measured index
            values, and the API re-checks NOAA for new data by itself.
          </p>
          <Callout title="Typical relevance for Ethiopia (climatological tendencies, not a forecast).">
            El Niño tends to suppress Kiremt (JJAS) rainfall over northern, central and western Ethiopia, and La Niña tends to
            favour it; that is why the evidence matrix counts an El Niño-like ocean as support for dry risk. The IOD&apos;s Kiremt
            effect is spatially mixed, so the matrix gives it no weight. In Bega (OND), El Niño and a positive IOD tend to enhance
            rainfall in southern and south-eastern Ethiopia.
          </Callout>
        </>
      }
    />
  );

  if (error && !data) {
    return (
      <div className="tabpanel">
        {header}
        <Callout tone="warn" title="Observed ocean indices aren't available yet.">
          {error}. {status?.refreshing && "A check is running now; this page reloads when it finishes. "}
          The API downloads them from NOAA a few seconds after it starts (it needs internet access), or run{" "}
          <code className="mono">python scripts/update_ocean_indices.py</code> from <code className="mono">backend/</code>.
        </Callout>
      </div>
    );
  }
  if (!data || !status) {
    return (
      <div className="tabpanel">
        {header}
        <Verdict loading />
        <p className="hint">Loading ocean indices…</p>
      </div>
    );
  }

  const { enso, iod } = data.state;
  const ensoTone = enso.phase === "El Niño" ? "warm" : enso.phase === "La Niña" ? "cool" : "neutral";
  const iodTone = iod.phase === "Positive IOD" ? "warm" : iod.phase === "Negative IOD" ? "cool" : "neutral";
  // Same direction convention as the evidence matrix (scripts/07): El Niño
  // supports dry Kiremt, La Niña wet; the IOD scores 0 (spatially mixed).
  const ensoKiremt: { tone: PillTone; label: string } =
    enso.phase === "El Niño"
      ? { tone: "dry", label: "Kiremt: supports dry risk" }
      : enso.phase === "La Niña"
        ? { tone: "wet", label: "Kiremt: supports wet" }
        : { tone: "neutral", label: "Kiremt: no ENSO push" };
  const iodKiremt: { tone: PillTone; label: string } = { tone: "outline", label: "Kiremt: mixed, context only" };
  const alert = events.data?.alert;

  return (
    <div className="tabpanel">
      {header}

      <StatusBar data={data} status={status} onRefresh={onRefresh} refreshing={refreshing} refreshMsg={refreshMsg} />
      {data.from_seed && (
        <p className="hint drivers-seed">
          Showing the snapshot bundled with this deploy; the server&apos;s own first NOAA check replaces it shortly after start-up.
        </p>
      )}

      {/* Neutral tone: the ocean's state is not a rainfall call for every season. */}
      <Verdict
        kicker={alert?.status ?? (enso.phase === "Neutral" ? "ENSO-neutral" : enso.phase)}
        detail={alert?.issued ? t.drvAlert(alert.status, dayLabel(alert.issued)) : undefined}
      >
        {t.drvEnso(enso.phase, enso.strength, signed(enso.value), enso.period, enso.consecutive_seasons)}
        {t.drvIod(iod.phase, signed(iod.value), iod.period)}
      </Verdict>

      <SectionNav
        items={[
          { id: "drv-now", label: t.navNow },
          ...(events.data?.stage ? [{ id: "drv-event", label: t.navEvent }] : []),
          { id: "drv-maps", label: t.navMaps },
          { id: "drv-history", label: t.navHistory },
          { id: "drv-data", label: t.navData },
        ]}
      />

      <Section id="drv-now" title={t.drvNow}>
        <div className="grid-2 drivers-states">
          <StateCard
            title="ENSO"
            phase={enso.phase === "Neutral" ? "ENSO-neutral" : `${enso.phase} conditions`}
            tone={ensoTone}
            headline={`${enso.strength ? enso.strength[0].toUpperCase() + enso.strength.slice(1) + " · " : ""}Niño 3.4 ${enso.period}: ${signed(enso.value)} °C`}
            lines={[
              `3-month running mean vs the ±${enso.threshold} °C threshold; latest month ${signed(enso.latest_monthly)} °C.`,
              enso.phase === "Neutral"
                ? "Within the neutral range."
                : `${enso.consecutive_seasons} consecutive overlapping season(s) beyond threshold${
                    enso.episode_criterion_met ? ", which meets NOAA's 5-season episode criterion." : " (NOAA requires 5 for an episode)."
                  }`,
            ]}
            kiremt={ensoKiremt}
          />
          <StateCard
            title="Indian Ocean Dipole"
            phase={iod.phase === "Neutral" ? "IOD-neutral" : `${iod.phase} conditions`}
            tone={iodTone}
            headline={`DMI ${iod.period}: ${signed(iod.value)} °C`}
            lines={[
              `Monthly DMI vs the ±${iod.threshold} °C threshold${iod.phase === "Neutral" ? "." : `; ${iod.consecutive_months} consecutive month(s) beyond it.`}`,
              iod.in_iod_season
                ? "IOD events typically develop May–June and peak Sep–Nov."
                : "Outside the usual IOD season (Dec–Apr): the dipole is not normally sustained then, so read with caution.",
            ]}
            kiremt={iodKiremt}
          />
        </div>
        {events.data?.stage && (
          <>
            <div className="card-head sub-head">
              <h4>ENSO event tracker</h4>
              <span className="hint">NOAA CPC ONI, weekly OISST Niño 3.4 and the official ENSO alert</span>
            </div>
            <EnsoTracker data={events.data} />
          </>
        )}
      </Section>

      {events.data?.stage && (
        <Section id="drv-event" title={t.drvEvent} hint="ONI (3-month running mean of Niño 3.4), °C">
          <EnsoEventCompare data={events.data} />
        </Section>
      )}

      <Section id="drv-maps" title={t.drvMaps} hint="NOAA OISST v2.1, any week or month since Sept 1981">
        <SstMapCompare events={events.data} season={ensoSeason} pick={pick} />
      </Section>

      <Section id="drv-history" title={t.drvHistory} hint={t.drvHistoryHint}>
        <div className="card-head sub-head">
          <h4>Historical El Niño and La Niña years</h4>
          <span className="hint">NOAA Oceanic Niño Index, Kiremt and Belg classified separately</span>
        </div>
        {events.data ? (
          <>
            <EnsoYears data={events.data} season={ensoSeason} onSeason={setEnsoSeason} onPickYear={pickYear} />
            <div className="card-head sub-head">
              <h4>What usually followed</h4>
              <span className="hint">The next Belg and Kiremt after past El Niño or La Niña Kiremts</span>
            </div>
            <EnsoAfterEvents data={events.data} />
          </>
        ) : events.error ? (
          <p className="hint">The ENSO year list isn&apos;t available right now ({events.error}).</p>
        ) : (
          <p className="hint">Loading ENSO years…</p>
        )}

        <div className="drivers-range-row sub-head">
          <h4>Time series</h4>
          <div className="chip-toggle" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button key={r.label} className={range === r.months ? "on" : undefined} aria-pressed={range === r.months} onClick={() => setRange(r.months)}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <ChartCard data={data} title="ENSO: Niño regions" series={ENSO_SERIES} threshold={0.5} thresholdNote="= ±0.5 °C ENSO threshold" months={range} />
        <ChartCard data={data} title="Indian Ocean Dipole" series={IOD_SERIES} threshold={0.4} thresholdNote="= ±0.4 °C IOD threshold (DMI)" months={range} />
      </Section>

      <Section id="drv-data" title={t.drvData}>
        <details className="drivers-data" data-open-on-jump>
          <summary>{t.drvDataOpen}</summary>
          <div className="card-head sub-head">
            <h4>Latest index values, {monthLabel(data.latest_month)}</h4>
          </div>
          <LatestTable data={data} />
          {data.provisional && (
            <p className="hint">
              * Provisional: mean of {data.provisional.days} daily NOAA OISST v2.1 values ({dayLabel(data.provisional.first_day)}–
              {dayLabel(data.provisional.through)}) against OISST&apos;s own 1991–2020 daily climatology. OISST and ERSSTv5 differ
              slightly, so this can move by a few tenths when the official monthly value comes out (normally in the first week of
              the next month).
            </p>
          )}

          <div className="card-head sub-head">
            <h4>Last 12 months</h4>
            <span className="hint">
              Anomaly °C vs {data.baseline}. Red = warmer than normal, blue = cooler; colour saturates at ±2.5 °C (Niño) and ±1.2 °C
              (IOD). * = provisional.
            </span>
          </div>
          <MonthlyGrid data={data} />

          <p className="hint source-note">
            Sources: NOAA CPC monthly Niño indices (ERSSTv5); IOD West/East and DMI computed here from NOAA ERSSTv5 (area-weighted
            box means, {data.baseline} calendar-month baseline); provisional month-to-date from NOAA OISST v2.1. ENSO state is
            ONI-style (3-month running mean of Niño 3.4) but on the fixed {data.baseline} baseline, not CPC&apos;s re-centred one.
            Cache generated {localDateTime(data.generated_at)}.
            {data.warnings && data.warnings.length > 0 && <> Notes from the last check: {data.warnings.join(" ")}</>}
          </p>
        </details>
      </Section>
    </div>
  );
}
