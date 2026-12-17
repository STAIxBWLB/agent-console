import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGovernorPlugin } from "../plugins/govern/plugin.ts";
import { registerConsoleConformance } from "../src/conformance.ts";
import { fixtureGovernor, governorFixtureTime } from "./fixtures/govern/plugin.ts";

const context = { home: "/fixture", log() {} };
const snapshot = { panel: "govern", after: 0 };
registerConsoleConformance(fixtureGovernor());

async function read(status: unknown, report: unknown) {
  const provider = await createGovernorPlugin(async (argv) =>
    JSON.stringify(argv[1] === "status" ? status : report), () => governorFixtureTime).open(context);
  return provider.snapshot(snapshot);
}

test("released asuite captures retain quota windows, zeroes, UTC expiry and seven-day usage", async () => {
  const provider = await fixtureGovernor().open(context);
  const result = await provider.snapshot(snapshot);
  expect(result).toMatchObject({
    status: {
      accounts: [
        expect.objectContaining({ label: "available-plan", pace: 0, usedFraction: 0, projectedExhaustionAt: null }),
        expect.objectContaining({ label: "fast-plan", tool: "claude", window: "week", pace: 1.75, usedFraction: 0.875,
          resetAt: "2026-12-20T12:00:00.000Z", projectedExhaustionAt: "2026-12-17T12:00:00.000Z" }),
      ],
      credits: [{ label: "monthly-credit", balance: 900, monthlyCap: 1000, expiresAt: "2026-12-25T00:00:00.000Z", daysLeft: 8 }],
      warnings: [{ kind: "exhaustion", label: "fast-plan", tool: "claude", window: "week" }, { kind: "credit", label: "monthly-credit" }],
    },
    report: {
      tools: [
        { label: "claude", tokens: 211020, calls: 2, aboveContextFraction: 0.5 },
        { label: "codex", tokens: 401400, calls: 1, aboveContextFraction: 1 },
      ],
      repos: [{ label: "console", tokens: 612420, calls: 3, aboveContextFraction: 2 / 3 }],
      placements: null,
    },
  });
  expect(await provider.action({ action: "anything" })).toEqual({ ok: false, error: "Usage is read-only" });
});

const totals = { input: 4, cache_read: 1, cache_write: 0, output: 7, calls: 1 };

