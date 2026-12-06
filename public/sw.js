/*
 * Minimal network-only Service Worker for MKC Back Office PWA installability.
 * Intentionally never intercepts or caches HTML, API, or export responses so BUSY figures,
 * auth redirects (redirect: "manual"), CSV downloads, and live sales alerts always flow
 * directly from the server without Service Worker interference or stale data.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
