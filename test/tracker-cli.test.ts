import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "../src/cli.ts";
import { scanPlugins } from "../src/plugins.ts";
import { trackerCommand } from "../src/tracker-cli.ts";
import { TrackerStore } from "../src/tracker.ts";

const homes: string[] = [];
const ref = "https://github.com/sample/alpha/issues/42";
const bin = join(import.meta.dir, "..", "bin", "acon.js");
function scratch() {
  const home = mkdtempSync(join(tmpdir(), "acon-tracker-cli-"));
  homes.push(home);
  return home;
}
function invoke(home: string, ...args: string[]) {
  // No gh, no external home and no credential helpers in offline CLI tests.
  return Bun.spawnSync([process.execPath, bin, "tracker", ...args], {
    env: { HOME: home, AGENTHUB_HOME: home, PATH: home }, stdout: "pipe", stderr: "pipe",
  });
}
function cli(home: string, ...args: string[]) {
  const result = invoke(home, ...args, "--json");
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout.toString());
}
afterEach(() => { for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true }); });

function refused(home: string, cause: string, ...args: string[]) {
  const result = invoke(home, ...args);
  expect(result.exitCode).toBe(2);
  expect(result.stdout.toString()).toBe("");
  expect(result.stderr.toString()).toContain(cause);
  expect(result.stderr.toString()).toContain("acon help tracker");
}

test("tracker refuses options as separate values without changing the board (#189)", () => {
  const home = scratch();
  expect(cli(home, "add", ref, "--title=--json").item.title).toBe("--json");
  const before = cli(home, "list");
  const other = "https://github.com/sample/alpha/pull/43";
  refused(home, "--title received option --json. Use --title=--json", "add", other, "--title", "--json");
  refused(home, "--title received option --json", "add", other, "--title", "--json", "text", "--help");
  refused(home, "--repo received option --json", "list", "--repo", "--json");
  refused(home, "--status received option --query", "list", "--status", "--query", "text");
  refused(home, "--query received option --status", "list", "--query", "--status=Todo");
  for (const flag of ["--help", "-h", "--apply", "--ascii", "--color=never"]) {
    refused(home, `--title received option ${flag.split("=")[0]}`, "add", other, "--title", flag, "text");
  }
  expect(cli(home, "list")).toEqual(before);
  expect(cli(home, "list", "--query", "--json-like").items).toEqual([]);
  expect(cli(home, "--help").help.command).toBe("tracker");
});

test("tracker help shows how to pass literal option text (#189)", () => {
  const result = invoke(scratch(), "--help", "--title");
  expect(result.exitCode).toBe(0);
  const help = result.stdout.toString();
  expect(help).toContain("--title=--json");
  expect(help).toContain("--query=--json");
});

test("tracker rejects supplied invalid targets before opening the store in preview or apply (#189)", () => {
  const home = scratch();
  expect(cli(home, "refresh")).toMatchObject({ applied: false, total: 0 });
  writeFileSync(join(home, "console"), "store must not open");
  for (const url of ["", "not-a-url"]) {
    refused(home, "Invalid reference", "refresh", url);
    refused(home, "Invalid reference", "refresh", url, "--apply");
    for (const args of [["add", url], ["remove", url, "--apply"], ["move", url, "Todo"]]) {
      expect(parse(["tracker", ...args])).toMatchObject({ error: expect.stringContaining("Invalid reference"), next: "acon help tracker" });
    }
  }
  expect(parse(["tracker", "import", ""])).toMatchObject({ error: expect.any(String), next: "acon help tracker" });
});

test("direct tracker refresh cannot broaden an empty target to the whole board (#189)", async () => {
  const home = scratch();
  cli(home, "add", ref, "--title", "Local item");
  const before = cli(home, "list");
  let calls = 0;
  for (const flags of [new Set<string>(), new Set(["--apply"])]) {
    await expect(trackerCommand(home, ["refresh", ""], flags, {}, async () => { calls++; return "null"; }))
      .rejects.toThrow("Invalid reference");
  }
  expect(calls).toBe(0);
  expect(cli(home, "list")).toEqual(before);
});

test("tracker input rejects ambiguous or misplaced options", () => {
  for (const args of [[], ["drop"], ["setup", ref], ["add"], ["list", "--apply"], ["move", ref, "Review"],
    ["refresh", "--query", "todo"], ["import"], ["add", ref, "--title", "x", "--title", "z"], ["remove"], ["remove", ref, "--title", "x"]]) {
    expect(parse(["tracker", ...args])).toMatchObject({ error: expect.any(String), next: "acon help tracker" });
  }
});

