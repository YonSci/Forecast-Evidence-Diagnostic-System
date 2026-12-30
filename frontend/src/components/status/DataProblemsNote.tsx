import { Link } from "react-router-dom";
import type { DataStatus } from "../../api/dataStatus";
import { useFetch } from "../../hooks/useFetch";
import { Callout } from "../ui/Callout";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";

/**
 * A warning above a page built on live data when a source it uses failed to
 * download or is late, so the page is read knowing its data may be behind.
 */
/** `print`: keep it on paper too (printable products), not only on screen. */
export function DataProblemsNote({ tab, print = false }: { tab: string; print?: boolean }) {
  const { data } = useFetch<DataStatus>("/api/data-status");
  const c = useMsgs(common);
  const bad = (data?.sources ?? []).filter((s) => (s.status === "error" || s.status === "late") && s.feeds.includes(tab));
  if (!bad.length) return null;
  return (
    <div className={print ? "freshness-note" : "no-print freshness-note"} role="status">
      <Callout tone="warn" title={bad.length === 1 ? c.dataBehind1 : c.dataBehindN}>
        {bad.map((s) => (
          <span key={s.key} className="data-problem">
            <b>{s.name}.</b> {s.text}{" "}
          </span>
        ))}
        <Link to="/dashboard/methodology#data-status">{c.dataStatus}</Link>
      </Callout>
    </div>
  );
}
