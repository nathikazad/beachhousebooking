// This more specific worker keeps Booking's offline strategy off CRM requests.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  await self.clients.claim();
  // A pre-upgrade root worker may have cached the first public CRM navigation.
  for (const name of await caches.keys()) {
    if (!["others", "static-js-assets", "next-data", "static-data-assets", "static-image-assets"].includes(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const url = new URL(request.url);
      if (url.origin === self.location.origin &&
          (/^\/(?:api\/)?crm(?:$|\/|-worker\.js$)/.test(url.pathname) ||
           /^\/_next\/(?:data\/[^/]+|static\/chunks\/pages)\/crm[./-]/.test(url.pathname))) {
        await cache.delete(request);
      }
    }
  }
})()));
self.addEventListener("fetch", event => {
  if (event.request.mode === "navigate") event.respondWith(fetch(event.request));
});
