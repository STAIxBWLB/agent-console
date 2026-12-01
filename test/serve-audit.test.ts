import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUDIT_UNAVAILABLE } from "../src/principal.ts";
import { startServer } from "../src/server.ts";
import { serveConfig, serveConfigDiagnostic, type ServeOptions, type VerifiedAccessIdentity } from "../src/serve.ts";

const PERSON = "audit-person-fixture-".repeat(3);
const PRINCIPAL = "audit-principal-fixture-".repeat(3);
const STATIC_ORIGIN = "https://static.example";
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });
const rows = [
  { time: "2026-12-02T08:00:00Z", principal: "reviewer", tool: "sample.status", plugin: "sample", outcome: "ok", latencyMs: 1 },
  { time: "2026-12-02T09:00:00Z", principal: "worker", tool: "sample.status", plugin: "sample", outcome: "refused", latencyMs: 2 },
  { time: "2026-12-02T10:00:00Z", principal: "reviewer", tool: "sample.status", plugin: "sample", outcome: "ok", latencyMs: 3 },
];

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "acon-serve-audit-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const logs = join(home, "console", "logs");
  mkdirSync(logs, { recursive: true, mode: 0o700 });
  const tokenFile = join(home, "person-token"), principalFile = join(home, "principal-token");
  writeFileSync(tokenFile, PERSON, { mode: 0o600 });
  writeFileSync(principalFile, PRINCIPAL, { mode: 0o600 });
  writeFileSync(join(home, "console", "principals.json"), JSON.stringify({
    version: 1, principals: [{ id: "fixture", enabled: true, tools: [], bearerTokenFile: principalFile }],
  }), { mode: 0o600 });
  const auditFile = join(logs, "principal.jsonl");
  const writeAudit = () => writeFileSync(auditFile, rows.map((row) => JSON.stringify(row)).join("\n") + "\n", { mode: 0o600 });
  writeAudit();
  return { home, logs, auditFile, tokenFile, writeAudit };
}

function boot(options: { audit?: boolean; readOnly?: boolean; mode?: "bearer" | "access" } = {}) {
  const f = fixture();
  const verifyAccess = async (req: Request): Promise<VerifiedAccessIdentity | null> => {
    switch (req.headers.get("cf-access-jwt-assertion")) {
      case "fixture-user": return { sub: "person", email: "fixture@example.test" };
      case "fixture-service": return { sub: "machine", commonName: "service-fixture" };
      case "fixture-no-email": return { sub: "unknown" };
      default: return null;
    }
  };
  const config: ServeOptions | string = options.mode === "access" ? {
    hostname: "127.0.0.1", port: 0, origins: [STATIC_ORIGIN], hosts: [], mode: "access", auditView: options.audit, verifyAccess,
    authenticate: async (req) => {
      const identity = await verifyAccess(req);
      return !identity || identity.commonName ? null : `access:${identity.sub}`;
    },
  } : serveConfig({ origins: [STATIC_ORIGIN], readOnly: options.readOnly, auditView: options.audit }, { ACON_TOKEN_FILE: f.tokenFile });
  if (typeof config === "string") throw new Error(config);
  const serve = { ...config, port: 0 };
  const server = startServer({ plugins: [], version: "test", pluginsDir: join(f.home, "console", "plugins"), home: f.home, serve, log() {} });
  serve.origins = [...serve.origins, server.origin];
  cleanups.push(() => server.stop());
  const post = (path: string, input: unknown = {}, headers: Record<string, string> = {}) => fetch(`${server.origin}${path}`, {
    method: "POST", headers: { Origin: server.origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(input),
  });
  const login = async () => {
    const response = await fetch(`${server.origin}/login`, { method: "POST", redirect: "manual",
      headers: { Origin: server.origin, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: PERSON }) });
    expect(response.status).toBe(303);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    return { Cookie: response.headers.get("set-cookie")!.split(";")[0]! };
  };
  return { ...f, post, login, server };
}

test("serve audit is off by default even for a signed-in browser", async () => {
  const f = boot();
  const cookie = await f.login();
  expect(await (await f.post("/tools", {}, cookie)).json()).not.toHaveProperty("audit");
  const denied = await f.post("/audit", {}, cookie);
  expect(denied.status).toBe(403);
  expect((await denied.json()).error).toContain("only in local acon ui");
});