test("the default runner reads a weekly report over 256 KiB but keeps the smaller status limit", () => {
  const home = mkdtempSync(join(tmpdir(), "acon-govern-"));
  try {
    const usage = Array.from({ length: 1000 }, (_, i) => ({
      tool: "claude", account: `plan-${Math.floor(i / 50)}`, repo: `project-${i % 50}`,
      bucket: "0–200K", after_200: false, source_ok: true, totals: { ...totals, priced_calls: 0, observed_cost: 0 },
    }));
    const aggregate = { calls: 1000, input: 4000, cache_read: 1000, cache_write: 0, output: 7000 };
    const output = JSON.stringify({ tools: { claude: aggregate }, usage }, null, 2);
    expect(Buffer.byteLength(output)).toBeGreaterThan(256 * 1024);
    writeFileSync(join(home, "large.json"), output);
    // Feed identical bytes to both reads. Isolate PATH so the real execFile limit is exercised without a live ledger.
    writeFileSync(join(home, "asuite"), '#!/bin/sh\nexec /bin/cat "$HOME/large.json"\n', { mode: 0o700 });
    const child = Bun.spawnSync([process.execPath, "-e", `
      import plugin from "./plugins/govern/plugin.ts";
      const provider = await plugin.open({ home: process.env.HOME, log() {} });
      console.log(JSON.stringify(await provider.snapshot({ panel: "govern", after: 0 })));
    `], { cwd: join(import.meta.dir, ".."), env: { HOME: home, PATH: home, AGENT_SUITE_HOME: home } });
    expect(child.exitCode).toBe(0);
    const result = JSON.parse(child.stdout.toString());
    expect(result.report.tools).toEqual([{ label: "claude", calls: 1000, tokens: 12000, aboveContextFraction: 0 }]);
    expect(result.report.repos).toHaveLength(50);
    expect(result.status).toEqual({ unknown: "asuite output exceeded the size limit" });
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("exhaustion warnings distinguish tools and windows sharing an account and suppress duplicates", async () => {
  const row = { tool: "claude", account: "work", window: "week", exhaustion_ms: governorFixtureTime, reset_ms: governorFixtureTime + 2 * 86400000 };
  const result = await read({ quota: [
    row, { ...row, tool: "codex" }, { ...row, window: "other" }, { ...row, source: "another-source" },
  ] }, {});
  expect(result).toMatchObject({ status: { warnings: [
    { kind: "exhaustion", label: "work", tool: "claude", window: "week" },
    { kind: "exhaustion", label: "work", tool: "codex", window: "week" },
    { kind: "exhaustion", label: "work", tool: "claude", window: "other" },
  ] } });
});

test("weekly shares count calls across all buckets before applying the display limit", async () => {
  const small = { tool: "claude", repo: "project", bucket: "0–200K", totals };
  const large = { ...small, bucket: ">400K", totals: { ...totals, calls: 50, input: 21000000 } };
  const aggregate = { calls: 250, input: 21000800, cache_read: 201, cache_write: 0, output: 1407 };
  const result = await read({}, { tools: { claude: aggregate }, usage: [...Array(200).fill(small), large] });
  const expected = { tokens: 21002408, calls: 250, aboveContextFraction: 0.2 };
  expect(result).toMatchObject({ report: { tools: [{ label: "claude", ...expected }], repos: [{ label: "project", ...expected }] } });
});

test("the snapshot omits private rows, fields, source details, unsafe labels and map keys", async () => {
  const result = await read({
    sources: [{ state: "unknown", label: "confidential", cause: "/home/example" }],
    quota: [{ account: "secret-private-row", private: true, pace: 123456 }, { account: "person@example.invalid", source: "confidential", pace: 0.2 },
      { account: "/Users/example", tool: "<script>", window: "/home/example", used: 0.4, privateFields: ["used"] }],
    credits: [{ account: "monthly", cap: 123456, private: { cap: true }, balance: 0 }],
  }, {
    tools: { claude: totals, "/home/example": totals, "secret-private-row": { private: true, ...totals },
      confidential: totals, privateFields: ["confidential"] },
    usage: [{ repo: "private-repo", private: true, totals }, { repo: "person@example.invalid", totals },
      { repo: "public", account: "confidential", tool: "claude", totals: { ...totals, input: 123456, privateFields: ["input"] }, source_ok: false }],
    placements: [{ reason: "confidential" }],
  });
  expect(JSON.stringify(result)).not.toMatch(/example|\/home|\/Users|confidential|secret-private-row|private-repo|<script>|123456/);
  expect(result).toMatchObject({
    status: { incomplete: true, accounts: [expect.objectContaining({ label: null, pace: 0.2 }), expect.objectContaining({ label: null, usedFraction: null })],
      credits: [expect.objectContaining({ balance: 0, monthlyCap: null })] },
    report: { stored: true, placements: null, tools: [expect.objectContaining({ label: "claude" })],
      repos: [expect.objectContaining({ label: "public", tokens: null, aboveContextFraction: null })] },
  });
});

test("missing fields, malformed timestamps and incomplete totals never become zero or a warning", async () => {
  const result = await read({
    quota: [{ account: "demo", reset_ms: Number.MAX_SAFE_INTEGER, exhaustion_ms: -1, used: 2 }],
    credits: [{ balance: 10, cap: 11, expires_ms: "1798156800000" }],
  }, {
    tools: { claude: { calls: 2, input: 0 }, codex: { ...totals, calls: 0 } },
    usage: [{ tool: "claude", repo: "project", bucket: ">400K", totals }, { repo: "project", totals: {} }],
  });
  expect(result).toMatchObject({
    status: { accounts: [expect.objectContaining({ pace: null, usedFraction: null, resetAt: null, projectedExhaustionAt: null })],
      credits: [expect.objectContaining({ expiresAt: null, daysLeft: null })], warnings: [] },
    report: { tools: [expect.objectContaining({ tokens: null, aboveContextFraction: null }),
      expect.objectContaining({ calls: 0, aboveContextFraction: null })],
      repos: [expect.objectContaining({ tokens: null, calls: null, aboveContextFraction: null })] },
  });
  expect(await read({}, {})).toMatchObject({ status: { accounts: null, credits: null }, report: { tools: null, repos: null, placements: null } });
});

test("released argv is fixed and a failed status leaves the report readable", async () => {
  const calls: string[][] = [];
  const provider = await createGovernorPlugin(async (argv) => {
    calls.push([...argv]);
    if (argv[1] === "status") throw Object.assign(new Error("/Users/person"), { code: "ENOENT" });
    return JSON.stringify({ tools: { codex: totals }, usage: [] });
  }).open(context);
  expect(await provider.snapshot({ ...snapshot, injected: "anything" })).toMatchObject({
    status: { unknown: "asuite was not found on the console host" },
    report: { tools: [{ label: "codex", calls: 1, tokens: 12, aboveContextFraction: null }], repos: [], placements: null },
  });
  expect(calls).toEqual([["govern", "status", "--json"], ["govern", "report", "--format", "json"]]);
  expect(await provider.snapshot({ panel: "--unsafe", after: 0 })).toMatchObject({ ok: false });
  expect(calls).toHaveLength(2);
});

test("malformed JSON and refused reads have safe independent causes", async () => {
  const provider = await createGovernorPlugin(async (argv) =>
    argv[1] === "status" ? '{"quota":[{"used":0}],"credits":[]}' : "{bad").open(context);
  expect(await provider.snapshot(snapshot)).toMatchObject({
    status: { accounts: [expect.objectContaining({ usedFraction: 0 })] }, report: { unknown: "asuite returned invalid JSON" },
  });
  for (const [error, cause] of [
    [{ killed: true, message: "private@fixture.invalid" }, "asuite exceeded the 10-second timeout"],
    [{ code: 1, message: "private@fixture.invalid" }, "asuite could not complete the command"],
  ] as const) {
    const provider = await createGovernorPlugin(async (argv) => {
      if (argv[1] === "report") throw error;
      return "{bad";
    }).open(context);
    expect(await provider.snapshot(snapshot)).toEqual({
      status: { unknown: "asuite returned invalid JSON" }, report: { unknown: cause },
    });
  }
});

test("warning cutoffs are strict for unused fraction and early exhaustion", async () => {
  const day = 86400000;
  const expiry = governorFixtureTime + 14 * day;
  const result = await read({
    quota: [{ account: "boundary", reset_ms: expiry, exhaustion_ms: expiry - day }],
    credits: [
      { account: "half-used", balance: 50, cap: 100, expires_ms: expiry },
      { account: "expired", balance: 100, cap: 100, expires_ms: governorFixtureTime - 1 },
      { account: "due-in-fourteen", balance: 51, cap: 100, expires_ms: expiry },
      { account: "later", balance: 100, cap: 100, expires_ms: expiry + 1 },
    ],
  }, {});
  expect(result).toMatchObject({ status: { warnings: [{ kind: "credit", label: "due-in-fourteen" }] } });
});
