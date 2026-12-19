// Offline support for the Forecast Evidence dashboard.
//
// - The app itself (index.html and every hashed /assets/ file listed in
//   /asset-list.json, one per page) is saved on install and refreshed whenever
//   a page is opened online, so the site opens without a connection.
// - API answers (GET /api/...) are network-first: each good answer is saved
//   with the time it was saved (X-Saved-At). Without a connection, on a server
//   error, or when the server takes longer than API_WAIT_MS, the saved copy is
//   served instead (the fresh answer still updates the copy when it comes).
//   The page reads X-Saved-At to say it is showing saved data.
// - Map tiles and images from other sites are not saved: the browser cannot
//   read them (opaque responses) and they would fill the storage.
// Lookups ignore Vary: the server varies on Origin, and the worker's own
// fetches send none while the page's module and CORS requests do.
// Bump VERSION to drop everything saved by an older worker.
const VERSION = "v1";
const SHELL = `shell-${VERSION}`;
const DATA = `data-${VERSION}`;
const DATA_MAX = 400; // saved API answers kept, oldest dropped first
const API_WAIT_MS = 12000;
const PAGE_WAIT_MS = 6000;
const STATIC = [
  "/manifest.webmanifest", "/favicon.svg", "/icon.svg", "/icon-192.png", "/icon-512.png",
  "/eth_regions.geojson", "/country_borders.geojson", "/towns.json",
];
// Answers that must be live or are files to keep: never served from the saved copies.
const NO_SAVE = ["/api/health", "/api/downloads/", "/api/alerts/feed"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const res = await fetch("/", { cache: "no-store" });
    if (res.ok) await saveShell(res);
    const cache = await caches.open(SHELL);
    await Promise.all(STATIC.map((u) => fetch(u).then((r) => r.ok && cache.put(u, r)).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== DATA) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(page(event));
  } else if (url.pathname.startsWith("/api/")) {
    if (NO_SAVE.some((p) => url.pathname.startsWith(p))) return;
    event.respondWith(api(event));
  } else if (url.origin === self.location.origin) {
    event.respondWith(url.pathname.startsWith("/assets/") ? asset(req) : staticFile(event));
  }
});

/**
 * Save index.html and the assets it names, then every other file of the
 * build listed in /asset-list.json (each page is its own file, which
 * index.html does not name), so pages never opened also work offline. With
 * the browser's data saver on, only the first set is saved ahead; other pages
 * are saved when opened. Saved assets the current build no longer lists are
 * dropped; without the list, nothing is dropped.
 */
async function saveShell(res) {
  const cache = await caches.open(SHELL);
  const html = await res.clone().text();
  await cache.put("/index.html", res);
  const named = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
  await saveAll(cache, named);
  let listed = null;
  try {
    const r = await fetch("/asset-list.json", { cache: "no-store" });
    if (r.ok) listed = (await r.json()).files;
  } catch { /* offline: keep what is saved */ }
  if (!Array.isArray(listed)) return;
  const keep = new Set([...named, ...listed]);
  if (!self.navigator.connection?.saveData) await saveAll(cache, listed);
  for (const k of await cache.keys()) {
    const p = new URL(k.url).pathname;
    if (p.startsWith("/assets/") && !keep.has(p)) await cache.delete(k);
  }
}

async function saveAll(cache, paths) {
  for (const a of paths) {
    if (!(await cache.match(a, { ignoreVary: true }))) {
      try {
        const r = await fetch(a);
        if (r.ok) await cache.put(a, r);
      } catch { /* fetched again when the page asks for it */ }
    }
  }
}

function within(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function page(event) {
  const net = fetch(event.request).then((res) => {
    if (res.ok) event.waitUntil(saveShell(res.clone()));
    return res;
  });
  try {
    return await within(net, PAGE_WAIT_MS);
  } catch {
    const hit = await caches.match("/index.html", { cacheName: SHELL, ignoreVary: true });
    return hit ?? net;
  }
}

async function asset(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  // An HTML answer to an asset is a fallback page, not the file: never save it.
  if (res.ok && !(res.headers.get("Content-Type") || "").includes("text/html")) await cache.put(req, res.clone());
  return res;
}

async function staticFile(event) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(event.request, { ignoreVary: true });
  const net = fetch(event.request).then(async (res) => {
    if (res.ok && res.type !== "opaque") await cache.put(event.request, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(net.catch(() => undefined));
    return hit;
  }
  return net;
}

async function api(event) {
  const req = event.request;
  const cache = await caches.open(DATA);
  const net = fetch(req).then(async (res) => {
    if (res.ok && res.type !== "opaque") {
      const headers = new Headers(res.headers);
      headers.set("X-Saved-At", new Date().toISOString());
      const body = await res.clone().blob();
      await cache.put(req, new Response(body, { status: res.status, statusText: res.statusText, headers }));
      await trim(cache);
    }
    return res;
  });
  event.waitUntil(net.catch(() => undefined));
  try {
    const res = await within(net, API_WAIT_MS);
    if (res.status < 500) return res;
    return (await cache.match(req, { ignoreVary: true })) ?? res; // a server error: the saved copy if there is one
  } catch {
    // No connection, or the server is slow: the saved copy, else keep waiting for the server.
    return (await cache.match(req, { ignoreVary: true })) ?? net;
  }
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - DATA_MAX; i++) await cache.delete(keys[i]);
}
