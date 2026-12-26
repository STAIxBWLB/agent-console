import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLE_FEATURES, type ConsolePlugin, type ConsoleProvider } from "./contract.ts";
import { isPlainObject } from "./public.ts";
import { ASSET_TYPES, declaresPanel, assetResultProblems, manifestProblems, providerProblems, withTimeout } from "./plugins.ts";
import { spaceSceneProblems } from "./space.ts";

import { queueSnapshotProblems } from "./queue-snapshot.ts";
import { isText, posInt, REVIEW_BOUNDS, reviewDocProblems, SHA256, verbFormProblems } from "./validators.ts";

export { queueItemProblems, queueSnapshotProblems } from "./queue-snapshot.ts";
export { REVIEW_BOUNDS, reviewDocProblems, verbFormProblems } from "./validators.ts";
export { spaceSceneProblems } from "./space.ts";
export { principalToolProblems } from "./plugins.ts";

export interface ConformanceOptions {
  /** Family home passed to open(); a fresh temp directory by default. */
  home?: string;
  /** Workspace directory passed to open() (#203). Without it the plugin must open and answer with none set. */
  workspace?: string;
  /** Actions that must answer needsConfirm when sent without confirmation. */
  destructive?: ({ action: string } & Record<string, unknown>)[];
  /** Asset ids that must answer a served type (provider.asset). */
  assets?: string[];
  /**
   * Review documents to check (#115): `pick` returns the ReviewDoc from that panel's snapshot. Each must pass
   * reviewDocProblems, and every page asset of a `pages` document must answer a served image type.
   */
  reviewDocs?: { panel: string; params?: Record<string, string>; pick(snapshot: Record<string, unknown>): unknown }[];
}

const GROUPS = ["decision", "review", "result", "candidate", "alert"];
/** What the console passes as action meta (#27), so a plugin that reads meta.identity is checked as it runs. */
const META = { identity: "local", node: "local", via: "console", actor: { kind: "person", id: "local" } } as const;
export function inboxItemProblems(item: unknown): string[] {
  const i = item as Record<string, unknown> | null;
  if (!i || typeof i !== "object") return ["item must be an object"];
  const out: string[] = [];
  for (const key of ["id", "kind", "title", "at"]) if (!isText(i[key])) out.push(`item.${key} must be a non-empty string`);
  if (i.push !== undefined && typeof i.push !== "boolean") out.push("item.push must be a boolean when present");
  if (!GROUPS.includes(i.group as string)) out.push("item.group must be decision, review, result, candidate or alert");
  if (typeof i.at === "string" && Number.isNaN(Date.parse(i.at))) out.push("item.at must be an ISO time");
  if (!Array.isArray(i.verbs) || i.verbs.some((v) => !v || !isText(v.id) || !isText(v.label))) out.push("item.verbs must be {id, label}[]");
  else {
    if (i.verbs.some((v) => v.reason !== undefined && v.reason !== "optional" && v.reason !== "required")) out.push("item.verbs[].reason must be optional or required");
    for (const v of i.verbs) if (v.form !== undefined) out.push(...verbFormProblems(v.form).map((p) => `verb ${String(v.id)}: ${p}`));
  }
  const seen = i.seen as Record<string, unknown> | undefined;
  if (seen !== undefined && (!seen || !isText(seen.action))) out.push("item.seen.action must be a non-empty string");
  const link = i.link as Record<string, unknown> | undefined;
  if (!link || !isText(link.panel)) out.push("item.link.panel is required");
  return out;
}

/** Items present in both inbox snapshots whose `at` changed; snooze and oldest-first order key on `at`. */
export function stableAtProblems(first: unknown[], second: unknown[]): string[] {
  const at = new Map<unknown, unknown>();
  for (const item of first) if (item && typeof item === "object") at.set((item as { id?: unknown }).id, (item as { at?: unknown }).at);
  const out: string[] = [];
  for (const item of second) {
    const { id, at: now } = (item ?? {}) as { id?: unknown; at?: unknown };
    if (at.has(id) && at.get(id) !== now) out.push(`item ${String(id)}: at changed from ${String(at.get(id))} to ${String(now)} with nothing changed`);
  }
  return out;
}

