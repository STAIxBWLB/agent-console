import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createFleet, type Source } from "../shell/fleet.js";

const shell = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");

test("a Fleet plugin keeps its route and the built-in area remains reachable", () => {
  const parser = shell.slice(shell.indexOf("function parseRoute()"), shell.indexOf("function route()"));
  const tool = { tool: "fleet", panels: [{ id: "own" }] };
  const route = (hash: string, plugin: boolean) => runInNewContext(parser + "\nparseRoute()", {
    NODE: "local", location: { hash }, URLSearchParams, panelsOf: () => tool.panels,
    toolById: (id: string) => plugin && id === "fleet" ? tool : undefined,
  });
  expect(route("#/local/fleet", false).area).toBe("fleet");
  expect(route("#/local/fleet", true)).toMatchObject({ area: "tool", tool: "fleet", panel: "own" });
  expect(route("#/local/~fleet", true).area).toBe("fleet");
});

test("static Fleet reports unreachable nodes even before a manifest loads, without a speculative request", async () => {
  const source = shell.slice(shell.indexOf("function fleetSources()"), shell.indexOf("const fleetView ="));
  const sources = runInNewContext(source + "\nfleetSources", {
    state: { tools: [{ node: "a", tool: "a:ahub", rawTool: "ahub", status: "ready", capabilities: { actions: ["pause"] } },
      { node: "b", tool: "b:ahub", rawTool: "ahub", status: "offline" }] },
    staticTransport: { nodes: [{ id: "a", status: "online" }, { id: "b", status: "offline" }, { id: "c", status: "unauthorized" }] },
    readOnly: () => true,
  }) as () => Source[];
  const calls: string[] = [];
  const fleet = createFleet(sources, async (url) => {
    calls.push(url);
    return { status: 200, data: { projects: [{ id: "demo", state: "running", instanceId: "one" }] } };
  });
  const report = await fleet.refresh();
  expect(calls).toEqual(["/p/a:ahub/snapshot"]);
  expect(report.rows[0]?.actions).toEqual([]);
  expect(report.errors).toHaveLength(2);
  expect(report.errors.join(" ")).toContain("b:ahub");
  expect(report.errors.join(" ")).toContain("c:ahub");
});
