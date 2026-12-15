import { Link } from "react-router-dom";
import type { DataStatus } from "../../api/dataStatus";
import { useFetch } from "../../hooks/useFetch";
import { Callout } from "../ui/Callout";

/**
 * A warning above a page built on live data when a source it uses failed to
 * download or is late, so the page is read knowing its data may be behind.
 */
export function DataProblemsNote({ tab }: { tab: string }) {
  const { data } = useFetch<DataStatus>("/api/data-status");
  const bad = (data?.sources ?? []).filter((s) => (s.status === "error" || s.status === "late") && s.feeds.includes(tab));
  if (!bad.length) return null;
  return (
    <div className="no-print freshness-note" role="status">
      <Callout tone="warn" title={bad.length === 1 ? "Some data may be behind." : "Some data may be behind:"}>
        {bad.map((s) => (
          <span key={s.key} className="data-problem">
            <b>{s.name}.</b> {s.text}{" "}
          </span>
        ))}
        <Link to="/dashboard/methodology#data-status">Data status</Link>
      </Callout>
    </div>
  );
}
