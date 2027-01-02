// Same-origin service worker: notification payloads contain no producer text or secrets.
// A new version replaces the old worker at once, also while the console stays open.
self.addEventListener("install", () => { self.skipWaiting(); });
async function listed(tag) {
  try { return (await self.registration.getNotifications()).filter((shown) => shown.tag === tag); } catch { return []; }
}
async function show({ title, link, tag }) {
  const id = crypto.randomUUID(), old = new Set((await listed(tag)).map((shown) => shown.data?.id));
  await self.registration.showNotification(title, { tag, data: { link, id } });
  // iOS stacks notifications that share a tag (WebKit 258922). Close those that were there before and still are:
  // where the tag replaced them, the second list holds only the new one and nothing closes.
  for (const shown of await listed(tag)) if (shown.data?.id !== id && old.has(shown.data?.id)) shown.close();
}
// One at a time, so two pushes for one item see each other.
let showing = Promise.resolve();
self.addEventListener("push", (event) => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (data?.title !== "acon: 1 item needs you" || data?.link !== "/#/local/inbox" || typeof data?.tag !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(data.tag)) return;
  const shown = showing.then(() => show(data));
  showing = shown.catch(() => {});
  event.waitUntil(shown);
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("/#/local/inbox", self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) { await open.navigate(target); await open.focus(); }
    else await self.clients.openWindow(target);
  })());
});
