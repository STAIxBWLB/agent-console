import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ConsoleContext } from "../src/contract.ts";
import { registerConsoleConformance } from "../src/conformance.ts";
import { dispatchPrincipalAction, dispatchPrincipalSnapshot, loadPlugins, pluginDir, readWorkspace, scanPlugins, withoutWorkspace, workspaceFile } from "../src/plugins.ts";
import { startServer } from "../src/server.ts";
import { createDemoPlugin } from "./fixtures/demo-plugin.ts";

const SOURCE = `import { readFile } from "node:fs/promises";
import { join } from "node:path";
export default {
  manifest: { api: 1, tool: "wsp", version: "1.0.0", title: "Workspace probe", panels: [{ id: "probe", title: "Probe" }],
    capabilities: { principal: { tools: [{ name: "wsp.status", description: "Read status", inputSchema: { type: "object" }, readOnly: true }] } } },
  async open(ctx) {
    globalThis.__wspContext = ctx;
    const set = Boolean(ctx.workspace);
    return { assets: { js: "export default () => ({})" }, async snapshot(input) { if (input.missing) await readFile(join(ctx.workspace, "missing")); return { set }; }, async action() { return { ok: true }; },
      async principalSnapshot() { return { set }; }, async principalAction() { return { ok: true, set }; } };
  },
};
`;
const opened = () => (globalThis as { __wspContext?: ConsoleContext }).__wspContext!;
const homes: string[] = [];
const temp = (name: string) => { const dir = realpathSync(mkdtempSync(join(tmpdir(), name))); homes.push(dir); return dir; };
afterAll(() => { for (const dir of homes) {
  const workspaces = dirname(workspaceFile(dir, "wsp"));
  if (existsSync(workspaces)) chmodSync(workspaces, 0o700); // one case takes the search permission away
  rmSync(dir, { recursive: true, force: true });
} });

/** A home with one registered plugin in its own package, so every test imports a new module path. */
function stage(workspace?: unknown): { home: string; file: string } {
  const home = temp("acon-ws-");
  const pkg = join(home, "package");
  mkdirSync(pkg, { mode: 0o700 });
  writeFileSync(join(pkg, "package.json"), "{}", { mode: 0o600 });
  const module = join(pkg, "plugin.js");
  writeFileSync(module, SOURCE, { mode: 0o600 });
  mkdirSync(pluginDir(home), { recursive: true, mode: 0o700 });
  writeFileSync(join(pluginDir(home), "wsp.json"), JSON.stringify({ api: 1, tool: "wsp", module, sha256: createHash("sha256").update(SOURCE).digest("hex") }), { mode: 0o600 });
  const file = workspaceFile(home, "wsp");
  if (workspace !== undefined) {
    mkdirSync(dirname(file), { mode: 0o700 });
    writeFileSync(file, typeof workspace === "string" ? workspace : JSON.stringify(workspace), { mode: 0o600 });
  }
  return { home, file };
}
async function open(home: string) {
  const lines: string[] = [];
  const entries = await loadPlugins(scanPlugins(home), { home, log: (line) => lines.push(line) });
  expect(entries.map((entry) => entry.status)).toEqual(["ready"]);
  return { entry: entries[0]!, lines, ctx: opened() };
}
async function acon(home: string, ...args: string[]) {
  const proc = Bun.spawn([process.execPath, join(import.meta.dir, "..", "bin", "acon.js"), "plugins", ...args], { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, AGENTHUB_HOME: home, LANG: "en_US.UTF-8", COLUMNS: "200" }, stdout: "pipe", stderr: "pipe" });
  const [code, out] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
  expect(code).toBe(0);
  return out;
}

