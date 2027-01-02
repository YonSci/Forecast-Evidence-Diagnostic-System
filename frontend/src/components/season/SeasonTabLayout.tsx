import type { ReactNode } from "react";
import { RAIN_SEASONS } from "../../api/rainfall";
import type { RainSeason } from "../../api/rainfall";
import type { Place } from "../../hooks/useUrlState";
import { regionName, useLang, useMsgs } from "../../i18n";
import { common } from "../../i18n/tabs/common";
import { DataProblemsNote } from "../status/DataProblemsNote";
import { ControlBar } from "../ui/ControlBar";
import { PageHeader } from "../ui/PageHeader";
import { Section } from "../ui/Section";
import { SectionNav } from "../ui/SectionNav";

export interface SeasonSection {
  id: string;
  /** Its name in the in-page menu. */
  nav: string;
  /** Its heading; left out when the content brings its own (a card with a title). */
  title?: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
  body: ReactNode;
}

/**
 * The one layout of the Season monitoring tabs (Season so far, Onset, Dry
 * spells, Drought monitor): the header, any data problems, the verdict, the
 * choices, the tiles, then the tab's sections under an in-page menu, and
 * the sources. While the data loads or fails, `status` stands in for the
 * tiles and sections.
 */
export function SeasonTabLayout({
  title,
  summary,
  actions,
  howTo,
  problemsTab,
  verdict,
  controls,
  controlsSummary,
  tiles,
  tilesNote,
  sections,
  status,
  source,
}: {
  title: ReactNode;
  summary: ReactNode;
  actions?: ReactNode;
  howTo?: ReactNode;
  /** The tab's name in the data-status list, where it shows data problems. */
  problemsTab?: string;
  verdict?: ReactNode;
  controls: ReactNode;
  controlsSummary?: string;
  tiles?: ReactNode;
  /** A caption over the tiles, e.g. when they cover more than the verdict does. */
  tilesNote?: ReactNode;
  sections: SeasonSection[];
  status?: ReactNode;
  source?: ReactNode;
}) {
  return (
    <div className="tabpanel season-layout">
      <PageHeader title={title} summary={summary} actions={actions} howTo={howTo} />
      {problemsTab && <DataProblemsNote tab={problemsTab} />}
      {verdict}
      <ControlBar className="sst-controls" summary={controlsSummary}>
        {controls}
      </ControlBar>
      {status ?? (
        <>
          {tiles && tilesNote && <p className="hint tiles-note">{tilesNote}</p>}
          {tiles && <div className="rain-stats rain-stats-gap">{tiles}</div>}
          <SectionNav items={sections.map((x) => ({ id: x.id, label: x.nav }))} />
          {sections.map((x) =>
            x.title != null ? (
              <Section key={x.id} id={x.id} title={x.title} hint={x.hint} actions={x.actions}>
                {x.body}
              </Section>
            ) : (
              <div key={x.id} id={x.id} className="ui-anchor" tabIndex={-1}>
                {x.body}
              </div>
            ),
          )}
          {source && <p className="hint source-note">{source}</p>}
        </>
      )}
    </div>
  );
}

/**
 * The season buttons and year list of Season so far, Onset and Dry spells.
 * `current` is the season shown (the server's pick when none is chosen);
 * choosing a season goes back to its latest year.
 */
export function SeasonYearFields({
  idPrefix,
  current,
  year,
  years,
  onSeason,
  onYear,
}: {
  idPrefix: string;
  current: RainSeason | undefined;
  year: number | undefined;
  years: number[];
  onSeason: (s: RainSeason) => void;
  onYear: (y: number) => void;
}) {
  const c = useMsgs(common);
  return (
    <>
      <div className="control-field sst-control-narrow">
        <label>{c.season}</label>
        <div className="scope-toggle" role="group" aria-label={c.season}>
          {RAIN_SEASONS.map((x) => (
            <button key={x.key} className={current === x.key ? "active" : ""} aria-pressed={current === x.key} onClick={() => onSeason(x.key)}>
              {c.seasonLabel[x.key] ?? x.label}
            </button>
          ))}
        </div>
      </div>
      <div className="control-field sst-control-narrow">
        <label htmlFor={`${idPrefix}-year`}>{c.year}</label>
        <select id={`${idPrefix}-year`} className="control-select" value={year ?? ""} onChange={(ev) => onYear(Number(ev.target.value))} disabled={!years.length}>
          {[...years].reverse().map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </div>
    </>
  );
}

/** The place list at the head of a Season tab's place card: Ethiopia, each region, and a clicked point. */
export function PlaceSelect({ regions, place, onPick }: { regions: { pcode: string; name: string }[]; place: Place; onPick: (code: string) => void }) {
  const c = useMsgs(common);
  const lang = useLang();
  return (
    <select
      className="control-select"
      aria-label={c.place}
      value={place.region ?? (place.lat != null ? "point" : "ET")}
      onChange={(ev) => ev.target.value !== "point" && onPick(ev.target.value)}
    >
      <option value="ET">{c.ethiopia}</option>
      {[...regions].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
        <option key={r.pcode} value={r.pcode}>{regionName(r.name, lang)}</option>
      ))}
      {place.lat != null && <option value="point">{place.name ?? c.clickedLocation}</option>}
    </select>
  );
}
