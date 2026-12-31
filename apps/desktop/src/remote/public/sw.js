/* Shows the Mac's notifications and opens the card one is tapped for. */
self.addEventListener("push", (event) => {
  const { title, body, cardId } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, { body, tag: cardId, renotify: true, icon: "/icon.png", data: { cardId } })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { cardId } = event.notification.data;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async ([page]) => {
      if (!page) return self.clients.openWindow("/#card=" + encodeURIComponent(cardId));
      page.postMessage({ cardId });
      return page.focus();
    })
  );
});
