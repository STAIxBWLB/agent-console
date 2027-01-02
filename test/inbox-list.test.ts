import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildPushPayload } from "../src/push.ts";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const between = (from: string, to: string) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
const inbox = between("// ---------- inbox ----------", "function whose(item)");
const selection = between("function rowFor(", "const selectedItem");
const groups = between("const GROUPS =", "const NEEDS_ME");
const limit = between("const INBOX_ROWS =", "const TOOLS_MS");

type El = { tag: string; props: Record<string, any>; kids: El[] };
const item = (id: string, group: string, minute: number, extra: object = {}) => ({ id, title: id, group, at: new Date(minute * 60000).toISOString(), verbs: [], link: { panel: "p" }, ...extra });
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** Runs the shell's own inbox code over a small element tree. Provider answers are given per test. */
function harness(answers: Record<string, () => Promise<any[]>>) {
  const peeks: string[] = [], toasts: string[] = [], focused: string[] = [], replaced: string[] = [];
  const all = (el: El): El[] => [el, ...el.kids.flatMap(all)];
  let drawn: El[] = [];
  const node = (el: El) => ({ dataset: { key: el.props["data-key"] }, classList: { toggle() {} }, scrollIntoView() {},
    querySelector: () => ({ toggleAttribute() {}, focus: () => { focused.push(el.props["data-key"]); } }), querySelectorAll: () => [] });
  const rows = () => drawn.flatMap(all).filter((el) => String(el.props.class ?? "").startsWith("row ") || el.props.class === "row");
  const view = { replaceChildren: (...kids: El[]) => { drawn = kids; }, querySelector: (q: string) => {
    const key = /data-key="([^"]+)"/.exec(q)?.[1];
    const found = key && rows().find((el) => el.props["data-key"] === key);
    return found ? node(found) : null;
  } };
  const state: any = { inbox: new Map(), route: { area: "inbox" }, selectedKey: null, peekKey: null, inboxSig: "" };
  const api = runInNewContext(`let reasonBox = null;\n${groups}\n${limit}\n${inbox}\n${selection}
    ({ renderInbox, selectKey, moveSelection, followPush, pollInbox, sortedItems, setReason: (value) => { reasonBox = value; } })`, {
    state, crypto, TextEncoder, Uint8Array, btoa, Date, CSS: { escape: (value: string) => value }, INBOX_MS: 5000,
    adaptivePollMs: () => 5000, store: () => ({}), str: (value: unknown) => String(value ?? ""), plural: (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`,
    readyTools: () => Object.keys(answers).map((tool) => ({ tool, capabilities: { inbox: true } })), toolById: () => undefined, readOnly: () => false,
    h: (tag: string, props: any, ...kids: any[]): El => ({ tag, props: props ?? {}, kids: kids.flat().filter(Boolean) }), icon: () => null,
    $: (id: string) => id === "view-inbox" ? view : { contains: () => false, hidden: true },
    document: { activeElement: null, querySelectorAll: () => rows().map(node) },
    whose: () => null, verbButtons: () => [], placeReason() {}, markAllRead() {}, validForm: () => true, renderRail() {}, renderMini() {}, renderPeek() {}, clientError() {}, subline: () => "", hashFor: () => "#/local/inbox", history: { replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url); } },
    openPeek: (key: string) => { peeks.push(key); }, toast: (text: string) => { toasts.push(text); },
    post: async (url: string) => { const items = await answers[url.split("/")[2]!]!(); return { status: 200, data: { items }, headers: {} }; },
  });
  return { api, state, peeks, toasts, focused, replaced, keys: () => rows().map((el) => el.props["data-key"]),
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
