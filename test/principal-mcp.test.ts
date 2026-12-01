import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginEntry } from "../src/plugins.ts";
import { PRINCIPAL_INPUT_MAX, PRINCIPAL_OUTPUT_MAX } from "../src/principal.ts";
import { startServer } from "../src/server.ts";
import { serveConfig } from "../src/serve.ts";
import { createPrincipalPlugin } from "./fixtures/principal-plugin.ts";

const TOKEN = "principal-protocol-test-credential-".repeat(2);
const VERSION = "2026-07-28";
const LEGACY = "2025-11-25";
const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES_KEY = "io.modelcontextprotocol/clientCapabilities";
const SERVER_INFO_KEY = "io.modelcontextprotocol/serverInfo";
const toolName = "principal-demo.status";
const inputSchema = {
  type: "object", properties: {
    filter: { type: "object", properties: { limit: { type: "integer", minimum: 1 } }, required: ["limit"], additionalProperties: false },
  }, required: ["filter"], additionalProperties: false,
};
const serverInfo = { name: "agent-console-principal", version: "test" };
const capabilities = { tools: { listChanged: false } };
const tools = [{ name: toolName, description: "Read public status", inputSchema, annotations: { readOnlyHint: true } }];
const complete = (body: Record<string, unknown>) => ({ resultType: "complete", ...body, _meta: { [SERVER_INFO_KEY]: serverInfo } });
const meta = (version: unknown = VERSION) => ({ [VERSION_KEY]: version, [CAPABILITIES_KEY]: {} });
const request = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, params });
const response = (id: number, result: unknown) => ({ jsonrpc: "2.0", id, result });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

async function boot() {
  const home = mkdtempSync(join(tmpdir(), "acon-principal-mcp-"));
  cleanups.push(async () => { rmSync(home, { recursive: true, force: true }); });
  mkdirSync(join(home, "console"), { mode: 0o700 });
  const tokenFile = join(home, "principal-token");
  const personFile = join(home, "person-token");
  writeFileSync(tokenFile, TOKEN, { mode: 0o600 });
  writeFileSync(personFile, "person-protocol-test-credential-".repeat(2), { mode: 0o600 });
  writeFileSync(join(home, "console", "principals.json"), JSON.stringify({
    version: 1, principals: [{ id: "fixture", enabled: true, tools: [toolName], bearerTokenFile: tokenFile, ratePerMinute: 60 }],
  }), { mode: 0o600 });
  const serve = serveConfig({ origins: [] }, { ACON_TOKEN_FILE: personFile });
  if (typeof serve === "string") throw new Error(serve);
  const plugin = createPrincipalPlugin();
  plugin.manifest.capabilities!.principal!.tools[0]!.inputSchema = inputSchema;
  const provider = await plugin.open({ home, log() {} });
  const originalAction = provider.principalAction!;
  provider.principalAction = async (input, actionMeta) => {
    await originalAction(input, actionMeta);
    return { ok: true, status: "ready" };
  };
  const entry: PluginEntry = { tool: plugin.manifest.tool, file: "fixture", status: "ready", manifest: plugin.manifest, provider };
  const server = startServer({ home, plugins: [entry], pluginsDir: join(home, "console", "plugins"), version: "test", serve: { ...serve, port: 0 }, log() {} });
  cleanups.push(async () => { await server.stop(); });
  const url = `${server.origin}/principal/mcp`;
  const post = (rpc: unknown, headers: Record<string, string> = {}) => fetch(url, {
    method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/json, text/event-stream",
      "Content-Type": "application/json", ...headers }, body: typeof rpc === "string" ? rpc : JSON.stringify(rpc),
  });
  const audit = () => readFileSync(join(home, "console", "logs", "principal.jsonl"), "utf8").trim().split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { url, post, provider, calls: plugin.calls, audit };
}

