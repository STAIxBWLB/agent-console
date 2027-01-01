import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { createFleet } from "../shell/fleet.js";
import { runTui } from "../src/tui.ts";

const ready = { tool: "ahub", status: "ready" };

test("static Fleet keeps the node's recovery guidance without appending a plugin hint", async () => {
  const offline = "Node is unreachable; start acon serve and check the node URL and network.";
  const unauthorized = "Authentication refused; enter this node's bearer token or sign in to its Access application, then reconnect.";
  const slow = "/tools took over 8 s; the node is reachable but busy. Its tools retry on their next poll.";
  const fleet = createFleet(() => [
    { tool: "b:ahub", rawTool: "ahub", status: "offline", reason: offline },
    { tool: "c:ahub", rawTool: "ahub", status: "unauthorized", reason: unauthorized },
    { tool: "d:ahub", rawTool: "ahub", status: "unavailable", reason: slow },
  ], async () => { throw new Error("Unexpected snapshot request"); });
  expect((await fleet.refresh()).errors).toEqual([
    "b:ahub: Hub is offline: " + offline,
    "c:ahub: Hub is unauthorized: " + unauthorized,
    "d:ahub: Hub is unavailable: " + slow,
  ]);
});

test("Fleet keeps one plugin hint for scan and source errors without a next step", async () => {
  const scan = createFleet(() => [], async () => { throw new Error("Unexpected request"); }, "Cannot scan plugins.");
  expect((await scan.refresh()).errors).toEqual(["Cannot scan plugins. Check acon plugins."]);
  const fleet = createFleet(() => [ready], async () => ({ status: 503, data: { error: "Listing failed!" } }));
  expect((await fleet.refresh()).errors).toEqual(["ahub: Listing failed. Check acon plugins."]);
});

test("Fleet preserves recovery steps when a ready source fails during the snapshot", async () => {
  for (const error of [
    "/p/ahub/snapshot took over 8 s; the node is reachable but busy. Its tools retry on their next poll.",
    "Node reachable but browser access refused; add this shell origin to acon serve --origin and check the Access CORS settings.",
    "Cannot load Hub. Check acon plugins.",
  ]) {
    const fleet = createFleet(() => [ready], async () => ({ status: 0, data: { ok: false, error } }));
    expect((await fleet.refresh()).errors).toEqual(["ahub: " + error]);
  }
});

test("compact Fleet detail keeps distinct peer IDs and leaves room for nonzero counts", async () => {
  const peers = {
    "codex-impl-1": { state: "idle" },
    "codex-impl-2": { state: "busy", queued: 12, needsReview: 34 },
    ["한".repeat(20)]: { state: "busy", queued: 12, needsReview: 34 },
  };
  const project = { id: "p1", instanceId: "one", state: "running", peers };
  const fleet = createFleet(() => [ready], async () => ({ status: 200, data: { projects: [project] } }));
  await fleet.refresh();
  const input = Object.assign(new EventEmitter(), { setRawMode() {}, pause() {}, resume() {} });
  let text = "";
  const output = Object.assign(new EventEmitter(), {
    columns: 45, rows: 24, write(frame: string) { text = stripVTControlCharacters(frame); },
  });
  const done = runTui(fleet, input as unknown as NodeJS.ReadStream, output as unknown as NodeJS.WriteStream);
  try {
    input.emit("data", Buffer.from("\r"));
    expect(text).toMatch(/> codex-impl-1 +idle/);
    expect(text).toMatch(/codex-impl-2 +busy q:12 !:34/);
    expect(text).toMatch(/한+~ +busy q:12 !:34/);
    expect(text.split("\r\n").every(s => Bun.stringWidth(s) < 45)).toBe(true);
  } finally {
    input.emit("end");
    await done;
  }
});
