// Is the server awake? The free Render server sleeps after a quiet spell
// and takes about a minute to wake; a fresh one answers from the copy of
// the data stored with the app until its first download check is done.
// api/client.ts reports every request here; components/ui/ServerNotice.tsx
// shows what is going on.
import { useSyncExternalStore } from "react";

export interface Startup {
  started_at: string;
  uptime_s: number;
  warming: boolean;
  checking: boolean;
  auto_update: boolean;
  rain_through: string | null;
  rain_from_seed: boolean | null;
}

export interface WakeState {
  /** idle: nothing known yet; waking: no answer after a few seconds; up: the server answered. */
  phase: "idle" | "waking" | "up";
  /** When the first unanswered request was sent (ms), while waking. */
  since: number | null;
  /** The server's start-up report, once it is up. */
  startup: Startup | null;
  /** The first check found newer data than the page was built from. */
  newer: string | null;
}

const SLOW_MS = 4000; // no answer by then: ask /api/health
const HEALTH_WAIT_MS = 2500; // and no health answer by then either: the server is waking
const POLL_MS = 4000;
const CHECK_POLL_MS = 20000;
const MAX_CHECK_S = 30 * 60; // a first check still "running" after this is not worth a notice

const listeners = new Set<() => void>();
let state: WakeState = { phase: "idle", since: null, startup: null, newer: null };
let firstSent: number | null = null;
let slowTimer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let checkingFrom: Startup | null = null;

function set(patch: Partial<WakeState>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}

let base = "";
/** Set once by api/client.ts (avoids an import cycle). */
export function setApiBase(url: string) {
  base = url;
}

async function health(timeoutMs: number): Promise<Startup | null | false> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(new URL("/api/health", base).toString(), { cache: "no-store", signal: ctl.signal });
    if (!res.ok) return false;
    const j = (await res.json()) as { startup?: Startup };
    return j.startup ?? null;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

function up(startup: Startup | null) {
  if (slowTimer) clearTimeout(slowTimer);
  slowTimer = null;
  set({ phase: "up", since: null, startup });
  if (startup) watchFirstCheck(startup);
}

/** While the server's first data check runs: look again now and then, and say when newer data is in. */
function watchFirstCheck(s: Startup) {
  if (!s.checking || s.uptime_s > MAX_CHECK_S || checkingFrom) return;
  checkingFrom = s;
  const look = async () => {
    const now = await health(10000);
    if (now === false || now === null) return void setTimeout(look, CHECK_POLL_MS);
    if (now.checking && now.uptime_s <= MAX_CHECK_S) {
      set({ startup: now });
      return void setTimeout(look, CHECK_POLL_MS);
    }
    const first = checkingFrom;
    const moved = !!first && now.rain_through != null && now.rain_through !== first.rain_through;
    set({ startup: now, newer: moved ? now.rain_through : null });
  };
  setTimeout(look, CHECK_POLL_MS);
}

async function poll() {
  if (polling) return;
  polling = true;
  while (state.phase === "waking") {
    const s = await health(POLL_MS * 2);
    if (s !== false) {
      up(s);
      break;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  polling = false;
}

/** Called by api/client.ts as each API request is sent. */
export function noteSent() {
  if (state.phase !== "idle" || firstSent != null) return;
  firstSent = Date.now();
  slowTimer = setTimeout(async () => {
    if (state.phase !== "idle") return;
    const quick = await Promise.race([health(HEALTH_WAIT_MS), new Promise<"slow">((r) => setTimeout(() => r("slow"), HEALTH_WAIT_MS))]);
    if (state.phase !== "idle") return;
    if (quick !== false && quick !== "slow") return up(quick); // awake, just a slow answer
    set({ phase: "waking", since: firstSent });
    void poll();
  }, SLOW_MS);
}

/** Called by api/client.ts on an answer from the server itself (not a saved copy). */
export function noteLive() {
  if (state.phase === "up") return;
  up(null);
  // The start-up report, to tell a fresh server (still on the stored data) apart.
  void health(10000).then((s) => {
    if (s) {
      set({ startup: s });
      watchFirstCheck(s);
    }
  });
}

export function useServerWake(): WakeState {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => state,
    () => state,
  );
}
