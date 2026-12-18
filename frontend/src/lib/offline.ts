// Offline support on the page side: registers the service worker
// (public/sw.js), notes which answers came from its saved copies (they carry
// X-Saved-At), and keeps the browser's install prompt for the Install button.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

// --- Saved copies ----------------------------------------------------------

/** URL -> when its saved copy was saved, for answers shown from the saved copies. */
const saved = new Map<string, number>();
let snapshot: OfflineState = { online: typeof navigator === "undefined" ? true : navigator.onLine, savedAt: null };

export interface OfflineState {
  online: boolean;
  /** The oldest saved copy on show, or null when everything shown is live. */
  savedAt: Date | null;
}

function update() {
  const oldest = saved.size ? Math.min(...saved.values()) : null;
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (online !== snapshot.online || (oldest ?? null) !== (snapshot.savedAt?.getTime() ?? null)) {
    snapshot = { online, savedAt: oldest == null ? null : new Date(oldest) };
    emit();
  }
}

/** Called for every API answer: `savedAt` is its X-Saved-At header (null for a live answer). */
export function noteAnswer(url: string, savedAt: string | null) {
  const t = savedAt ? Date.parse(savedAt) : NaN;
  if (Number.isFinite(t)) saved.set(url, t);
  else saved.delete(url);
  update();
}

/** Forget the saved copies noted so far: called when the page changes, before it fetches. */
export function clearSaved() {
  saved.clear();
  update();
}

export function useOffline(): OfflineState {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

// --- Install prompt --------------------------------------------------------

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installEvent: InstallPromptEvent | null = null;

export function useInstallPrompt(): (() => Promise<void>) | null {
  const ev = useSyncExternalStore(subscribe, () => installEvent, () => null);
  if (!ev) return null;
  return async () => {
    await ev.prompt();
    await ev.userChoice;
    installEvent = null; // a prompt can be used once
    emit();
  };
}

// --- Start-up --------------------------------------------------------------

/** Registers the service worker (production builds only) and the listeners. */
export function startOffline() {
  if (typeof window === "undefined") return;
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // shown from the Install button instead
    installEvent = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    emit();
  });
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    });
  }
}
