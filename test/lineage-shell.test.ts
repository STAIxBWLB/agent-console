import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

const source = readFileSync(join(import.meta.dir, "..", "shell", "shell.js"), "utf8");
function pollHarness(post: (path: string, input: Record<string, unknown>, headers?: Record<string, string>) => Promise<unknown>, revision = false, params: Record<string, string> = { rootId: "old" }) {
  const delivered: Record<string, unknown>[] = [];
  const p = { instance: { show: () => {} }, busy: false, next: 0, gen: 1, cursor: 7, banner: { hidden: false }, lastSig: "", lastData: null as Record<string, unknown> | null, version: "", view: JSON.stringify(["lineage", params]), mount: { hidden: true }, loading: Promise.resolve(), snapListeners: [(value: Record<string, unknown>) => { delivered.push(value); }] };
  const state = { route: { area: "tool", tool: "a:ares", panel: "lineage", params }, panels: new Map([["a:ares", p]]) };
  const body = source.slice(source.indexOf("async function showTool("), source.indexOf("// ---------- actions and confirm"));
  const poll = runInNewContext(`${source.slice(source.indexOf("function adaptivePollMs("), source.indexOf("const inboxApplied"))}\n${body}\n({poll: pollPanel, show: showTool})`, { state, post, document: { visibilityState: "visible" }, toolById: (id: string) => ({ tool: id, pollMs: 2000, capabilities: { revision } }), safe: (_tool: string, _where: string, fn: () => void) => fn(), Date, JSON }) as { poll: () => Promise<void>; show: (r: unknown) => Promise<void> };
  return { p, state, delivered, poll: poll.poll, show: poll.show };
}