/** Problems in a ui.table column list; panels and #29-style payloads can assert this is empty. */
export function tableColumnProblems(columns: unknown): string[] {
  if (!Array.isArray(columns)) return ["columns must be an array"];
  const out: string[] = [];
  if (columns.length > 12) out.push(`columns: ${columns.length} exceeds 12; ui.table shows the first 12`);
  const keys = new Set<unknown>();
  columns.forEach((c, i) => {
    const col = (c ?? {}) as Record<string, unknown>;
    if (!isText(col.key)) out.push(`columns[${i}].key must be a non-empty string`);
    else if (keys.has(col.key)) out.push(`columns[${i}].key ${String(col.key)} repeats`);
    keys.add(col.key);
    if (!isText(col.label)) out.push(`columns[${i}].label must be a non-empty string`);
    if (col.align !== undefined && col.align !== "start" && col.align !== "end") out.push(`columns[${i}].align must be start or end`);
    if (col.format !== undefined && !["text", "number", "percent"].includes(col.format as string)) out.push(`columns[${i}].format must be text, number or percent`);
  });
  return out;
}

const unit = (v: unknown) => finiteNum(v) && (v as number) >= 0 && (v as number) <= 1;
const finiteNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);

function selectorProblems(s: unknown, at: string): string[] {
  const x = (s ?? {}) as Record<string, unknown>;
  if (!s || typeof s !== "object") return [`${at} must be an object`];
  switch (x.kind) {
    case "lineRange":
      if (!posInt(x.startLine) || !posInt(x.endLine)) return [`${at}: startLine and endLine must be integers >= 1`];
      return (x.startLine as number) > (x.endLine as number) ? [`${at}: startLine must not exceed endLine`] : [];
    case "textQuote": {
      const out: string[] = [];
      if (typeof x.exact !== "string" || !x.exact) out.push(`${at}.exact must be a non-empty string`);
      else if (x.exact.length > REVIEW_BOUNDS.exact) out.push(`${at}.exact is over ${REVIEW_BOUNDS.exact} characters`);
      for (const k of ["prefix", "suffix"]) {
        if (typeof x[k] !== "string") out.push(`${at}.${k} must be a string`);
        else if ((x[k] as string).length > REVIEW_BOUNDS.context) out.push(`${at}.${k} is over ${REVIEW_BOUNDS.context} characters`);
      }
      return out;
    }
    case "diffHunk":
      return typeof x.hunkHeader === "string" && x.hunkHeader.startsWith("@@") ? [] : [`${at}.hunkHeader must be a unified diff hunk header`];
    case "structural":
      return isText(x.scheme) && isText(x.ref) ? [] : [`${at}: scheme and ref must be non-empty strings`];
    case "region": {
      const out = ["x", "y", "width", "height"].filter((k) => !finiteNum(x[k]) || (x[k] as number) < 0).map((k) => `${at}.${k} must be a number >= 0`);
      if (x.page !== undefined && !posInt(x.page)) out.push(`${at}.page must be an integer >= 1`);
      return out;
    }
    case "page": {
      const out: string[] = [];
      for (const k of Object.keys(x)) if (!["kind", "page", "rect"].includes(k)) out.push(`${at}.${k} is not a page selector field`);
      if (!posInt(x.page)) out.push(`${at}.page must be an integer >= 1`);
      if (x.rect !== undefined) {
        const r = x.rect;
        if (!Array.isArray(r) || r.length !== 4 || !r.every(unit)) out.push(`${at}.rect must be [x0, y0, x1, y1] with numbers from 0 to 1`);
        else if (!((r[0] as number) < (r[2] as number) && (r[1] as number) < (r[3] as number))) out.push(`${at}.rect must have x0 < x1 and y0 < y1`);
      }
      return out;
    }
    default:
      return [`${at}.kind must be lineRange, textQuote, diffHunk, structural, region or page`];
  }
}

