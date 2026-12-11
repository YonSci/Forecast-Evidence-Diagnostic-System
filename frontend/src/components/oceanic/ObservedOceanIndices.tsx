import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { useFetch } from "../../hooks/useFetch";
import type { ObservedOceanIndices as ObservedData, OceanIndexKey } from "../../api/types";
import { Callout } from "../ui/Callout";
import { StatTile } from "../ui/StatTile";
import type { PillTone } from "../ui/Pill";
import { IndexHistoryChart } from "../charts/IndexHistoryChart";
import { buildIndexRows } from "../../lib/indexRows";
import type { IndexSeries } from "../charts/IndexHistoryChart";
import { fmt, sign } from "../../lib/format";
import { formatDay, formatMonth } from "../../lib/months";

// Same entity -> colour mapping as the NMME proxy charts further down the page.
const INDEX_COLORS: Record<OceanIndexKey, string> = {
  nino12: "var(--cat-1)",
  nino3: "var(--cat-2)",
  nino34: "var(--cat-3)",
  nino4: "var(--cat-4)",
  iod_west: "var(--cat-5)",
  iod_east: "var(--cat-6)",
  dmi: "var(--ink)",
};

const ENSO_KEYS: OceanIndexKey[] = ["nino12", "nino3", "nino34", "nino4"];
const IOD_KEYS: OceanIndexKey[] = ["iod_west", "iod_east", "dmi"];

const RANGES: { key: string; label: string; months: number | null }[] = [
  { key: "12", label: "12 mo", months: 12 },
  { key: "24", label: "24 mo", months: 24 },
  { key: "60", label: "5 yr", months: 60 },
  { key: "120", label: "10 yr", months: 120 },
  { key: "all", label: "All", months: null },
];

// Shared scale for the heat grid; values beyond +/-HEAT_MAX use the full colour.
const HEAT_MAX = 2;

function ensoTone(phase: string): PillTone {
  // Site convention (Kiremt focus): El Nino leans dry, La Nina leans wet.
  if (phase === "El Niño") return "dry";
  if (phase === "La Niña") return "wet";
  return "neutral";
}

function signed(v: number | null | undefined, nd = 2): string {
  if (v == null) return "—";
  const r = Number(v.toFixed(nd));
  return `${sign(r)}${fmt(r === 0 ? 0 : r, nd)}`;
}

function heatStyle(v: number | null): CSSProperties {
  if (v == null) return {};
  const pct = Math.round(Math.min(Math.abs(v) / HEAT_MAX, 1) * 72);
  const hue = v >= 0 ? "var(--sst-warm)" : "var(--sst-cool)";
  return { background: `color-mix(in srgb, ${hue} ${pct}%, var(--surface))` };
}

