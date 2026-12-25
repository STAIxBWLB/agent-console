import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actionsFor, createFleet, filterRows, stateLabel, type Post, type Source } from "../shell/fleet.js";
import { localFleet } from "../src/fleet-client.ts";
import { startServer } from "../src/server.ts";
import plugin, { projects } from "./fixtures/fleet-plugin.ts";

const source: Source = { tool: "ahub", status: "ready", capabilities: { actions: ["send", "pause", "resume", "propose"] } };
const listing = (rows: unknown[]) => ({ status: 200, data: { ok: true, projects: rows } });
const yes = async () => true;

test("a single listing projects a large fleet, filters and coalesces concurrent readers", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...projects[0], id: "p" + i, root: "/work/repo-" + i,
    peers: Object.fromEntries(Array.from({ length: 10 }, (_, n) => ["worker-" + i + "-" + n, { state: n ? "idle" : "busy" }])) }));
  let calls = 0;
  const fleet = createFleet(() => [source], async (path, input) => {
    calls++;
    expect(path).toBe("/p/ahub/snapshot");
    expect(input).toEqual({ panel: "board" });
    return listing(rows);
  });
  const [a, b] = await Promise.all([fleet.refresh(), fleet.refresh()]);
  expect(a).toBe(b);
  expect(calls).toBe(1);
  expect(a.totals).toMatchObject({ projects: 100, peers: 1000, busy: 100 });
  expect(filterRows(a.rows, "WORKER-74-9", "busy").map((r) => r.name)).toEqual(["repo-74"]);
  expect(filterRows(a.rows, "", "stopped")).toEqual([]);
});

test("nodes, identical names, task states, source failures and incomplete listings remain distinct", async () => {
  const nodes = Array.from({ length: 7 }, (_, i) => ({ ...source, node: "n" + i, rawTool: "ahub", tool: "n" + i + ":ahub" }));
  let active = 0, peak = 0, fail = false;
  const fleet = createFleet(() => nodes, async (path) => {
    peak = Math.max(peak, ++active);
    await Bun.sleep(1);
    active--;
    if (fail && path.includes("n0:")) throw new Error("offline");
    return listing(projects);
  });
  const a = await fleet.refresh();
  expect(peak).toBeLessThanOrEqual(4);
  expect(new Set(a.rows.map((r) => r.key)).size).toBe(28);
  expect(filterRows(a.rows, "riverside", "running")).toHaveLength(7);
  expect(filterRows(a.rows, "", "attention")).toHaveLength(14);
  fail = true;
  const b = await fleet.refresh();
  expect(b.errors).toHaveLength(1);
  expect(b.totals.running).toBe(12);
  expect(filterRows(b.rows, "n0", "running")).toHaveLength(0);
  expect(b.rows.filter((r) => r.stale && !r.actions.length)).toHaveLength(4);
  for (const [sources, rows, n] of [[[source], [], 0], [[], [], 1], [[source], [projects[0], projects[0]], 1]] as const) {
    const data = await createFleet(() => [...sources], async () => listing([...rows])).refresh();
    expect(data.errors).toHaveLength(n);
    expect(data.rows).toHaveLength(0);
  }
});

