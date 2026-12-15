/*
 * Minimal network-only Service Worker for MKC Back Office PWA installability
 * and native Windows / OS notifications.
 *
 * Intentionally never registers a `fetch` handler or caches HTML, API, or export
 * responses so BUSY figures, auth redirects (`redirect: "manual"`), CSV downloads,
 * and live sales alerts always flow directly from the server without stale data.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const rawPath = typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//")
    ? data.url
    : "/sales";
  const targetUrl = new URL(rawPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      let appClient = null;
      for (const client of allClients) {
        try {
          const u = new URL(client.url);
          if (u.origin === self.location.origin) {
            appClient = client;
            if (client.focused) break;
          }
        } catch {
          // ignore malformed client URL
        }
      }

      if (appClient) {
        try {
          await appClient.focus();
        } catch {
          // Some browsers restrict focus() in rare edge cases; navigation still proceeds.
        }
        const clientUrl = new URL(appClient.url);
        const onPublicScreen =
          clientUrl.pathname.startsWith("/login") ||
          clientUrl.pathname.startsWith("/setup") ||
          clientUrl.pathname.startsWith("/maintenance");
        if (!onPublicScreen && typeof appClient.postMessage === "function") {
          appClient.postMessage({ type: "mkc:open-sale", url: rawPath });
          return;
        }
        if ("navigate" in appClient && typeof appClient.navigate === "function") {
          await appClient.navigate(targetUrl);
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