describe("bounded lineage shell snapshot delivery", () => {
  test("producer stale and sampledAt fields survive panel delivery and deduplication", async () => {
    const full = { cursor: 7, stale: "producer stale", sampledAt: "producer sample", notes: [{ id: "legacy-note" }] };
    const h = pollHarness(async () => ({ status: 200, data: full }));
    await h.poll();
    h.p.next = 0; await h.poll();
    expect(h.delivered).toEqual([full]);
  });
  test("changed:false advances the cursor without notifying or replacing the last full snapshot", async () => {
    const h = pollHarness(async () => ({ status: 200, data: { cursor: 8, changed: false } }));
    h.p.lastSig = JSON.stringify({ cursor: 7, changed: true, lineage: { status: "ok" } });
    const signature = h.p.lastSig;
    await h.poll();
    expect(h.p.cursor).toBe(8);
    expect(h.p.banner.hidden).toBe(true);
    expect(h.delivered).toEqual([]);
    expect(h.p.lastSig).toBe(signature);
  });
  test("returning A -> B -> A replays a full snapshot after show and keeps the cursor", async () => {
    const full = { cursor: 7, changed: true, lineage: { status: "ok", nodes: ["full"] } };
    const requests: Record<string, unknown>[] = [];
    const h = pollHarness(async (_path, input) => {
      requests.push(input);
      return { status: 200, data: requests.length === 1 ? full : { cursor: 8, changed: false } };
    });
    await h.poll();
    h.state.route = { ...h.state.route, tool: "b:ahub" };
    await h.poll();
    h.state.route = { ...h.state.route, tool: "a:ares" };
    await h.show(h.state.route);
    await Promise.resolve();
    expect(h.delivered).toEqual([full, full]);
    expect(h.p.cursor).toBe(8);
    expect(requests.map((r) => r.after)).toEqual([7, 7]);
    h.p.next = 0;
    await h.poll();
    expect(h.delivered).toHaveLength(2);
  });
  test("a forced show without a cache retries after zero once and changing view clears cached data", async () => {
    const requests: Record<string, unknown>[] = [];
    const h = pollHarness(async (_path, input) => {
      requests.push(input);
      return { status: 200, data: { cursor: 7, changed: false } };
    });
    await h.poll(); await Promise.resolve();
    expect(requests.map((r) => r.after)).toEqual([7, 0]);
    expect(h.delivered).toEqual([]);
    h.p.lastData = { cursor: 7, secretFromOldView: true };
    h.state.route = { ...h.state.route, params: { rootId: "new" } };
    await h.show(h.state.route); await Promise.resolve();
    expect(h.p.lastData).toBeNull();
    expect(requests.at(-1)?.after).toBe(0);
    expect(h.delivered).toEqual([]);
  });
  test("legacy full changed:false snapshots render at after zero and after show", async () => {
    const full = { cursor: 0, changed: false, notes: [{ id: "legacy-full" }] };
    const after: unknown[] = [];
    const h = pollHarness(async (_path, input) => { after.push(input.after); return { status: 200, data: full }; });
    h.p.cursor = 0;
    await h.poll();
    expect(h.delivered).toEqual([full]);
    h.p.next = 0; await h.poll();
    expect(h.delivered).toHaveLength(1);
    await h.show(h.state.route); await Promise.resolve();
    expect(h.delivered).toEqual([full, full]);
    expect(after).toEqual([0, 0, 0]);
  });
  test("legacy plugins without changed still render full snapshots and deduplicate identical replies", async () => {
    const data = { cursor: 7, notes: [{ id: "legacy-note" }] };
    const h = pollHarness(async () => ({ status: 200, data }));
    await h.poll();
    expect(h.delivered).toEqual([data]);
    h.p.next = 0;
    await h.poll();
    expect(h.delivered).toHaveLength(1);
  });
  test("a late old selection cannot overwrite the current selection or its cursor", async () => {
    let finish!: (response: unknown) => void;
    const requests: Record<string, unknown>[] = [];
    let rendered!: () => void;
    const ready = new Promise<void>((resolve) => { rendered = resolve; });
    const h = pollHarness(async (_path, input) => {
      requests.push(input);
      if (requests.length === 1) return new Promise((resolve) => { finish = resolve; });
      return { status: 200, data: { cursor: 9, rootId: "new", changed: true } };
    });
    h.p.snapListeners.push(() => rendered());
    const pending = h.poll();
    h.state.route = { ...h.state.route, params: { rootId: "new" } };
    h.p.gen++; h.p.cursor = 0;
    finish({ status: 200, data: { cursor: 999, rootId: "old", changed: true } });
    await pending; await ready;
    expect(h.delivered.map((reply) => reply.rootId)).toEqual(["new"]);
    expect(h.p.cursor).toBe(9);
    expect(requests).toEqual([{ rootId: "old", after: 7, panel: "lineage" }, { rootId: "new", after: 0, panel: "lineage" }]);
  });
});

// Preload both modules. Let the real router and showTool own the active route,
// generation and cursor, including when a poll is already busy.
function routeHarness(h: ReturnType<typeof pollHarness>) {
  const location = { hash: "" };
  const noop = () => {};
  const routes = source.slice(source.indexOf("function parseRoute("), source.indexOf("// ---------- rail, crumbs"));
  const route = runInNewContext(`${routes}\nroute`, {
    state: h.state, location, NODE: "local", URLSearchParams, showTool: h.show,
    toolById: (tool: string) => ({ tool }), panelsOf: () => [{ id: "lineage" }],
    staticTransport: null, pip: true, safe: (_tool: string, _where: string, fn: () => void) => fn(),
    $: () => ({ classList: { toggle: noop }, focus: noop }),
    updateReadOnly: noop, renderRail: noop, renderCrumbs: noop, renderTabs: noop,
  }) as () => void;
  return async (tool: string, project: string) => {
    location.hash = `#/local/${tool}/lineage?projectId=${project}`;
    route();
    await Bun.sleep(0); // showTool awaits the mounted module and starts a poll.
  };
}