test("real console session keeps confirmation authority on the server and selects one peer", async () => {
  const provider = await plugin.open({ home: "", log() {} });
  const requests: Record<string, unknown>[] = [];
  const action = provider.action;
  provider.action = async (input, meta) => { requests.push(input); return action(input, meta); };
  let now = 0;
  const server = startServer({ now: () => now, idleMs: false, plugins: [{ tool: "ahub", file: "ahub.json", status: "ready", manifest: plugin.manifest, provider }],
    pluginsDir: "", version: "test", log() {} });
  try {
    const fleet = await localFleet(server, false);
    now += 65 * 60_000;
    expect(server.checkIdle()).toBe(false);
    const inv = await fleet.refresh();
    expect(inv.totals).toEqual({ projects: 4, running: 2, busy: 2, peers: 5, queued: 4, attention: 2 });
    const row = inv.rows[0]!;
    expect(row.id).toBe("p1");
    expect(actionsFor(row, "worker")).toEqual(["send", "pause", "propose"]);
    expect(actionsFor(row, "reviewer")).toEqual(["send", "resume", "propose"]);
    const previews: string[] = [];
    expect((await fleet.execute(row, "send", "planner", "hello", async (p) => {
      previews.push(p.target + " " + p.text);
      return true;
    })).ok).toBe(true);
    expect(previews).toHaveLength(2);
    expect(previews[1]).toContain("run-one");
    expect(previews[1]).toContain("Send as the signed-in operator.");
    const target = { projectId: "p1", instanceId: "run-one" };
    const sent = { ...target, action: "send", body: "hello", to: ["planner"] };
    expect(requests).toEqual([sent, { ...sent, confirmed: true, fingerprint: "fixture" }]);
    for (const [verb, peer] of [["pause", "worker"], ["resume", "reviewer"], ["propose", ""]] as const)
      expect((await fleet.execute(row, verb, peer, "New task", yes)).ok).toBe(true);
    expect(requests.slice(2)).toEqual([{ ...target, action: "pause", peer: "worker" },
      { ...target, action: "resume", peer: "reviewer" }, { ...target, action: "propose", class: "implement", title: "New task" }]);
    const ro = await localFleet(server, true);
    const locked = (await ro.refresh()).rows[0]!;
    expect(actionsFor(locked, "worker")).toEqual([]);
    expect((await ro.execute(locked, "send", "worker", "hello", yes)).ok).toBe(false);
    expect(requests).toHaveLength(5);
  } finally { await server.stop(); }
});

test("drift replaces the preview and requires another decision and target check", async () => {
  for (const choice of ["accept", "cancel", "restart", "disconnect"]) {
    const tokens: unknown[] = [];
    let restarted = false;
    const fleet = createFleet(() => [source], async (path, input) => {
      if (path.endsWith("/snapshot")) return listing(restarted ? [] : projects);
      tokens.push(input.confirmToken);
      if (tokens.length === 1) return { status: 200, data: { needsConfirm: true, confirmToken: "first",
        preview: ["Old plan"], warnings: ["Old warning"], confirmText: "old" } };
      if (tokens.length === 2) return { status: 200, data: { needsConfirm: true, changed: true, confirmToken: "second",
        preview: ["New plan"], warnings: ["New warning"], confirmText: "new" } };
      if (choice === "disconnect") throw new Error("connection lost");
      return { status: 200, data: { ok: true } };
    });
    const row = (await fleet.refresh()).rows[0]!;
    const previews: { text: string; confirmText?: string }[] = [];
    const result = await fleet.execute(row, "send", "worker", "hello", async preview => {
      previews.push(preview);
      if (previews.length < 3) return true;
      restarted = choice === "restart";
      return choice !== "cancel";
    });
    expect(previews).toHaveLength(3);
    expect(previews[2]?.confirmText).toBe("new");
    expect(previews[2]?.text).toContain("changed");
    expect(previews[2]?.text).toContain("hello");
    expect(previews[2]?.text).toContain("New plan");
    expect(previews[2]?.text).toContain("New warning");
    expect(previews[2]?.text).not.toContain("Old");
    expect(tokens).toEqual(choice === "cancel" || restarted ? [undefined, "first"] : [undefined, "first", "second"]);
    expect(result.ok).toBe(choice === "accept");
    if (choice === "disconnect") expect(result.message).toContain("unknown");
  }
});

