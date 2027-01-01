import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tracker from "../plugins/tracker/plugin.ts";
import { trackerCommand } from "../src/tracker-cli.ts";
import { manualItem, TrackerStore } from "../src/tracker.ts";

const bin = join(import.meta.dir, "..", "bin", "acon.js");
const issue = "https://github.com/sample/alpha/issues/2147483648";
const cause = "GitHub number exceeds the API limit";
const removeCommand = "acon tracker remove URL --apply";
let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "acon-tracker-range-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

function invoke(...args: string[]) {
  return Bun.spawnSync([process.execPath, bin, "tracker", ...args], {
    env: { HOME: home, AGENTHUB_HOME: home, PATH: home }, stdout: "pipe", stderr: "pipe",
  });
}

for (const url of [issue, issue.replace("/issues/", "/pull/")]) {
  for (const args of [["refresh", url], ["refresh", url, "--apply"], ["move", url, "Done"], ["add", url], ["add", url, "--title", "Local"]]) {
    test("tracker refuses before opening the board: " + args.join(" "), () => {
      const result = invoke(...args);
      expect(result.exitCode).toBe(2);
      expect(result.stderr.toString()).toContain(cause + ". Check the issue or PR URL.");
      if (args[0] === "add") expect(result.stderr.toString()).not.toContain(removeCommand);
      else expect(result.stderr.toString()).toContain(removeCommand);
      expect(result.stderr.toString()).toContain("acon help tracker");
      expect(existsSync(join(home, "console"))).toBe(false);
    });
  }
}

test("direct tracker refresh refuses an oversized target before opening the board", async () => {
  await expect(trackerCommand(home, ["refresh", issue], new Set(["--apply"]), {}, async () => {
    throw new Error("unexpected GitHub read");
  })).rejects.toThrow(cause);
  expect(existsSync(join(home, "console", "tracker", "board.sqlite"))).toBe(false);
});

test("a panel add refuses an oversized issue before offering a write", async () => {
  const plugin = await tracker.open({ home, log() {} });
  try {
    expect(await plugin.action({ action: "add", url: issue, title: "Local" }))
      .toMatchObject({ ok: false, error: cause + ". Check the issue or PR URL." });
    expect(await plugin.snapshot({ panel: "tracker", after: 0 })).toMatchObject({ items: [] });
  } finally { await plugin.close?.(); }
});

test("tracker accepts the largest GitHub number", () => {
  const url = issue.replace("2147483648", "2147483647");
  expect(invoke("add", url, "--title", "Boundary").exitCode).toBe(0);
  expect(invoke("move", url, "Done").exitCode).toBe(0);
});

function seedLegacyRow() {
  const store = new TrackerStore(home);
  try { store.importItems([manualItem(issue, "Legacy")]); }
  finally { store.close(); }
}

test("a panel move refuses a legacy oversized row and explains how to remove it", async () => {
  seedLegacyRow();
  const plugin = await tracker.open({ home, log() {} });
  try {
    const before = await plugin.snapshot({ panel: "tracker", after: 0 });
    expect(before).toMatchObject({ items: [{ url: issue, status: "Todo" }] });
    expect(await plugin.action({ action: "move", url: issue, status: "Done" }))
      .toMatchObject({ ok: false, error: expect.stringContaining(removeCommand) });
    expect(await plugin.snapshot({ panel: "tracker", after: 0 })).toEqual(before);
  } finally { await plugin.close?.(); }
});

test("legacy oversized rows stay readable and removable so bulk refresh can resume", () => {
  seedLegacyRow();
  expect(invoke("list").stdout.toString()).toContain(issue);
  const blocked = invoke("refresh");
  expect(blocked.exitCode).toBe(1);
  expect(blocked.stderr.toString()).toContain(cause);
  expect(blocked.stderr.toString()).toContain(issue);
  expect(blocked.stderr.toString()).toContain(removeCommand);
  expect(invoke("remove", issue, "--apply").exitCode).toBe(0);
  const result = invoke("refresh", "--json");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toMatchObject({ total: 0 });
});
