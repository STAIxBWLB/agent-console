import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildPushPayload } from "../src/push.ts";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const between = (from: string, to: string) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
const inbox = between("// ---------- inbox ----------", "function whose(item)");
const selection = between("function rowFor(", "const selectedItem");
const routing = between("function route()", "\n}\n") + "\n}\n";
const opening = between("function openItem(", "\n}\n") + "\n}\n";
const groups = between("const GROUPS =", "const NEEDS_ME");
const peek = between("function openPeek(", "let peekSig").replace("renderPeek();", "setPeek(key);");
const limit = between("const INBOX_ROWS =", "const TOOLS_MS");

type El = { tag: string; props: Record<string, any>; kids: El[] };
const item = (id: string, group: string, minute: number, extra: object = {}) => ({ id, title: id, group, at: new Date(minute * 60000).toISOString(), verbs: [], link: { panel: "p" }, ...extra });
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** Runs the shell's own inbox code over a small element tree. Provider answers are given per test. */
function harness(answers: Record<string, () => Promise<any[]>>, snoozed: Record<string, object> = {}, late: typeof answers = {}) {
  const headers: any[] = [], peeks: string[] = [], toasts: string[] = [], focused: string[] = [], replaced: string[] = [];
  const all = (el: El): El[] => [el, ...el.kids.flatMap(all)];
  let drawn: El[] = [], active: object | null = null;
  const node = (el: El) => ({ dataset: { key: el.props["data-key"] }, classList: { toggle() {} }, scrollIntoView() {},
    querySelector: () => ({ toggleAttribute() {}, focus: () => { focused.push(el.props["data-key"]); el.kids.find((kid) => kid.props.class === "row-main")?.props.onfocus(); } }), querySelectorAll: () => [] });
  const rows = () => drawn.flatMap(all).filter((el) => String(el.props.class ?? "").startsWith("row ") || el.props.class === "row");
  const view = { replaceChildren: (...kids: El[]) => { drawn = kids; }, querySelector: (q: string) => {
    const key = /data-key="([^"]+)"/.exec(q)?.[1];
    const found = key && rows().find((el) => el.props["data-key"] === key);
    return found ? node(found) : null;
  } };
  let kept: object | null = null, next: any = { area: "inbox", params: {} };
  const state: any = { panels: new Map(), inbox: new Map(), route: { area: "inbox" }, selectedKey: null, peekKey: null, inboxSig: "" };
  const api: any = runInNewContext(`let reasonBox = null;\n${groups}\n${limit}\n${inbox}\n${selection}\n${peek}\n${routing}\n${opening}
    ({ renderInbox, selectKey, openPeek, openItem, route, resumePush, moveSelection, followPush, pollInbox, sortedItems, setReason: (value) => { reasonBox = value; } })`, {
    state, crypto, TextEncoder, Uint8Array, btoa, Date, CSS: { escape: (value: string) => value }, INBOX_MS: 5000,
    adaptivePollMs: () => 5000, store: (_key: string, value?: any) => { if (value) { for (const k of Object.keys(snoozed)) delete snoozed[k]; Object.assign(snoozed, value); } return { ...snoozed }; }, str: (value: unknown) => String(value ?? ""), plural: (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`,
    readyTools: () => Object.keys(answers).map((tool) => ({ tool, capabilities: { inbox: true } })), toolById: () => undefined, readOnly: () => false,
    h: (tag: string, props: any, ...kids: any[]): El => ({ tag, props: props ?? {}, kids: kids.flat().filter(Boolean) }), icon: () => null,
    $: (id: string) => id === "view-inbox" ? view : { contains: () => false, hidden: true, focus() {}, classList: { toggle() {} } },
    staticTransport: null, parseRoute: () => next, updateReadOnly() {}, pip: {}, renderCrumbs() {}, renderTabs() {}, showTool() {}, closeSheet() {},
    navigate: (area: string) => { next = { area: "tool", tool: area, params: {} }; api.route(); },
    loadTools: async () => { Object.assign(answers, late); return true; },
    caches: { open: async () => ({ match: async () => { const held = kept; return held && { json: async () => held }; }, delete: async () => { kept = null; } }) },
    document: { get activeElement() { return active; }, querySelectorAll: () => rows().map(node) },
    whose: () => null, verbButtons: () => [], placeReason() {}, markAllRead() {}, validForm: () => true, renderRail() {}, renderMini() {}, renderPeek() {}, clientError() {}, subline: () => "", hashFor: () => "#/local/inbox", history: { replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url); } },
    setPeek: (key: string) => { peeks.push(key); }, toast: (text: string) => { toasts.push(text); },
    post: async (url: string, _body: unknown, sent: any) => { headers.push(sent); const items = await answers[url.split("/")[2]!]!(); return items.length && items[0] === "fail" ? { status: 502, data: {}, headers: {} } : { status: 200, data: { items }, headers: {} }; },
  });
  return { api, state, keep: (value: object) => { kept = value; }, kept: () => kept, go: (value: object) => { next = value; api.route(); }, holdFocus: (key: string) => { active = { closest: (q: string) => q === ".row" ? { dataset: { key }, querySelectorAll: () => [] } : null }; }, headers, snoozed, peeks, toasts, focused, replaced, keys: () => rows().map((el) => el.props["data-key"]),
    badges: () => drawn.flatMap(all).filter((el) => el.props.class === "badge").map((el) => el.props.text), more: () => drawn.flatMap(all).filter((el) => String(el.props.class).includes("group-more")) };
}
const tag = (tool: string, id: string) => buildPushPayload(tool, id).tag;
const reviews = Array.from({ length: 50 }, (_, i) => item(`r${i}`, "review", i));

test("a long group shows 20 rows, its full count and a control that reveals the rest", async () => {
  const h = harness({ demo: async () => [...reviews, item("alarm", "alert", 99)] });
  await h.api.pollInbox();
  expect(h.keys()).toHaveLength(21);
  expect(h.keys().at(-1)).toBe("demo:alarm");
  expect(h.badges()).toEqual(["50", "1"]);
  expect(h.more().map((el) => el.props.text)).toEqual(["Show all 50"]);
  h.more()[0]!.props.onclick();
  expect(h.keys()).toHaveLength(51);
  expect(h.more()).toEqual([]);
  expect(h.focused.at(-1)).toBe("demo:r20");
});

test("a group of exactly 20 has no control", async () => {
  const h = harness({ demo: async () => reviews.slice(0, 20) });
  await h.api.pollInbox();
  expect(h.keys()).toHaveLength(20);
  expect(h.more()).toEqual([]);
});

test("moving past the limit and an open reason box both draw the hidden rows", async () => {
  const h = harness({ demo: async () => reviews });
  await h.api.pollInbox();
  h.api.selectKey("demo:r19"); expect(h.keys()).toHaveLength(20);
  h.api.moveSelection(1);
  expect(h.state.selectedKey).toBe("demo:r20");
  expect(h.focused.at(-1)).toBe("demo:r20");
  expect(h.keys()).toHaveLength(50);
  const other = harness({ demo: async () => reviews });
  other.api.setReason({ key: "demo:r30", el: { contains: () => false } });
  await other.api.pollInbox();
  expect(other.keys()).toContain("demo:r30");
});

test("items that sent a notification come first in their group, then oldest first", async () => {
  const h = harness({ demo: async () => [item("old", "alert", 1), item("late", "alert", 9, { push: true }), item("mid", "alert", 5), item("early", "alert", 2, { push: true })] });
  await h.api.pollInbox();
  expect(h.api.sortedItems().map((i: any) => i.id)).toEqual(["early", "late", "old", "mid"]);
});

test("a notification opens its item past the limit, once, and leaves a clean address", async () => {
  const h = harness({ demo: async () => reviews });
  await h.api.pollInbox();
  h.api.followPush(tag("demo", "r42")); await flush();
  expect(h.state.selectedKey).toBe("demo:r42");
  expect(h.peeks).toEqual(["demo:r42"]);
  expect(h.keys()).toContain("demo:r42");
  expect(h.replaced).toEqual(["#/local/inbox"]);
  await h.api.pollInbox(); await flush();
  expect(h.peeks).toHaveLength(1);
  expect(h.toasts).toEqual([]);
});

test("a notification waits for its item to load, and says so when no tool has it", async () => {
  let release!: (items: any[]) => void;
  const h = harness({ fast: async () => [item("a", "review", 1)], slow: () => new Promise((resolve) => { release = resolve; }) });
  h.api.followPush(tag("slow", "late")); await flush();
  expect(h.peeks).toEqual([]); expect(h.toasts).toEqual([]);
  release([item("late", "alert", 2)]); await flush();
  expect(h.peeks).toEqual(["slow:late"]); expect(h.toasts).toEqual([]);

  const gone = harness({ fast: async () => [item("a", "review", 1)] });
  gone.api.followPush(tag("fast", "gone")); await flush();
  expect(gone.peeks).toEqual([]);
  expect(gone.toasts).toEqual(["The item from that notification is not in the inbox now."]);
  const malformed = harness({ fast: async () => [item("a", "review", 1)] });
  malformed.api.followPush("not-a-tag"); await flush();
  expect(malformed.toasts).toEqual([]);
});

test("a selection made while a notified item loads is not taken over", async () => {
  let release!: (items: any[]) => void;
  const h = harness({ fast: async () => reviews.slice(0, 3), slow: () => new Promise((resolve) => { release = resolve; }) });
  h.api.followPush(tag("slow", "late")); await flush();
  h.api.selectKey("fast:r2");
  release([item("late", "alert", 2)]); await flush();
  expect(h.state.selectedKey).toBe("fast:r2");
  expect(h.peeks).toEqual([]); expect(h.toasts).toEqual([]);
});

test("the lookup asks for a fresh answer, and other polls keep using the cache", async () => {
  const h = harness({ demo: async () => reviews.slice(0, 3) });
  await h.api.pollInbox();
  expect(h.headers.at(-1)).toEqual({});
  h.api.followPush(tag("demo", "gone")); await flush();
  expect(h.headers.at(-1)).toMatchObject({ "X-Acon-Fresh": "1" });
  expect(h.toasts).toHaveLength(1);
  await h.api.pollInbox();
  expect(h.headers.at(-1)).toEqual({});
});

test("an earlier tap's late answer does not settle a later tap", async () => {
  const replies: ((items: any[]) => void)[] = [];
  const h = harness({ demo: () => new Promise((resolve) => { replies.push(resolve); }) });
  h.api.followPush(tag("demo", "a")); await flush();
  h.api.followPush(tag("demo", "b")); await flush();
  replies[0]!([item("a", "alert", 1)]); await flush();
  expect(h.peeks).toEqual([]); expect(h.toasts).toEqual([]);
  replies[1]!([item("a", "alert", 1), item("b", "alert", 2)]); await flush();
  expect(h.peeks).toEqual(["demo:b"]); expect(h.toasts).toEqual([]);
});

test("the default selection follows the first row and never opens a group; a chosen one stays", async () => {
  for (const chosen of [false, true]) {
    let release!: (items: any[]) => void;
    const h = harness({ fast: async () => [item("newer", "review", 99)], slow: () => new Promise((resolve) => { release = resolve; }) });
    const done = h.api.pollInbox(); await flush();
    expect(h.state.selectedKey).toBe("fast:newer");
    if (chosen) h.api.selectKey("fast:newer");
    release(reviews); await done;
    expect(h.badges()).toEqual(["51"]);
    expect(h.state.selectedKey).toBe(chosen ? "fast:newer" : "slow:r0");
    expect(h.keys()).toHaveLength(chosen ? 51 : 20);
    expect(h.more()).toHaveLength(chosen ? 0 : 1);
  }
});

test("opening the highlighted default row ends the wait for a notified item", async () => {
  let release!: (items: any[]) => void;
  const h = harness({ fast: async () => reviews.slice(0, 3), slow: () => new Promise((resolve) => { release = resolve; }) });
  h.api.followPush(tag("slow", "late")); await flush();
  h.api.openPeek(h.state.selectedKey);
  release([item("late", "alert", 2)]); await flush();
  expect(h.peeks).toEqual(["fast:r0"]); expect(h.toasts).toEqual([]);
});

test("a tap ends the snooze of its item, and a failed tool gives the next step", async () => {
  const late = item("late", "alert", 2);
  const h = harness({ demo: async () => [item("a", "alert", 1), late] }, { "demo:late": { at: late.at, until: Date.now() + 60000 }, "demo:other": { at: late.at, until: 1 } });
  await h.api.pollInbox(); expect(h.keys()).toEqual(["demo:a"]);
  h.api.followPush(tag("demo", "late")); await flush();
  expect(h.peeks).toEqual(["demo:late"]); expect(h.keys()).toEqual(["demo:a", "demo:late"]);
  expect(Object.keys(h.snoozed)).toEqual(["demo:other"]);
  const failed = harness({ demo: async () => ["fail"] });
  failed.api.followPush(tag("demo", "late")); await flush();
  expect(failed.toasts[0]).toContain("Check them in System");
});

test("a background redraw that restores focus keeps waiting for the notified item", async () => {
  let release!: (items: any[]) => void;
  const h = harness({ fast: async () => reviews.slice(0, 3), slow: () => new Promise((resolve) => { release = resolve; }) });
  h.api.followPush(tag("slow", "late")); await flush();
  h.holdFocus("fast:r0");
  h.api.renderInbox(true);
  expect(h.focused).toEqual(["fast:r0"]);
  release([item("late", "alert", 2)]); await flush();
  expect(h.peeks).toEqual(["slow:late"]);
});

test("a tap waits for the revision sent after it, even behind a request already in flight", async () => {
  const replies: ((items: any[]) => void)[] = [];
  const h = harness({ demo: () => new Promise((resolve) => { replies.push(resolve); }) });
  const first = h.api.pollInbox(); await flush();
  replies[0]!([item("x", "alert", 1, { title: "old" })]); await first;
  const second = h.api.pollInbox(); await flush();
  h.api.followPush(tag("demo", "x")); await flush();
  replies[1]!([item("x", "alert", 1, { title: "old" })]); await second; await flush();
  expect(h.peeks).toEqual([]);
  expect(h.headers.map((sent) => sent["X-Acon-Fresh"])).toEqual([undefined, undefined, "1"]);
  replies[2]!([item("x", "alert", 1, { title: "new" })]); await flush();
  expect(h.peeks).toEqual(["demo:x"]);
  expect(h.api.sortedItems()[0].title).toBe("new");
});

test("a tap finds an item from a tool registered after the page listed its tools", async () => {
  const h = harness({ demo: async () => reviews.slice(0, 3) }, {}, { added: async () => [item("late", "alert", 2)] });
  await h.api.pollInbox();
  h.api.followPush(tag("added", "late")); await flush();
  expect(h.peeks).toEqual(["added:late"]); expect(h.toasts).toEqual([]);
});

test("leaving Inbox or opening another item abandons the tap", async () => {
  for (const leave of ["route", "open"]) {
    const late = item("late", "alert", 2);
    let release!: (items: any[]) => void, calls = 0;
    const h = harness({ fast: async () => reviews.slice(0, 3), slow: () => calls++ ? Promise.resolve([late, item("other", "alert", 3)]) : new Promise((resolve) => { release = resolve; }) });
    h.api.followPush(tag("slow", "late")); await flush();
    if (leave === "route") h.go({ area: "tool", tool: "fast", params: {} }); else h.api.openItem(item("r0", "review", 1, { tool: "fast" }));
    release([late]); await flush();
    h.go({ area: "inbox", params: {} }); await h.api.pollInbox(); await flush();
    expect(h.keys()).toContain("slow:other");
    expect(h.headers.at(-1)["X-Acon-Fresh"]).toBeUndefined();
    expect(h.peeks).toEqual([]); expect(h.toasts).toEqual([]);
  }
});

test("a tap kept across a sign-in page opens once, and an old one is dropped", async () => {
  const h = harness({ demo: async () => reviews });
  h.keep({ tag: tag("demo", "r5"), at: Date.now() - 60000 });
  await h.api.resumePush(); await flush();
  expect(h.peeks).toEqual(["demo:r5"]); expect(h.kept()).toBeNull();
  await h.api.resumePush(); expect(h.peeks).toHaveLength(1);
  h.keep({ tag: tag("demo", "r6"), at: Date.now() - 11 * 60000 });
  await h.api.resumePush(); await flush();
  expect(h.peeks).toHaveLength(1); expect(h.kept()).toBeNull();
  // A tap that reached Inbox by its address leaves nothing behind for the next start.
  h.keep({ tag: tag("demo", "r7"), at: Date.now() });
  h.go({ area: "inbox", params: { push: tag("demo", "r7") } }); await flush();
  expect(h.peeks.at(-1)).toBe("demo:r7"); expect(h.kept()).toBeNull();
});
