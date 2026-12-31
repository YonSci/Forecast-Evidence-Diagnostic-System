import { useFetch } from "../../hooks/useFetch";
import type { DomainBox, WeightRow } from "../../api/types";
import { titleCase } from "../../lib/format";
import { DataStatusPanel } from "../../components/status/DataStatusPanel";
import { DownloadsPanel } from "../../components/status/DownloadsPanel";

export function Methodology() {
  const { data: domains } = useFetch<DomainBox[]>("/api/methodology/domains");
  const { data: weights } = useFetch<WeightRow[]>("/api/methodology/weights");
  const { data: limitations } = useFetch<string[]>("/api/methodology/limitations");

  return (
    <div className="tabpanel">
      <div className="panel-head">
        <h2>Methodology and data sources</h2>
        <p className="sub">How the evidence in this dashboard is built, weighted, and limited.</p>
      </div>

      <DataStatusPanel />

      <DownloadsPanel />

      <div className="methodology-body">
        <h3>Forecast anomaly product</h3>
        <p>
          This system is built on the CPC NMME real-time ensemble-mean anomaly product across three cycles:{" "}
          <code className="mono" style={{ background: "var(--surface-3)", padding: "2px 6px", borderRadius: 4 }}>
            realtime_anom/ENSMEAN/2026050800, 2026060800, 2026070800
          </code>
        </p>
        <dl className="def-list">
          <dt>Initialization</dt>
          <dd>May, June, and July 2026 (each 8th of the month, 00Z cycle)</dd>
          <dt>Product type</dt>
          <dd>Real-time ensemble-mean anomaly</dd>
          <dt>Aggregation</dt>
          <dd>Ensemble mean across contributing NMME models (CanESM5, CFSv2, GEM5.2-NEMO, NASA GEOS5v2, NCAR CCSM4, NCAR CESM1)</dd>
          <dt>Variables used</dt>
          <dd>
            <code className="mono">prate</code> (precipitation-rate anomaly), <code className="mono">tmpsfc</code>{" "}
            (surface temperature anomaly, used as an SST proxy)
          </dd>
        </dl>
        <p>
          <b>What &ldquo;anomaly&rdquo; means here:</b> the model&apos;s forecast for a given lead time and season,
          compared with that same model&apos;s own climatological normal for the same lead and season &mdash; not a
          comparison against an independent observational dataset.
        </p>

        <h3>Why each initialization covers fewer months</h3>
        <p>
          NMME real-time anomaly products skip the partially-elapsed initialization month itself and start forecasting
          at the next full calendar month. Verified directly against each cycle&apos;s target-month coordinate: May-init
          starts at June, June-init starts at July, July-init starts at August. Each successive cycle therefore covers a
          narrower window within the Kiremt/JJAS season.
        </p>

        <h3>Observed rainfall (CHIRPS v3.0)</h3>
        <p>
          Every rainfall product (Season so far, onset, dry spells, drought index, ENSO &amp; rainfall, the outlooks and
          their track record) uses CHIRPS v3.0 from the UCSB Climate Hazards Center. CHC&apos;s 0.05&deg; dekads (10-day
          totals) are averaged in 5&nbsp;&times;&nbsp;5 blocks onto 0.25&deg; cells; a month is the sum of its three
          dekads and a season the sum of its months, so all of them share one grid and one Ethiopia mask. Normals and
          terciles are from 1991&ndash;2020.
        </p>
        <dl className="def-list">
          <dt>Record</dt>
          <dd>1981 to the latest final dekad, from CHC&apos;s yearly global dekad files</dd>
          <dt>Final dekads</dt>
          <dd>CHC&apos;s Africa files, out a few weeks after the month ends</dd>
          <dt>Preliminary dekads</dt>
          <dd>CHC&apos;s global preliminary files, out a few days after the dekad ends, and replaced by the final ones</dd>
        </dl>
        <p>
          <b>The move from CHIRPS v2.0:</b> until 31 December 2026 the record was CHIRPS v2.0, which CHC ended after
          December 2026. The whole record, with its normals and terciles, moved to v3.0 then, so no v3.0 dekad is set
          against a v2.0 normal. Over Ethiopia in 1991–2020, v3.0 is wetter than v2.0 in every season: Belg 278 against
          248 mm (+12%), Kiremt 515 against 437 mm (+18%), OND 146 against 128 mm (+15%). The years rise and fall together
          (correlation 0.97–0.99), so anomalies and terciles shift far less than totals, but totals, normals and skill
          scores differ from those shown before the move.
        </p>

        <h3>Atmospheric diagnostics</h3>
        <p>Two complementary streams feed the atmospheric rows of the Evidence matrix:</p>
        <ul>
          <li>
            <b>ERA5 climatology (1991&ndash;2020):</b> u/v wind at 200 and 850 hPa, specific humidity at 850 hPa, omega
            at 500/700 hPa, and 200 hPa divergence. These describe the normal Kiremt circulation background &mdash;
            informational context, not a 2026 forecast anomaly (weight 0.0).
          </li>
          <li>
            <b>CFSv2 NOMADS (June 2026 initialization):</b> the same diagnostics from raw operational forecast fields.
            Not yet bias-corrected into an anomaly and initialized a month after the base NMME product, so treated as
            lower-confidence evidence (weight 0.5, or 0.25 for context-only fields).
          </li>
        </ul>

        <h3>Evidence scoring &amp; weighting</h3>
        <p>
          Every diagnostic is classified, assigned a raw score (+1 dry-supporting, &minus;1 wet-supporting, 0
          neutral/context), multiplied by an evidence-type weight, and summed by period:
        </p>
        <table className="source-table">
          <thead>
            <tr>
              <th>Evidence type</th>
              <th>Weight</th>
              <th>Rationale</th>
            </tr>
          </thead>
          <tbody>
            {(weights ?? []).map((w) => (
              <tr key={w.evidence_type}>
                <td>{w.evidence_type}</td>
                <td className="mono">{w.weight.toFixed(2)}</td>
                <td>{w.rationale}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>Spatial domains</h3>
        <p>Area means use a cosine-latitude weighting. Key domains (lon min, lon max, lat min, lat max, degrees):</p>
        <table className="domain-table">
          <thead>
            <tr>
              <th>Domain</th>
              <th>Bounding box</th>
            </tr>
          </thead>
          <tbody>
            {(domains ?? []).map((d) => (
              <tr key={d.name}>
                <td>{titleCase(d.name)}</td>
                <td className="box">[{d.box.join(", ")}]</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>Limitations</h3>
        <ul>
          {(limitations ?? []).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