test("confirmation never retargets after a restart, removal, revoked authority or failed refresh", async () => {
  for (const change of ["instance", "peer", "project", "readOnly", "ref", "failure", "cancel"]) {
    let writes = 0, changed = false;
    const fleet = createFleet(() => [{ ...source, ref: changed && change === "ref" ? "v2" : "v1", readOnly: changed && change === "readOnly" }],
      async (path) => {
        if (path.endsWith("action")) writes++;
        if (changed && change === "failure") throw new Error("offline");
        return listing(changed && change === "project" ? [] : [{ ...projects[0],
          ...(changed && change === "instance" ? { instanceId: "new" } : {}),
          ...(changed && change === "peer" ? { peers: {} } : {}) }]);
      });
    const row = (await fleet.refresh()).rows[0]!;
    for (const [peer, body] of [["", "hello"], ["missing", "hello"], ["worker", " "]] as const)
      expect((await fleet.execute(row, "send", peer, body, yes)).ok).toBe(false);
    expect((await fleet.execute(row, "send", "worker", "hello", async () => { changed = true; return change !== "cancel"; })).ok).toBe(false);
    expect(writes).toBe(0);
  }
});

test("uncertain dispatch never retries, even if the operator submits twice", async () => {
  let writes = 0;
  const post: Post = async (path) => {
    if (path.endsWith("/snapshot")) return listing(projects);
    writes++;
    throw new Error("transport lost");
  };
  const fleet = createFleet(() => [source], post);
  const row = (await fleet.refresh()).rows[0]!;
  const submit = () => fleet.execute(row, "pause", "worker", "", yes);
  const [first, second] = await Promise.all([submit(), submit()]);
  expect(first.message).toContain("unknown");
  expect(second.ok).toBe(false);
  expect(writes).toBe(1);
});

test("piped CLI reads a single finite inventory from the registered fixture", () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-test-"));
  try {
    const folder = join(dir, "console", "plugins"), module = join(import.meta.dir, "fixtures", "fleet-plugin.ts");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const sha256 = createHash("sha256").update(readFileSync(module)).digest("hex");
    writeFileSync(join(folder, "ahub.json"), JSON.stringify({ api: 1, tool: "ahub", module, sha256 }), { mode: 0o600 });
    for (const flags of [[], ["--json"]]) {
      const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/acon.js"), "tui", ...flags],
        { env: { AGENTHUB_HOME: dir, PATH: process.env.PATH }, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 8000 });
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      const text = result.stdout.toString();
      expect(text).not.toContain(String.fromCharCode(27));
      if (flags.length) expect(JSON.parse(text).totals.projects).toBe(4);
      else expect(text).toContain("riverside");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a provider timeout or a dropped Hub connection is not a definitive refusal", async () => {
  for (const error of ["no answer from the hub within 10 s", "hub connection closed"]) {
    const fleet = createFleet(() => [source], async (path) => path.endsWith("action")
      ? { status: 200, data: { ok: false, error } } : listing(projects));
    const row = (await fleet.refresh()).rows[0]!;
    expect((await fleet.execute(row, "pause", "worker", "", yes)).message).toContain("Outcome unknown");
  }
});

test("a late preflight cannot dispatch after navigation or revocation, or poll unrelated nodes", async () => {
  for (const change of ["close", "revoke", "ref", "readOnly", "remove"]) {
    const local = { ...source, ref: "old", readOnly: false };
    const other = { ...source, node: "other", tool: "other:ahub", rawTool: "ahub" };
    let sources = [local, other], preflight = false, active = true;
    const paths: string[] = [];
    const fleet = createFleet(() => sources, async (path) => {
      if (preflight) {
        paths.push(path);
        if (change === "close") active = false;
        if (change === "remove") sources = [other];
        if (change === "readOnly") local.readOnly = true;
        if (change === "ref") local.ref = "new";
        if (change === "revoke") local.capabilities = { actions: [] };
      }
      return listing(projects);
    });
    const row = (await fleet.refresh()).rows.find((r) => r.id === "p1" && r.tool === "ahub")!;
    preflight = true;
    const result = await fleet.execute(row, "send", "worker", "test", yes, () => active);
    expect(result.ok).toBe(false);
    expect(paths).toEqual(["/p/ahub/snapshot"]);
  }
});