test("HTTP transcript interleaves stateless and initialize-era requests without retaining an era", async () => {
  const { post, calls, audit } = await boot();
  const legacy = { "MCP-Protocol-Version": LEGACY };
  const stateless = { "MCP-Protocol-Version": VERSION };
  const noCache = { ttlMs: 0, cacheScope: "private" };
  const args = { filter: { limit: 2 } };
  const content = { content: [{ type: "text", text: '{"ok":true,"status":"ready"}' }], structuredContent: { ok: true, status: "ready" }, isError: false };
  const transcript = [
    { send: request(1, "server/discover", { _meta: meta() }), headers: stateless,
      receive: response(1, complete({ supportedVersions: [VERSION], capabilities, ...noCache })) },
    { send: request(2, "tools/call", { name: toolName, arguments: args, _meta: meta() }),
      receive: response(2, complete(content)) },
    { send: request(3, "initialize", { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: "fixture", version: "1" } }), headers: legacy,
      receive: response(3, { protocolVersion: LEGACY, capabilities, serverInfo }) },
    { send: { jsonrpc: "2.0", method: "notifications/initialized" }, headers: legacy, receive: null },
    { send: request(4, "tools/list"), headers: legacy, receive: response(4, { tools }) },
    { send: request(5, "tools/list", { _meta: meta() }), headers: stateless, receive: response(5, complete({ tools, ...noCache })) },
    { send: request(6, "ping"), headers: legacy, receive: response(6, {}) },
    { send: request(7, "tools/call", { name: toolName, arguments: args }), headers: legacy, receive: response(7, content) },
  ];
  for (const step of transcript) {
    const reply = await post(step.send, step.headers);
    expect(reply.headers.get("mcp-session-id")).toBeNull();
    expect(reply.headers.get("cache-control")).toBe("no-store");
    if (step.receive === null) {
      expect(reply.status).toBe(202);
      expect(await reply.text()).toBe("");
    } else {
      expect(reply.status).toBe(200);
      expect(await reply.json()).toEqual(step.receive);
    }
  }
  expect(calls.map(({ input, meta: actor }) => ({ input, identity: actor?.identity }))).toEqual(
    Array.from({ length: 2 }, () => ({ input: { principal: "fixture", tool: toolName, input: args }, identity: "principal:fixture" })));
  const rows = audit();
  expect(rows.map(({ principal, tool, outcome }) => ({ principal, tool, outcome }))).toEqual(
    [null, toolName, null, null, null, null, null, toolName].map((tool) => ({ principal: "fixture", tool, outcome: "ok" })));
  expect(JSON.stringify(rows)).not.toContain(VERSION_KEY);
  expect(JSON.stringify(rows)).not.toContain("filter");
});

test("stateless transcript rejects bad negotiation and malformed methods without calling providers", async () => {
  const { post, calls, audit } = await boot();
  const cases = [
    { method: "server/discover", params: {}, code: -32602 },
    { method: "server/discover", params: { _meta: [] }, code: -32602 },
    { method: "tools/list", params: {}, headers: { "MCP-Protocol-Version": VERSION }, code: -32602 },
    { method: "tools/list", params: { _meta: { [CAPABILITIES_KEY]: {} } }, code: -32602 },
    { method: "tools/list", params: { _meta: meta(0) }, code: -32602 },
    { method: "tools/list", params: { _meta: { [VERSION_KEY]: VERSION } }, code: -32602 },
    { method: "tools/list", params: { _meta: { ...meta(), [CAPABILITIES_KEY]: [] } }, code: -32602 },
    { method: "tools/list", params: { _meta: meta(LEGACY) }, code: -32022, requested: LEGACY },
    { method: "server/discover", params: { _meta: meta("2099-01-01") }, headers: { "MCP-Protocol-Version": "2099-01-01" }, code: -32022, requested: "2099-01-01" },
    { method: "server/discover", params: { _meta: meta(), cursor: null }, code: -32602 },
    { method: "tools/list", params: { _meta: meta(), cursor: "next" }, code: -32602 },
    { method: "initialize", params: { _meta: meta() }, code: -32601 },
    { method: "ping", params: { _meta: meta() }, code: -32601 },
    { method: "tools/call", params: { _meta: meta(), name: 12 }, code: -32602 },
    { method: "tools/call", params: { _meta: meta(), name: toolName, arguments: null }, code: -32602 },
    { method: "tools/call", params: { _meta: meta(), name: "principal-demo.request" }, code: -32602 },
  ];
  for (const [id, { method, params, headers, code, requested }] of cases.entries()) {
    const reply = await post(request(id, method, params), headers);
    expect(reply.status).toBe(200);
    const result = await reply.json();
    expect(result).toMatchObject({ jsonrpc: "2.0", id, error: { code } });
    expect(result.error.data).toEqual(requested === undefined ? undefined : { requested, supported: [VERSION] });
  }
  const invalidLegacyHeader = await post(request(99, "tools/list"), { "MCP-Protocol-Version": "2099-01-01" });
  expect(invalidLegacyHeader.status).toBe(400);
  expect(await invalidLegacyHeader.json()).toMatchObject({ id: null, error: { code: -32600 } });
  expect(calls).toEqual([]);
  expect(audit().map((row) => row.outcome)).toEqual([...cases.map(() => "refused"), "refused"]);
});

