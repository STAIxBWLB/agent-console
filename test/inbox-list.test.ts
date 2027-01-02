import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const between = (from: string, to: string) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
const inbox = between("// ---------- inbox ----------", "function whose(item)");
const selection = between("function rowFor(", "const selectedItem");
const routing = between("function route()", "\n}\n") + "\n}\n";
const groups = between("const GROUPS =", "const NEEDS_ME");
const peek = between("function openPeek(", "let peekSig");
const acting = between("async function runVerb(", "\n}\n") + "\n}\n" + between("function snooze(", "\n}\n") + "\n}\n";
const limit = between("const INBOX_ROWS =", "const TOOLS_MS");

type El = { tag: string; props: Record<string, any>; kids: El[] };
const item = (id: string, group: string, minute: number, extra: object = {}) => ({ id, title: id, group, at: new Date(minute * 60000).toISOString(), verbs: [], link: { panel: "p" }, ...extra });
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** Runs the shell's own inbox code over a small element tree. Provider answers are given per test. */
function harness(answers: Record<string, () => Promise<any[]>>) {
  const focused: string[] = [], snoozed: Record<string, object> = {};
  const document: any = { activeElement: null, body: {}, querySelectorAll: () => rows().map(node) };
  const all = (el: El): El[] => [el, ...el.kids.flatMap(all)];
  let drawn: El[] = [], next: any = { area: "inbox", params: {} };
  const node = (el: El) => ({ dataset: { key: el.props["data-key"] }, classList: { toggle: (_: string, on: boolean) => { el.props.class = on ? "row selected" : "row"; } }, scrollIntoView() {},
    querySelector: () => control(el), querySelectorAll: () => [control(el), control(el)] });
  const control = (el: El) => ({ toggleAttribute() {}, focus: () => { focused.push(el.props["data-key"]); } });
  const rows = () => drawn.flatMap(all).filter((el) => /^row( |$)/.test(String(el.props.class ?? "")));
  const view = { replaceChildren: (...kids: El[]) => { drawn = kids; }, querySelector: (q: string) => {
    const key = /data-key="([^"]+)"/.exec(q)?.[1];
    const found = key && rows().find((el) => el.props["data-key"] === key);
    return found ? node(found) : null;
  } };
  const state: any = { panels: new Map(), inbox: new Map(), route: { area: "inbox" }, selectedKey: null, peekKey: null, inboxSig: "" };
  const api: any = runInNewContext(`let reasonBox = null;\n${groups}\n${limit}\n${inbox}\n${selection}\n${peek}\n${acting}\n${routing}
    ({ runVerb, snooze, selectKey, openPeek, route, moveSelection, pollInbox, sortedItems, setReason: (value) => { reasonBox = value; } })`, {
    state, Date, CSS: { escape: (value: string) => value }, INBOX_MS: 5000, adaptivePollMs: () => 5000, SNOOZE_MS: 3600000, toast() {}, store: (_key: string, value?: object) => value ? Object.assign(snoozed, value) : { ...snoozed },
    askReason: (of: any) => { api.setReason({ key: of.key, el: { contains: () => false } }); }, runAction: async () => ({ ok: false }),
    str: (value: unknown) => String(value ?? ""), plural: (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`,
    readyTools: () => Object.keys(answers).map((tool) => ({ tool, capabilities: { inbox: true } })), toolById: () => undefined, readOnly: () => false,
    h: (tag: string, props: any, ...kids: any[]): El => ({ tag, props: props ?? {}, kids: kids.flat().filter(Boolean) }), icon: () => null,
    $: (id: string) => id === "view-inbox" ? view : { contains: () => false, hidden: true, focus() {}, classList: { toggle() {} } },
    document,
    staticTransport: null, parseRoute: () => next, pip: {}, updateReadOnly() {}, renderCrumbs() {}, renderTabs() {}, showTool() {},
    whose: () => null, verbButtons: () => [], subline: () => "", validForm: () => true, hashFor: () => "", placeReason() {}, markAllRead() {},
    renderRail() {}, renderMini() {}, renderPeek() {}, clientError() {},
    post: async (url: string) => { const items: any[] = await answers[url.split("/")[2]!]!(); return items[0] === "fail" ? { status: 502, data: {}, headers: {} } : { status: 200, data: { items }, headers: {} }; },
  });
  const focusVerb = (key: string) => { const row = { dataset: { key }, querySelectorAll: () => [null, document.activeElement] }; document.activeElement = { closest: (q: string) => q === ".row" ? row : null }; };
  return { api, state, focused, focusVerb, go: (value: object) => { next = value; api.route(); }, keys: () => rows().map((el) => el.props["data-key"]),
    marked: () => rows().filter((el) => el.props.class === "row selected").map((el) => el.props["data-key"]),
    badges: () => drawn.flatMap(all).filter((el) => el.props.class === "badge").map((el) => el.props.text), more: () => drawn.flatMap(all).filter((el) => String(el.props.class).includes("group-more")) };
}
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

test("a default selection never opens a group; a chosen one does", async () => {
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

test("a default selection keeps its row while it is drawn, and opening it makes it a choice", async () => {
  let release!: (items: any[]) => void;
  const slow = () => new Promise<any[]>((resolve) => { release = resolve; });
  const h = harness({ fast: async () => [item("newer", "review", 99)], slow });
  let done = h.api.pollInbox(); await flush();
  release(reviews.slice(0, 5)); await done;
  expect(h.state.selectedKey).toBe("fast:newer");
  h.api.openPeek("fast:newer");
  done = h.api.pollInbox(); await flush();
  release(reviews); await done;
  expect(h.state.selectedKey).toBe("fast:newer");
  expect(h.keys()).toHaveLength(51);
});

test("leaving Inbox folds its groups, and a link to a hidden item draws it", async () => {
  const h = harness({ demo: async () => reviews });
  await h.api.pollInbox();
  h.more()[0]!.props.onclick(); expect(h.keys()).toHaveLength(50);
  h.api.selectKey("demo:r0");
  h.go({ area: "tool", tool: "demo", params: {} }); h.go({ area: "inbox", params: {} });
  expect(h.keys()).toHaveLength(20);
  h.go({ area: "inbox", params: { id: "demo:r42" } });
  expect(h.state.selectedKey).toBe("demo:r42"); expect(h.keys()).toContain("demo:r42");
});

test("a link waits for its tool: an earlier answer from another tool does not replace it", async () => {
  for (const first of [[], [item("newer", "review", 99)]]) {
    let release!: (items: any[]) => void;
    const h = harness({ fast: async () => first, slow: () => new Promise((resolve) => { release = resolve; }) });
    h.go({ area: "inbox", params: { id: "slow:r42" } });
    const done = h.api.pollInbox(); await flush();
    expect(h.state.selectedKey).toBe(first.length ? "fast:newer" : null);
    release(reviews); await done;
    expect(h.state.selectedKey).toBe("slow:r42");
    expect(h.keys()).toContain("slow:r42");
    expect(h.focused.at(-1)).toBe("slow:r42");
  }
});

test("a choice made while a linked item loads wins, and an answer without the item ends the wait", async () => {
  const newer = { ...item("newer", "review", 99), tool: "fast", key: "fast:newer" }, other = { ...item("other", "candidate", 99), tool: "fast", key: "fast:other" };
  const acts: [string, (h: ReturnType<typeof harness>) => void][] = [["select", (h) => h.api.selectKey("fast:newer")], ["verb", (h) => { void h.api.runVerb(newer, { id: "ok" }); }],
    ["verb on another row", (h) => { void h.api.runVerb(other, { id: "ok" }); }], ["snooze", (h) => h.api.snooze(newer)],
    ["peek", (h) => h.api.openPeek("fast:newer")], ["leave and return", (h) => { h.go({ area: "tool", tool: "fast", params: {} }); h.go({ area: "inbox", params: {} }); }]];
  for (const [name, act] of acts) {
    let release!: (items: any[]) => void;
    const h = harness({ fast: async () => [newer, other], slow: () => new Promise((resolve) => { release = resolve; }) });
    h.go({ area: "inbox", params: { id: "slow:r42" } });
    const done = h.api.pollInbox(); await flush(); act(h);
    release(reviews); await done;
    expect([name, h.state.selectedKey === "slow:r42", h.more().length]).toEqual([name, false, name === "select" || name === "verb" || name === "peek" ? 0 : 1]);
  }
  // A static shell names its tools "node:tool". A failed answer says nothing about the item, so the wait goes on.
  for (const tool of ["demo", "node:demo"]) for (const first of [[], ["fail"]]) {
    let answer: any[] = first;
    const h = harness({ [tool]: async () => answer });
    h.go({ area: "inbox", params: { id: `${tool}:r42` } });
    await h.api.pollInbox(); h.state.inbox.get(tool).next = 0;
    answer = reviews; await h.api.pollInbox();
    expect([tool, h.state.selectedKey, h.keys().length]).toEqual([tool, `${tool}:${first.length ? "r42" : "r0"}`, first.length ? 50 : 20]);
  }
});

test("a verb on another row does not make the default selection a choice", async () => {
  let release!: (items: any[]) => void;
  const other = { ...item("other", "candidate", 99), tool: "fast", key: "fast:other" };
  const h = harness({ fast: async () => [item("newer", "review", 99), other], slow: () => new Promise((resolve) => { release = resolve; }) });
  const done = h.api.pollInbox(); await flush();
  void h.api.runVerb(other, { id: "drop", reason: "required" });
  release(reviews); await done;
  expect(h.keys()).toHaveLength(21); expect(h.more()).toHaveLength(1); expect(h.keys()).toContain("fast:other");
});

test("a row with keyboard focus on a verb stays drawn when an earlier item arrives", async () => {
  let list = [...reviews.slice(0, 20), item("alarm", "alert", 99)];
  const h = harness({ demo: async () => list });
  await h.api.pollInbox(); h.api.selectKey("demo:alarm"); h.focusVerb("demo:r19");
  list = [...list, item("urgent", "review", 99, { push: true })]; await h.api.pollInbox();
  expect(h.keys()).toContain("demo:r19"); expect(h.keys()).toHaveLength(22);
  expect(h.focused.at(-1)).toBe("demo:r19"); expect(h.state.selectedKey).toBe("demo:alarm");
});

test("rows in use stay drawn, and nothing else opens a group, through every pair of events", async () => {
  const list = () => [...reviews.slice(0, 30), item("alarm", "alert", 99), item("cand", "candidate", 99)];
  const starts = ["default", "picked", "focused verb", "reason box"], events = ["earlier rows", "item gone", "tool fails", "tool recovers", "leave and return", "verb on another row", "snooze selected", "next", "link to a handled item"];
  for (const start of starts) for (const first of events) for (const second of events) {
    let answer: any[] | null = list(), last = answer, n = 0;
    const h = harness({ demo: async () => answer ?? ["fail"] });
    await h.api.pollInbox();
    // Every row somebody uses, by why it is in use. Row 15 is drawn at first and moves past the limit when rows arrive.
    let picked = "", focus = "", reason = "", opened = false;
    if (start === "picked") h.api.selectKey(picked = "demo:r15");
    if (start === "focused verb") h.focusVerb(focus = "demo:r15");
    if (start === "reason box") { h.api.setReason({ key: reason = "demo:r15", el: { contains: () => false } }); }
    for (const event of [first, second]) {
      const label = [start, first, second, event].join(" / "), selected = h.state.selectedKey;
      if (event === "earlier rows") { last = [...last, ...Array.from({ length: 8 }, () => item(`new${n++}`, "review", -n))]; if (answer) answer = last; }
      if (event === "item gone") { last = last.filter((i) => i.id !== "r15"); if (answer) answer = last; }
      if (event === "tool fails") answer = null;
      if (event === "tool recovers") answer = last;
      if (event === "leave and return") { h.go({ area: "tool", tool: "demo", params: {} }); opened = false; h.go({ area: "inbox", params: {} }); }
      if (event === "verb on another row") void h.api.runVerb(h.api.sortedItems().find((i: any) => i.id === "cand"), { id: "ok" });
      if (event === "snooze selected") { const i = h.api.sortedItems().find((x: any) => x.key === selected); h.api.snooze(i); picked = h.state.selectedKey; }
      if (event === "next") { h.api.moveSelection(1); picked = h.state.selectedKey; }
      if (event === "link to a handled item") { h.go({ area: "inbox", params: { id: "demo:handled" } }); picked = ""; }
      await h.api.pollInbox();
      const keys = h.keys(), all = h.api.sortedItems().map((i: any) => i.key), review = h.api.sortedItems().filter((i: any) => i.group === "review").map((i: any) => i.key);
      const used = [picked, focus, reason].filter((key) => all.includes(key));
      if (used.some((key) => review.indexOf(key) >= 20)) opened = true;
      expect([label, used.filter((key) => !keys.includes(key))]).toEqual([label, []]);
      expect([label, keys.filter((key) => review.includes(key)).length]).toEqual([label, opened ? review.length : Math.min(20, review.length)]);
      // Keys act on the selected row, so it is always the one marked row.
      expect([label, h.marked()]).toEqual([label, [h.state.selectedKey]]);
      if (picked && all.includes(picked)) expect([label, h.state.selectedKey]).toEqual([label, picked]);
      else if (!["item gone", "link to a handled item"].includes(event) && keys.includes(selected)) expect([label, h.state.selectedKey]).toEqual([label, selected]);
      if (picked && !all.includes(picked)) picked = "";
    }
  }
});
