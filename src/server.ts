import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { BodyError, createPrincipalEndpoint, readBoundedJson, readBoundedText, readPrincipalAudit, PrincipalError } from "./principal.ts";
import { PushStore, PushDispatcher } from "./push.ts";
import { PushPoller } from "./push-poll.ts";
import { SnapshotCache, snapshotMaxAge } from "./snapshot-cache.ts";
import { canonical } from "./canonical.ts";
import { ACTION_ID, type ActionMeta, type ActionResult } from "./contract.ts";
import { ASSET_TYPES, assetResultProblems, dispatchConsoleSnapshot, dispatchConsoleAction, declaresPanel, TimeoutError, withTimeout, type PluginEntry, withoutWorkspace } from "./plugins.ts";
import type { PetPackage } from "./pets.ts";
import { readValidatedImage, readValidatedModel, type AssetPack } from "./assets.ts";
import { readQueueSnapshot } from "./queue-snapshot.ts";
import { sanitizeSpaceScene } from "./space.ts";
import type { ServeOptions } from "./serve.ts";

export interface ServerOptions {
  plugins: PluginEntry[];
  /**
   * Re-scans the plugin directory (#26), reusing the given ready entries. `/tools` calls it at most every 5 s; a newly
   * registered version serves pages loaded after it, while open pages keep the ref they started with.
   */
  reload?: (previous: PluginEntry[]) => Promise<PluginEntry[]>;
  version: string;
  pluginsDir: string;
  /** Family home used for principal registry and audit; defaults to the plugin directory grandparent. */
  home?: string;
  pluginsError?: string;
  /** Local pet packages (src/pets.ts); problems are listed in System. */
  pets?: PetPackage[];
  petProblems?: string[];
  assetPacks?: AssetPack[];
  assetProblems?: string[];
  now?: () => number;
  /** false when an interactive terminal owns shutdown, including long-lived drafts. */
  idleMs?: number | false;
  /** Limit for one provider call; 30 s by default. */
  callMs?: number;
  onIdle?: () => void;
  log?: (line: string) => void;
  /** Largest plugin asset served on GET /p/<tool>/asset; 32 MB by default. */
  assetMaxBytes?: number;
  /** H1 (`acon serve`): fixed bind, allowed hosts and origins, per-request authentication, no ticket and no idle exit. */
  serve?: ServeOptions;
}

export interface ConsoleError { at: string; tool: string; where: string; message: string }

const TICKET_MS = 60_000;
const SESSION_MS = 60 * 60_000;
/** #65: a browser signed in to a bearer node at /login stays signed in this long. */
const LOGIN_MS = 12 * 60 * 60_000;
const CONFIRM_MS = 60_000;
const ACTION_BODY_MAX = 4 * 1024 * 1024;
// The process exits within 5 minutes of the last request: 4 min 55 s idle plus at most 5 s of provider close().
const IDLE_MS = 5 * 60_000 - 5_000;
const CALL_MS = 30_000;
const RESCAN_MS = 5_000;
const LIMIT = 64;
const ERRORS = 50;
const RESERVED = ["confirmed", "fingerprint"];
const secret = () => randomBytes(32).toString("hex");
const asset = (name: string) => readFileSync(new URL(`../shell/${name}`, import.meta.url), "utf8");

const CSP = "default-src 'none'; script-src 'self'; manifest-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-src 'self'; frame-ancestors 'none'";
const ASSET_INLINE = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/csv"]);
// Assets may be framed by the shell (PDF viewer), never by another origin, and load nothing themselves.
const ASSET_CSP = "default-src 'none'; frame-ancestors 'self'";
const ASSET_ID_MAX = 512;
// Cut by code points, never inside a surrogate pair, so encodeURIComponent cannot throw on the result.
const codePoints = (name: string, max: number) => Array.from(name).slice(0, max).join("");
const fileName = (name: string) => codePoints(name.replace(/[^A-Za-z0-9._ -]/gu, "_"), 120) || "asset";
/**
 * CSP for the sandboxed Mermaid frame (#29): its own scripts and /visual/frame.css only, data: images, no connect-src
 * (so no fetch or XHR), and only the console may frame it. style-src keeps 'unsafe-inline' for Mermaid alone: during
 * render() it styles its own temporary measuring element and the SVG's <style>, and under style-src 'self' those
 * are blocked, so text is measured in the wrong font and labels are laid out too narrow (checked in Chromium:
 * 901 vs 918 px for the demo flowchart). The frame's own code sets no inline styles (test/shell.test.ts asserts it).
 */
