import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createFleet, textLimit, type Source } from "../shell/fleet.js";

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
    staticTransport: { nodes: [{ id: "a", status: "slow" }, { id: "b", status: "offline" }, { id: "c", status: "unauthorized" },
      { id: "d", status: "slow", data: null, detail: "Tool list timed out" },
      { id: "e", status: "slow", data: { tools: [] } }, { id: "f", status: "online", data: { tools: [] } }] },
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
  expect(report.errors).toHaveLength(3);
  expect(sources().find(s => s.node === "d")).toMatchObject({ status: "unavailable", readOnly: true });
  expect(report.errors.join(" ")).toContain("d:ahub: Hub is unavailable: Tool list timed out");
  expect(report.errors.join(" ")).toContain("b:ahub");
  expect(report.errors.join(" ")).toContain("c:ahub");
});

test("compose blocks oversized drafts in place and counts trimmed text", async () => {
  const view = readFileSync(new URL("../shell/fleet-view.js", import.meta.url), "utf8");
  const operate = view.slice(view.indexOf("async function operate"), view.indexOf("function renderDetail"));
  for (const [verb, limit] of [["send", 8000], ["propose", 300]] as const) {
    const input = { setAttribute() {}, value: "x".repeat(limit + 1) };
    const hint = { textContent: "" };
    const checks: boolean[] = [];
    await runInNewContext(operate + "\noperate({}, verb)", {
      verb, submitting: false, active: true, generation: 1, readOnly: () => false, target: () => "",
      labels: {}, h: (tag: string) => tag === "textarea" ? input : hint, meta: String, textLimit, result: {},
      ask(_id: string, _title: string, _body: unknown[], _input: unknown, _label: string, valid: () => boolean) {
        checks.push(valid(), input.value.length === limit + 1, hint.textContent.includes(String(limit)));
        input.value = " " + input.value.slice(1) + " ";
        checks.push(valid());
        return false;
      },
    });
    expect(checks).toEqual([false, true, true, true]);
  }
});

function detailChildren(reasons: string[]) {
  const view = readFileSync(new URL("../shell/fleet-view.js", import.meta.url), "utf8");
  const render = view.slice(view.indexOf("function renderDetail"), view.indexOf("function select("));
  const children: string[] = [];
  runInNewContext(render + "\nrenderDetail(row)", {
    row: { name: "riverside", state: "running", tasks: {}, peers: [], actions: [], reasons },
    readOnly: () => false, actionsFor: () => [], goBack() {}, button: () => "Back", source: () => "local",
    meta: String, status: String, h: (_tag: string, props: { text?: string }, ...kids: string[]) => props.text ?? kids.join(""),
    detail: { replaceChildren(...nodes: unknown[]) { children.push(...nodes.map(String)); } },
  });
  return children;
}

test("project detail groups attention immediately below the heading before identity", () => {
  const children = detailChildren(["1 delivery needs review", "1 task in review"]);
  expect(children[1]).toBe("riversiderunning");
  expect(children[2]).toBe("1 delivery needs review · 1 task in review");
  expect(children[3]).toStartWith("Source");
});

test("project detail without attention reasons does not render a literal null", () => {
  const children = detailChildren([]);
  expect(children.join(" ")).toContain("riverside");
  expect(children).not.toContain("null");
  expect(children).not.toContain("undefined");
});
