import { afterEach, expect, test } from "bun:test";
import { queueItemProblems, queueSnapshotProblems, registerConsoleConformance } from "../src/conformance.ts";
import { CONSOLE_FEATURES, type ActionMeta, type ConsolePlugin, type QueueItem, type QueueSnapshot } from "../src/contract.ts";
import { dispatchPrincipalSnapshot, manifestProblems, type PluginEntry } from "../src/plugins.ts";
import { snapshotMaxAge } from "../src/snapshot-cache.ts";
import { startServer } from "../src/server.ts";

const item: QueueItem = {
  id: "i1", at: "2026-12-02T00:00:00Z", title: "Screen the abstract",
  sections: [{ title: "Abstract", body: "Sample evidence" }],
  provenance: [{ label: "Source", value: "Fixture" }],
  reviewDoc: { kind: "text", path: "abstract", text: "Sample evidence", contentHash: "a".repeat(64) },
  form: { questions: [{ id: "decision", prompt: "Include the abstract?", options: [{ id: "yes", label: "Include" }, { id: "no", label: "Exclude" }] }] },
  submitAction: "label",
};
const catalog = { queues: [{ id: "screen", title: "Screening", remaining: 1, total: 1 }] };
const page: QueueSnapshot = { ...catalog, active: { queueId: "screen", items: [item], nextCursor: "opaque-page-2" } };
const submission = { action: "label", queueId: "screen", id: "i1", answers: { decision: { selected: ["yes"] } } };

function fixture({ queues = true, destructive = false, response }: {
  queues?: boolean; destructive?: boolean; response?: () => Record<string, unknown>;
} = {}) {
  const reads: Record<string, unknown>[] = [];
  const calls: { input: Record<string, unknown>; meta?: ActionMeta }[] = [];
  let remaining = 1;
  const plugin: ConsolePlugin = {
    manifest: { api: 1, tool: "labels", version: "0.0.0", title: "Labels", panels: [{ id: "status", title: "Status" }],
      capabilities: { queues, queuesMaxAgeMs: 60_000, actions: ["label"], revision: true, confirm: destructive } },
    async open(ctx) {
      return {
        assets: { js: "export default {}" },
        async snapshot(input) {
          reads.push(input);
          if (input.panel !== "queues" || !queues) return { legacy: true };
          if (!ctx.features?.includes("queues.v1")) throw new Error("queues.v1 feature missing");
          if (response) return response();
          const currentQueues = catalog.queues.map((queue) => ({ ...queue, remaining }));
          if (input.queueId === undefined) return { queues: currentQueues };
          return { queues: currentQueues, active: { ...page.active!, items: input.cursor || !remaining ? [] : [item] } };
        },
        async revision(scopes) { return Object.fromEntries(scopes.map((scope) => [scope, scope === "queues" ? String(remaining) : "0"])); },
        async action(input, meta) {
          calls.push({ input, meta });
          if (input.action !== "label") return { ok: false, error: "unknown action" };
          if (destructive && !input.confirmed) return { ok: false, needsConfirm: true, preview: ["Save label"], fingerprint: "queue-v1" };
          remaining = 0;
          return { ok: true };
        },
      };
    },
  };
  return { plugin, reads, calls };
}

registerConsoleConformance(fixture().plugin);
const legacyPlugin = fixture({ queues: false }).plugin;
legacyPlugin.manifest = { ...legacyPlugin.manifest, tool: "legacy", capabilities: { actions: ["label"] } };
registerConsoleConformance(legacyPlugin);

const running: ReturnType<typeof startServer>[] = [];
afterEach(async () => { while (running.length) await running.pop()!.stop(); });