test("stateless schema failures are complete tool errors and preserve legacy tool dispatch", async () => {
  const { post, calls, audit } = await boot();
  const invalidArgs = { filter: { limit: "wrong-type" } };
  const call = { name: toolName, arguments: invalidArgs };
  const invalid = await post(request(1, "tools/call", { ...call, _meta: meta() }));
  expect(await invalid.json()).toEqual(response(1, complete({
    isError: true, content: [{ type: "text", text: "filter.limit: expected integer" }],
  })));
  expect(calls).toEqual([]);
  expect(audit()[0]).toMatchObject({ tool: toolName, outcome: "error" });
  expect(JSON.stringify(audit())).not.toContain("wrong-type");
  expect((await (await post(request(2, "tools/call", call))).json()).result.isError).toBe(false);
  expect(calls).toHaveLength(1);
});

test("stateless POSTs keep authentication, input bounds and the nested-property guard", async () => {
  const { post, calls, audit, url } = await boot();
  const discover = request(1, "server/discover", { _meta: meta() });
  const unauthenticated = await post(discover, { Authorization: "Bearer unknown" });
  const legacyDenied = await post(request(2, "tools/list"), { Authorization: "Bearer unknown" });
  expect(unauthenticated.status).toBe(403);
  expect(await unauthenticated.json()).toEqual(await legacyDenied.json());
  expect((await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(405);
  const oversized = await post(request(3, "tools/call", { _meta: meta(), name: toolName, arguments: { data: "a".repeat(PRINCIPAL_INPUT_MAX) } }));
  expect(oversized.status).toBe(413);
  const forbidden = '{"jsonrpc":"2.0","id":4,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{"__proto__":{}}}}}';
  const blocked = await post(forbidden);
  expect(blocked.status).toBe(400);
  expect((await blocked.json()).error.code).toBe(-32700);
  expect(calls).toEqual([]);
  expect(audit().map((row) => row.outcome)).toEqual(["refused", "refused"]);
});

test("the stateless envelope remains subject to the principal output cap", async () => {
  const { provider, post, audit } = await boot();
  provider.principalAction = async () => ({ ok: true, result: Array.from({ length: 200 }, () => Array(10).fill("a".repeat(200))) });
  const reply = await post(request(1, "tools/call", { name: toolName, arguments: { filter: { limit: 2 } }, _meta: meta() }));
  expect(reply.status).toBe(502);
  const body = await reply.text();
  expect(Buffer.byteLength(body)).toBeLessThan(PRINCIPAL_OUTPUT_MAX);
  expect(JSON.parse(body).error.code).toBe(-32003);
  expect(audit()[0]).toMatchObject({ tool: toolName, outcome: "output-limit" });
});
