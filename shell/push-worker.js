// Same-origin service worker: notification payloads contain no producer text or secrets.
const TAG = /^[A-Za-z0-9_-]{32}$/;
// A new version replaces the old worker at once, and controls tabs that were open before it, so a tap can reuse them.
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });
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
  if (data?.title !== "acon: 1 item needs you" || data?.link !== "/#/local/inbox" || typeof data?.tag !== "string" || !TAG.test(data.tag)) return;
  const shown = showing.then(() => show(data));
  showing = shown.catch(() => {});
  event.waitUntil(shown);
});
// A sign-in page between the tap and Inbox drops the address fragment; the shell then reads the tap from here.
async function keep(tag) {
  try { await (await caches.open("acon-push")).put("/push-tap", new Response(JSON.stringify({ tag, at: Date.now() }))); } catch { /* The address still carries it. */ }
}
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    // The tag is the opaque hash from the payload; the signed-in shell matches it to an item.
    const tag = event.notification.tag;
    const known = TAG.test(tag);
    const target = new URL(`/#/local/inbox${known ? `?push=${tag}` : ""}`, self.location.origin).href;
    if (known) await keep(tag);
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    // A tab that was open before the worker took control refuses navigate(); the item then opens in a new window.
    const moved = open && await open.navigate(target).then(() => true, () => false);
    if (moved) await open.focus();
    else await self.clients.openWindow(target);
  })());
});
