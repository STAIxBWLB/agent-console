// Same-origin service worker: notification payloads contain no producer text or secrets.
const TAG = /^[A-Za-z0-9_-]{32}$/;
async function listed(tag) {
  try { return (await self.registration.getNotifications()).filter((shown) => shown.tag === tag); } catch { return []; }
}
self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    if (data?.title !== "acon: 1 item needs you" || data?.link !== "/#/local/inbox" || typeof data?.tag !== "string" || !TAG.test(data.tag)) return;
    const id = crypto.randomUUID(), earlier = listed(data.tag);
    await self.registration.showNotification(data.title, { tag: data.tag, data: { link: data.link, id } });
    // iOS stacks notifications that share a tag (WebKit 258922). Close those that were there before and still are:
    // where the tag replaced them, the second list holds only the new one and nothing closes.
    const old = new Set((await earlier).map((shown) => shown.data?.id));
    for (const shown of await listed(data.tag)) if (shown.data?.id !== id && old.has(shown.data?.id)) shown.close();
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
    // A tab that was open before the worker took control refuses navigate(); the item then opens in a new window.
    const moved = open && await open.navigate(target).then(() => true, () => false);
    if (moved) await open.focus();
    else await self.clients.openWindow(target);
  })());
});