for (const change of ["project change", "tool switch", "return to a different project"]) {
  test(`showTool discards a pending success after a ${change}`, async () => {
    const old = Promise.withResolvers<unknown>();
    const requests: Record<string, unknown>[] = [];
    const h = pollHarness(async (_path, input) => {
      requests.push(input);
      if (input.projectId === "old") return old.promise;
      return { status: 200, data: { cursor: 9, projectId: input.projectId } };
    }, false, { projectId: "old" });
    const other: Record<string, unknown>[] = [];
    h.state.panels.set("b:ahub", { ...h.p, mount: { hidden: true }, banner: { hidden: true }, snapListeners: [(data) => other.push(data)] });
    const go = routeHarness(h);
    const pending = h.poll();
    if (change !== "project change") await go("b:ahub", "other");
    if (change !== "tool switch") await go("a:ares", "new");
    old.resolve({ status: 200, data: { cursor: 999, projectId: "old", success: true } });
    await pending;
    await Bun.sleep(0);
    expect(other.map((d) => d.projectId)).toEqual(change === "project change" ? [] : ["other"]);
    if (change === "tool switch") {
      expect(h.delivered).toEqual([]);
      expect(h.p.cursor).toBe(7);
      expect(h.p.lastData).toBeNull();
    } else {
      expect(h.delivered).toEqual([{ cursor: 9, projectId: "new" }]);
      expect(h.p.cursor).toBe(9);
      expect(requests.at(-1)).toEqual({ panel: "lineage", projectId: "new", after: 0 });
    }
  });
}

test("a failed fetch shows offline status and keeps the last panel without a new banner", async () => {
  const full = { cursor: 8, projectId: "active" };
  const live = {
    dataset: {}, text: "",
    replaceChildren(...children: string[]) { this.text = children.join(""); },
  };
  const network = source.slice(source.indexOf("async function post("), source.indexOf("function clientError("));
  const liveness = source.slice(source.indexOf("function renderLive("), source.indexOf("// ---------- inbox ----------"));
  let fail!: () => Promise<unknown>;
  const h = pollHarness(async () => h.delivered.length ? fail() : { status: 200, data: full, headers: { "x-acon-version": "v1" } });
  fail = runInNewContext(`${network}\n${liveness}\n() => post("/p/a:ares/snapshot")`, {
    state: h.state, staticTransport: null, pluginPath: (path: string) => path,
    fetch: async () => { throw new Error("disconnected"); }, $: () => live,
    h: (_tag: string, props: { text?: string }) => props.text ?? "",
  });
  await h.poll();
  expect(h.p.version).toBe("v1");
  h.p.next = 0;
  await h.poll();
  expect(live.text).toBe("Offline · retrying");
  expect(h.p.banner.hidden).toBe(true);
  expect(h.p.version).toBe("");
  expect(h.p.lastData).toEqual(full);
  expect(h.delivered).toEqual([full]);
});

test("revision polling skips unchanged snapshots and refreshes changes and safety deadlines", async () => {
  const requests: { path: string; input: Record<string, unknown>; headers?: Record<string, string> }[] = [];
  let revision = "1";
  const h = pollHarness(async (path, input, headers) => {
    requests.push({ path, input, headers });
    return path.endsWith("/revision") ? { status: 200, data: { lineage: revision } } : { status: 200, data: { cursor: 8, value: revision }, headers: { "x-acon-version": "old-version" } };
  }, true);
  await h.poll();
  h.p.next = 0; await h.poll();
  expect(requests.map((request) => request.path.split("/").at(-1))).toEqual(["revision", "snapshot", "revision"]);
  revision = "2";
  h.p.next = 0; await h.poll();
  expect(requests.at(-1)?.headers).toMatchObject({ "X-Acon-Fresh": "1", "X-Acon-Known": "old-version" });
  expect(h.delivered.map((value) => value.value)).toEqual(["1", "2"]);
  (h.p as typeof h.p & { lastFullAt: number }).lastFullAt = Date.now() - 60001;
  h.p.next = 0; await h.poll();
  expect(requests.at(-1)?.input.after).toBe(0);
  expect(requests.at(-1)?.headers).toEqual({ "X-Acon-Fresh": "1" });
});