async function boot(options: Parameters<typeof fixture>[0] & { readOnly?: boolean; legacyRead?: boolean } = {}) {
  const f = fixture(options);
  if (options.legacyRead) f.plugin.manifest.capabilities = { reads: ["queues"] };
  const provider = await f.plugin.open({ home: "/tmp", log() {}, features: CONSOLE_FEATURES });
  const entry: PluginEntry = { tool: "labels", file: "labels.json", status: "ready", manifest: f.plugin.manifest, provider };
  const server = startServer({ plugins: [entry], version: "test", pluginsDir: "/tmp/acon-queues-test/plugins", log() {},
    serve: { hostname: "127.0.0.1", port: 0, origins: [], hosts: [], mode: "loopback", authenticate: async () => "verified-person", readOnly: options.readOnly } });
  running.push(server);
  return { ...f, entry, post(path: string, input: Record<string, unknown>, headers: Record<string, string> = {}) {
    return fetch(`${server.origin}/p/labels/${path}`, { method: "POST",
      headers: { Origin: server.origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(input) });
  } };
}

test("validates counts, unique ids, forms, actions, review documents and UTF-8 bytes", () => {
  expect(queueSnapshotProblems(page, { actions: ["label"], queueId: "screen" })).toEqual([]);
  expect(queueSnapshotProblems({ queues: Array.from({ length: 21 }, (_, id) => ({ ...catalog.queues[0]!, id: String(id) })) })).toEqual([
    "queues must be an array of at most 20 queues",
  ]);
  expect(queueSnapshotProblems({ ...page, active: { ...page.active!, items: Array(101).fill(item) } })).toEqual([
    "active.items must be an array of at most 100 items",
  ]);
  expect(queueSnapshotProblems({ ...page, active: { ...page.active!, items: [item, item] } })).toContain("active.items[1].id is duplicated");
  expect(queueSnapshotProblems(catalog, { queueId: "screen" })).toEqual([]);
  expect(queueSnapshotProblems(page, { queueId: "other" })).toContain("active.queueId must match the requested queueId");
  expect(queueSnapshotProblems({ ...catalog, description: "한".repeat(90_000) })).toEqual(["queue snapshot exceeds 256 KiB"]);
  expect(queueItemProblems({ ...item, form: {}, reviewDoc: { kind: "pages", path: "abstract", pages: [] } }, ["other"])).toEqual([
    "submitAction must be declared in capabilities.actions", "doc.pages must be a non-empty array", "form.questions must be an array",
  ]);
});

test("validates opt-in manifest and leaves preexisting reads and panels available", async () => {
  const manifest = fixture().plugin.manifest;
  expect(manifestProblems(manifest)).toEqual([]);
  expect(snapshotMaxAge(manifest, "queues")).toBe(60_000);
  expect(snapshotMaxAge({ ...manifest, capabilities: { queues: true, queuesMaxAgeMs: 0 } }, "queues")).toBe(0);
  expect(manifestProblems({ ...manifest, capabilities: { queues: "yes", queuesMaxAgeMs: 60_001 } })).toHaveLength(2);
  expect(manifestProblems({ ...manifest, capabilities: { queues: true, reads: ["queues"] } })).toHaveLength(1);
  const panels = [{ id: "queues", title: "Existing panel" }];
  expect(manifestProblems({ ...manifest, panels })).toHaveLength(1);
  expect(manifestProblems({ ...manifest, panels, capabilities: {} })).toEqual([]);
  const disabled = await boot({ queues: false });
  expect((await disabled.post("snapshot", { panel: "queues" })).status).toBe(400);
  expect(disabled.reads).toEqual([]);
  const legacy = await boot({ queues: false, legacyRead: true });
  expect(await (await legacy.post("snapshot", { panel: "queues" })).json()).toEqual({ legacy: true });
});

test("queue snapshots share conditional cache, pagination and revisions with console reads", async () => {
  const f = await boot();
  expect(await (await f.post("snapshot", { panel: "queues" })).json()).toEqual(catalog);
  const input = { panel: "queues", queueId: "screen" };
  const first = await f.post("snapshot", input);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual(page);
  const cached = await f.post("snapshot", input, { "X-Acon-Known": first.headers.get("X-Acon-Version")! });
  expect(cached.headers.get("X-Acon-Cache")).toBe("hit");
  expect(await cached.json()).toEqual({ changed: false });
  const next = await f.post("snapshot", { ...input, cursor: page.active!.nextCursor });
  expect(await next.json()).toMatchObject({ active: { items: [] } });
  expect(f.reads).toEqual([{ panel: "queues", after: 0 }, { ...input, after: 0 }, { ...input, after: 0, cursor: "opaque-page-2" }]);
  expect((await f.post("snapshot", { panel: "queues", cursor: "page-2" })).status).toBe(400);
  expect((await f.post("snapshot", { ...input, queueId: 4 })).status).toBe(400);
  expect(await (await f.post("revision", { scopes: ["queues"] })).json()).toEqual({ queues: "1" });
});

test("malformed queue replies are refused before caching", async () => {
  let reply: Record<string, unknown> = { queues: [{ id: "screen", title: "한".repeat(90_000), remaining: 1 }] };
  const f = await boot({ response: () => reply });
  const input = { panel: "queues" };
  expect((await f.post("snapshot", input)).status).toBe(502);
  reply = { queues: [{ id: "screen", title: "Screening", remaining: -1 }] };
  expect((await f.post("snapshot", input)).status).toBe(502);
  reply = catalog;
  const recovered = await f.post("snapshot", input);
  expect(recovered.status).toBe(200);
  expect(recovered.headers.get("X-Acon-Cache")).toBe("miss");
  expect(await recovered.json()).toEqual(catalog);
});

test("queues are excluded from the principal snapshot port", async () => {
  const { entry } = await boot();
  entry.manifest!.capabilities!.principal = { tools: [{ name: "labels.status", description: "Status", inputSchema: { type: "object" }, readOnly: true }] };
  let calls = 0;
  entry.provider!.principalSnapshot = async () => { calls++; return {}; };
  await expect(dispatchPrincipalSnapshot(entry, { principal: "reviewer", panel: "queues" })).rejects.toThrow("not declared");
  expect(calls).toBe(0);
});

test("label submission preserves answers and verified metadata and invalidates queue pages", async () => {
  const f = await boot();
  const input = { panel: "queues", queueId: "screen" };
  expect((await f.post("snapshot", input)).headers.get("X-Acon-Cache")).toBe("miss");
  expect((await f.post("snapshot", input)).headers.get("X-Acon-Cache")).toBe("hit");
  const supplied = { ...submission, meta: { identity: "page-input" } };
  expect(await (await f.post("action", supplied)).json()).toEqual({ ok: true });
  expect(f.calls).toEqual([{ input: supplied, meta: {
    identity: "verified-person", node: "local", via: "console", actor: { kind: "person", id: "verified-person" },
  } }]);
  const refreshed = await f.post("snapshot", input);
  expect(refreshed.headers.get("X-Acon-Cache")).toBe("miss");
  expect(await refreshed.json()).toMatchObject({ queues: [{ remaining: 0 }], active: { items: [] } });
});

test("destructive labels use the normal confirmation path", async () => {
  const f = await boot({ destructive: true });
  expect((await f.post("action", { ...submission, confirmed: true })).status).toBe(400);
  expect(f.calls).toEqual([]);
  const preview = await (await f.post("action", submission)).json() as { needsConfirm: boolean; confirmToken: string };
  expect(preview.needsConfirm).toBe(true);
  expect(typeof preview.confirmToken).toBe("string");
  expect(await (await f.post("action", { ...submission, confirmToken: preview.confirmToken })).json()).toEqual({ ok: true });
  expect(f.calls.map(({ input }) => input)).toEqual([submission, { ...submission, confirmed: true, fingerprint: "queue-v1" }]);
});

test("read-only nodes let people inspect queues and refuse submissions before the provider", async () => {
  const f = await boot({ readOnly: true });
  expect((await f.post("snapshot", { panel: "queues", queueId: "screen" })).status).toBe(200);
  const denied = await f.post("action", { ...submission, confirmToken: "ignored" });
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({ ok: false, error: "read-only node" });
  expect(f.calls).toEqual([]);
});
