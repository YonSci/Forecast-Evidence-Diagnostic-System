import { downloadUrl, type DownloadParams } from "../../api/downloads";

/**
 * A link that downloads the page's table as CSV, built by the API from the
 * same data the page shows (the server marks it as an attachment, so the
 * browser saves it rather than opening it).
 */
export function DownloadCsv({ name, params, label = "Download CSV", what, ghost = false }: {
  name: string;
  params?: DownloadParams;
  label?: string;
  what?: string;
  /** Outlined, to sit with other outlined buttons; else styled like the page-header links. */
  ghost?: boolean;
}) {
  return (
    <a className={ghost ? "btn btn-ghost" : "btn"} href={downloadUrl(name, params)} download title={what ? `Download ${what} as a CSV file` : undefined}>
      {label}
    </a>
  );
}
