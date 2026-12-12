self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Remove only caches created by this app; leave unrelated site caches untouched.
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.toLowerCase().includes("nostratopus"))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "NostraTopus";
  const options = {
    body: payload.body || "È arrivata una nuova attività nel circolo.",
    icon: new URL("nostratopus-icon-v2-192.png?v=2", self.registration.scope).href,
    badge: new URL("nostratopus-icon-v2-192.png?v=2", self.registration.scope).href,
    image: payload.image || undefined,
    tag: payload.tag || "nostratopus-notification",
    renotify: false,
    data: {
      url: payload.url || self.registration.scope
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(
    event.notification.data?.url || self.registration.scope,
    self.registration.scope
  ).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    });

    for (const client of windows) {
      if (new URL(client.url).origin === new URL(targetUrl).origin) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }

    return self.clients.openWindow(targetUrl);
  })());
});