test("opted-in read-only nodes give authenticated browsers filtered pages and explicit exports", async () => {
  const f = boot({ audit: true, readOnly: true });
  const cookie = await f.login();
  expect(await (await f.post("/tools", {}, cookie)).json()).toMatchObject({ audit: true, readOnly: true });
  const filters = { principal: "reviewer", operation: "sample.status", outcome: "ok", from: "2026-12-02", limit: 1 };
  const first = await f.post("/audit", filters, { ...cookie, Origin: STATIC_ORIGIN });
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("no-store");
  expect(first.headers.get("access-control-allow-origin")).toBe(STATIC_ORIGIN);
  expect(await first.json()).toEqual({ rows: [rows[2]], hasMore: true });
  expect(await (await f.post("/audit", { ...filters, offset: 1 }, cookie)).json()).toEqual({ rows: [rows[0]], hasMore: false });
  expect(await (await f.post("/audit", { ...filters, export: true }, cookie)).json()).toMatchObject({
    jsonl: JSON.stringify(rows[2]) + "\n" + JSON.stringify(rows[0]) + "\n",
  });
});

test("direct bearer credentials and principal ports cannot read Audit", async () => {
  const f = boot({ audit: true });
  for (const token of [PERSON, PRINCIPAL, "invalid"]) {
    const headers = { Authorization: `Bearer ${token}` };
    expect((await f.post("/audit", {}, headers)).status).toBe(403);
  }
  expect(await (await f.post("/tools", {}, { Authorization: `Bearer ${PERSON}` })).json()).not.toHaveProperty("audit");
  const principal = await fetch(`${f.server.origin}/principal/audit`, { method: "POST", headers: { Authorization: `Bearer ${PRINCIPAL}` } });
  expect(principal.status).toBe(404);
});

test("only a verified Access user can see or read the opted-in Audit area", async () => {
  const f = boot({ audit: true, mode: "access" });
  const claims = (value: string) => ({ "Cf-Access-Jwt-Assertion": value });
  expect(await (await f.post("/tools", {}, claims("fixture-user"))).json()).toHaveProperty("audit", true);
  expect((await f.post("/audit", {}, claims("fixture-user"))).status).toBe(200);
  expect(await (await f.post("/tools", {}, claims("fixture-no-email"))).json()).not.toHaveProperty("audit");
  for (const jwt of ["fixture-service", "fixture-no-email", "invalid"]) {
    const denied = await f.post("/audit", {}, { ...claims(jwt), "Cf-Access-Authenticated-User-Email": "fixture@example.test" });
    expect(denied.status).toBe(403);
    expect((await denied.json()).error).toContain("sign in");
  }
});

test("serve Audit reuses local file safety and the 8 MiB bound", async () => {
  const f = boot({ audit: true });
  const cookie = await f.login();
  const refused = async () => {
    const response = await f.post("/audit", {}, cookie);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe(AUDIT_UNAVAILABLE);
  };
  chmodSync(f.auditFile, 0o644); await refused();
  chmodSync(f.auditFile, 0o600);
  chmodSync(f.logs, 0o770); await refused();
  chmodSync(f.logs, 0o700);
  rmSync(f.auditFile); symlinkSync(f.tokenFile, f.auditFile); await refused();
  rmSync(f.auditFile); f.writeAudit();
  truncateSync(f.auditFile, 8 * 1024 * 1024 + 1);
  const tooLarge = await f.post("/audit", {}, cookie);
  expect(tooLarge.status).toBe(503);
  expect((await tooLarge.json()).error).toContain("exceeds 8 MiB");
});

test("serve config and LaunchAgent carry the opt-in without copying its env value", () => {
  const f = fixture();
  const args = { origins: [] };
  const env = { ACON_TOKEN_FILE: f.tokenFile };
  expect(serveConfig(args, env)).not.toHaveProperty("auditView");
  expect(serveConfig(args, { ...env, ACON_AUDIT_VIEW: "1" })).toHaveProperty("auditView", true);
  expect(serveConfig({ ...args, auditView: true }, { ...env, ACON_AUDIT_VIEW: "0" })).toHaveProperty("auditView", true);
  expect(serveConfigDiagnostic(args, { ...env, ACON_AUDIT_VIEW: "yes" })).toMatchObject({ next: "Set ACON_AUDIT_VIEW=1 or ACON_AUDIT_VIEW=0" });
  expect(serveConfigDiagnostic({ ...args, auditView: true }, {})).toMatchObject({ error: "audit view requires authenticated serve mode" });
  const bin = join(import.meta.dir, "..", "bin", "acon.js");
  for (const command of [["serve"], ["setup", "launchd"]]) {
    const run = Bun.spawnSync([process.execPath, bin, ...command, "--help"], { env, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain("--audit-view");
  }
  for (const opts of [{ flags: ["--audit-view"], config: env }, { flags: [], config: { ...env, ACON_AUDIT_VIEW: "1" } }]) {
    const result = Bun.spawnSync([process.execPath, bin, "setup", "launchd", ...opts.flags], {
      env: { ...opts.config, AGENTHUB_HOME: f.home }, stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("<string>--audit-view</string>");
    expect(result.stdout.toString()).not.toContain("ACON_AUDIT_VIEW");
    expect(result.stdout.toString()).not.toContain(PERSON);
  }
});