describe("plugin workspace (#203)", () => {
  test("a valid file gives the plugin the resolved path", async () => {
    const target = temp("acon-ws-target-");
    const link = join(temp("acon-ws-link-"), "link");
    symlinkSync(target, link);
    const { home } = stage({ api: 1, workspace: link });
    const { ctx, lines } = await open(home);
    expect(ctx.workspace).toBe(target);
    expect(ctx.features).toContain("workspace");
    expect(lines).toEqual([]);
    expect(JSON.parse(await acon(home, "--json")).plugins[0]).not.toHaveProperty("workspaceProblem");
  });

  test("`..` after a link is resolved as the system does, not by dropping the link", async () => {
    const parent = temp("acon-ws-parent-");
    mkdirSync(join(parent, "child"));
    const link = join(temp("acon-ws-link-"), "link");
    symlinkSync(join(parent, "child"), link);
    const { home } = stage({ api: 1, workspace: `${link}/..` });
    expect(readWorkspace(home, "wsp")).toEqual({ path: parent });
  });

  test("no file means no workspace and no problem", async () => {
    const { home } = stage();
    const { ctx, lines } = await open(home);
    expect(ctx).not.toHaveProperty("workspace");
    expect(ctx.features).toContain("workspace");
    expect(lines).toEqual([]);
    expect(await acon(home)).not.toContain("no workspace is passed");
  });

  const target = temp("acon-ws-secret-");
  const valid = { api: 1, workspace: target };
  const cases: [string, unknown, string, ((file: string) => void)?][] = [
    ["a relative path", { api: 1, workspace: "some/dir" }, "workspace must be an absolute path"],
    ["a missing directory", { api: 1, workspace: join(target, "gone") }, "workspace is not an existing directory"],
    ["a missing directory followed by ..", { api: 1, workspace: `${target}/gone/..` }, "workspace is not an existing directory"],
    ["a file in place of the directory", { api: 1, workspace: import.meta.path }, "workspace is not an existing directory"],
    ["an unknown key", { ...valid, extra: true }, "workspace file has an unknown key; only api and workspace are allowed"],
    ["a file writable by others", valid, "workspace file is writable by others", (file) => chmodSync(file, 0o666)],
    ["a directory writable by others", valid, "console/workspaces is writable by others", (file) => chmodSync(dirname(file), 0o777)],
    ["a directory without search permission", valid, "console/workspaces cannot be read", (file) => chmodSync(dirname(file), 0o600)],
    ["a file without read permission", valid, "workspace file cannot be read", (file) => chmodSync(file, 0o000)],
    ["an oversized file", JSON.stringify(valid) + " ".repeat(64 * 1024), "workspace file is larger than 64 KiB"],
    ["a symlink", valid, "workspace file is not a regular file", (file) => { const real = `${file}.real`; writeFileSync(real, readFileSync(file), { mode: 0o600 }); rmSync(file); symlinkSync(real, file); }],
    ["broken JSON", `{"api": 1, "workspace": "${target}"`, "workspace file is not valid JSON"],
    ["a JSON array", [target], "workspace file must be a JSON object"],
    ["no api", { workspace: target }, "workspace file: api is required"],
    ["another api", { api: 2, workspace: target }, "workspace file: unsupported api 2; this console speaks api 1"],
  ];
  for (const [name, body, problem, change] of cases) test(`${name} is named and the plugin still opens`, async () => {
    const { home, file } = stage(body);
    change?.(file);
    const { ctx, lines } = await open(home);
    expect(ctx).not.toHaveProperty("workspace");
    const next = problem.startsWith("console/workspaces") ? `Make ${dirname(file)} a directory that you own with mode 0700, then restart acon` : `Correct or remove ${file}, then restart acon`;
    expect(lines).toEqual([`wsp: no workspace is passed: ${problem}. ${next}`]);
    const [json, text] = await Promise.all([acon(home, "--json"), acon(home)]);
    expect(JSON.parse(json).plugins[0]).toMatchObject({ status: "verified", workspaceProblem: { message: problem, next } });
    expect(text).toContain(`wsp: no workspace is passed: ${problem}`);
    for (const output of [json, text, ...lines]) expect(output).not.toContain(target);
  });

  test("a running console keeps the workspace it opened with; the next start reads the change", async () => {
    const first = temp("acon-ws-first-");
    const second = temp("acon-ws-second-");
    const { home, file } = stage({ api: 1, workspace: first });
    const { entry } = await open(home);
    writeFileSync(file, JSON.stringify({ api: 1, workspace: second }));
    const again = await loadPlugins(scanPlugins(home), { home, log: () => {} }, [entry]);
    expect(again[0]).toBe(entry);
    expect(opened().workspace).toBe(first);
    expect(readWorkspace(home, "wsp")).toEqual({ path: second });
  });

  test("no response of the server contains the path", async () => {
    const { home } = stage(valid);
    const { entry, ctx } = await open(home);
    expect(ctx.workspace).toBe(target);
    const principal = [await dispatchPrincipalSnapshot(entry, { principal: "p1", panel: "probe" }), await dispatchPrincipalAction(entry, { principal: "p1", tool: "wsp.status", input: {} }, "node")];
    expect(principal).toEqual([{ set: true }, { ok: true, set: true }]);
    expect(JSON.stringify(entry)).not.toContain(target);
    const server = startServer({ plugins: [entry], version: "t", pluginsDir: pluginDir(home), log() {} });
    try {
      const post = (path: string, body: unknown, cookie?: string) => fetch(server.origin + path, { method: "POST", headers: { Origin: server.origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
      const session = await post("/session", { ticket: server.issue().split("#")[1]! });
      const cookie = session.headers.get("set-cookie")!.split(";")[0]!;
      const snapshot = await (await post(`/p/${entry.ref}/snapshot`, { panel: "probe", after: 0 }, cookie)).text();
      expect(snapshot).toContain('"set":true');
      const tools = await (await post("/tools", {}, cookie)).text();
      expect(tools).toContain("Workspace probe");
      // A plugin that lets a file system error escape: the path is in its message, and the server lists errors in /tools.
      const failed = await post(`/p/${entry.ref}/snapshot`, { panel: "probe", after: 0, missing: true }, cookie);
      expect(failed.status).toBe(502);
      const errors = await (await post("/tools", {}, cookie)).text();
      expect(errors).toContain("<workspace>/missing");
      for (const body of [snapshot, tools, await failed.text(), errors]) expect(body).not.toContain(target);
    } finally { await server.stop(); }
  });

  test("a workspace behind a closed directory is an access problem", () => {
    const closed = temp("acon-ws-closed-");
    mkdirSync(join(closed, "inner"));
    const { home, file } = stage({ api: 1, workspace: join(closed, "inner") });
    chmodSync(closed, 0o600);
    try {
      expect(readWorkspace(home, "wsp")).toEqual({ problem: { message: "workspace cannot be opened by the account that runs acon", next: `Give that account access to the directory named in ${file}, then restart acon` } });
    } finally { chmodSync(closed, 0o700); }
  });

  test("a workspace in the caller's context is not passed on", async () => {
    const { home } = stage();
    await loadPlugins(scanPlugins(home), { home, log: () => {}, workspace: target });
    expect(opened()).not.toHaveProperty("workspace");
  });

  test("an error text loses a workspace that lies inside an earlier one", async () => {
    const outer = temp("acon-ws-outer-");
    const inner = join(outer, "inner");
    mkdirSync(inner);
    for (const workspace of [outer, inner]) await open(stage({ api: 1, workspace }).home);
    expect(withoutWorkspace("wsp", `ENOENT: open '${inner}/x'`)).toBe("ENOENT: open '<workspace>/x'");
    expect(withoutWorkspace("other", inner)).toBe(inner);
  });

  for (const kit of ["acon-0-2", "acon-0-3"]) test(`${kit} loads the same home unchanged`, async () => {
    const root = dirname(dirname(Bun.resolveSync(`${kit}/conformance`, import.meta.dir)));
    const old = await import(join(root, "src", "plugins.ts")) as { scanPlugins: typeof scanPlugins; loadPlugins: typeof loadPlugins };
    const { home } = stage(valid);
    const lines: string[] = [];
    const scan = old.scanPlugins(home);
    expect(scan.error).toBeUndefined();
    expect(scan.entries).toHaveLength(1);
    const entries = await old.loadPlugins(scan, { home, log: (line) => lines.push(line) });
    expect(entries.map((entry) => entry.status)).toEqual(["ready"]);
    expect(opened()).not.toHaveProperty("workspace");
    expect(opened().features).not.toContain("workspace");
    expect(lines).toEqual([]);
  });
});

// The kit passes the option on. The suite also opens the plugin as an older console, with neither features nor a workspace.
const probe = createDemoPlugin();
const demoOpen = probe.open;
probe.open = (ctx) => { expect(ctx.workspace).toBe(ctx.features ? tmpdir() : undefined); return demoOpen(ctx); };
registerConsoleConformance(probe, { workspace: tmpdir() });
