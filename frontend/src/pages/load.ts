// Each page is its own file, downloaded the first time it is opened, so a
// phone on a slow connection fetches only the page it asked for. Dashboard
// tabs are fetched ahead when the pointer or keyboard reaches their link.
import { lazy, type ComponentType } from "react";

type Load = () => Promise<ComponentType>;

/** Dashboard tabs by path. */
const TAB_LOADS = {
  decisions: () => import("./dashboard/Decisions").then((m) => m.Decisions),
  anomaly: () => import("./dashboard/AnomalyEvidence").then((m) => m.AnomalyEvidence),
  atmospheric: () => import("./dashboard/AtmosphericEvidence").then((m) => m.AtmosphericEvidence),
  oceanic: () => import("./dashboard/OceanicEvidence").then((m) => m.OceanicEvidence),
  drivers: () => import("./dashboard/OceanicDrivers").then((m) => m.OceanicDrivers),
  "enso-outlook": () => import("./dashboard/EnsoOutlook").then((m) => m.EnsoOutlook),
  "enso-rainfall": () => import("./dashboard/EnsoRainfall").then((m) => m.EnsoRainfall),
  "track-record": () => import("./dashboard/TrackRecord").then((m) => m.TrackRecord),
  season: () => import("./dashboard/SeasonProgress").then((m) => m.SeasonProgress),
  onset: () => import("./dashboard/Onset").then((m) => m.Onset),
  "dry-spells": () => import("./dashboard/DrySpells").then((m) => m.DrySpells),
  alerts: () => import("./dashboard/Alerts").then((m) => m.Alerts),
  drought: () => import("./dashboard/DroughtMonitor").then((m) => m.DroughtMonitor),
  regions: () => import("./dashboard/Regions").then((m) => m.Regions),
  matrix: () => import("./dashboard/EvidenceMatrix").then((m) => m.EvidenceMatrix),
  maps: () => import("./dashboard/MapsDiagnostics").then((m) => m.MapsDiagnostics),
  methodology: () => import("./dashboard/Methodology").then((m) => m.Methodology),
} satisfies Record<string, Load>;

export type TabPath = keyof typeof TAB_LOADS;

const RELOADED_AT = "page-file-reload";

/**
 * A page whose file fails to load: after a new deploy an open page still
 * asks for the old file, which is gone, so reload once to get the new
 * build. Offline, or if a reload just happened, the error goes on to the
 * page boundary, which explains it.
 */
function page(load: Load) {
  return lazy(() =>
    load().then(
      (c) => ({ default: c }),
      (err: unknown) => {
        const last = Number(sessionStorage.getItem(RELOADED_AT) || 0);
        if (navigator.onLine && Date.now() - last > 30_000) {
          sessionStorage.setItem(RELOADED_AT, String(Date.now()));
          location.reload();
          return new Promise<never>(() => undefined);
        }
        throw err;
      },
    ),
  );
}

export const TAB_PAGES = Object.fromEntries(Object.entries(TAB_LOADS).map(([k, l]) => [k, page(l)])) as Record<TabPath, ReturnType<typeof page>>;

export const Docs = page(() => import("./Docs").then((m) => m.Docs));
export const Briefing = page(() => import("./Briefing").then((m) => m.Briefing));
export const Bulletin = page(() => import("./Bulletin").then((m) => m.Bulletin));
export const PolicyBrief = page(() => import("./PolicyBrief").then((m) => m.PolicyBrief));
export const Advisory = page(() => import("./Advisory").then((m) => m.Advisory));

/** Start fetching a tab's file (no-op if it is loaded or unknown). */
export function prefetchTab(path: string): void {
  const load = (TAB_LOADS as Record<string, Load | undefined>)[path];
  load?.().catch(() => undefined);
}
