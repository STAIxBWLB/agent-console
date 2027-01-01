import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { ConsolePlugin } from "../../src/contract.ts";

type JsonObject = Record<string, unknown>;
type Source = "status" | "report";
export type GovernorRunner = (argv: readonly string[]) => Promise<string>;
const DAY_MS = 24 * 60 * 60 * 1000;
const CREDIT_WARNING_DAYS = 14;
const CREDIT_UNUSED_FRACTION = 0.5;
const EXHAUSTION_LEAD_MS = DAY_MS;
const READ_TIMEOUT_MS = 10_000;
// The pretty-printed weekly report has one row per usage group.
const MAX_OUTPUT_BYTES = { status: 256 * 1024, report: 8 * 1024 * 1024 };
const MAX_ROWS = 200;

function runAsuite(argv: readonly string[]): Promise<string> {
  const maxBuffer = argv[1] === "report" ? MAX_OUTPUT_BYTES.report : MAX_OUTPUT_BYTES.status;
  return new Promise((resolve, reject) => {
    execFile("asuite", argv, { shell: false, timeout: READ_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer, encoding: "utf8" },
      (error, stdout) => error ? reject(error) : resolve(stdout));
  });
}

function object(input: unknown): JsonObject | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as JsonObject;
  return row.private === true || row.visibility === "private" ? null : row;
}

function field(row: JsonObject, key: string): unknown {
  const marks = row.privateFields;
  const privacy = object(row.private);
  if ((Array.isArray(marks) && marks.includes(key)) || privacy?.[key] === true) return undefined;
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

function number(input: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof input === "number" && Number.isFinite(input) && input >= 0 && input <= max ? input : null;
}

function instant(input: unknown): string | null {
  const time = number(input, 8_640_000_000_000_000);
  return time !== null && Number.isInteger(time) ? new Date(time).toISOString() : null;
}

function label(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 80) return null;
  // Label segments can form a repo name, but never an absolute or traversing path.
  return /^[\p{L}\p{N}_][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_][\p{L}\p{N}_. -]*)?$/u.test(input) ? input : null;
}

function rows<T>(data: JsonObject, key: string, project: (row: JsonObject) => T): T[] | null {
  const list = field(data, key);
  return Array.isArray(list) ? list.flatMap((entry) => {
    const row = object(entry);
    return row ? [project(row)] : [];
  }) : null;
}

