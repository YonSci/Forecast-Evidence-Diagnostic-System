import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import type { DataSource, DataStatus, SourceStatus } from "../../api/dataStatus";
import { useFetch } from "../../hooks/useFetch";
import { localDateTime, timeAgo } from "../../lib/oceanFormat";
import { StatusBadge } from "./StatusBadge";

const OPTS = {
  // Re-read while the server is starting up, checking, or rebuilding the record.
  refreshWhile: (d: DataStatus) => d.worst === "waiting" || d.record.updating || !!d.checking_now || !!d.rain_checking_now,
};

function nextCheck(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).getTime() <= Date.now() ? "due now" : localDateTime(iso);
}

// NOAA's sources are checked together, CHIRPS in a thread of its own; a
// rainfall row says "checking now" only when its own download was due.
function checkingNow(s: DataSource, d: DataStatus): boolean {
  if (s.status === "off") return false;
  if (s.key.startsWith("rain_")) return !!d.rain_checking_now && (!s.next_check || new Date(s.next_check).getTime() <= Date.now());
  return !s.next_check && !!d.checking_now;
}

function overall(d: DataStatus): SourceStatus {
  for (const st of ["error", "late", "waiting", "off"] as const) if (d.sources.some((s) => s.status === st)) return st;
  return "ok";
}

function summary(d: DataStatus): string {
  const bad = d.sources.filter((s) => s.status === "error" || s.status === "late");
  if (bad.length === 0) {
    if (d.sources.some((s) => s.status === "waiting")) return "The server has just started and is running its first checks.";
    return d.auto_update ? "All sources are up to date." : "Automatic updates are off on this server.";
  }
  const parts = bad.map((s) => `${s.name} (${s.status === "error" ? "download failed" : "late"})`);
  return `${bad.length} ${bad.length === 1 ? "source needs" : "sources need"} attention: ${parts.join("; ")}.`;
}

/** Each live source: latest data held, its status in words, checks and next release. */
export function DataStatusPanel() {
  const { data: d, error } = useFetch<DataStatus>("/api/data-status", undefined, OPTS);
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();

  useEffect(() => {
    if (hash === "#data-status" && d) ref.current?.scrollIntoView({ block: "start" });
  }, [hash, d]);

  return (
    <section className="card data-status" id="data-status" ref={ref} aria-labelledby="data-status-title">
      <div className="data-status-head">
        <h3 id="data-status-title">Data status</h3>
        {d && <StatusBadge status={overall(d)} />}
      </div>
      {error ? (
        <p className="sub">Could not load the data status ({error}).</p>
      ) : !d ? (
        <p className="sub">Loading the data status…</p>
      ) : (
        <>
          <p className="data-status-summary">{summary(d)}</p>
          <p className="sub">
            The server checks NOAA every 6 hours and the rainfall downloads every 12 (an hour after a failed one). A source
            is late when its next release is past the date it usually appears by. The outlooks saved as issued come from a
            scheduled job in the project&apos;s repository, not this server.
          </p>
          <ul className="data-status-list">
            {d.sources.map((s) => (
              <li key={s.key} className={`data-status-row is-${s.status}`}>
                <div className="ds-name">
                  <b>{s.name}</b>
                  <span className="ds-provider">{s.provider}</span>
                </div>
                <div className="ds-latest">
                  <span className="ds-label">Latest</span>
                  <span>{s.latest ?? "—"}</span>
                  {s.latest_detail && <span className="ds-detail">{s.latest_detail}</span>}
                </div>
                <div className="ds-state">
                  <StatusBadge status={s.status} />
                  {s.status !== "ok" && <span className="ds-text">{s.text}</span>}
                  {s.error && <span className="ds-error mono" title={s.error}>{s.error}</span>}
                </div>
                {s.key === "frozen_outlooks" ? (
                  <dl className="ds-times">
                    <div>
                      <dt>Last saved</dt>
                      <dd title={s.last_check ? localDateTime(s.last_check) : undefined}>{s.last_check ? timeAgo(s.last_check) : "none yet"}</dd>
                    </div>
                    <div>
                      <dt>Next saved</dt>
                      <dd>{s.next_label ?? "—"}</dd>
                    </div>
                    <div>
                      <dt>Due by</dt>
                      <dd>{s.expected_label ?? "—"}</dd>
                    </div>
                  </dl>
                ) : (
                <dl className="ds-times">
                  <div>
                    <dt>Last checked</dt>
                    <dd title={s.last_check ? localDateTime(s.last_check) : undefined}>{s.last_check ? timeAgo(s.last_check) : "not yet"}</dd>
                  </div>
                  <div>
                    <dt>Next check</dt>
                    <dd>{checkingNow(s, d) ? "checking now" : nextCheck(s.next_check)}</dd>
                  </div>
                  <div>
                    <dt>Next release</dt>
                    <dd>{s.expected_label ? `by ${s.expected_label}` : "—"}</dd>
                  </div>
                </dl>
                )}
                <div className="ds-feeds">
                  <span className="ds-label">Used in</span> {s.feeds.join(", ")}
                </div>
              </li>
            ))}
          </ul>
          <p className="sub data-status-record">
            Decision record:{" "}
            {d.record.updating
              ? d.record.built_at ? "being rebuilt for newly arrived data." : "being built (the first since the server started)."
              : d.record.built_at
                ? `built ${timeAgo(d.record.built_at)}${d.record.build_seconds != null ? ` (in ${d.record.build_seconds} s)` : ""}${d.record.failed ? "; the last rebuild failed and is retried in 10 minutes" : ""}.`
                : d.record.failed
                  ? "the build failed; it is retried in 10 minutes."
                  : "not built yet since the server started (it is built on the first request)."}
          </p>
        </>
      )}
    </section>
  );
}
