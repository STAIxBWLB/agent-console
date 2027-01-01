import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { runInNewContext } from "node:vm";
import { createFleet, type Fleet } from "../shell/fleet.js";
import { runTui } from "../src/tui.ts";

const ready = { tool: "ahub", status: "ready" };

test("static Fleet keeps transport guidance for unavailable tools and rejected snapshots", async () => {
  const source = (file: string) => readFileSync(new URL("../shell/" + file, import.meta.url), "utf8");
  const shell = source("shell.js");
  const setup = shell.slice(shell.indexOf("function fleetSources()"), shell.indexOf("const queuesView ="));
  const transport = source("static.js").replace(/^import .*;$/gm, "").replace(/^export /gm, "");
  const metadata = source("snapshot-headers.js").replace(/^export /gm, "");
  const nodes = ["offline", "denied", "slow", "expired", "refused"].map(id => ({ id, url: "https://" + id + ".example" }));
  const { fleet, details } = await runInNewContext(`(async () => {
    ${metadata}
    ${transport}
    const staticTransport = createStaticTransport({ api: 1, nodes });
    const state = (await staticTransport.tools()).data;
    const post = (path, body, headers) => staticTransport.post(path, body, new Map(), headers);
    ${setup}
    return { fleet: fleetView.fleet, details: staticTransport.nodes };
  })()`, {
    URL, nodes, createFleet, createFleetView: (_el: unknown, options: unknown) => options,
    $: () => null, h: null, icon: null, readOnly: () => false,
    AbortSignal: { timeout: () => ({ aborted: false }) },
    fetch: async (input: string, init: { signal: { aborted: boolean } }) => {
      const { hostname, pathname } = new URL(input);
      if (hostname === "offline.example") throw new TypeError("offline");
      if (pathname === "/session") return Response.json({ resourceToken: "a".repeat(64), expiresIn: 3600000 });
      if (pathname === "/tools" && hostname === "slow.example") {
        init.signal.aborted = true;
        throw new DOMException("timeout", "TimeoutError");
      }
      if (pathname === "/tools" && hostname !== "denied.example") return Response.json({ tools: [ready] });
      return Response.json({ error: "Authentication required" }, { status: hostname === "refused.example" ? 403 : 401 });
    },
  }) as { fleet: Fleet; details: { id: string; status: string; detail: string }[] };
  const { errors } = await fleet.refresh();
  expect(details.map(n => n.status)).toEqual(["offline", "unauthorized", "slow", "unauthorized", "unauthorized"]);
  expect(errors).toHaveLength(details.length);
  for (const node of details) {
    const snapshot = node.id === "expired" || node.id === "refused";
    const prefix = snapshot ? "" : "Hub is " + (node.status === "slow" ? "unavailable" : node.status) + ": ";
    expect(errors).toContain(node.id + ":ahub: " + prefix + node.detail);
  }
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
    worker1: { state: "busy", queued: 123, needsReview: 34 },
    worker2: { state: "busy", queued: 123, needsReview: 34 },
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

    output.columns = 20;
    output.emit("resize");
    expect(text).toMatch(/worker1 +busy/);
    expect(text).toMatch(/worker2 +busy/);
    expect(text.split("\r\n").every(s => Bun.stringWidth(s) < 20)).toBe(true);
  } finally {
    input.emit("end");
    await done;
  }
});
