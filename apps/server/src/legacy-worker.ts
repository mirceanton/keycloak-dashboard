// Homer v26.11.2 uses vite-plugin-pwa's default /sw.js at the root scope.
// Keep this endpoint stable for returning browsers. Do not register this worker
// from the new dashboard, and do not add a fetch handler to the replacement.
export const retiredHomerWorker = String.raw`
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    // Workbox's generated cache names include the worker scope. Preserve other
    // applications' caches, cookies, localStorage, and IndexedDB.
    const names = await caches.keys();
    await Promise.all(names.filter((name) =>
      (name.startsWith("workbox-precache-") || name.startsWith("workbox-runtime-")) &&
      name.endsWith(scope)
    ).map((name) => caches.delete(name)));
    const windows = await self.clients.matchAll({ type: "window" });
    await self.registration.unregister();
    await Promise.all(windows.map(async (client) => {
      const url = new URL(client.url);
      // Never replay an OAuth callback or interrupt a non-homepage operation.
      if (url.origin !== self.location.origin || !["/", "/index.html"].includes(url.pathname)) return;
      url.pathname = "/";
      url.searchParams.set("__dashboard_migration", Date.now().toString(36));
      await client.navigate(url.href);
    }));
  })());
});
`;
