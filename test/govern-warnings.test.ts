import { expect, test } from "bun:test";
import { join } from "node:path";
import { createGovernorPlugin } from "../plugins/govern/plugin.ts";
import { governorFixtureTime } from "./fixtures/govern/plugin.ts";

test("Usage warns about readings beyond the displayed rows and counts only omitted public rows", async () => {
  async function read(status: unknown) {
    const provider = await createGovernorPlugin(async argv =>
      JSON.stringify(argv[1] === "status" ? status : { tools: {}, usage: [] }), () => governorFixtureTime)
      .open({ home: "/fixture", log() {} });
    return provider.snapshot({ panel: "govern", after: 0 });
  }

  const { default: governPanel } = await import(join(import.meta.dir, "../plugins/govern/panel.js"));
  let render!: (snapshot: unknown) => void;
  let content: unknown[] = [];
  const panel = { replaceChildren(...children: unknown[]) { content = children; } };
  governPanel({
    mount: { append() {} }, onSnapshot(fn: typeof render) { render = fn; },
    ui: { h: () => panel, notice: (text: string) => text, empty() {}, table: ({ rows }: { rows: unknown[] }) => rows.length },
  });
  const first = Array.from({ length: 200 }, (_, i) => ({ account: `plan-${i}` }));
  const last = { account: "late", tool: "codex", window: "week", exhaustion_ms: governorFixtureTime, reset_ms: governorFixtureTime + 2 * 86400000 };
  const credit = { account: "expiring", cap: 100, balance: 90, expires_ms: governorFixtureTime + 86400000 };
  render(await read({
    quota: [...first, last],
    credits: [{ ...credit, account: "hidden", private: true }, ...first, null, { account: "extra" }, credit],
  }));
  expect(content).toContainEqual(expect.stringContaining("late (codex, week) is projected to run out"));
  expect(content).toContainEqual(expect.stringContaining("expiring: credits expire"));
  expect(content).toContainEqual(expect.stringContaining("Account pace table omits 1 row."));
  expect(content).toContainEqual(expect.stringContaining("Credits table omits 2 rows."));
  expect(content.filter(value => typeof value === "number")).toEqual([200, 200]);
  expect(content.join(" ")).not.toContain("hidden");

  render(await read({ quota: first, credits: first }));
  expect(content.filter(value => typeof value === "string")).toEqual([]);
});