test("unavailable Hub reports a safe cause and recovery instructions", async () => {
  for (const reason of ["module changed\nrun ahub setup", ""]) {
    const fleet = createFleet(() => [{ tool: "ahub", status: "stale", reason }], async () => listing([]));
    expect((await fleet.refresh()).errors[0]).toContain(reason ? "module changed run ahub setup" : "acon plugins");
  }
});

test("Fleet reports an invalid plugin directory in text and JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-scan-"));
  try {
    mkdirSync(join(dir, "console"));
    writeFileSync(join(dir, "console", "plugins"), "");
    for (const flags of [[], ["--json"]]) {
      const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/acon.js"), "tui", ...flags],
        { env: { AGENTHUB_HOME: dir, PATH: process.env.PATH }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode).toBe(1);
      const errors = flags.length ? JSON.parse(result.stdout.toString()).errors.join(" ") : result.stderr.toString();
      expect(errors).toContain("plugin path is not a directory");
      expect(errors).toContain("acon plugins");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("interactive failures print diagnostics only after restoring the screen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-pty-"));
  try {
    const folder = join(dir, "console", "plugins"), module = join(dir, "plugin.ts");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const code = readFileSync(join(import.meta.dir, "fixtures", "fleet-plugin.ts"), "utf8")
      .replace("return { ok: true, projects };", 'throw new Error("fixture failure");');
    writeFileSync(module, code, { mode: 0o600 });
    const sha256 = createHash("sha256").update(code).digest("hex");
    writeFileSync(join(folder, "ahub.json"), JSON.stringify({ api: 1, tool: "ahub", module, sha256 }), { mode: 0o600 });
    let screen = "";
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../bin/acon.js"), "tui"], {
      env: { AGENTHUB_HOME: dir, PATH: process.env.PATH }, timeout: 4000,
      terminal: { cols: 160, rows: 24, data(term, bytes) {
        screen += Buffer.from(bytes).toString();
        if (screen.includes("could not refresh")) term.write("q");
      } },
    });
    try { expect(await child.exited).toBe(0); } finally { child.terminal?.close(); }
    const restored = screen.indexOf("[?1049l");
    expect(restored).toBeGreaterThan(0);
    expect(screen.indexOf("fixture failure")).toBeGreaterThan(restored);
    expect(screen).not.toContain("details are in System");
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 6000);

test("only listed offline peers can queue a message or change a hidden pause", async () => {
  const writes: Record<string, unknown>[] = [];
  const peers = { worker: { state: "offline" }, other: { state: "unknown" } };
  const fleet = createFleet(() => [source], async (path, input) => {
    if (path.endsWith("/snapshot")) return listing([{ ...projects[0], peers }]);
    writes.push(input);
    return { status: 200, data: { ok: true } };
  });
  const row = (await fleet.refresh()).rows[0]!;
  for (const verb of ["send", "pause", "resume"] as const) {
    for (const peer of ["other", "missing"])
      expect((await fleet.execute(row, verb, peer, "hello", yes)).ok).toBe(false);
    let text = "";
    expect((await fleet.execute(row, verb, "worker", "hello", async preview => {
      text = preview.text;
      return true;
    })).ok).toBe(true);
    expect(text).toContain("offline");
    if (verb === "send") expect(text).toContain("queue");
  }
  expect(writes).toHaveLength(3);
  expect(writes[0]).toMatchObject({ action: "send", to: ["worker"], body: "hello" });
  expect(writes[1]).toMatchObject({ action: "pause", peer: "worker" });
  expect(writes[2]).toMatchObject({ action: "resume", peer: "worker" });
  peers.worker.state = "idle";
  expect((await fleet.execute(row, "send", "worker", "hello", yes)).ok).toBe(false);
  expect(writes).toHaveLength(3);
});

test("Fleet uses sentence case for known and new task states", () => {
  expect(["in_progress", "in_review", "awaiting_peer_response"].map(stateLabel))
    .toEqual(["In progress", "In review", "Awaiting peer response"]);
});