/** Problems in one ReviewAnchor. */
export function reviewAnchorProblems(anchor: unknown): string[] {
  const a = (anchor ?? {}) as Record<string, unknown>;
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) return ["anchor must be an object"];
  const out: string[] = [];
  if (!isText(a.path)) out.push("anchor.path must be a non-empty string");
  if (a.side !== undefined && a.side !== "base" && a.side !== "head") out.push("anchor.side must be base or head");
  if (a.contentHash !== undefined && (typeof a.contentHash !== "string" || !SHA256.test(a.contentHash))) out.push("anchor.contentHash must be a lowercase hex sha256");
  if (a.projection !== undefined) {
    const p = (a.projection ?? {}) as Record<string, unknown>;
    if (!a.projection || typeof a.projection !== "object" || !isText(p.name) || !isText(p.version)) out.push("anchor.projection must be {name, version}");
  }
  if (!Array.isArray(a.selectors) || !a.selectors.length) out.push("anchor.selectors must be a non-empty array");
  else {
    if (a.selectors.length > REVIEW_BOUNDS.selectors) out.push(`anchor.selectors has more than ${REVIEW_BOUNDS.selectors} selectors`);
    a.selectors.forEach((s, i) => out.push(...selectorProblems(s, `anchor.selectors[${i}]`)));
  }
  return out;
}

/** Problems in one ReviewThread. */
export function reviewThreadProblems(thread: unknown): string[] {
  const t = (thread ?? {}) as Record<string, unknown>;
  if (!thread || typeof thread !== "object" || Array.isArray(thread)) return ["thread must be an object"];
  const out: string[] = [];
  if (!isText(t.id)) out.push("thread.id must be a non-empty string");
  if (!isText(t.author)) out.push("thread.author must be a non-empty string");
  if (typeof t.body !== "string" || !t.body) out.push("thread.body must be a non-empty string");
  else if (t.body.length > REVIEW_BOUNDS.body) out.push(`thread.body is over ${REVIEW_BOUNDS.body} characters`);
  if (typeof t.at !== "string" || Number.isNaN(Date.parse(t.at))) out.push("thread.at must be an ISO time");
  if (t.state !== undefined && t.state !== "open" && t.state !== "resolved") out.push("thread.state must be open or resolved");
  out.push(...reviewAnchorProblems(t.anchor).map((p) => `thread.${p}`));
  return out;
}

/** Problems in the thread list a plugin passes to ui.review: shape, bounds and unique ids. */
export function reviewProblems(threads: unknown): string[] {
  if (!Array.isArray(threads)) return ["threads must be an array"];
  const out: string[] = [];
  if (threads.length > REVIEW_BOUNDS.threads) out.push(`threads: ${threads.length} is over ${REVIEW_BOUNDS.threads}; ui.review shows the first ${REVIEW_BOUNDS.threads}`);
  const ids = new Set<unknown>();
  threads.forEach((t, i) => {
    out.push(...reviewThreadProblems(t).map((p) => `threads[${i}]: ${p}`));
    const id = (t as { id?: unknown } | null)?.id;
    if (ids.has(id)) out.push(`threads[${i}]: id ${String(id)} repeats`);
    ids.add(id);
  });
  return out;
}

/** Expands the compact forms in test/fixtures/review/cases.json: "<N x c>" strings and {repeat: {count, of, idPrefix}} lists. */
export function expandReviewCase(value: unknown): unknown {
  if (typeof value === "string") {
    const m = /^<(\d+) x (.)>$/u.exec(value);
    return m ? m[2]!.repeat(Number(m[1])) : value;
  }
  if (Array.isArray(value)) return value.map(expandReviewCase);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandReviewCase(v)]));
  return value;
}
export function reviewCaseValue(c: { value?: unknown; repeat?: { count: number; of: unknown; idPrefix: string } }): unknown {
  if (c.repeat) return Array.from({ length: c.repeat.count }, (_, i) => ({ ...(expandReviewCase(c.repeat!.of) as object), id: `${c.repeat!.idPrefix}${i}` }));
  return expandReviewCase(c.value);
}