function relativeAge(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

export function ObservedOceanIndices() {
  const { data, loading, error } = useFetch<ObservedData>("/api/oceanic/observed");
  const [range, setRange] = useState("24");

  const view = useMemo(() => {
    if (!data) return null;
    const n = RANGES.find((r) => r.key === range)?.months ?? null;
    const all = data.monthly.months;
    const start = n == null ? 0 : Math.max(0, all.length - n);
    const months = all.slice(start);
    const values = Object.fromEntries(
      Object.entries(data.monthly.anom).map(([k, arr]) => [k, arr.slice(start)])
    ) as Record<string, (number | null)[]>;
    const prov = data.provisional ? { month: data.provisional.month, values: data.provisional.anom } : null;
    return {
      enso: buildIndexRows(months, values, ENSO_KEYS, prov),
      iod: buildIndexRows(months, values, IOD_KEYS, prov),
    };
  }, [data, range]);

  if (loading) {
    return <p className="hint">Loading observed ocean indices&hellip;</p>;
  }
  if (error || !data || !view) {
    return (
      <Callout tone="warn" title="Observed indices unavailable.">
        The observed ENSO / IOD index file could not be loaded right now ({error ?? "no data"}). The forecast proxy below
        is unaffected.
      </Callout>
    );
  }

  const { enso, iod } = data.state;
  const prov = data.provisional;
  const byKey = Object.fromEntries(data.indices.map((i) => [i.key, i])) as Record<OceanIndexKey, (typeof data.indices)[number]>;
  const latestLabel = formatMonth(data.latest_month);
  const months = data.monthly.months;
  const previousLabel = months.length > 1 ? formatMonth(months[months.length - 2]) : "Previous";
  const provRange = prov ? `${formatDay(prov.first_day).replace(/ \d{4}$/, "")}–${formatDay(prov.through)}` : "";
  const provisionalNote = prov ? `Month-to-date mean of ${prov.days} of ${prov.days_in_month} days (NOAA OISST daily). Will change as the month fills in.` : undefined;

  const series = (keys: OceanIndexKey[], primary: OceanIndexKey): IndexSeries[] =>
    keys.map((k) => ({ key: k, name: byKey[k]?.name ?? k, color: INDEX_COLORS[k], primary: k === primary }));
  const ensoSeries = series(ENSO_KEYS, "nino34");
  const iodSeries = series(IOD_KEYS, "dmi");

  const heatMonths = months.slice(-12);
  const heatStart = months.length - heatMonths.length;
  const ninoChange = byKey.nino34?.latest != null && byKey.nino34?.previous != null ? byKey.nino34.latest - byKey.nino34.previous : null;

  return (
    <section className="observed-ocean">
      <div className="card-head" style={{ marginBottom: 10 }}>
        <h3 style={{ fontSize: "1.15rem" }}>Observed ocean state</h3>
        <span className="hint" style={{ textAlign: "right" }}>
          Data through {latestLabel}
          {prov && <> &middot; provisional through {formatDay(prov.through)}</>}
          <br />
          Updated {relativeAge(data.generated_at)} &middot; checked daily against NOAA
        </span>
      </div>
      <p className="hint" style={{ marginBottom: 16, maxWidth: "80ch" }}>
        Monthly sea-surface temperature anomalies over the standard index boxes, relative to {data.baseline.replace("-", "–")}.
        Niño values are NOAA CPC&rsquo;s official ERSSTv5 indices; IOD West, IOD East and DMI are computed from NOAA ERSSTv5
        with the same boxes. These are observations, not forecasts.
      </p>

      <div className="grid-4" style={{ marginBottom: 22 }}>
        <StatTile
          label={`ENSO · Niño 3.4, ${enso.period ?? ""}`}
          value={enso.value ?? null}
          unit="°C"
          footLabel={enso.phase === "Neutral" ? "ENSO-neutral" : `${enso.phase}${enso.strength ? ` · ${enso.strength}` : ""}`}
          footTone={ensoTone(enso.phase)}
        />
        <StatTile
          label={`Niño 3.4, ${latestLabel}`}
          value={byKey.nino34?.latest ?? null}
          unit="°C"
          footLabel={ninoChange == null ? undefined : `${signed(ninoChange)} vs ${previousLabel.slice(0, 3)}`}
          footTone="outline"
        />
        <StatTile
          label={`IOD · DMI, ${iod.period ?? ""}`}
          value={iod.value ?? null}
          unit="°C"
          footLabel={`${iod.phase === "Neutral" ? "IOD-neutral" : iod.phase}${iod.in_iod_season === false ? " · off-season" : ""}`}
          footTone="outline"
        />
        <StatTile
          label={prov ? `Niño 3.4, ${provRange}` : "Month to date"}
          value={prov?.anom.nino34 ?? null}
          unit="°C"
          footLabel={prov ? `Provisional · ${prov.days}/${prov.days_in_month} days` : "Not yet available"}
          footTone="outline"
        />
      </div>

      <div className="table-scroll" style={{ marginBottom: 8 }}>
        <table className="data-table" style={{ minWidth: 820 }}>
          <thead>
            <tr>
              <th>Index</th>
              <th>Box</th>
              <th style={{ textAlign: "right" }}>{previousLabel}</th>
              <th style={{ textAlign: "right" }}>{latestLabel}</th>
              <th style={{ textAlign: "right" }}>Change</th>
              <th style={{ textAlign: "right" }}>{prov ? `${formatMonth(prov.month)} to date*` : "Month to date"}</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {data.indices.map((idx) => {
              const change = idx.latest != null && idx.previous != null ? idx.latest - idx.previous : null;
              return (
                <tr key={idx.key}>
                  <td className="diag" style={{ whiteSpace: "nowrap" }}>
                    <span className="legend-swatch" style={{ background: INDEX_COLORS[idx.key], display: "inline-block", marginRight: 8, verticalAlign: "-1px" }} />
                    {idx.name}
                  </td>
                  <td>{idx.region}</td>
                  <td className="num">{signed(idx.previous)}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{signed(idx.latest)}</td>
                  <td className="num">{signed(change)}</td>
                  <td className="num">{prov ? signed(prov.anom[idx.key]) : "—"}</td>
                  <td style={{ fontSize: "0.76rem" }}>{idx.source}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {prov && (
        <p className="hint" style={{ marginBottom: 22 }}>
          * Provisional: mean of {prov.days} of {prov.days_in_month} days ({provRange}) from NOAA OISST v2.1 daily data
          against its own 1991&ndash;2020 daily climatology. It is replaced by the official monthly value once NOAA
          releases it, usually in the first days of the following month.
        </p>
      )}

      <div className="observed-range">
        <span className="hint">Time range</span>
        <div className="scope-toggle" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={r.key === range ? "active" : undefined} aria-pressed={r.key === range} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-2 observed-charts">
        <div className="chart-card">
          <div className="card-head">
            <h3>ENSO: Niño index anomalies</h3>
            <span className="hint">&deg;C &middot; dashed lines &plusmn;0.5 (El Niño / La Niña threshold)</span>
          </div>
          <IndexHistoryChart rows={view.enso} series={ensoSeries} threshold={0.5} provisionalNote={provisionalNote} />
          <SeriesLegend series={ensoSeries} provisional={Boolean(prov)} />
        </div>
        <div className="chart-card">
          <div className="card-head">
            <h3>IOD: Indian Ocean boxes and DMI</h3>
            <span className="hint">&deg;C &middot; dashed lines &plusmn;0.4 (IOD threshold)</span>
          </div>
          <IndexHistoryChart rows={view.iod} series={iodSeries} threshold={0.4} provisionalNote={provisionalNote} />
          <SeriesLegend series={iodSeries} provisional={Boolean(prov)} />
        </div>
      </div>

      <div className="chart-card" style={{ marginTop: 22 }}>
        <div className="card-head">
          <h3>Last 12 months at a glance</h3>
          <span className="hint">&deg;C anomaly &middot; colour scale saturates at &plusmn;{HEAT_MAX}</span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="heat-grid">
            <thead>
              <tr>
                <th />
                {heatMonths.map((m) => (
                  <th key={m}>{formatMonth(m, true)}</th>
                ))}
                {prov && <th className="prov">{formatMonth(prov.month, true)}*</th>}
              </tr>
            </thead>
            <tbody>
              {data.indices.map((idx) => (
                <tr key={idx.key}>
                  <th scope="row">{idx.name}</th>
                  {heatMonths.map((m, i) => {
                    const v = data.monthly.anom[idx.key][heatStart + i];
                    return (
                      <td key={m} style={heatStyle(v)} title={`${idx.name}, ${formatMonth(m)}: ${signed(v)} °C`}>
                        {signed(v, 1)}
                      </td>
                    );
                  })}
                  {prov && (
                    <td className="prov" style={heatStyle(prov.anom[idx.key])} title={`${idx.name}, ${formatMonth(prov.month)} to date (provisional): ${signed(prov.anom[idx.key])} °C`}>
                      {signed(prov.anom[idx.key], 1)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="legend" style={{ alignItems: "center" }}>
          <span>Cooler</span>
          <span className="heat-scale" aria-hidden="true" />
          <span>Warmer than {data.baseline.replace("-", "–")}</span>
          {prov && <span style={{ marginLeft: "auto" }}>* provisional, month to date</span>}
        </div>
      </div>

      <Callout title="Why this matters for Ethiopia.">
        During Kiremt (June&ndash;September), El Niño conditions in the central Pacific have tended to go with below-normal
        rainfall over much of Ethiopia&rsquo;s highlands, and La Niña with above-normal rainfall. During Bega
        (October&ndash;December) the link reverses, and a positive IOD also tends to bring wetter conditions. The observed
        state above is where the ocean is now; the NMME proxy below is where the forecast expects it to go.
      </Callout>
    </section>
  );
}

function SeriesLegend({ series, provisional }: { series: IndexSeries[]; provisional: boolean }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <div key={s.key} className="legend-item">
          <span className="legend-line" style={{ background: s.color, height: s.primary ? 3 : 2 }} />
          {s.name}
        </div>
      ))}
      {provisional && (
        <div className="legend-item">
          <span className="legend-line dashed" />
          Provisional (month to date)
        </div>
      )}
    </div>
  );
}
