import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const block = source.slice(source.indexOf("const pushState ="), source.indexOf("function renderSystem(force = false)"));

test("device opt-in requests permission before subscription and off removes the server subscription", async () => {
  const calls: string[] = [];
  const subscription = { endpoint: "https://fcm.googleapis.com/device", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/device", keys: {} }), unsubscribe: async () => { calls.push("unsubscribe-browser"); } };
  let current: typeof subscription | null = null;
  const registration = { pushManager: { getSubscription: async () => current, subscribe: async () => { calls.push("subscribe-browser"); current = subscription; return subscription; } } };
  const navigator = { serviceWorker: { register: async () => { calls.push("register"); return registration; }, ready: Promise.resolve(registration), getRegistration: async () => registration } };
  const post = async (path: string) => { calls.push(path); return { status: 200, data: path.endsWith("key") ? { publicKey: Buffer.alloc(65, 4).toString("base64url") } : { ok: true } }; };
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ enablePush, disablePush, pushCard, pushState })`, { state, navigator, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => { calls.push("permission"); return "granted"; } }, staticTransport: null, post, Uint8Array, atob, h: () => ({}), renderSystem: () => {} }) as { enablePush(): Promise<void>; disablePush(): Promise<void>; pushCard(): unknown; pushState: { status: string } };
  await api.enablePush();
  expect(calls).toEqual(["permission", "/push/key", "register", "subscribe-browser", "/push/subscribe"]);
  expect(api.pushState.status).toBe("on");
  await api.disablePush();
  expect(calls.slice(-2)).toEqual(["/push/unsubscribe", "unsubscribe-browser"]);
  expect(api.pushState.status).toBe("off");
  state.serve = false;
  expect(api.pushCard()).toBeNull();
});

test("denied permission does not create keys or a subscription", async () => {
  const calls: string[] = [];
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ enablePush, pushState })`, { state, navigator: { serviceWorker: {} }, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => "denied" }, staticTransport: null, post: async (path: string) => { calls.push(path); }, Uint8Array, atob, h: () => ({}), renderSystem: () => {} }) as { enablePush(): Promise<void>; pushState: { status: string; message: string } };
  await api.enablePush();
  expect(calls).toEqual([]);
  expect(api.pushState.status).toBe("off");
  expect(api.pushState.message).toContain("Could not enable");
});

test("worker shows only the fixed notification and opens the same-origin inbox", async () => {
  const script = readFileSync(new URL("../shell/push-worker.js", import.meta.url), "utf8");
  const handlers = new Map<string, (event: any) => void>();
  const notifications: unknown[] = [];
  const opened: string[] = [];
  const self = { location: { origin: "https://console.example" }, addEventListener: (name: string, fn: (event: any) => void) => handlers.set(name, fn), registration: { showNotification: async (...args: unknown[]) => { notifications.push(args); } }, clients: { matchAll: async () => [], openWindow: async (url: string) => { opened.push(url); } } };
  runInNewContext(script, { self, URL, crypto });
  let pending: Promise<void> = Promise.resolve();
  const event = (value: unknown) => ({ data: { json: () => value }, waitUntil: (promise: Promise<void>) => { pending = promise; } });
  handlers.get("push")!(event({ title: "private title", link: "/#/local/inbox", tag: "x".repeat(32) })); await pending;
  expect(notifications).toEqual([]);
  handlers.get("push")!(event({ title: "acon: 1 item needs you", link: "/#/local/inbox", tag: "x".repeat(32) })); await pending;
  expect(notifications).toHaveLength(1);
  handlers.get("notificationclick")!({ notification: { close: () => {} }, waitUntil: (promise: Promise<void>) => { pending = promise; } }); await pending;
  expect(opened).toEqual(["https://console.example/#/local/inbox"]);
});

