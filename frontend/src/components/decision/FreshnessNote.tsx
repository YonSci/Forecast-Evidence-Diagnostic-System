import type { Freshness } from "../../api/decision";
import { Callout } from "../ui/Callout";

function builtLabel(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const mins = Math.round((Date.now() - t.getTime()) / 60000);
  if (mins < 2) return "a minute ago";
  if (mins < 90) return `${mins} minutes ago`;
  return t.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Shown while the server rebuilds the record for newly arrived data; the page refreshes itself. */
export function FreshnessNote({ freshness }: { freshness?: Freshness }) {
  if (!freshness?.updating) return null;
  return (
    <div className="no-print freshness-note" role="status">
      <Callout title="Updating to the latest data.">
        New rainfall, ENSO or forecast data has arrived, or the date has changed, and the record is being rebuilt, usually within a minute or two.
        Shown meanwhile: the record built {builtLabel(freshness.built_at)}. This page
        updates itself when the new one is ready.
      </Callout>
    </div>
  );
}
