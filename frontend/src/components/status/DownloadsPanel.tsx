import { Link } from "react-router-dom";
import { downloadUrl, type DownloadsCatalogue } from "../../api/downloads";
import { useFetch } from "../../hooks/useFetch";

/** Every CSV download in one list, with the page each comes from and its URL options. */
export function DownloadsPanel() {
  const { data, error } = useFetch<DownloadsCatalogue>("/api/downloads");

  return (
    <section className="card downloads" id="downloads" aria-labelledby="downloads-title">
      <h3 id="downloads-title">Data downloads</h3>
      <p className="sub">
        The dashboard&apos;s main tables as CSV files, built from the same data the pages show. Each file starts with a few lines
        beginning with <code className="mono">#</code> that say what it holds, its source and when it was downloaded; in pandas,
        read it with <code className="mono">read_csv(url, comment=&quot;#&quot;)</code>. The links below give the default view; the
        button on each page downloads the season, region or scale picked there.
      </p>
      {error ? (
        <p className="sub">Could not load the list of downloads ({error}).</p>
      ) : !data ? (
        <p className="sub">Loading…</p>
      ) : (
        <ul className="downloads-list">
          {data.datasets.map((d) => (
            <li key={d.name}>
              <div className="dl-main">
                <a href={downloadUrl(d.name)} download>
                  {d.title}
                </a>
                <span className="dl-desc">{d.description}</span>
                {Object.keys(d.params).length > 0 && (
                  <span className="dl-params">
                    Options:{" "}
                    {Object.entries(d.params).map(([k, v], i) => (
                      <span key={k}>
                        {i > 0 && "; "}
                        <code className="mono">{k}</code> ({v})
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <Link className="dl-page" to={d.page}>
                On the page
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
