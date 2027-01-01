import { expect, mock, spyOn, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type { ConsoleProvider } from "../src/contract.ts";
import { manifestProblems, providerProblems } from "../src/plugins.ts";
import { createEvidencePlugin } from "./fixtures/evidence-plugin.ts";

// Use the shell.test.ts VM approach with the real host, kit and panel module.
class KitNode {
  children: KitNode[] = [];
  className = "";
  textContent = "";
  constructor(readonly tagName: string) {}
  setAttribute() {}
  append(...nodes: KitNode[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: KitNode[]) { this.children = nodes; }
  walk(): KitNode[] { return [this, ...this.children.flatMap((node) => node.walk())]; }
}

const shell = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const kit = shell.slice(shell.indexOf("function h("), shell.indexOf("function icon("));
const host = shell.slice(shell.indexOf("function hostFor("), shell.indexOf("async function showTool("));
type Input = Parameters<ConsoleProvider["snapshot"]>[0];

async function example(run: (panel: {
  show(params: Record<string, string>): Promise<void>;
  hide(): void;
  mount: KitNode;
  requests: Input[];
  holdFirst: ReturnType<typeof Promise.withResolvers<void>>;
}) => Promise<void>, firstFailure?: { status: number; data: { ok: false; error?: unknown } }) {
  const home = mkdtempSync(join(tmpdir(), "acon-evidence-"));
  try {
    const plugin = createEvidencePlugin();
    const provider = await plugin.open({ home, log() {} });
    expect(manifestProblems(plugin.manifest)).toEqual([]);
    expect(providerProblems(provider, plugin.manifest)).toEqual([]);
    expect(plugin.manifest.capabilities?.actions ?? []).toEqual([]);
    expect(plugin.manifest.capabilities?.revision).toBeUndefined();
    expect(provider.revision).toBeUndefined();
    const action = spyOn(provider, "action");
    const runAction = mock();
    const mount = new KitNode("div");
    const holdFirst = Promise.withResolvers<void>();
    const requests: Input[] = [];
    const panel = runInNewContext(`
      ${kit}
      ${shell.match(/^const toneClass = .*$/m)![0]}
      ${host}
      ${provider.assets.js.replace("export default ", "")}
      evidencePanel(hostFor({tool: "evidence"}, {body: mount, panel: "checks", themeListeners: []}))
    `, {
      Node: KitNode, document: { createElement: (tag: string) => new KitNode(tag.toUpperCase()) },
      mount, runAction, NODE: "local", staticTransport: null, hashFor: () => "#", pluginPath: (p: string) => p, closeSheet() {},
      async post(path: string, input: Input) {
        expect(path).toBe("/p/evidence/snapshot");
        requests.push(input);
        const first = requests.length === 1;
        const reply = first && firstFailure ? firstFailure : { status: 200, data: await provider.snapshot(input) };
        if (first) await holdFirst.promise;
        return reply;
      },
    });
    await run({ show: (params) => panel.show("checks", params), hide: panel.hide, mount, requests, holdFirst });
    expect(runAction).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    expect(readdirSync(home)).toEqual([]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("read-only evidence distinguishes unknown, lost and withheld from a successful zero", () =>
  example(async ({ show, mount, holdFirst }) => {
    holdFirst.resolve();
    await show({});
    const nodes = mount.walk();
    expect(nodes.find((node) => node.tagName === "P")?.textContent).toBe("Successful checks (1)");
    const rows = nodes.filter((node) => node.tagName === "LI");
    expect(rows.map((row) => row.walk().map((n) => n.textContent).filter(Boolean))).toEqual([
      ["Warnings", "Success (0)"], ["Coverage", "Unknown (no observation)"],
      ["Report", "Lost (work started, result unrecoverable)"], ["Details", "Withheld by source"],
    ]);
    expect(rows.map((row) => row.walk().some((n) => n.className.split(" ").includes("ok")))).toEqual([true, false, false, false]);
  }));

for (const [field, next, expected] of [
  ["revision", "r2", "New check"], ["projectId", "beta", "Another project"],
  ["taskId", "publish", "Another task"], ["environment", "macos", "Another environment"],
  ["head", "other", "No checks for this selection"],
] as const) {
  test(`direct read drops a late success after changing only ${field}`, () =>
    example(async ({ show, mount, requests, holdFirst }) => {
      const selection = { projectId: "alpha", taskId: "build", environment: "linux", head: "shared", revision: "r1" };
      const pending = show(selection);
      await show({ ...selection, [field]: next });
      expect(requests).toEqual([
        { panel: "checks", after: 0, ...selection },
        { panel: "checks", after: 0, ...selection, [field]: next },
      ]);
      const rendered = mount.walk().map((node) => node.textContent);
      expect(rendered).toContain(expected);
      if (field === "revision") expect(rendered.join(" ")).not.toMatch(/Success|0/);
      const current = mount.children;
      holdFirst.resolve();
      await pending;
      expect(mount.children).toBe(current);
      expect(mount.walk().map((node) => node.textContent)).not.toContain("Warnings");
    }));
}

const unreachable = "The console server is not reachable.";
const fallback = "The snapshot request failed. Check System for details.";
for (const [name, status, error, expected] of [
  ["unreachable server", 0, unreachable, unreachable],
  ["provider failure", 502, "evidence could not refresh; details are in System", "evidence could not refresh; details are in System."],
  ["blank error", 502, "   ", fallback],
  ["non-text error", 502, { detail: "private" }, fallback],
] as const) {
  test(`direct read shows the cause and retry step for ${name}`, () =>
    example(async ({ show, mount, holdFirst }) => {
      holdFirst.resolve();
      await show({});
      expect(mount.children).toHaveLength(1);
      const notice = mount.children[0]!;
      expect(notice.textContent).toBe(`${expected} Reopen this panel to retry.`);
      expect(notice.className.split(" ")).toContain("err");
      expect(mount.walk().some((node) => node.className.split(" ").includes("ok") || node.textContent.includes("Success"))).toBe(false);
    }, { status, data: { ok: false, error } }));
}

test("direct read drops a late failure after a project change", () =>
  example(async ({ show, mount, holdFirst }) => {
    const pending = show({ projectId: "alpha" });
    await show({ projectId: "beta" });
    expect(mount.walk().map((node) => node.textContent)).toContain("Another project");
    const current = mount.children;
    holdFirst.resolve();
    await pending;
    expect(mount.children).toBe(current);
    expect(mount.walk().some((node) => node.textContent.includes(unreachable))).toBe(false);
  }, { status: 0, data: { ok: false, error: unreachable } }));

test("hiding the example invalidates a pending direct read", () =>
  example(async ({ show, hide, mount, holdFirst }) => {
    const pending = show({});
    hide();
    holdFirst.resolve();
    await pending;
    expect(mount.walk().map((node) => node.textContent)).not.toContain("Success (0)");
  }));