test("revision failures fall back to snapshots and never certify an unchanged value", async () => {
  const paths: string[] = [];
  let fail = false;
  const h = pollHarness(async (path) => {
    paths.push(path);
    if (path.endsWith("/revision")) return fail ? { status: 502, data: {} } : { status: 200, data: { lineage: "v1" } };
    return { status: 200, data: { cursor: 8, value: "ok" } };
  }, true);
  await h.poll();
  fail = true;
  h.p.next = 0; await h.poll();
  expect(paths.map((path) => path.split("/").at(-1))).toEqual(["revision", "snapshot", "revision", "snapshot"]);
  fail = false;
  h.p.next = 0; await h.poll();
  expect(paths.at(-1)?.endsWith("/snapshot")).toBe(true);
});

test("host navigation keeps node ownership, explicit foreign nodes and the old unqualified fallback", () => {
  const body = source.slice(source.indexOf("function hostFor("), source.indexOf("async function showTool("));
  const calls: unknown[][] = [];
  const make = runInNewContext(`${body}\nhostFor`, { NODE: "local", staticTransport: null, kitFor: () => ({}), hashFor: () => "", pluginPath: (p: string) => p, closeSheet: () => {}, navigate: (...args: unknown[]) => calls.push(args) }) as (tool: unknown, p: unknown) => { navigate(t: string, panel: string, params: Record<string, string>): void };
  const params = { study: "/synthetic/study-alpha", rootId: "0000000000000001" };
  const host = make({ tool: "a:ahub", rawTool: "ahub", node: "a" }, { body: {}, panel: "tasks" });
  host.navigate("ares", "lineage", params);
  host.navigate("b:ares", "lineage", params);
  host.navigate("offline:ares", "lineage", params);
  make({ tool: "legacy" }, { body: {}, panel: "notes" }).navigate("legacy", "notes", {});
  expect(calls).toEqual([["a:ares", "lineage", params], ["b:ares", "lineage", params], ["offline:ares", "lineage", params], ["legacy", "notes", {}]]);
});

test("producer panel renders the full A1 envelope, preserving origin and exact hash outside the graph", () => {
  const module = readFileSync(join(import.meta.dir, "fixtures", "lineage-panel.js"), "utf8").replace("export default", "");
  type Element = { dataset: Record<string, string>; props: Record<string, unknown>; children: unknown[]; append(...children: unknown[]): void; replaceChildren(...children: unknown[]): void; remove(): void };
  const element = (_tag: string, props: Record<string, unknown> = {}, ...children: unknown[]): Element => ({ dataset: {}, props, children, append(...values) { this.children.push(...values); }, replaceChildren(...values) { this.children = values; }, remove() {} });
  const roots: Element[] = [];
  let receive!: (value: unknown) => void;
  const calls: unknown[] = [];
  const ui = { h: element, detail: (props: unknown) => element("detail", { props }), table: (props: unknown) => element("table", { props }), notice: (text: string) => element("notice", { text }), button: (text: string, click: () => void, props: unknown) => element("button", { text, click, props }) };
  const factory = runInNewContext(`(${module.trim().replace(/;$/, "")})`, {});
  const panel = factory({ tool: "ares", node: "a", ui, mount: { append: (el: Element) => roots.push(el) }, onSnapshot: (fn: typeof receive) => { receive = fn; }, navigate: () => calls.push("navigate"), action: () => calls.push("action") });
  panel.show("lineage", { rootId: "0000000000000001" });
  receive({ cursor: 1, origin: { node: "a", tool: "ares", projectKey: "study-alpha" }, state: "current", title: "Execution lineage", selection: { v: 1, tool: "ares", projectKey: "study-alpha", kind: "attempt", id: "0000000000000001", revision: "1", sha256: "a".repeat(64) }, lineage: { v: 1, status: "ok", nodes: [], edges: [], truncated: false }, links: [], canAct: false });
  const text = JSON.stringify(roots[0]);
  expect(text).toContain("Node: a"); expect(text).toContain("study-alpha"); expect(text).toContain("a".repeat(64));
  expect(text).toContain('"data-lineage-state":"current"');
  expect(roots[0]!.dataset.callbacks).toBe("1");
  expect(calls).toEqual([]);
});
