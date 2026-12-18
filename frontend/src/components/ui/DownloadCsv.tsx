import { Fragment, type ReactNode } from "react";
import { downloadUrl, type DownloadParams } from "../../api/downloads";

/**
 * A link that downloads the page's table as CSV, built by the API from the
 * same data the page shows (the server marks it as an attachment, so the
 * browser saves it rather than opening it).
 */
export function DownloadCsv({ name, params, label = "Download CSV", what, ghost = false, plain = false }: {
  name: string;
  params?: DownloadParams;
  label?: string;
  what?: string;
  /** Outlined, to sit with other outlined buttons; else styled like the page-header links. */
  ghost?: boolean;
  /** A bare text link, for use inside a CsvGroup. */
  plain?: boolean;
}) {
  return (
    <a
      className={plain ? "csv-link" : ghost ? "btn btn-ghost" : "btn"}
      href={downloadUrl(name, params)}
      download
      title={what ? `Download ${what} as a CSV file` : undefined}
    >
      {label}
    </a>
  );
}

/** Several of a page's CSV files under one "Download CSV:" label, sized like the header links beside it. */
export function CsvGroup({ children }: { children: ReactNode[] }) {
  return (
    <span className="btn csv-group">
      <span className="csv-group-label">Download CSV:</span>
      {children.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="csv-group-sep" aria-hidden="true">·</span>}
          {c}
        </Fragment>
      ))}
    </span>
  );
}