// #220: iOS keeps every notification; other platforms replace the one with the same tag.
function workerHarness(replacesByTag: boolean) {
  const handlers = new Map<string, (event: any) => void>();
  let list: any[] = [], failList = false;
  const closed: string[] = [];
  const self = { location: { origin: "https://console.example" }, addEventListener: (name: string, fn: (event: any) => void) => handlers.set(name, fn), registration: {
    showNotification: async (_title: string, options: any) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (replacesByTag) list = list.filter((shown) => shown.tag !== options.tag);
      const shown = { ...options, close: () => { closed.push(options.tag); list = list.filter((other) => other !== shown); } };
      list.push(shown);
    },
    getNotifications: async () => { if (failList) throw new Error("unsupported"); return [...list]; },
  } };
  runInNewContext(readFileSync(new URL("../shell/push-worker.js", import.meta.url), "utf8"), { self, URL, crypto });
  return {
    closed, shown: () => list, seed: (value: any) => { list.push(value); }, breakList: () => { failList = true; },
    async push(tag: string) {
      let pending: Promise<void> = Promise.resolve();
      handlers.get("push")!({ data: { json: () => ({ title: "acon: 1 item needs you", link: "/#/local/inbox", tag }) }, waitUntil: (promise: Promise<void>) => { pending = promise; } });
      await pending;
    },
  };
}
const A = "a".repeat(32), B = "b".repeat(32);

test("a repeated push closes only older notifications of the same item where the platform stacks them", async () => {
  const worker = workerHarness(false);
  // Shown by an earlier worker version, which recorded no id.
  worker.seed({ tag: A, data: { link: "/#/local/inbox" }, close() { worker.closed.push("old"); worker.shown().splice(worker.shown().indexOf(this), 1); } });
  await worker.push(B); await worker.push(A); await worker.push(A);
  expect(worker.shown().map((shown) => shown.tag)).toEqual([B, A]);
  expect(worker.closed).toEqual(["old", A]);
});

test("a platform that replaces by tag sees no close call, and a failing list keeps the new notification", async () => {
  const worker = workerHarness(true);
  await worker.push(A); await worker.push(A);
  expect(worker.closed).toEqual([]);
  expect(worker.shown()).toHaveLength(1);
  worker.breakList(); await worker.push(B);
  expect(worker.shown().map((shown) => shown.tag)).toEqual([A, B]);
});

test("an older status check cannot overwrite a new device opt-in", async () => {
  let release!: (value: undefined) => void;
  const delayed = new Promise<undefined>((resolve) => { release = resolve; });
  const subscription = { endpoint: "https://fcm.googleapis.com/device", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/device", keys: {} }) };
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => subscription } };
  const navigator = { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: () => delayed } };
  const post = async (path: string) => ({ status: 200, data: path.endsWith("key") ? { publicKey: Buffer.alloc(65, 4).toString("base64url") } : { ok: true } });
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ refreshPushState, enablePush, pushState })`, { state, navigator, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => "granted" }, staticTransport: null, post, Uint8Array, atob, h: () => ({}), renderSystem: () => {} }) as { refreshPushState(): Promise<void>; enablePush(): Promise<void>; pushState: { status: string } };
  const stale = api.refreshPushState();
  await api.enablePush();
  release(undefined); await stale;
  expect(api.pushState.status).toBe("on");
});

test("a refused push service shows the server's supported-browser guidance", async () => {
  const subscription = { endpoint: "https://unknown.example/device", toJSON: () => ({}) };
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => subscription } };
  const navigator = { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration) } };
  const post = async (path: string) => path.endsWith("key") ? { status: 200, data: { publicKey: Buffer.alloc(65, 4).toString("base64url") } } : { status: 400, data: { error: "use a supported Chrome, Firefox, Safari or Edge HTTPS push endpoint" } };
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ enablePush, pushState })`, { state, navigator, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => "granted" }, staticTransport: null, post, Uint8Array, atob, h: () => ({}), str: (value: unknown) => String(value ?? ""), renderSystem: () => {} }) as { enablePush(): Promise<void>; pushState: { status: string; message: string } };
  await api.enablePush();
  expect(api.pushState.status).toBe("off");
  expect(api.pushState.message).toContain("Chrome, Firefox, Safari or Edge");
});

