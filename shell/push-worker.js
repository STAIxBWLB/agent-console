// Same-origin service worker: notification payloads contain no producer text or secrets.
const TAG = /^[A-Za-z0-9_-]{32}$/;
self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    if (data?.title !== "acon: 1 item needs you" || data?.link !== "/#/local/inbox" || typeof data?.tag !== "string" || !TAG.test(data.tag)) return;
    const at = Date.now();
    await self.registration.showNotification(data.title, { tag: data.tag, data: { link: data.link, at } });
    // iOS stacks notifications that share a tag (WebKit 258922). Close only the older ones, after the new one shows:
    // where the tag already replaced them, the list holds just the new one and nothing closes.
    try {
      for (const shown of await self.registration.getNotifications()) if (shown.tag === data.tag && (shown.data?.at ?? 0) < at) shown.close();
    } catch { /* The new notification is already shown. */ }
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    // The tag is the opaque hash from the payload; the signed-in shell matches it to an item.
    const tag = event.notification.tag;
    const target = new URL(`/#/local/inbox${TAG.test(tag) ? `?push=${tag}` : ""}`, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) { await open.navigate(target); await open.focus(); }
    else await self.clients.openWindow(target);
  })());
});