function status(data: JsonObject, now: number) {
  const accounts = rows(data, "quota", (row) => ({
    tool: label(field(row, "tool")), window: label(field(row, "window")),
    label: label(field(row, "account")), pace: number(field(row, "pace")), usedFraction: number(field(row, "used"), 1),
    resetAt: instant(field(row, "reset_ms")), projectedExhaustionAt: instant(field(row, "exhaustion_ms")),
  }));
  const credits = rows(data, "credits", (row) => {
    const expiresAt = instant(field(row, "expires_ms"));
    return { label: label(field(row, "account")), balance: number(field(row, "balance")), monthlyCap: number(field(row, "cap")),
      expiresAt, daysLeft: expiresAt ? Math.ceil((Date.parse(expiresAt) - now) / DAY_MS) : null };
  });
  const warnings: (
    | { kind: "exhaustion"; label: string | null; tool: string | null; window: string | null }
    | { kind: "credit"; label: string | null }
  )[] = [];
  const warned = new Set<string>();
  for (const account of accounts ?? []) {
    if (account.resetAt && account.projectedExhaustionAt && Date.parse(account.resetAt) - Date.parse(account.projectedExhaustionAt) > EXHAUSTION_LEAD_MS) {
      const { tool, label, window } = account;
      const key = JSON.stringify([tool, label, window]);
      if (warned.has(key)) continue;
      warned.add(key);
      warnings.push({ kind: "exhaustion", label, tool, window });
    }
  }
  for (const credit of credits ?? []) {
    const remaining = credit.expiresAt ? Date.parse(credit.expiresAt) - now : -1;
    if (remaining >= 0 && remaining <= CREDIT_WARNING_DAYS * DAY_MS && credit.balance !== null &&
        credit.monthlyCap && credit.balance / credit.monthlyCap > CREDIT_UNUSED_FRACTION) {
      warnings.push({ kind: "credit", label: credit.label });
    }
  }
  const sources = field(data, "sources");
  const incomplete = Array.isArray(sources) && sources.some((entry) => {
    const row = object(entry);
    return row && field(row, "state") !== "ok";
  });
  // Limit only the tables. Warnings cover every public reading in the bounded status output.
  return {
    accounts: accounts?.slice(0, MAX_ROWS) ?? null,
    credits: credits?.slice(0, MAX_ROWS) ?? null,
    omittedAccounts: Math.max(0, (accounts?.length ?? 0) - MAX_ROWS),
    omittedCredits: Math.max(0, (credits?.length ?? 0) - MAX_ROWS),
    warnings, incomplete,
  };
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function add(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : count(a + b);
}

// The ledger separates uncached input, cache reads, cache writes and output.
function totals(row: JsonObject | null) {
  const get = (key: string) => row ? count(field(row, key)) : null;
  const tokens = ["input", "cache_read", "cache_write", "output"]
    .reduce<number | null>((sum, key) => add(sum, get(key)), 0);
  return { calls: get("calls"), tokens };
}

type Usage = ReturnType<typeof totals> & { above: number | null };

function accumulate(groups: Map<string, Usage>, key: string | null, item: Usage) {
  if (!key) return;
  const prev = groups.get(key);
  groups.set(key, prev ? {
    calls: add(prev.calls, item.calls), tokens: add(prev.tokens, item.tokens), above: add(prev.above, item.above),
  } : item);
}

function report(data: JsonObject) {
  const tools = object(field(data, "tools"));
  const usage = field(data, "usage");
  const byTool = new Map<string, Usage>();
  const byRepo = new Map<string, Usage>();
  let stored = false;
  // Aggregate every public bucket before limiting the displayed groups. Never
  // average percentages across calls or substitute an input/cost share for a call share.
  if (Array.isArray(usage)) for (const entry of usage) {
    const row = object(entry);
    if (!row) continue;
    if (field(row, "source_ok") === false) stored = true;
    const total = totals(object(field(row, "totals")));
    const bucket = field(row, "bucket");
    const above = bucket === "0–200K" ? 0 : bucket === ">200K–400K" || bucket === ">400K" ? total.calls : null;
    const item = { ...total, above };
    accumulate(byTool, label(field(row, "tool")), item);
    accumulate(byRepo, label(field(row, "repo")), item);
  }
  function reading(name: string, { tokens, calls, above }: Usage) {
    return { label: name, tokens, calls, aboveContextFraction: calls && above !== null ? above / calls : null };
  }
  return {
    tools: tools ? Object.keys(tools).flatMap((key) => {
      if (["private", "privateFields", "visibility"].includes(key)) return [];
      const row = object(field(tools, key));
      if (!row || !label(key)) return [];
      const total = totals(row);
      const group = byTool.get(key);
      // A partial set of buckets cannot establish a share for the tool total.
      const above = group && group.calls === total.calls ? group.above : null;
      return [reading(key, { ...total, above })];
    }).slice(0, MAX_ROWS) : null,
    repos: Array.isArray(usage) ? [...byRepo].slice(0, MAX_ROWS).map(([name, group]) => reading(name, group)) : null,
    stored,
    placements: null,
  };
}

function failure(error: unknown): string {
  const cause = error as { code?: unknown; killed?: boolean } | null;
  if (cause?.code === "ENOENT") return "asuite was not found on the console host";
  if (cause?.killed) return "asuite exceeded the 10-second timeout";
  if (cause?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "asuite output exceeded the size limit";
  return "asuite could not complete the command";
}

async function readSource(run: GovernorRunner, source: Source) {
  let output;
  try { output = await run(source === "status" ? ["govern", "status", "--json"] : ["govern", "report", "--format", "json"]); }
  catch (error) { return { error: failure(error) } as const; }
  try {
    const data = object(JSON.parse(output));
    if (data && data.state !== "unknown" && data.ok !== false) return { data } as const;
    return { error: "asuite did not report public readings" } as const;
  } catch {
    return { error: "asuite returned invalid JSON" } as const;
  }
}

export function createGovernorPlugin(run: GovernorRunner = runAsuite, now = Date.now): ConsolePlugin {
  return {
    manifest: { api: 1, tool: "govern", title: "Usage", version: "1.0.0", panels: [{ id: "govern", title: "Usage", maxAgeMs: 30_000 }], capabilities: { actions: [] } },
    async open() {
      const js = await readFile(new URL("./panel.js", import.meta.url), "utf8");
      const css = `
        [data-govern="usage"] > * { margin-block: 0 var(--acon-space-3); }
        [data-govern="usage"] :is(th, td) { white-space: nowrap; }
      `;
      return {
        assets: { js, css },
        async snapshot({ panel }) {
          if (panel !== "govern") return { ok: false, error: "Unknown usage panel" };
          const [current, history] = await Promise.all([readSource(run, "status"), readSource(run, "report")]);
          return {
            status: current.data ? status(current.data, now()) : { unknown: current.error },
            report: history.data ? report(history.data) : { unknown: history.error },
          };
        },
        async action() { return { ok: false, error: "Usage is read-only" }; },
      };
    },
  };
}

export default createGovernorPlugin();
