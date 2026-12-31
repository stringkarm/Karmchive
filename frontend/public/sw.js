// KARMCHIVE Privacy-Safe App Shell Service Worker
// Strictly caches ONLY static application shell assets for faster loading and offline shell view.
// NEVER caches /api/* requests, /vault routes, signed media URLs, documents, or backups.

const CACHE_NAME = "karmchive-shell-v2";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // STRICT PRIVACY BYPASS: Never cache API calls, vault, or signed asset URLs.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/vault") ||
    url.searchParams.has("sig") ||
    url.searchParams.has("exp")
  ) {
    return;
  }

  // Only cache static shell & Vite build assets.
  const isStaticAsset =
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/manifest.webmanifest";

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("/index.html").then((res) => res || Response.error()))
    );
    return;
  }

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((networkRes) => {
            if (networkRes && networkRes.ok && networkRes.type === "basic") {
              const copy = networkRes.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
            }
            return networkRes;
          })
      )
    );
  }
});
