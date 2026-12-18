import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { LightboxProvider } from "./components/ui/Lightbox";
import { OfflineBanner } from "./components/ui/OfflineBanner";
import { Home } from "./pages/Home";
import { Docs } from "./pages/Docs";
import { Dashboard } from "./pages/Dashboard";
import { AnomalyEvidence } from "./pages/dashboard/AnomalyEvidence";
import { AtmosphericEvidence } from "./pages/dashboard/AtmosphericEvidence";
import { OceanicEvidence } from "./pages/dashboard/OceanicEvidence";
import { OceanicDrivers } from "./pages/dashboard/OceanicDrivers";
import { EnsoRainfall } from "./pages/dashboard/EnsoRainfall";
import { EnsoOutlook } from "./pages/dashboard/EnsoOutlook";
import { DroughtMonitor } from "./pages/dashboard/DroughtMonitor";
import { Regions } from "./pages/dashboard/Regions";
import { SeasonProgress } from "./pages/dashboard/SeasonProgress";
import { Onset } from "./pages/dashboard/Onset";
import { Alerts } from "./pages/dashboard/Alerts";
import { DrySpells } from "./pages/dashboard/DrySpells";
import { Decisions } from "./pages/dashboard/Decisions";
import { TrackRecord } from "./pages/dashboard/TrackRecord";
import { feedUrl } from "./api/alerts";
import { Briefing } from "./pages/Briefing";
import { Bulletin } from "./pages/Bulletin";
import { PolicyBrief } from "./pages/PolicyBrief";
import { Advisory } from "./pages/Advisory";
import { EvidenceMatrix } from "./pages/dashboard/EvidenceMatrix";
import { MapsDiagnostics } from "./pages/dashboard/MapsDiagnostics";
import { Methodology } from "./pages/dashboard/Methodology";

// Feed discovery: browsers and feed readers find the alerts feed from any page.
if (typeof document !== "undefined" && !document.querySelector('link[rel="alternate"][type="application/atom+xml"]')) {
  const link = document.createElement("link");
  link.rel = "alternate";
  link.type = "application/atom+xml";
  link.title = "Ethiopia ENSO and rainfall alerts";
  link.href = feedUrl();
  document.head.appendChild(link);
}

export default function App() {
  return (
    <LightboxProvider>
      <BrowserRouter>
        <OfflineBanner />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/briefing" element={<Briefing />} />
          <Route path="/bulletin" element={<Bulletin />} />
          <Route path="/policy-brief" element={<PolicyBrief />} />
          <Route path="/advisory" element={<Advisory />} />
          <Route path="/dashboard" element={<Dashboard />}>
            <Route index element={<Navigate to="anomaly" replace />} />
            <Route path="decisions" element={<Decisions />} />
            <Route path="anomaly" element={<AnomalyEvidence />} />
            <Route path="atmospheric" element={<AtmosphericEvidence />} />
            <Route path="oceanic" element={<OceanicEvidence />} />
            <Route path="drivers" element={<OceanicDrivers />} />
            <Route path="enso-outlook" element={<EnsoOutlook />} />
            <Route path="enso-rainfall" element={<EnsoRainfall />} />
            <Route path="track-record" element={<TrackRecord />} />
            <Route path="season" element={<SeasonProgress />} />
            <Route path="onset" element={<Onset />} />
            <Route path="dry-spells" element={<DrySpells />} />
            <Route path="alerts" element={<Alerts />} />
            <Route path="drought" element={<DroughtMonitor />} />
            <Route path="regions" element={<Regions />} />
            <Route path="matrix" element={<EvidenceMatrix />} />
            <Route path="maps" element={<MapsDiagnostics />} />
            <Route path="methodology" element={<Methodology />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </LightboxProvider>
  );
}
