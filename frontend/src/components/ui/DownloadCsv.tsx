import { Fragment, type ReactNode } from "react";
import { downloadUrl, type DownloadParams } from "../../api/downloads";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";

/**
 * A link that downloads the page's table as CSV, built by the API from the
 * same data the page shows (the server marks it as an attachment, so the
 * browser saves it rather than opening it).
 */
export function DownloadCsv({ name, params, label = "Download CSV", what, ghost = false, plain = false, small = false }: {
  name: string;
  params?: DownloadParams;
  label?: string;
  what?: string;
  /** Outlined, to sit with other outlined buttons; else styled like the page-header links. */
  ghost?: boolean;
  /** A bare text link, for use inside a CsvGroup. */
  plain?: boolean;
  /** The smaller button size, beside other small buttons. */
  small?: boolean;
}) {
  const c = useMsgs(common);
  return (
    <a
      className={plain ? "csv-link" : `${ghost ? "btn btn-ghost" : "btn"}${small ? " btn-sm" : ""}`}
      href={downloadUrl(name, params)}
      download
      title={what ? c.downloadWhat(what) : undefined}
    >
      {label}
    </a>
  );
}

/** Several of a page's CSV files under one "Download CSV:" label, sized like the header links beside it. */
export function CsvGroup({ children }: { children: ReactNode[] }) {
  const c = useMsgs(common);
  return (
    <span className="btn csv-group">
      <span className="csv-group-label">{c.downloadCsv}</span>
      {children.map((c, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="csv-group-sep" aria-hidden="true">·</span>}
          {c}
        </Fragment>
      ))}
    </span>
  );
}
