import { useMemo } from "react";
import { PlaceSearch } from "../../components/ui/PlaceSearch";
import { useFetch } from "../../hooks/useFetch";
import { useReducedMotion } from "../../hooks/useMediaQuery";
import { monthOrNull, numberOf, oneOf, useUrlPoint, useUrlState } from "../../hooks/useUrlState";
import type { SpiMap, SpiPoint, SpiScale, SpiSeries } from "../../api/drought";
import { SPI_SCALES, addMonths, windowLabel } from "../../api/drought";
import { monthLabel } from "../../api/outlook";
import type { GridResponse, OverlayInfo } from "../../api/types";
import { AnomalyLeafletMap } from "../../components/maps/AnomalyLeafletMap";
import { DroughtEvents, DroughtHistory, SpiLegend, SpiPointChart } from "../../components/drought/DroughtCharts";
import { Callout } from "../../components/ui/Callout";
import { renderRaster } from "../../lib/sstRaster";
import { SPI_SCALE } from "../../lib/rainScales";
import { signed } from "../../lib/oceanFormat";
import { DownloadCsv } from "../../components/ui/DownloadCsv";
import { ShareLink } from "../../components/ui/ShareLink";
import { useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { drought as msgs } from "../../i18n/tabs/drought";
import { StatTile } from "../../components/ui/StatTile";
import { Verdict } from "../../components/ui/Verdict";
import { SeasonTabLayout } from "../../components/season/SeasonTabLayout";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Range = "all" | "10y";
const SCALE = numberOf<SpiScale>(SPI_SCALES, 3);
const RANGE = oneOf<Range>(["all", "10y"], "all");

/** The latest month <= last that ends a season (e.g. May for Belg). */
function latestEnding(last: string, monthNum: number): string {
  const [y, m] = last.split("-").map(Number);
  const yr = m >= monthNum ? y : y - 1;
  return `${yr}-${String(monthNum).padStart(2, "0")}`;
}


/**
 * Drought monitor: the Standardized Precipitation Index (SPI) over Ethiopia
 * from CHIRPS, at 1- to 12-month timescales, for any month since 1981; how
 * much of the country has been in drought over time (with ENSO periods); the
 * worst droughts on record; and any location's SPI history.
 */
export function DroughtMonitor() {
  // All kept in the address, so a shared link opens this view.
  const [scale, setScale] = useUrlState("scale", SCALE);
  const [month, setMonth] = useUrlState("month", monthOrNull); // null = latest
  const [point, setPoint, pointName] = useUrlPoint();
  const [range, setRange] = useUrlState("range", RANGE);
  const reduce = useReducedMotion();
  const t = useMsgs(msgs);
  const c = useMsgs(common);

  const map = useFetch<SpiMap>("/api/rainfall/spi", { scale: String(scale), month: month ?? undefined });
  const series = useFetch<SpiSeries>("/api/rainfall/spi/series", { scale: String(scale) });
  const pt = useFetch<SpiPoint>(point ? "/api/rainfall/spi/point" : null, point ? { scale: String(scale), lat: point[0].toFixed(3), lon: point[1].toFixed(3) } : undefined);

  const m = map.data;
  const s = series.data && series.data.scale === scale ? series.data : null;
  const last = s?.last_month ?? m?.last_month ?? null;
  const first = s?.months[0] ?? m?.first_month ?? null;
  const shown = month ?? last ?? "";
  const from = range === "10y" && last ? addMonths(last, -119) : null;

  const overlay: OverlayInfo | null = useMemo(
    () => (m ? { available: true, url: renderRaster(m.values, m.lats, m.lons, m.bounds, SPI_SCALE, 10), bounds: m.bounds, unit: "" } : null),
    [m],
  );
  const grid: GridResponse | null = useMemo(() => (m ? { lats: m.lats, lons: m.lons, values: m.values, unit: "" } : null), [m]);

  const pick = (ym: string, scroll = true) => {
    setMonth(ym === last ? null : ym);
    if (scroll) document.getElementById("drought-map")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  };
  const step = (n: number) => {
    if (!shown || !first || !last) return;
    const next = addMonths(shown, n);
    if (next < first || next > last) return;
    setMonth(next === last ? null : next);
  };
  const years = useMemo(() => {
    if (!first || !last) return [];
    const out: number[] = [];
    for (let y = Number(last.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) out.push(y);
    return out;
  }, [first, last]);
  const setYM = (y: number, mo: number) => {
    let ym = `${y}-${String(mo).padStart(2, "0")}`;
    if (last && ym > last) ym = last;
    if (first && ym < first) ym = first;
    setMonth(ym === last ? null : ym);
  };

  const e = m?.ethiopia;
  const shortcuts = last
    ? [
        { key: "latest", label: t.latestMonth, scale: scale, month: null as string | null },
        { key: "belg", label: t.lastBelg, scale: 4 as SpiScale, month: latestEnding(last, 5) },
        { key: "kiremt", label: t.lastKiremt, scale: 4 as SpiScale, month: latestEnding(last, 9) },
        { key: "bega", label: t.lastBega, scale: 3 as SpiScale, month: latestEnding(last, 12) },
      ]
    : [];

  const vTone = e ? (e.d1 > e.w1 ? "dry" : e.w1 > e.d1 ? "wet" : "neutral") : "neutral";

  return (
    <SeasonTabLayout
      title={t.title}
      summary={t.lead}
      actions={
        <>
          <ShareLink />
          <DownloadCsv name="spi" params={{ scale }} label={t.csvLabel(scale)} what={t.csvWhat(scale)} />
        </>
      }
      howTo={
        <>
          <p>{t.intro}</p>
          <Callout title={t.readingTitle}>{t.reading}</Callout>
        </>
      }
      problemsTab="Drought monitor"
      verdict={
        map.error ? null : !m ? (
          <Verdict loading />
        ) : (
          <Verdict
            tone={vTone}
            kicker={e ? (vTone === "dry" ? t.kDrier : vTone === "wet" ? t.kWetter : t.kEven) : undefined}
            detail={
              <p>
                <b>{t.summaryHead(monthLabel(m.month), m.scale)}</b>{t.summaryWindow(windowLabel(m.month, m.scale), m.base)}
                {e
                  ? t.summaryShare(e.d1, m.drought_rank ? t.rank(m.drought_rank.rank, m.drought_rank.of, t.monthName(MONTH_NAMES[Number(m.month.slice(5, 7)) - 1])) : "")
                  : t.summaryDry}
                {m.enso && m.enso !== "Neutral" && t.summaryEnso(c.enso(m.enso))}
                {map.loading && <span className="hint"> {c.updating}</span>}
              </p>
            }
          >
            {e ? t.verdict(m.scale, monthLabel(m.month), e.d1, e.w1) : <>SPI-{m.scale}, {monthLabel(m.month)}{t.summaryDry}</>}
          </Verdict>
        )
      }
      controlsSummary={`SPI-${scale} · ${shown ? monthLabel(shown) : ""}${pointName ? ` · ${pointName}` : ""}`}
      controls={
        <>
          <div className="control-field sst-control-narrow">
            <label>{t.timescale}</label>
            <div className="scope-toggle" role="group" aria-label={t.timescale}>
              {SPI_SCALES.map((k) => (
                <button key={k} className={scale === k ? "active" : ""} aria-pressed={scale === k} onClick={() => setScale(k)} title={t.scaleHelp[k]}>
                  SPI-{k}
                </button>
              ))}
            </div>
            <span className="hint drought-scale-help">{t.scaleHelp[scale]}</span>
          </div>
          <div className="control-field sst-control-narrow">
            <label htmlFor="spi-year">{t.month}</label>
            <div className="drought-month-picker">
              <button type="button" className="btn btn-sm" onClick={() => step(-1)} disabled={!first || shown <= first} aria-label={t.prevMonth}>◀</button>
              <select className="control-select" aria-label={t.monthOfYear} value={shown ? Number(shown.slice(5, 7)) : ""} onChange={(ev) => setYM(Number(shown.slice(0, 4)), Number(ev.target.value))}>
                {MONTH_NAMES.map((n, i) => (
                  <option key={n} value={i + 1}>{t.monthName(n)}</option>
                ))}
              </select>
              <select id="spi-year" className="control-select" value={shown ? Number(shown.slice(0, 4)) : ""} onChange={(ev) => setYM(Number(ev.target.value), Number(shown.slice(5, 7)))}>
                {years.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
              <button type="button" className="btn btn-sm" onClick={() => step(1)} disabled={!last || shown >= last} aria-label={t.nextMonth}>▶</button>
            </div>
          </div>
          <div className="control-field drought-jump">
            <label>{t.jumpTo}</label>
            <div className="chip-toggle" role="group" aria-label={t.shortcuts}>
              {shortcuts.map((sc) => {
                const on = sc.scale === scale && (sc.month ?? last) === shown;
                return (
                  <button key={sc.key} className={on ? "on" : undefined} aria-pressed={on}
                    onClick={() => { setScale(sc.scale); setMonth(sc.month === last ? null : sc.month); }}>
                    {sc.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="control-field sst-control-narrow">
            <PlaceSearch onPick={(p) => setPoint([p.lat, p.lon], p.name)} />
          </div>
        </>
      }
      tiles={
        e && (
          <>
            <StatTile tone="dry" value={`${e.d1}%`} label={t.tileDrought} />
            <StatTile tone="dry" value={`${e.d15}% / ${e.d2}%`} label={t.tileSevere} />
            <StatTile tone="wet" value={`${e.w1}%`} label={t.tileWet} />
            <StatTile value={signed(e.mean, 2)} label={t.tileMean(Math.round(e.assessed))} />
          </>
        )
      }
      sections={[
        {
          id: "drought-map",
          nav: t.navMap,
          title: t.secMap(monthLabel(shown)),
          body: map.error ? (
            <div className="card map-empty-card">
              <p>{map.error.includes("404") ? t.noSpi(scale, monthLabel(shown)) : t.loadFailed(map.error)}</p>
            </div>
          ) : !m ? (
            <p className="hint">{t.loadingMap}</p>
          ) : (
            <>
              <AnomalyLeafletMap
                showRegions
                overlay={overlay}
                grid={grid}
                height={520}
                hideLegend
                signedValues
                onMapClick={(lat, lon) => setPoint([lat, lon])}
                marker={point}
                emptyReason={t.noMap}
                label={t.mapLabel}
              />
              <div className="leaflet-map-card map-legend-gap">
                <SpiLegend />
              </div>
              <p className="hint map-note">{t.mapHint(m.min_mm_per_month)}</p>
            </>
          ),
        },
        {
          id: "drought-history",
          nav: t.navHistory,
          title: t.historyTitle,
          actions: (
            <div className="scope-toggle" role="group" aria-label={t.periodShown}>
              <button className={range === "all" ? "active" : ""} aria-pressed={range === "all"} onClick={() => setRange("all")}>{t.since1981}</button>
              <button className={range === "10y" ? "active" : ""} aria-pressed={range === "10y"} onClick={() => setRange("10y")}>{t.last10}</button>
            </div>
          ),
          body: series.error ? (
            <p className="hint">{t.notAvailable(series.error)}</p>
          ) : !s ? (
            <p className="hint">{c.loading}</p>
          ) : (
            <div className="card drought-card">
              <DroughtHistory series={s} from={from} selected={shown} onPick={(ym) => pick(ym, false)} />
              <p className="hint">{t.historyHint(scale)}</p>
            </div>
          ),
        },
        {
          id: "drought-worst",
          nav: t.navWorst,
          title: t.worstTitle(scale),
          hint: t.worstHint,
          body: s ? <DroughtEvents events={s.events} scale={scale} widespread={s.widespread_pct} onPick={(ym) => pick(ym)} /> : <p className="hint">{c.loading}</p>,
        },
        {
          id: "drought-point",
          nav: t.navPoint,
          title: point && pt.data ? t.pointTitle(scale, pointName ?? t.latLon(pt.data.lat.toFixed(2), pt.data.lon.toFixed(2))) : t.locationHistory,
          actions: point && (
            <button type="button" className="btn btn-sm" onClick={() => setPoint(null)}>
              {t.clear}
            </button>
          ),
          body: !point ? (
            <p className="hint">{t.pointPrompt}</p>
          ) : pt.error ? (
            <p className="hint">{pt.error.includes("404") ? t.noSpiThere : pt.error}</p>
          ) : !pt.data ? (
            <p className="hint">{c.loading}</p>
          ) : (
            <div className="card drought-card">
              <SpiPointChart point={pt.data} from={from} selected={shown} />
              {pt.data.mean_monthly_mm.some((v) => v != null) && (
                <p className="hint">
                  {t.normalHere}
                  {pt.data.mean_monthly_mm.map((v) => (v == null ? "–" : v)).join(" · ")}
                  {!pt.data.in_ethiopia && t.outsideEthiopia}
                </p>
              )}
            </div>
          ),
        },
      ]}
      source={t.source(t.sourceName(m?.source ?? "CHIRPS v3.0"), m?.live_from ? monthLabel(m.live_from) : null)}
    />
  );
}
