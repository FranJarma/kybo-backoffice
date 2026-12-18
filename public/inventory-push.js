// No fetch handler. The inventory screens and authenticated responses stay online-only.
self.addEventListener("push", (event) => {
  const { title, body, id, date } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/pwa-icon/192",
      tag: "kybo-inventory-" + id,
      data: { date },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const date = event.notification.data?.date;
  const url = new URL("/operations/inventory-control", self.location.origin);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    url.search = new URLSearchParams({
      tab: "history",
      dateFrom: date,
      dateTo: date,
    }).toString();
  }
  event.waitUntil(self.clients.openWindow(url.href));
});