test("the manifest link sends credentials so an install works behind a sign-in proxy", () => {
  const line = source.split("\n").find((text) => text.includes('rel: "manifest"'));
  const run = (serve: boolean) => {
    const links: unknown[] = [];
    runInNewContext(line!, { state: { serve }, h: (tag: string, props: object) => ({ tag, ...props }), document: { head: { append: (link: unknown) => { links.push(link); } } } });
    return links;
  };
  expect(run(true)).toEqual([{ tag: "link", rel: "manifest", crossorigin: "use-credentials", href: "/manifest.webmanifest" }]);
  expect(run(false)).toEqual([]);
});

test("two pushes for one item that overlap still leave one notification", async () => {
  const worker = workerHarness(false);
  await Promise.all([worker.push(A), worker.push(A), worker.push(B)]);
  expect(worker.shown().map((shown) => shown.tag)).toEqual([A, B]);
});

test("a new worker version replaces the old one without waiting for the console to close", () => {
  const handlers = new Map<string, (event: any) => void>();
  let skipped = 0;
  runInNewContext(readFileSync(new URL("../shell/push-worker.js", import.meta.url), "utf8"), { self: { addEventListener: (name: string, fn: (event: any) => void) => handlers.set(name, fn), skipWaiting: async () => { skipped++; } } });
  handlers.get("install")!({});
  expect(skipped).toBe(1);
});

test("an older status check cannot overwrite a new device opt-in", async () => {
  let release!: (value: undefined) => void;
  const delayed = new Promise<undefined>((resolve) => { release = resolve; });
  const subscription = { endpoint: "https://fcm.googleapis.com/device", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/device", keys: {} }) };
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => subscription } };
  const navigator = { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: () => delayed } };
  const post = async (path: string) => ({ status: 200, data: path.endsWith("key") ? { publicKey: Buffer.alloc(65, 4).toString("base64url") } : { ok: true } });
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ refreshPushState, enablePush, pushState })`, { state, navigator, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => "granted" }, staticTransport: null, post, Uint8Array, atob, h: () => ({}), renderSystem: () => {} }) as { refreshPushState(): Promise<void>; enablePush(): Promise<void>; pushState: { status: string } };
  const stale = api.refreshPushState();
  await api.enablePush();
  release(undefined); await stale;
  expect(api.pushState.status).toBe("on");
});

test("a refused push service shows the server's supported-browser guidance", async () => {
  const subscription = { endpoint: "https://unknown.example/device", toJSON: () => ({}) };
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async () => subscription } };
  const navigator = { serviceWorker: { register: async () => registration, ready: Promise.resolve(registration) } };
  const post = async (path: string) => path.endsWith("key") ? { status: 200, data: { publicKey: Buffer.alloc(65, 4).toString("base64url") } } : { status: 400, data: { error: "use a supported Chrome, Firefox, Safari or Edge HTTPS push endpoint" } };
  const state = { serve: true, route: { area: "system" } };
  const api = runInNewContext(`${block}\n({ enablePush, pushState })`, { state, navigator, isSecureContext: true, PushManager: function () {}, Notification: { requestPermission: async () => "granted" }, staticTransport: null, post, Uint8Array, atob, h: () => ({}), str: (value: unknown) => String(value ?? ""), renderSystem: () => {} }) as { enablePush(): Promise<void>; pushState: { status: string; message: string } };
  await api.enablePush();
  expect(api.pushState.status).toBe("off");
  expect(api.pushState.message).toContain("Chrome, Firefox, Safari or Edge");
});

test("the manifest link sends credentials so an install works behind a sign-in proxy", () => {
  const line = source.split("\n").find((text) => text.includes('rel: "manifest"'));
  const run = (serve: boolean) => {
    const links: unknown[] = [];
    runInNewContext(line!, { state: { serve }, h: (tag: string, props: object) => ({ tag, ...props }), document: { head: { append: (link: unknown) => { links.push(link); } } } });
    return links;
  };
  expect(run(true)).toEqual([{ tag: "link", rel: "manifest", crossorigin: "use-credentials", href: "/manifest.webmanifest" }]);
  expect(run(false)).toEqual([]);
});
