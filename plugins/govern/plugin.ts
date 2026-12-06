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
const MAX_ROWS = 200;

function runAsuite(argv: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("asuite", argv, { shell: false, timeout: READ_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 256 * 1024, encoding: "utf8" },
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
  if (typeof input !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(input)) return null;
  const time = Date.parse(input);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function label(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 80) return null;
  // Label segments can form a repo name, but never an absolute or traversing path.
  return /^[\p{L}\p{N}_][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_][\p{L}\p{N}_. -]*)?$/u.test(input) ? input : null;
}

function reason(input: unknown): string | null {
  // Reasons are public prose. Suppress the whole value if it contains address,
  // path, URI or escape syntax instead of trying to redact pieces of it.
  return typeof input === "string" && input.length <= 160 &&
    /^[\p{L}\p{N} _.,:;()+%!?-]+$/u.test(input) ? input : null;
}

function rows<T>(data: JsonObject, key: string, project: (row: JsonObject) => T): T[] | null {
  const list = field(data, key);
  return Array.isArray(list) ? list.slice(0, MAX_ROWS).flatMap((entry) => {
    const row = object(entry);
    return row ? [project(row)] : [];
  }) : null;
}

function status(data: JsonObject, now: number) {
  const accounts = rows(data, "accounts", (row) => ({
    label: label(field(row, "label")), pace: number(field(row, "pace")), usedFraction: number(field(row, "usedFraction"), 1),
    resetAt: instant(field(row, "resetAt")), projectedExhaustionAt: instant(field(row, "projectedExhaustionAt")),
  }));
  const credits = rows(data, "credits", (row) => {
    const expiresAt = instant(field(row, "expiresAt"));
    return { label: label(field(row, "label")), balance: number(field(row, "balance")), monthlyCap: number(field(row, "monthlyCap")),
      expiresAt, daysLeft: expiresAt ? Math.ceil((Date.parse(expiresAt) - now) / DAY_MS) : null };
  });
  const warnings: { kind: string; label: string | null }[] = [];
  for (const account of accounts ?? []) {
    if (account.resetAt && account.projectedExhaustionAt && Date.parse(account.resetAt) - Date.parse(account.projectedExhaustionAt) > EXHAUSTION_LEAD_MS) {
      warnings.push({ kind: "exhaustion", label: account.label });
    }
  }
  for (const credit of credits ?? []) {
    const remaining = credit.expiresAt ? Date.parse(credit.expiresAt) - now : -1;
    if (remaining >= 0 && remaining <= CREDIT_WARNING_DAYS * DAY_MS && credit.balance !== null &&
        credit.monthlyCap && credit.balance / credit.monthlyCap > CREDIT_UNUSED_FRACTION) {
      warnings.push({ kind: "credit", label: credit.label });
    }
  }
  return { accounts, credits, warnings };
}

function report(data: JsonObject) {
  const usage = (row: JsonObject) => ({
    label: label(field(row, "label")), tokens: number(field(row, "tokens")),
    aboveContextFraction: number(field(row, "aboveContextFraction"), 1),
  });
  return {
    tools: rows(data, "tools", usage),
    repos: rows(data, "repos", usage),
    placements: rows(data, "placements", (row) => {
      const mode = field(row, "mode");
      return {
        at: instant(field(row, "at")), tool: label(field(row, "tool")), label: label(field(row, "label")), reason: reason(field(row, "reason")),
        mode: mode === "off" || mode === "shadow" || mode === "enforce" ? mode : null,
      };
    }),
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
  try { output = await run(["govern", source, "--json"]); }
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
      return {
        assets: { js },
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