/** Registers the api 1 conformance suite for a plugin under bun:test. */
export function registerConsoleConformance(plugin: ConsolePlugin, options: ConformanceOptions = {}): void {
  const tool = plugin.manifest?.tool ?? "plugin";
  describe(`console conformance: ${tool}`, () => {
    let provider: ConsoleProvider;
    beforeAll(async () => {
      const home = options.home ?? mkdtempSync(join(tmpdir(), "acon-conf-"));
      provider = await withTimeout(plugin.open({ home, log: () => {}, features: [...CONSOLE_FEATURES], ...(options.workspace ? { workspace: options.workspace } : {}) }), 5_000, "open()");
    });
    afterAll(async () => { await provider?.close?.(); });

    test("manifest is valid JSON-serializable data", () => {
      expect(manifestProblems(plugin.manifest)).toEqual([]);
      expect(() => JSON.stringify(plugin.manifest)).not.toThrow();
    });
    test("open() resolves to a provider", () => expect(providerProblems(provider, plugin.manifest)).toEqual([]));
    if (plugin.manifest.capabilities?.principal) test("principal snapshot ports answer objects within 5 s", async () => {
      expect(typeof provider.principalSnapshot).toBe("function");
      const panels = new Set([...plugin.manifest.panels.map((panel) => panel.id), ...["inbox", "search", "space"].filter((panel) => declaresPanel(plugin.manifest, panel))]);
      for (const panel of panels) {
        const result = await withTimeout(provider.principalSnapshot!({ principal: "acon-conformance", panel }), 5_000, "principalSnapshot");
        expect(isPlainObject(result)).toBe(true);
      }
    });
    test("every panel answers a snapshot within 5 s", async () => {
      for (const panel of plugin.manifest.panels) {
        const result = await withTimeout(provider.snapshot({ after: 0, panel: panel.id }), 5_000, `snapshot ${panel.id}`);
        expect(result && typeof result === "object" && !Array.isArray(result)).toBe(true);
      }
    });
    if (plugin.manifest.capabilities?.revision === true) test("revision returns opaque strings for panel and unknown scopes", async () => {
      expect(typeof provider.revision).toBe("function");
      const panel = plugin.manifest.panels[0]!.id;
      const scopes = [panel, ...Array.from({ length: 19 }, (_, i) => `acon-conformance-unknown-${i}`)];
      const result = await withTimeout(provider.revision!(scopes), 5_000, "revision");
      expect(isPlainObject(result)).toBe(true);
      for (const scope of scopes) expect(typeof result[scope] === "string" && result[scope]!.length <= 200).toBe(true);
      for (const scope of scopes.slice(1)) expect(result[scope]).toBe("0");
    });
    if (plugin.manifest.capabilities?.reads?.length) test("every declared read answers a snapshot within 5 s", async () => {
      for (const panel of plugin.manifest.capabilities!.reads!) {
        const result = await withTimeout(provider.snapshot({ after: 0, panel }), 5_000, `snapshot ${panel}`);
        expect(isPlainObject(result)).toBe(true);
      }
    });
    if (plugin.manifest.capabilities?.queues === true) test("queues answer a bounded catalog and item pages", async () => {
      const actions = plugin.manifest.capabilities?.actions;
      const catalog = await withTimeout(provider.snapshot({ after: 0, panel: "queues" }), 5_000, "queues catalog");
      expect(queueSnapshotProblems(catalog, { actions })).toEqual([]);
      const queueId = (catalog.queues as { id: string }[])[0]?.id;
      if (queueId === undefined) return;
      const page = await withTimeout(provider.snapshot({ after: 0, panel: "queues", queueId }), 5_000, "queues page");
      expect(queueSnapshotProblems(page, { actions, queueId })).toEqual([]);
    }, 10_500);
    if (plugin.manifest.capabilities?.inbox) test("inbox items have the InboxItem shape", async () => {
      const result = await provider.snapshot({ after: 0, panel: "inbox" });
      expect(Array.isArray(result.items)).toBe(true);
      for (const item of result.items as unknown[]) expect(inboxItemProblems(item)).toEqual([]);
    });
    if (plugin.manifest.capabilities?.inbox) test("a console without features gets no result items or verb forms", async () => {
      // An older console (no ConsoleContext.features) reports both as malformed; a plugin must check the features.
      const plain = await withTimeout(plugin.open({ home: options.home ?? mkdtempSync(join(tmpdir(), "acon-conf-")), log: () => {} }), 5_000, "open()");
      try {
        const result = await plain.snapshot({ after: 0, panel: "inbox" });
        const items = (Array.isArray(result.items) ? result.items : []) as { id?: unknown; group?: unknown; verbs?: { form?: unknown }[] }[];
        expect(items.filter((i) => i.group === "result" || i.verbs?.some((v) => v.form !== undefined)).map((i) => String(i.id))).toEqual([]);
      } finally { await plain.close?.(); }
    });
    if (plugin.manifest.capabilities?.inbox) test("inbox at is stable across snapshots", async () => {
      // Copy before the next call: a provider may reuse and mutate the same item objects.
      const first = structuredClone(await provider.snapshot({ after: 0, panel: "inbox" }));
      await Bun.sleep(50);
      const second = await provider.snapshot({ after: 0, panel: "inbox" });
      expect(stableAtProblems(first.items as unknown[], second.items as unknown[])).toEqual([]);
    });
    if (plugin.manifest.capabilities?.search) test("search answers hits and total", async () => {
      const result = await provider.snapshot({ after: 0, panel: "search", q: "a", limit: 10 });
      expect(Array.isArray(result.hits)).toBe(true);
      expect(typeof result.total).toBe("number");
    });
    if (plugin.manifest.capabilities?.space) test("space answers a public scene within 5 s", async () => {
      const result = await withTimeout(provider.snapshot({ after: 0, panel: "space" }), 5_000, "space snapshot");
      expect(spaceSceneProblems(result.scene)).toEqual([]);
    });
    test("asset, when present, answers null for an unknown id within 5 s", async () => {
      if (typeof provider.asset !== "function") return;
      const result = await withTimeout(provider.asset({ id: "acon-conformance-unknown" }), 5_000, "asset");
      expect(result).toBeNull();
    });
    for (const id of options.assets ?? []) test(`asset ${id} is a served type with bytes and a name`, async () => {
      expect(typeof provider.asset).toBe("function");
      const result = await withTimeout(provider.asset!({ id }), 5_000, `asset ${id}`);
      expect(assetResultProblems(result)).toEqual([]);
      expect(ASSET_TYPES.has(result!.mime)).toBe(true);
    });
    test("an unknown action answers ok: false", async () => {
      const result = await provider.action({ action: "acon-conformance-unknown" }, META);
      expect(result.ok).toBe(false);
    });
    for (const [i, entry] of (options.reviewDocs ?? []).entries()) test(`review document ${i + 1} (${entry.panel}) is well formed`, async () => {
      const snap = await withTimeout(provider.snapshot({ after: 0, panel: entry.panel, ...(entry.params ?? {}) }), 5_000, `${entry.panel} snapshot`);
      const doc = entry.pick(snap as Record<string, unknown>) as { kind?: string; pages?: { asset: string }[] };
      expect(reviewDocProblems(doc)).toEqual([]);
      if (doc?.kind !== "pages") return;
      expect(typeof provider.asset).toBe("function");
      for (const page of doc.pages ?? []) {
        const result = await withTimeout(provider.asset!({ id: page.asset }), 5_000, `asset ${page.asset}`);
        expect(assetResultProblems(result)).toEqual([]);
        expect(["image/png", "image/jpeg", "image/webp"]).toContain(String((result as { mime?: unknown } | null)?.mime));
      }
    });
    for (const input of options.destructive ?? []) test(`${input.action} needs confirmation`, async () => {
      const result = await provider.action(input, META);
      expect(result.ok).toBe(false);
      expect("needsConfirm" in result && result.needsConfirm).toBe(true);
      if ("needsConfirm" in result) {
        expect(typeof result.fingerprint === "string" && result.fingerprint.length > 0).toBe(true);
        expect(Array.isArray(result.preview)).toBe(true);
      }
    });
    test("panel.js is an ES module with a default export", () => {
      const scan = new Bun.Transpiler({ loader: "js" }).scan(provider.assets.js);
      expect(scan.exports).toContain("default");
    });
    test("panel css loads nothing remote", () => {
      expect(/@import|url\(\s*["']?(https?:)?\/\//i.test(provider.assets.css ?? "")).toBe(false);
    });
  });
}