test("offline CLI and opt-in plugin share one board across restarts", async () => {
  const home = scratch();
  expect(cli(home, "list")).toMatchObject({ total: 0, items: [] });
  expect(cli(home, "setup")).toMatchObject({ applied: false });
  expect(existsSync(join(home, "console"))).toBe(false);
  expect(cli(home, "add", ref, "--title", "Shader review").item.status).toBe("Todo");
  expect(cli(home, "move", ref, "In Progress").item.status).toBe("In Progress");
  expect(cli(home, "add", ref.toUpperCase()).item).toMatchObject({ revision: 2, title: "Shader review" });
  expect(cli(home, "list", "--status", "In Progress", "--repo", "Sample/ALPHA", "--query", "#42 shader").items).toHaveLength(1);
  expect(cli(home, "list", "--status", "Done")).toMatchObject({ items: [], total: 1 });
  expect(scanPlugins(home).entries).toHaveLength(0);
  const result = cli(home, "setup", "--apply");
  expect(result.applied).toBe(true);
  // Exercise a real restart. The loader remembers package roots for the process lifetime.
  const proc = Bun.spawn([process.execPath, bin, "ui", "--no-open", "--json"], {
    env: { HOME: home, AGENTHUB_HOME: home, PATH: home }, stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
  try {
    const reader = proc.stdout.getReader();
    let line = "";
    while (!line.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) throw Error("Console exited before issuing a ticket");
      line += new TextDecoder().decode(chunk.value);
    }
    const { origin, url, plugins } = JSON.parse(line);
    expect(plugins).toMatchObject([{ tool: "tracker", status: "ready" }]);
    const post = (route: string, input: unknown, cookie = "") => fetch(origin + route, {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(input),
    });
    const session = await post("/session", { ticket: url.split("#")[1] });
    const cookie = session.headers.get("set-cookie")!.split(";")[0]!;
    const snapshot = await post("/p/tracker/snapshot", { panel: "tracker", after: 0 }, cookie);
    expect(await snapshot.json()).toMatchObject({ items: cli(home, "list").items });
    const move = { action: "move", url: ref, status: "Done" };
    const offer = await (await post("/p/tracker/action", move, cookie)).json() as { confirmToken: string };
    expect(offer.confirmToken).toBeString();
    const moved = await post("/p/tracker/action", { ...move, confirmToken: offer.confirmToken }, cookie);
    expect(await moved.json()).toMatchObject({ ok: true });
    expect(cli(home, "list", "--status", "Done").items).toHaveLength(1);
  } finally { proc.kill(); await proc.exited; }
  const other = JSON.stringify({ tool: "tracker", module: "/other/plugin.ts" });
  writeFileSync(result.file, other);
  await expect(trackerCommand(home, ["setup"], new Set(["--apply"]), {})).rejects.toThrow("different tracker");
  expect(readFileSync(result.file, "utf8")).toBe(other);
});

test("operator preview and apply keep project membership separate from later GitHub transitions", async () => {
  const home = scratch();
  const at = "2026-12-17T00:00:00Z";
  const issue = { __typename: "Issue", number: 42, title: "Review", state: "OPEN", repository: { nameWithOwner: "Sample/Alpha" },
    labels: { totalCount: 0, nodes: [] }, assignees: { totalCount: 0, nodes: [] }, createdAt: at, updatedAt: at, closedAt: null };
  const page = { data: { user: { login: "team", projectV2: { id: "p", number: 4, items: { totalCount: 1,
    nodes: [{ id: "x", type: "ISSUE", isArchived: false, fieldValueByName: { name: "In Progress" }, content: issue }],
    pageInfo: { hasNextPage: false, endCursor: null } } } } } };
  const project = (apply: boolean) => trackerCommand(home, ["import", "team/4"], new Set(apply ? ["--apply"] : []), {}, async () => JSON.stringify(page));
  expect(await project(false)).toMatchObject({ applied: false, added: 1 });
  expect(existsSync(join(home, "console"))).toBe(false);
  expect(await project(true)).toMatchObject({ applied: true, added: 1 });
  const store = new TrackerStore(home);
  try {
    const refresh = (apply: boolean) => trackerCommand(home, ["refresh"], new Set(apply ? ["--apply"] : []), {}, async (args) => {
      expect(args.join(" ")).not.toContain("projectV2");
      return JSON.stringify({ data: { r0: { issueOrPullRequest: { ...issue, state: "CLOSED", closedAt: at } } } });
    });
    expect(await refresh(false)).toMatchObject({ applied: false, moved: 1 });
    expect(store.get(ref)?.status).toBe("In Progress");
    expect(await refresh(true)).toMatchObject({ applied: true, moved: 1 });
    expect(await project(true)).toMatchObject({ added: 0, existing: 1 });
    expect(store.get(ref)).toMatchObject({ state: "CLOSED", status: "Done" });
    expect(await refresh(true)).toMatchObject({ updated: 0, moved: 0 });
    await expect(trackerCommand(home, ["refresh", ref], new Set(["--apply"]), {}, async () => "null")).rejects.toThrow();
    expect(store.get(ref)?.status).toBe("Done");
  } finally { store.close(); }
  const next = scratch();
  expect(await trackerCommand(next, ["add", ref], new Set(), {}, async () =>
    JSON.stringify({ data: { r0: { issueOrPullRequest: issue } } }))).toMatchObject({ item: { url: ref, title: "Review", state: "OPEN", status: "Todo" } });
});

test("remove previews without writing, deletes one local item with --apply and never calls gh", async () => {
  const home = scratch();
  await expect(trackerCommand(home, ["remove", ref], new Set(), {})).rejects.toThrow("Item is missing.");
  expect(existsSync(join(home, "console"))).toBe(false);
  cli(home, "add", ref, "--title", "Stale item");
  expect(cli(home, "remove", ref)).toMatchObject({ applied: false, item: { url: ref } });
  expect(cli(home, "list").total).toBe(1);
  expect(cli(home, "remove", ref, "--apply")).toMatchObject({ applied: true, item: { url: ref, title: "Stale item" } });
  expect(cli(home, "list").total).toBe(0);
  await expect(trackerCommand(home, ["remove", ref], new Set(["--apply"]), {})).rejects.toThrow("Item is missing.");
});
