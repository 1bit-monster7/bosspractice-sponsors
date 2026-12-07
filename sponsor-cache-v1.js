"use strict";

const cacheName = "bosspractice-sponsor-cache-1";
const scope = new URL(self.registration.scope);
const index = new URL("index.html", scope);
const replayName = /^supply-replay-v\d+\.js$/;
let refreshInFlight;

async function fetchSite(url, cache) {
  const response = await fetch(url, {
    cache, redirect: "error", signal: AbortSignal.timeout(4500)
  });
  if (!response.ok) throw new Error("Sponsor page unavailable");
  return response;
}

async function pageVersion(response) {
  const html = await response.clone().text();
  const revision = html.match(/<meta name="bosspractice-sponsor-revision" content="(\d{13})">/)?.[1];
  const replay = html.match(/replayScript\.src\s*=\s*"(supply-replay-v\d+\.js)"/)?.[1];
  if (!revision || !replay || !html.includes("<tbody data-sponsor-all>")) {
    throw new Error("Incomplete sponsor page");
  }
  return { revision, replay };
}

async function loadReplay(cache, url, mode = "default") {
  const stored = await cache.match(url);
  if (stored) return stored;
  const response = await fetchSite(url, mode);
  if (!/(java|ecma)script/i.test(response.headers.get("content-type") || "")) {
    throw new Error("Invalid sponsor animation");
  }
  await cache.put(url, response.clone());
  return response;
}

async function refreshPage(mode) {
  const cache = await caches.open(cacheName);
  const stored = await cache.match(index);
  const response = await fetchSite(index, mode);
  const next = await pageVersion(response);
  if (stored && (await pageVersion(stored)).revision > next.revision) return;
  await loadReplay(cache, new URL(next.replay, scope), mode);
  await cache.put(index, response);
}

function refresh(mode = "no-cache") {
  if (!refreshInFlight) {
    refreshInFlight = refreshPage(mode).finally(() => { refreshInFlight = undefined; });
  }
  return refreshInFlight;
}

self.addEventListener("install", event => {
  event.waitUntil(refresh("default").then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== scope.origin) return;
  if (event.request.mode === "navigate" &&
      (url.pathname === index.pathname || url.pathname === scope.pathname)) {
    const updated = refresh().catch(() => {});
    event.waitUntil(updated);
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      if (!url.searchParams.has("sponsor-refresh")) {
        const stored = await cache.match(index);
        if (stored) return stored;
      }
      await updated;
      return (await cache.match(index)) || fetch(event.request);
    })());
    return;
  }
  if (event.request.destination === "script" && url.pathname.startsWith(scope.pathname) &&
      replayName.test(url.pathname.slice(scope.pathname.length))) {
    event.respondWith(caches.open(cacheName).then(cache => loadReplay(cache, event.request)));
  }
});