export const PANEL_WORKER_CSP = "default-src 'none'; script-src 'self'";
export const FRAME_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
// #65: the sign-in form posts to itself and loads nothing. Under no-referrer, Chromium posts the form with
// `Origin: null`, which the origin check refuses, so this page alone uses same-origin.
const LOGIN_CSP = "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const loginPage = (status: number, message?: string) => new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>acon sign in</title></head>
<body><main><h1>Sign in to acon</h1>
<p>Paste this node's bearer token: the file that ACON_TOKEN_FILE names on the Mac running acon serve.</p>
${message ? `<p role="alert">${message}</p>\n` : ""}<form method="post" action="/login"><label for="token">Token</label> <input id="token" name="token" type="password" autocomplete="current-password" required autofocus> <button type="submit">Sign in</button></form>
</main></body></html>
`, { status, headers: { ...HEADERS, "Content-Security-Policy": LOGIN_CSP, "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin" } });
const HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": CSP,
};

/**
 * H0 local host. Ticket, session cookie and Host/Origin checks follow STAIxBWLB/agent-hub src/hub/ui.ts
 * (startDashboard), copied rather than imported so the console has no runtime dependency.
 */
export function startServer(options: ServerOptions) {
  const now = options.now ?? Date.now;
  const idleMs = options.idleMs ?? IDLE_MS;
  const callMs = options.callMs ?? CALL_MS;
  const log = options.log ?? ((line: string) => console.error(`acon: ${line}`));
  const startedAt = new Date(now()).toISOString();
  const serve = options.serve;
  const shell = { "/": ["index.html", "text/html; charset=utf-8"], "/shell.js": ["shell.js", "text/javascript; charset=utf-8"], "/snapshot-headers.js": ["snapshot-headers.js", "text/javascript; charset=utf-8"], "/queues.js": ["queues.js", "text/javascript; charset=utf-8"], "/fleet.js": ["fleet.js", "text/javascript; charset=utf-8"], "/fleet-view.js": ["fleet-view.js", "text/javascript; charset=utf-8"], "/space.js": ["space.js", "text/javascript; charset=utf-8"], "/space-team.js": ["space-team.js", "text/javascript; charset=utf-8"], "/space-board.js": ["space-board.js", "text/javascript; charset=utf-8"], "/space-tracker.js": ["space-tracker.js", "text/javascript; charset=utf-8"], "/space-flow.js": ["space-flow.js", "text/javascript; charset=utf-8"], "/space-flow-canvas.js": ["space-flow-canvas.js", "text/javascript; charset=utf-8"], "/space-view.js": ["space-view.js", "text/javascript; charset=utf-8"], "/space3d.js": ["space3d.js", "text/javascript; charset=utf-8"], "/shell.css": ["shell.css", "text/css; charset=utf-8"], "/icon.svg": ["icon.svg", "image/svg+xml"] } as const;
  const files: Record<string, { body: string; type: string; frame?: true; worker?: true }> = Object.fromEntries(Object.entries(shell).map(([path, [name, type]]) => [path, { body: asset(name), type }]));
  files["/panel-worker.js"] = { body: asset("panel-worker.js"), type: "text/javascript; charset=utf-8", worker: true };
  // Sandboxed visual frame: fixed files only, served with FRAME_CSP and framable by the console itself.
  files["/visual/frame"] = { body: asset("visual-frame.html"), type: "text/html; charset=utf-8", frame: true };
  files["/visual/frame.css"] = { body: asset("visual-frame.css"), type: "text/css; charset=utf-8", frame: true };
  files["/visual/frame.js"] = { body: asset("visual-frame.js"), type: "text/javascript; charset=utf-8", frame: true };
  files["/visual/mermaid.js"] = { body: readFileSync(new URL("../shell/vendor/mermaid/mermaid.js", import.meta.url), "utf8"), type: "text/javascript; charset=utf-8", frame: true };
  // Fixed vendored module allowlist, never a request-derived filesystem path.
  for (const name of ["three.module.js", "three.core.js", "GLTFLoader.js", "BufferGeometryUtils.js", "SkeletonUtils.js"]) files[`/vendor/${name}`] = { body: asset(`vendor/${name}`), type: "text/javascript; charset=utf-8" };
  files["/vendor/icons/icons.js"] = { body: asset("vendor/icons/icons.js"), type: "text/javascript; charset=utf-8" };
  // tools: the current load per tool, for new pages. refs: every load since start, so an open page keeps its version.
  // A tool whose registration later goes stale or disappears keeps its current load until the console restarts.
  const snapshots = new SnapshotCache({ now, onError: (tool, panel, error) => record(tool, `snapshot ${panel}`, error) });
  const tools = new Map<string, PluginEntry>();
  const refs = new Map<string, PluginEntry>();
  let entries: PluginEntry[] = [];
  const adopt = (list: PluginEntry[]) => {
    for (const p of list) if (p.status === "ready") {
      const old = tools.get(p.tool);
      if (old?.provider && old.provider !== p.provider) snapshots.dropProvider(old.provider);
      const current = { ...p, snapshotCache: snapshots };
      refs.set(p.ref ?? p.tool, current); tools.set(p.tool, current);
    }
    entries = list;
  };
  adopt(options.plugins);
  const reported = new Set<string>();
  let scannedAt = now();
  let scanning: Promise<void> | undefined;
  const refresh = () => {
    if (!options.reload || scanning || now() - scannedAt < RESCAN_MS) return scanning;
    scannedAt = now();
    return scanning = options.reload([...refs.values()]).then((list) => {
      for (const p of list) {
        // A tool that still serves an earlier load would hide this problem in the tool list; say it in System once.
        if (p.status === "ready" || p.status === "superseded" || !tools.has(p.tool)) continue;
        const key = `${p.file}\n${p.reason}`;
        if (!reported.has(key)) { reported.add(key); record(p.tool, "plugin re-scan", new Error(`${p.status}: ${p.reason}; the current load keeps serving`)); }
      }
      // A deleted registration: the load keeps serving this process, but it will not load after a restart.
      for (const tool of tools.keys()) {
        const key = `${tool}\nremoved`;
        if (list.some((p) => p.tool === tool)) reported.delete(key);
        else if (!reported.has(key)) { reported.add(key); record(tool, "plugin re-scan", new Error(`no registration is left in ${options.pluginsDir}; the current load keeps serving until acon restarts and will not load after that; run \`${tool} setup\` to register it again`)); }
      }
      adopt(list);
    }, (error) => record("acon", "plugin re-scan", error)).finally(() => { scanning = undefined; });
  };
  const tickets = new Map<string, { expires: number }>();
  const sessions = new Map<string, { expires: number }>();
  const resources = new Map<string, { expires: number; principal: string; origin: string }>();
  const confirms = new Map<string, { expires: number; session: string; tool: string; inputHash: string; fingerprint: string }>();
  const errors: ConsoleError[] = [];
  let lastSeen = now();
  const pets = options.pets ?? [];
  const assetPacks = options.assetPacks ?? [];
  const assetMaxBytes = options.assetMaxBytes ?? 32 * 1024 * 1024;

  const record = (tool: string, where: string, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    log(`${tool} ${where} failed: ${message}`);
    errors.unshift({ at: new Date(now()).toISOString(), tool, where, message: withoutWorkspace(tool, message).split("\n")[0]!.slice(0, 200) });
    errors.length = Math.min(errors.length, ERRORS);
  };
  for (const problem of options.petProblems ?? []) record("acon", "pet package skipped", new Error(problem));
  for (const problem of options.assetProblems ?? []) record("acon", "asset pack skipped", new Error(problem));
  const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...HEADERS, "Content-Type": "application/json", ...extra } });
  const reject = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);
  const prune = (map: Map<string, { expires: number }>) => { for (const [key, entry] of map) if (entry.expires <= now()) map.delete(key); };
  const cap = (map: Map<string, unknown>) => { if (map.size >= LIMIT) map.delete(map.keys().next().value!); };
  const cookieOf = (req: Request) => req.headers.get("cookie")?.split(";").map((v) => v.trim()).find((v) => v.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const call = <T>(tool: string, where: string, run: () => Promise<T>) => withTimeout(run(), callMs, `${tool} ${where}`);

  const toolList = () => [...new Set([...entries.map((p) => p.tool), ...tools.keys()])]
    .map((name) => tools.get(name) ?? entries.find((p) => p.tool === name && p.status !== "superseded") ?? entries.find((p) => p.tool === name)!)
    .map((p) => p.status === "ready" && p.manifest
    ? { tool: p.tool, ref: p.ref ?? p.tool, status: p.status, title: p.manifest.title, version: p.manifest.version, icon: p.manifest.icon, panels: p.manifest.panels, pollMs: p.manifest.pollMs, commands: p.manifest.commands ?? [], capabilities: p.manifest.capabilities ?? {} }
    : { tool: p.tool, status: p.status, reason: p.reason, file: p.file });

  async function revision(entry: PluginEntry, input: Record<string, unknown>) {
    if (entry.manifest!.capabilities?.revision !== true || typeof entry.provider!.revision !== "function") return reject(404, "revision checks are not enabled for this plugin; declare capabilities.revision and implement revision(scopes)");
    const scopes = input.scopes;
    if (!Array.isArray(scopes) || scopes.length > 20 || scopes.some((scope) => typeof scope !== "string" || scope.length === 0 || scope.length > 200) || new Set(scopes).size !== scopes.length) return reject(400, "scopes must be up to 20 unique nonempty strings of at most 200 characters");
    try {
      const result = await call(entry.tool, "revision", () => entry.provider!.revision!(scopes));
      if (!result || typeof result !== "object" || Array.isArray(result) || scopes.some((scope) => !Object.hasOwn(result, scope) || typeof result[scope] !== "string" || result[scope].length > 200)) throw new Error("revision must return a string of at most 200 characters for every requested scope");
      return json(Object.fromEntries(scopes.map((scope) => [scope, result[scope]])));
    } catch (error) {
      record(entry.tool, "revision", error);
      return reject(502, "plugin revision check failed; check System and retry");
    }
  }

  async function snapshot(entry: PluginEntry, input: Record<string, unknown>, known: string | null, fresh: string | null) {
    // Conditional transport is header-only; every body field remains plugin input.
    if (known !== null && !/^[0-9a-f]{64}$/.test(known)) return reject(400, "X-Acon-Known must be a SHA-256 version from X-Acon-Version");
    if (fresh !== null && fresh !== "1") return reject(400, "X-Acon-Fresh must be 1 when requesting a fresh snapshot");
    const caps = entry.manifest!.capabilities ?? {};
    const panel = input.panel;
    const allowed = declaresPanel(entry.manifest!, panel);
    if (typeof panel !== "string" || !allowed) return reject(400, "unknown panel");
    const after = input.after ?? 0;
    if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0) return reject(400, "invalid cursor");
    if (panel === "search") {
      if (typeof input.q !== "string" || input.q.length > 200) return reject(400, "q must be a string of at most 200 characters");
      const limit = input.limit ?? 10;
      if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 10) return reject(400, "limit must be 1-10");
    }
    const queues = panel === "queues" && caps.queues === true;
    const { queueId, cursor } = input;
    if (queues && queueId !== undefined && (typeof queueId !== "string" || !queueId.trim())) {
      return reject(400, "queueId is invalid; use a nonempty id from the queue catalog");
    }
    if (queues && cursor !== undefined && (typeof cursor !== "string" || !cursor.trim() || queueId === undefined)) {
      return reject(400, "cursor is invalid; use nextCursor with its queueId");
    }
    try {
      if (fresh === "1") snapshots.invalidateTool(entry.tool);
      const request = { ...input, after, panel };
      const reply = await snapshots.read({ provider: entry.provider!, tool: entry.tool, panel, namespace: "console", input: request,
        ttlMs: snapshotMaxAge(entry.manifest!, panel), load: async () => {
          const result = await call(entry.tool, "snapshot", () => dispatchConsoleSnapshot(entry, request));
          if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("snapshot must return an object");
          if (queues) return readQueueSnapshot(result, { actions: caps.actions, queueId: typeof queueId === "string" ? queueId : undefined });
          if (result.ok === false || panel !== "space" || caps.space !== true) return result;
          const cursor = Number.isSafeInteger(result.cursor) && (result.cursor as number) >= 0 ? { cursor: result.cursor } : {};
          // A Space cursor-only reply carries no scene to project. Keep its bounded transport fields.
          if (result.changed === false && result.scene === undefined) return { changed: false, ...cursor };
          const clean = sanitizeSpaceScene(result.scene);
          return { ok: true, ...clean, ...(result.changed === false ? { changed: false } : {}), ...cursor };
        } });
      // A producer cursor/changed:false reply is authoritative, including legacy full replies.
      const unchanged = known === reply.version && reply.value.changed !== false && reply.value.ok !== false;
      return json(unchanged ? { changed: false } : reply.value, 200, { "X-Acon-Cache": reply.status, "X-Acon-Cache-Age-Ms": String(reply.ageMs),
        "X-Acon-Sampled-At": new Date(reply.sampledAt).toISOString(), "X-Acon-Version": reply.version });
    } catch (error) {
      record(entry.tool, `snapshot ${panel}`, error);
      return reject(502, `${entry.tool} could not refresh; details are in System`);
    }
  }

  /** GET /p/<tool>/asset?id=: provider bytes behind the session, type allowlist and size cap. */
  async function pluginAsset(entry: PluginEntry, id: string | null) {
    const provider = entry.provider!;
    if (typeof provider.asset !== "function") return reject(404, "this plugin has no assets");
    if (!id || id.length > ASSET_ID_MAX) return reject(400, "asset id required");
    let result: Awaited<ReturnType<NonNullable<typeof provider.asset>>>;
    try {
      result = await call(entry.tool, "asset", () => Promise.resolve().then(() => provider.asset!({ id })));
    } catch (error) {
      record(entry.tool, "asset", error);
      return reject(502, `${entry.tool} could not read the asset; details are in System`);
    }
    if (result === null || result === undefined) return reject(404, "unknown asset");
    const problem = assetResultProblems(result)[0];
    if (problem) { record(entry.tool, "asset", new Error(problem)); return reject(502, `${entry.tool} sent an invalid asset; details are in System`); }
    const mime = result.mime;
    if (!ASSET_TYPES.has(mime)) { record(entry.tool, "asset", new Error(`type ${mime.slice(0, 60)} is not allowed`)); return reject(415, `${entry.tool} sent a type the console does not serve`); }
    if (result.bytes.byteLength > assetMaxBytes) { record(entry.tool, "asset", new Error(`${result.bytes.byteLength} bytes is over the ${assetMaxBytes} byte limit`)); return reject(413, "asset is larger than the console serves"); }
    const name = fileName(result.name);
    const disposition = `${ASSET_INLINE.has(mime) ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(codePoints(result.name, 120).toWellFormed())}`;
    const type = mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime;
    return new Response(new Uint8Array(result.bytes), { headers: { ...HEADERS, "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": ASSET_CSP, "Content-Type": type, "Content-Disposition": disposition, "Content-Length": String(result.bytes.byteLength) } });
  }

  const hashActionInput = (input: Record<string, unknown>): string => createHash("sha256").update(canonical(input)).digest("hex");

  async function action(entry: PluginEntry, session: string, input: Record<string, unknown>, meta: ActionMeta) {
    // #45: first, before any token lookup, so a replayed confirm token is neither honoured nor consumed.
    if (serve?.readOnly) return reject(403, "read-only node", { readOnly: true });
    const name = input.action;
    if (typeof name !== "string" || !ACTION_ID.test(name)) return reject(400, "invalid action");
    const declared = entry.manifest!.capabilities?.actions;
    if (declared && !declared.includes(name)) return reject(400, "action not declared by the plugin");
    if (RESERVED.some((key) => key in input)) return reject(400, "confirmed and fingerprint are set by the console, not the page");
    const { confirmToken, ...rest } = input;
    let request: Record<string, unknown> = rest;
    if (confirmToken !== undefined) {
      prune(confirms);
      const bound = typeof confirmToken === "string" ? confirms.get(confirmToken) : undefined;
      if (typeof confirmToken === "string") confirms.delete(confirmToken);
      if (!bound || bound.session !== session || bound.tool !== (entry.ref ?? entry.tool) || bound.inputHash !== hashActionInput(rest)) {
        return reject(409, "this preview expired or was already used; review it again", { stale: true });
      }
      request = { ...rest, confirmed: true, fingerprint: bound.fingerprint };
    }
    let result: ActionResult;
    // meta comes from the verified session, never from the body; an input key named meta stays page data.
    const running = Promise.resolve().then(() => dispatchConsoleAction(entry, request as { action: string }, meta));
    try {
      result = await withTimeout(running, callMs, `${entry.tool} action`);
      if (!result || typeof result !== "object" || typeof (result as { ok?: unknown }).ok !== "boolean") throw new Error("action must return {ok: boolean}");
    } catch (error) {
      if (error instanceof TimeoutError) {
        // The provider may still finish: say the outcome is unknown, and log it in System when it settles.
        record(entry.tool, `action ${name}`, new Error(`still running after ${callMs / 1000} s; outcome unknown`));
        running.then((late) => record(entry.tool, `action ${name}`, new Error(`finished after the timeout: ${late && typeof late === "object" && "ok" in late && late.ok ? "ok" : "not ok"}`)),
          (late) => record(entry.tool, `action ${name}`, late));
        snapshots.invalidateTool(entry.tool);
        return reject(504, `${entry.tool} is still working on ${name}; check System for the outcome before you retry`, { indeterminate: true });
      }
      record(entry.tool, `action ${name}`, error);
      return reject(502, `${entry.tool} could not run ${name}; details are in System`);
    }
    if (!result.ok && "needsConfirm" in result && result.needsConfirm) {
      if (typeof result.fingerprint !== "string" || !result.fingerprint || !Array.isArray(result.preview)) {
        record(entry.tool, `action ${name}`, new Error("needsConfirm without fingerprint or preview"));
        return reject(502, `${entry.tool} sent an incomplete preview; details are in System`);
      }
      prune(confirms);
      cap(confirms);
      const token = secret();
      confirms.set(token, { expires: now() + CONFIRM_MS, session, tool: entry.ref ?? entry.tool, inputHash: hashActionInput(rest), fingerprint: result.fingerprint });
      return json({ ...result, confirmToken: token, validMs: CONFIRM_MS, ...(confirmToken !== undefined ? { changed: true } : {}) });
    }
    return json(result);
  }

  async function signIn(req: Request, checkToken: (token: string) => boolean, originOk: boolean): Promise<Response> {
    if (req.method === "GET") return loginPage(200);
    if (req.method !== "POST") return reject(405, "GET or POST required");
    if (!originOk) return reject(403, "origin required; open this node at an address listed in --origin");
    const type = req.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (type !== "application/x-www-form-urlencoded") return reject(415, `Content-Type ${type ? type.slice(0, 60) : "(missing)"} is not a sign-in form; open /login in a browser, or POST application/x-www-form-urlencoded with a token field`);
    let form: string;
    try { form = await readBoundedText(req, 32 * 1024); }
    catch (error) { return reject(error instanceof BodyError ? error.status : 400, "sign-in form is oversized or incomplete; submit a complete form under 32 KiB"); }
    if (!checkToken(new URLSearchParams(form).get("token") ?? "")) return loginPage(401, "That is not this node's token. Copy it again from the token file and retry.");
    cap(sessions);
    const session = secret();
    sessions.set(session, { expires: now() + LOGIN_MS });
    return new Response(null, { status: 303, headers: { ...HEADERS, Location: "/", "Set-Cookie": `${cookieName}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${LOGIN_MS / 1000}` } });
  }

  // No files, keys, or polling are created by local acon ui. An empty serve store sends nothing.
  const pushStore = serve ? new PushStore(options.home ?? dirname(dirname(options.pluginsDir))) : undefined;
  const pushPoller = pushStore ? new PushPoller(pushStore, new PushDispatcher(pushStore), async () => { await refresh(); return [...tools.values()]; }, log) : undefined;
  pushPoller?.start();

  const principalEndpoint = serve && serve.mode !== "loopback" ? createPrincipalEndpoint({ home: options.home ?? dirname(dirname(options.pluginsDir)), serve, getPlugins: async () => { await refresh(); return [...tools.values()]; }, version: options.version, callMs, log, now }) : undefined;

  async function handle(req: Request): Promise<Response> {
      const url = new URL(req.url);
      const path = url.pathname;
      // H1 health probe stays public, including the opaque reachability probe used by H2.
      if (serve && path === "/healthz" && (req.method === "GET" || req.method === "HEAD")) return new Response(null, { status: 204, headers: HEADERS });
      lastSeen = now();
      if (!serve) armIdle();
      if (serve ? !serve.hosts.includes(req.headers.get("host") ?? "") : req.headers.get("host") !== host) return reject(403, "forbidden host");
      if (path === "/audit" && serve && !serve.auditView) return reject(403, "audit is available only in local acon ui; open the local console to view it");
      if (path === "/principal" || path.startsWith("/principal/")) {
        if (!principalEndpoint) return reject(404, "principal routes require authenticated serve mode; configure Access or bearer authentication");
        return principalEndpoint(req);
      }
      const requestOrigin = req.headers.get("origin");
      const originOk = requestOrigin !== null && (serve ? serve.origins.includes(requestOrigin) : requestOrigin === origin);
      if (requestOrigin !== null && !originOk) return reject(403, "forbidden origin");
      if (serve && req.method === "OPTIONS") {
        const method = req.headers.get("access-control-request-method");
        const headers = (req.headers.get("access-control-request-headers") ?? "").toLowerCase().split(",").map((h) => h.trim()).filter(Boolean);
        if (!originOk || !["GET", "POST"].includes(method ?? "") || headers.some((h) => !["authorization", "content-type", "x-acon-known", "x-acon-fresh"].includes(h))) return reject(403, "CORS preflight refused; use a configured --origin and GET or POST with authorization, content-type, x-acon-known or x-acon-fresh");
        return new Response(null, { status: 204, headers: { ...HEADERS, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Acon-Known, X-Acon-Fresh", "Access-Control-Max-Age": "300" } });
      }
      prune(resources);
      const grant = resources.get(url.searchParams.get("acon_resource") ?? "");
      const resourcePath = /^\/(?:p\/[^/]+\/(?:panel\.js|panel\.css|asset)|pets\/[^/]+\/sheet|assets\/[^/]+\/[^/]+|models\/[^/]+\/[^/]+)$/.test(path);
      const resourceGrant = serve && req.method === "GET" && resourcePath && grant && (!requestOrigin || requestOrigin === grant.origin) && serve.origins.includes(grant.origin) ? grant : undefined;
      prune(sessions);
      // #65: a bearer node signs a browser in at /login; the session cookie then stands for the token.
      const checkToken = serve?.checkToken;
      if (checkToken && path === "/login") return signIn(req, checkToken, originOk);
      const signedIn = checkToken !== undefined && sessions.has(cookieOf(req) ?? "");
      // A resource grant is GET-only. It cannot authenticate JSON, action or session requests.
      const principal = serve ? (resourceGrant?.principal ?? (signedIn ? "bearer" : await serve.authenticate(req))) : null;
      const auditPerson = async () => {
        if (serve?.auditView !== true) return false;
        if (serve.mode === "bearer") return signedIn;
        if (serve.mode !== "access" || !principal?.startsWith("access:")) return false;
        try {
          const identity = await serve.verifyAccess?.(req);
          return Boolean(identity?.email && !identity.commonName && principal === `access:${identity.sub}`);
        } catch { return false; }
      };
      if (path === "/audit" && serve && !await auditPerson()) {
        return reject(403, "audit requires a verified person session; sign in through Cloudflare Access as a user or open /login in the node browser");
      }
      if (serve && principal === null) {
        // A browser opening the console goes to the sign-in form; every other caller keeps the 401. Browsers send
        // Sec-Fetch-Mode only to trustworthy origins, so plain http on a WARP address is recognized by Accept.
        const navigation = req.headers.get("sec-fetch-mode") === "navigate" || (req.headers.get("accept") ?? "").includes("text/html");
        return checkToken && req.method === "GET" && path === "/" && navigation ? new Response(null, { status: 303, headers: { ...HEADERS, Location: "/login" } }) : reject(401, "authentication required");
      }
      prune(tickets);
      const cookie = serve ? principal! : cookieOf(req);
      const live = serve ? true : cookie !== undefined && sessions.has(cookie);
      const pet = /^\/pets\/([a-z0-9][a-z0-9-]{0,31})\/sheet$/.exec(path);
      const packedImage = /^\/assets\/([a-z0-9][a-z0-9-]{0,31})\/([a-z0-9][a-z0-9-]{0,31})$/.exec(path);
      const packedModel = /^\/models\/([a-z0-9][a-z0-9-]{0,31})\/([a-z0-9][a-z0-9-]{0,31})$/.exec(path);
      const plugin = /^\/p\/([a-z][a-z0-9-]{1,15}(?:@[0-9a-f]{12})?)\/(panel\.js|panel\.css|snapshot|revision|action|asset)$/.exec(path);
      // `<tool>` means the current load; `<tool>@<hash>` the load a page started with, kept until restart.
      const pluginEntry = () => plugin![1]!.includes("@") ? refs.get(plugin![1]!) : tools.get(plugin![1]!);
      const unknownTool = () => plugin![1]!.includes("@") && tools.has(plugin![1]!.split("@")[0]!)
        ? reject(409, "this page uses a plugin version the console no longer has; reload the page", { reload: true })
        : reject(404, "unknown tool");
      if (req.method === "GET") {
        if ((path === "/push-worker.js" || path === "/manifest.webmanifest") && serve) {
          if (!live) return reject(401, "session expired or missing; sign in again");
          return new Response(asset(path === "/push-worker.js" ? "push-worker.js" : "manifest.webmanifest"), { headers: { ...HEADERS, "Content-Type": path.endsWith(".js") ? "text/javascript; charset=utf-8" : "application/manifest+json; charset=utf-8" } });
        }
        const file = files[path];
        if (file) return new Response(file.body, { headers: { ...HEADERS, ...(file.frame ? { "Content-Security-Policy": FRAME_CSP, "X-Frame-Options": "SAMEORIGIN", "Cache-Control": "private, max-age=3600" } : {}), ...(file.worker ? { "Content-Security-Policy": PANEL_WORKER_CSP } : {}), "Content-Type": file.type } });
        if (plugin && (plugin[2] === "panel.js" || plugin[2] === "panel.css")) {
          if (!live) return reject(401, "session expired or missing; run acon ui");
          const entry = pluginEntry();
          if (!entry) return unknownTool();
          const js = plugin[2] === "panel.js";
          return new Response(js ? entry.provider!.assets.js : entry.provider!.assets.css ?? "", { headers: { ...HEADERS, "Content-Type": js ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8" } });
        }
        if (plugin && plugin[2] === "asset") {
          if (!live) return reject(401, "session expired or missing; run acon ui");
          // Same-origin fetches and frames only; the SameSite=Strict cookie already keeps cross-site requests out.
          const site = req.headers.get("sec-fetch-site");
          if (!resourceGrant && !(serve && originOk) && site !== null && site !== "same-origin" && site !== "none") return reject(403, "cross-site asset request");
          const entry = pluginEntry();
          if (!entry) return unknownTool();
          return pluginAsset(entry, url.searchParams.get("id"));
        }
        if (pet) {
          if (!live) return reject(401, "session expired or missing; run acon ui");
          const entry = pets.find((p) => p.id === pet[1]);
          // Re-check at serve time: the file may have been swapped for a link or grown since the scan.
          if (!entry) return reject(404, "unknown pet");
          const image = readValidatedImage(entry.file, 8 * 1024 * 1024, "the sprite sheet");
          if (typeof image === "string") return reject(404, "unknown pet");
          return new Response(new Uint8Array(image.bytes), { headers: { ...HEADERS, "Content-Type": image.type } });
        }
        if (packedImage) {
          if (!live) return reject(401, "session expired or missing; run acon ui");
          const pack = assetPacks.find((p) => p.id === packedImage[1]);
          const entry = pack?.images[packedImage[2]!];
          if (!entry) return reject(404, "unknown asset");
          const image = readValidatedImage(entry.file, 4 * 1024 * 1024);
          if (typeof image === "string") return reject(404, "unknown asset");
          return new Response(new Uint8Array(image.bytes), { headers: { ...HEADERS, "Content-Type": image.type } });
        }
        if (packedModel) {
          if (!live) return reject(401, "session expired or missing; run acon ui");
          const pack = assetPacks.find((p) => p.id === packedModel[1]);
          const entry = pack?.models?.[packedModel[2]!];
          if (!entry) return reject(404, "unknown model");
          const model = readValidatedModel(entry.file);
          if (typeof model === "string") return reject(404, "unknown model");
          return new Response(new Uint8Array(model.bytes), { headers: { ...HEADERS, "Content-Type": model.type } });
        }
        return reject(404, "not found");
      }
      if (req.method !== "POST") return reject(405, "POST required");
      if (!originOk) return reject(403, "origin required");
      if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return reject(415, "JSON required");
      const known = path === "/session" || path === "/tools" || path === "/ping" || path === "/audit" || (serve && ["/push/key", "/push/status", "/push/subscribe", "/push/unsubscribe"].includes(path)) || (plugin && (plugin[2] === "snapshot" || plugin[2] === "revision" || plugin[2] === "action"));
      if (!known) return reject(404, "not found");
      if (path !== "/session" && !live) return reject(401, "session expired or missing; run acon ui");
      const isPluginAction = plugin?.[2] === "action";
      let input: Record<string, unknown>;
      try {
        const value = await readBoundedJson(req, isPluginAction ? ACTION_BODY_MAX : 32 * 1024);
        if (!value || typeof value !== "object" || Array.isArray(value)) return reject(400, "JSON object required");
        input = value as Record<string, unknown>;
      } catch (error) {
        const status = error instanceof BodyError ? error.status : 400;
        if (status === 413) {
          return reject(413, isPluginAction
            ? "console action body exceeds 4 MiB; send a smaller action request"
            : "console JSON body exceeds 32 KiB; send a smaller console request");
        }
        return reject(status, "console JSON body is missing, invalid or incomplete; send a complete finite JSON object to this console route");
      }
      // Every accepted body has a canonical form; this refuses numbers like 1e400 that would collide with null.
      try { canonical(input); } catch { return reject(400, "numbers must be finite"); }
      if (path === "/session") {
        if (serve) {
          if (input.resources === true) {
            if (!originOk) return reject(403, "resource grants need a configured browser --origin; add the static shell origin to acon serve");
            cap(resources);
            const resourceToken = secret();
            resources.set(resourceToken, { expires: now() + SESSION_MS, principal: principal!, origin: requestOrigin! });
            return json({ ok: true, mode: "serve", resourceToken, expiresIn: SESSION_MS });
          }
          return json({ ok: true, mode: "serve" });
        }
        const ticket = typeof input.ticket === "string" ? input.ticket : "";
        if (!tickets.delete(ticket)) return reject(401, "this link was already used or has expired; run acon ui");
        cap(sessions);
        const session = secret();
        sessions.set(session, { expires: now() + SESSION_MS });
        return json({ ok: true }, 200, { "Set-Cookie": `${cookieName}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}` });
      }
      if (serve && pushStore && path.startsWith("/push/")) {
        try {
          if (path === "/push/key") return json({ publicKey: pushStore.keys().publicKey });
          if (path === "/push/status") {
            if (typeof input.endpoint !== "string" || input.endpoint.length > 2048) return reject(400, "invalid subscription; enable notifications on this device again");
            return json({ enabled: pushStore.subscriptions().some((sub) => sub.endpoint === input.endpoint) });
          }
          if (path === "/push/subscribe") { pushStore.keys(); pushStore.add(input.subscription); void pushPoller?.poll(); return json({ ok: true }); }
          if (path === "/push/unsubscribe") {
            if (typeof input.endpoint !== "string" || input.endpoint.length > 2048) return reject(400, "invalid subscription; disable notifications on this device and retry");
            pushStore.remove(input.endpoint); return json({ ok: true });
          }
        } catch (error) {
          const message = error instanceof Error && /^(invalid|unsupported)/.test(error.message) ? error.message : "push storage is unavailable; check console/push ownership and mode 0600 files";
          return reject(message.startsWith("push storage") ? 503 : 400, message);
        }
      }
      if (path === "/audit") {
        const validText = (value: unknown) => value === undefined || (typeof value === "string" && value.length <= 200 && !/[\r\n]/.test(value));
        const validDate = (value: unknown) => value === undefined || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
        const { principal, operation, outcome, from, to, offset = 0, limit = 50 } = input;
        if (![principal, operation, outcome].every(validText) || !validDate(from) || !validDate(to) || (typeof from === "string" && typeof to === "string" && from > to) || !Number.isSafeInteger(offset) || (offset as number) < 0 || !Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 100 || (input.export !== undefined && typeof input.export !== "boolean")) return reject(400, "invalid audit filters or page; use dates YYYY-MM-DD, a nonnegative offset and limit 1-100");
        try {
          return json(readPrincipalAudit(options.home ?? dirname(dirname(options.pluginsDir)), { principal: principal as string | undefined, operation: operation as string | undefined, outcome: outcome as string | undefined, from: from as string | undefined, to: to as string | undefined, offset: offset as number, limit: limit as number, export: input.export === true }));
        } catch (error) {
          return reject(503, error instanceof PrincipalError ? error.message : "principal audit is unavailable; check console/logs ownership and principal.jsonl mode 0600 before retrying");
        }
      }
      if (path === "/ping") return json({ ok: true });
      if (path === "/tools") {
        await refresh();
        return json({ ok: true, ...(serve?.readOnly ? { readOnly: true } : {}), ...(await auditPerson() ? { audit: true } : {}), node: { id: "local", version: options.version, startedAt, pluginsDir: options.pluginsDir, pluginsError: options.pluginsError }, tools: toolList(), pets: pets.map(({ id, name, description }) => ({ id, name, ...(description ? { description } : {}) })), snapshotCache: snapshots.diagnostics(), assetPacks: assetPacks.map(({ id, name, version, tile, images, models }) => ({ id, name, version, tile, images: Object.keys(images), ...(models ? { models: Object.keys(models) } : {}) })), errors });
      }
      const entry = pluginEntry();
      if (!entry) return unknownTool();
      return plugin![2] === "revision" ? revision(entry, input) : plugin![2] === "snapshot" ? snapshot(entry, input, req.headers.get("x-acon-known"), req.headers.get("x-acon-fresh")) : action(entry, cookie!, input, { identity: serve ? principal! : "local", node: "local", via: "console" });
  }
  const server = Bun.serve({
    hostname: serve ? serve.hostname.replace(/^\[(.*)\]$/, "$1") : "127.0.0.1",
    port: serve?.port ?? 0,
    // Leave room above the action limit for the route reader's own 413 diagnostic.
    maxRequestBodySize: ACTION_BODY_MAX + 64 * 1024,
    idleTimeout: 60,
    async fetch(req): Promise<Response> {
      let response: Response;
      try { response = await handle(req); }
      catch (error) { log(`request failed: ${(error as Error).message}`); response = reject(500, "console request failed"); }
      if (serve && !/^\/principal(?:\/|$)/.test(new URL(req.url).pathname)) {
        response.headers.set("Vary", "Origin");
        const requestOrigin = req.headers.get("origin");
        if (requestOrigin && serve.origins.includes(requestOrigin)) {
          response.headers.set("Access-Control-Allow-Origin", requestOrigin);
          response.headers.set("Access-Control-Allow-Credentials", "true");
          response.headers.set("Access-Control-Expose-Headers", "X-Acon-Cache, X-Acon-Cache-Age-Ms, X-Acon-Sampled-At, X-Acon-Version");
        }
      }
      return response;
    },
  });
  const host = `127.0.0.1:${server.port}`;
  const bare = serve?.hostname.replace(/^\[(.*)\]$/, "$1");
  const origin = serve ? `http://${bare!.includes(":") ? `[${bare}]` : bare}:${server.port}` : `http://${host}`;
  if (serve) {
    // The bound port is known only now (tests bind port 0): local probes on the bind address are allowed hosts.
    const port = server.port;
    serve.hosts = [...new Set([...serve.hosts, `127.0.0.1:${port}`, `localhost:${port}`, new URL(origin).host])];
    if (serve.mode === "loopback") serve.origins = [...new Set([...serve.origins, `http://127.0.0.1:${port}`, `http://localhost:${port}`])];
  }
  const cookieName = `acon_ui_${server.port}`;

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    pushPoller?.stop();
    tickets.clear();
    sessions.clear();
    confirms.clear();
    resources.clear();
    server.stop(true);
    // Each provider gets 5 s to close; a hanging one never keeps the process alive.
    await Promise.all([...refs.values()].map((entry) => withTimeout(Promise.resolve().then(() => entry.provider!.close?.()), 5_000, `${entry.tool} close`)
      .catch((error) => log(`${entry.tool} close failed: ${error instanceof Error ? error.message : String(error)}`))));
  };
  /** True when no request arrived for idleMs; then the server stops and onIdle runs. */
  const checkIdle = () => {
    if (serve || stopped || idleMs === false || now() - lastSeen < idleMs) return false;
    void stop().finally(() => options.onIdle?.());
    return true;
  };
  // One timer, re-armed on every request, fires exactly idleMs after the last one.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function armIdle() {
    if (idleMs === false) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!checkIdle()) armIdle(); }, Math.max(0, idleMs - (now() - lastSeen)));
  }
  if (!serve) armIdle();

  return {
    origin,
    port: server.port,
    errors,
    issue(): string {
      prune(tickets);
      cap(tickets);
      const ticket = secret();
      tickets.set(ticket, { expires: now() + TICKET_MS });
      return `${origin}/#${ticket}`;
    },
    checkIdle,
    stop,
  };
}
