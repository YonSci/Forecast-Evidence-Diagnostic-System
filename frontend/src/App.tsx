import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { lazy, type ReactNode } from "react";
import { LightboxProvider } from "./components/ui/Lightbox";
import { OfflineBanner } from "./components/ui/OfflineBanner";
import { ServerNotice } from "./components/ui/ServerNotice";
import { Home } from "./pages/Home";
import { Dashboard } from "./pages/Dashboard";
import { Advisory, Briefing, Bulletin, Docs, PolicyBrief, TAB_PAGES } from "./pages/load";
import { PageBoundary } from "./components/ui/PageBoundary";
import { feedUrl } from "./api/alerts";

// The shared page pieces side by side, in development builds only (dropped from the production build).
const UiKit = import.meta.env.DEV ? lazy(() => import("./pages/dashboard/UiKit").then((m) => ({ default: m.UiKit }))) : null;

// Feed discovery: browsers and feed readers find the alerts feed from any page.
if (typeof document !== "undefined" && !document.querySelector('link[rel="alternate"][type="application/atom+xml"]')) {
  const link = document.createElement("link");
  link.rel = "alternate";
  link.type = "application/atom+xml";
  link.title = "Ethiopia ENSO, IOD and rainfall alerts";
  link.href = feedUrl();
  document.head.appendChild(link);
}

export default function App() {
  return (
    <LightboxProvider>
      <BrowserRouter>
        <OfflineBanner />
        <ServerNotice />
        <AppRoutes />
      </BrowserRouter>
    </LightboxProvider>
  );
}

function AppRoutes() {
  const { pathname } = useLocation();
  // The dashboard has its own boundary inside its frame, so the top bar stays while a tab loads.
  const page = (el: ReactNode) => <PageBoundary resetKey={pathname}>{el}</PageBoundary>;
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/docs" element={page(<Docs />)} />
      <Route path="/briefing" element={page(<Briefing />)} />
      <Route path="/bulletin" element={page(<Bulletin />)} />
      <Route path="/policy-brief" element={page(<PolicyBrief />)} />
      <Route path="/advisory" element={page(<Advisory />)} />
      <Route path="/dashboard" element={<Dashboard />}>
        <Route index element={<Navigate to="decisions" replace />} />
        {/* The forecast-anomaly, atmospheric and oceanic evidence tabs were retired; old links open the ocean drivers. */}
        {["anomaly", "atmospheric", "oceanic"].map((p) => (
          <Route key={p} path={p} element={<Navigate to="/dashboard/drivers" replace />} />
        ))}
        {Object.entries(TAB_PAGES).map(([path, Tab]) => (
          <Route key={path} path={path} element={<Tab />} />
        ))}
        {UiKit && <Route path="_kit" element={<UiKit />} />}
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
