import type { ExposureRow } from "../../api/decision";
import { areaText, peopleText } from "../../lib/exposure";
import { Pill } from "../ui/Pill";

/** People and cropland under each rainfall condition now. */
export function ExposureTable({ rows }: { rows: ExposureRow[] }) {
  return (
    <table className="regions-table exposure-table exposure-counts">
      <thead>
        <tr><th>Where</th><th className="num">People</th><th className="num">Cropland</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={r.key === "dry_now" ? "exposure-total" : undefined}>
            <td>{r.label}{r.kind === "wet" && <> <Pill tone="wet" small>wet</Pill></>}</td>
            <td className="num">{peopleText(r.people)} <span className="hint">({r.people_pct ?? "–"}%)</span></td>
            <td className="num">{areaText(r.cropland_km2)} <span className="hint">({r.cropland_pct ?? "–"}%)</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
