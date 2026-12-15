import type { SourceStatus } from "../../api/dataStatus";

const LABEL: Record<SourceStatus, string> = {
  ok: "Up to date",
  late: "Late",
  error: "Download failed",
  waiting: "Checking",
  off: "Updates off",
};

// Shape as well as colour, so the state never rests on colour alone.
const ICON: Record<SourceStatus, string> = {
  ok: "M5 12.5l4.5 4.5L19 7.5",
  late: "M12 7v5l3 3M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z",
  error: "M12 3l9 17H3zM12 9v5M12 17h.01",
  waiting: "M12 3a9 9 0 1 0 9 9",
  off: "M6 12h12",
};

export function StatusBadge({ status }: { status: SourceStatus }) {
  return (
    <span className={`status-badge status-${status}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={ICON[status]} />
      </svg>
      {LABEL[status]}
    </span>
  );
}
