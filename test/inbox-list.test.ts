import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const between = (from: string, to: string) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
type El = { tag: string; props: Record<string, any>; kids: El[] };
const item = (id: string, group: string, minute: number, extra: object = {}) => ({ id, title: id, group, at: new Date(minute * 60000).toISOString(), verbs: [], link: { panel: "p" }, ...extra });

/** Runs the shell's own list and selection code over a small element tree. */
function harness(items: any[]) {
  const all = (el: El): El[] => [el, ...el.kids.flatMap(all)];
  let drawn: El[] = [], snoozed: Record<string, object> = {}, next: any = { area: "inbox", params: {} };
  const view = { replaceChildren: (...kids: El[]) => { drawn = kids; }, querySelector: () => null };
  const state: any = { route: { area: "inbox" }, panels: new Map(), inbox: new Map([["demo", { items, failed: false }]]), selectedKey: null, peekKey: null, inboxSig: "", tools: [] };
  const api: any = runInNewContext(`let reasonBox = null;
    ${between("const GROUPS =", "const NEEDS_ME")}
    ${between("// ---------- inbox ----------", "function whose(item)")}
    ${between("function rowFor(", "const selectedItem")}
    ${between("function snooze(", "\n}\n")}\n}
    ${between("async function runVerb(", "\n}\n")}\n}
    ${between("function route()", "\n}\n")}\n}
    ({ runVerb, route, renderInbox, sortedItems, moveSelection, selectKey, snooze })`, {
    state, Date, CSS: { escape: (value: string) => value }, SNOOZE_MS: 3600000, INBOX_MS: 5000, toast() {}, renderRail() {}, openPeek(key: string) { state.peekKey = `item:${key}`; },
    store: (_key: string, value?: Record<string, object>) => value ? (snoozed = { ...value }) : { ...snoozed },
    str: (value: unknown) => String(value ?? ""), plural: (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`,
    readyTools: () => [{ tool: "demo", capabilities: { inbox: true } }], toolById: () => undefined, readOnly: () => false, validForm: () => true,
    h: (tag: string, props: any, ...kids: any[]): El => ({ tag, props: props ?? {}, kids: kids.flat().filter(Boolean) }), icon: () => null,
    $: (id: string) => id === "view-inbox" ? view : { contains: () => false, hidden: true, focus() {}, classList: { toggle() {} } }, document: { activeElement: null, querySelectorAll: () => [] },
    adaptivePollMs: () => 5000, renderMini() {}, renderPeek() {}, clientError() {}, post: async () => ({ status: 200, data: { items }, headers: {} }),
    runAction: async (_tool: string, body: { id: string }) => { items = items.filter((i) => i.id !== body.id); return { ok: true }; },
    staticTransport: null, parseRoute: () => next, pip: {}, updateReadOnly() {}, renderCrumbs() {}, renderTabs() {}, showTool() {}, hashFor: () => "",
    whose: () => null, verbButtons: () => [], subline: () => "", placeReason() {}, markAllRead() {},
  });
  api.renderInbox();
  const rows = (el: El) => all(el).filter((e) => e.tag === "li").map((e) => e.props["data-key"].slice(5));
  return { api, state, go: (value: object) => { next = value; api.route(); }, sections: () => drawn.filter((el) => el.tag === "section").map((el) => [el.kids[0]!.kids[0]!.props.text, el.kids[0]!.kids[1]!.props.text, rows(el)]), lead: () => drawn.slice(0, 2).map((el) => el.props.text) };
}
const list = [item("a1", "alert", 1), item("a2", "alert", 9, { push: true }), item("r1", "review", 2), item("r2", "review", 5, { push: true }), item("s1", "result", 0, { push: true }), item("s2", "result", 3)];

test("items marked for push come once, in a first group, oldest first; a result never does", () => {
  const h = harness(list);
  expect(h.sections()).toEqual([["Marked for push", "2", ["r2", "a2"]], ["To review", "1", ["r1"]], ["Results", "2", ["s1", "s2"]], ["Alerts", "1", ["a1"]]]);
  expect(h.lead()).toEqual(["2 reviews wait for you.", "Also waiting: 2 results to read, 2 alerts."]);
});

test("without such items the list is the same as before", () => {
  const h = harness(list.map(({ push, ...i }: any) => push ? { ...i, push: false } : i));
  expect(h.sections()).toEqual([["To review", "2", ["r1", "r2"]], ["Results", "2", ["s1", "s2"]], ["Alerts", "2", ["a1", "a2"]]]);
});

test("the selection and the next item follow the drawn order across the first group", () => {
  const h = harness(list);
  const order = h.sections().flatMap(([, , keys]) => keys as string[]);
  expect(h.api.sortedItems().map((i: any) => i.id)).toEqual(order);
  expect(h.state.selectedKey).toBe("demo:r2");
  for (const id of order.slice(1)) { h.api.moveSelection(1); expect(h.state.selectedKey).toBe(`demo:${id}`); }
  h.api.selectKey("demo:a2"); h.state.peekKey = "item:demo:a2";
  h.api.snooze(h.api.sortedItems()[1]);
  // As before, a snoozed row hands over to the first row, which is now the first one marked for push.
  expect(h.state.selectedKey).toBe("demo:r2"); expect(h.state.peekKey).toBe("item:demo:r2");
  expect(h.sections()[0]).toEqual(["Marked for push", "1", ["r2"]]);
});

test("handling the last item marked for push moves the selection and the peek to the next group", async () => {
  const h = harness(list);
  h.api.selectKey("demo:a2"); h.state.peekKey = "item:demo:a2";
  await h.api.runVerb(h.api.sortedItems()[1], { id: "ok" });
  expect(h.sections()[0]).toEqual(["Marked for push", "1", ["r2"]]);
  expect(h.state.selectedKey).toBe("demo:r1"); expect(h.state.peekKey).toBe("item:demo:r1");
});

test("an item link selects its item on both sides of the first group", () => {
  const h = harness(list);
  for (const id of ["a1", "a2"]) { h.go({ area: "inbox", params: { id: `demo:${id}` } }); expect(h.state.selectedKey).toBe(`demo:${id}`); }
});
