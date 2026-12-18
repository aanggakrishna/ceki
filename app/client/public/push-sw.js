/* Firebase Cloud Messaging handler, imported by the Workbox service worker. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { data: { body: event.data ? event.data.text() : "" } };
  }
  const data = payload.data || {};
  const notification = payload.notification || {};
  const title = data.title || notification.title || "Ceki Bali";
  const body = data.body || notification.body || "";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) client.postMessage({ type: "ceki-push", data });
    // The open app already shows the notification in its own bell and invite dialog.
    if (windows.some((client) => client.visibilityState === "visible")) return;
    await self.registration.showNotification(title, {
      body,
      icon: "/pwa-192.png",
      badge: "/pwa-badge.png",
      tag: data.tag || undefined,
      renotify: Boolean(data.tag),
      data: { url: data.url || "/" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && "focus" in client) {
        client.postMessage({ type: "ceki-open", url: target });
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
