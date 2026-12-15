/* Social Vault Admin service worker: desktop notification clicks only. */
self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const href = (notification.data && notification.data.href) || '/';
  notification.close();

  event.waitUntil(
    (async () => {
      const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({ type: 'sv-admin-notification-click', href });
          return;
        }
      }
      if (clients.openWindow) await clients.openWindow(href);
    })()
  );
});
