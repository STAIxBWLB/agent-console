import { expect, test } from "bun:test";
import { createGovernorPlugin } from "../plugins/govern/plugin.ts";
import { registerConsoleConformance } from "../src/conformance.ts";
import { fixtureGovernor, governorFixtureTime } from "./fixtures/govern/plugin.ts";

const context = { home: "/fixture", log() {} };
const snapshot = { panel: "govern", after: 0 };
registerConsoleConformance(fixtureGovernor());

test("fixture projection shows real zeroes, omits private data, and derives both warnings", async () => {
  const provider = await fixtureGovernor().open(context);
  const result = await provider.snapshot(snapshot);
  expect(result).toMatchObject({
    status: {
      accounts: [expect.objectContaining({ label: "fast-plan", pace: 1.4 }), expect.objectContaining({ label: "available-plan", pace: 0, usedFraction: 0, projectedExhaustionAt: null }),
        expect.objectContaining({ label: null }), expect.objectContaining({ label: null })],
      credits: [expect.objectContaining({ label: "monthly-credit", balance: 900, daysLeft: 8 }), expect.objectContaining({ balance: null, monthlyCap: null })],
      warnings: [{ kind: "exhaustion", label: "fast-plan" }, { kind: "credit", label: "monthly-credit" }],
    },
    report: {
      repos: [expect.objectContaining({ label: "fixture/console" }), expect.objectContaining({ tokens: null, aboveContextFraction: null })],
      placements: [expect.objectContaining({ reason: "Lower projected window usage", mode: "shadow" }),
        expect.objectContaining({ reason: null, mode: "off" }), expect.objectContaining({ reason: null, mode: "enforce" }),
        expect.objectContaining({ reason: null, mode: null })],
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/example|\/home|\/Users|confidential|secret-private-row|<script>|123456|internal/);
  expect(await provider.action({ action: "anything" })).toEqual({ ok: false, error: "Usage is read-only" });
});

test("failed status leaves the report readable and never forwards exception messages", async () => {
  const calls: string[][] = [];
  const provider = await createGovernorPlugin(async (argv) => {
    calls.push([...argv]);
    if (argv[1] === "status") throw Object.assign(new Error("/Users/person"), { code: "ENOENT" });
    return JSON.stringify({ tools: [{ label: "codex", tokens: 12 }], repos: [] });
  }).open(context);
  expect(await provider.snapshot({ ...snapshot, injected: "anything" })).toEqual({
    status: { unknown: "asuite was not found on the console host" },
    report: { tools: [{ label: "codex", tokens: 12, aboveContextFraction: null }], repos: [], placements: null },
  });
  expect(calls).toEqual([["govern", "status", "--json"], ["govern", "report", "--json"]]);
  expect(await provider.snapshot({ panel: "--unsafe", after: 0 })).toMatchObject({ ok: false });
  expect(calls).toHaveLength(2);
});

test("malformed JSON, refused reads and missing fields have unknown values", async () => {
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
  const provider = await createGovernorPlugin(async (argv) => JSON.stringify(argv[1] === "report" ? {} : {
    accounts: [{ label: "boundary", resetAt: "2026-12-12T00:00:00Z", projectedExhaustionAt: "2026-12-11T00:00:00Z" }],
    credits: [
      { label: "half-used", balance: 50, monthlyCap: 100, expiresAt: "2026-12-20T00:00:00Z" },
      { label: "expired", balance: 100, monthlyCap: 100, expiresAt: "2026-12-05T00:00:00Z" },
      { label: "due-in-fourteen", balance: 51, monthlyCap: 100, expiresAt: "2026-12-20T00:00:00Z" },
      { label: "later", balance: 100, monthlyCap: 100, expiresAt: "2026-12-20T00:00:01Z" },
    ],
  }), () => governorFixtureTime).open(context);
  expect(await provider.snapshot(snapshot)).toMatchObject({
    status: { warnings: [{ kind: "credit", label: "due-in-fourteen" }] },
  });
});
