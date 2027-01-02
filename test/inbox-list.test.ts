import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../shell/shell.js", import.meta.url), "utf8");
const between = (from: string, to: string) => { const at = source.indexOf(from); return source.slice(at, source.indexOf(to, at)); };
const whole = (from: string) => source.includes(from) ? `${between(from, "\n}\n")}\n}\n` : "";
type El = { tag: string; props: Record<string, any>; kids: El[] };
const item = (id: string, group: string, minute: number, extra: object = {}) => ({ id, title: id, group, at: new Date(minute * 60000).toISOString(), verbs: [], link: { panel: "p" }, ...extra });

type Answer = object[] | "fail" | "refused" | "same";
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

/**
 * Runs the shell's own list, selection and routing code over a small element tree. Focus works as in a browser:
 * `focus()` moves `activeElement` and calls the row's handler, and a replaced row loses it. Each tool's answer waits
 * in `asked` until the test gives it, unless `loaded` items are there from the start.
 */
function harness(loaded: any[], tools = ["demo"]) {
  const all = (el: El): El[] => [el, ...el.kids.flatMap(all)];
  const body = { closest: () => null }, listeners: Record<string, ((e: object) => void)[]> = {}, asked: { tool: string; give: (answer: Answer) => Promise<void> }[] = [];
  const document: any = { activeElement: body, querySelectorAll: () => rowEls().map(node), addEventListener: (type: string, run: (e: object) => void, options: any) => { if (options === true || options?.capture) (listeners[type] ??= []).push(run); } };
  let drawn: El[] = [], snoozed: Record<string, object> = {}, next: any = { area: "inbox", params: {} }, now = Date.now(), ready = tools, scrolled = 0, opener: object | null = null, actionDone: Promise<void> | undefined;
  // Only capture listeners are kept: they must run before the handler that opens the next link.
  const input = (type: string, event: object = {}) => { for (const run of listeners[type] ?? []) run(event); };
  const made = new Map<El, any>(), focusLog: string[] = [];
  const node = (el: El): any => {
    if (made.has(el)) return made.get(el);
    const main = all(el).find((e) => e.props.class === "row-main")!;
    const button: any = { toggleAttribute: (name: string, on: boolean) => { main.props[name] = on ? main.props[name] ?? "" : undefined; },
      setAttribute: (name: string, value: string) => { main.props[name] = value; }, removeAttribute: (name: string) => { main.props[name] = undefined; }, closest: () => row,
      focus: () => { if (document.activeElement === button) return; document.activeElement = button; focusLog.push(row.dataset.key); input("focus", { target: button }); main.props.onfocus(); } };
    const row = { el, dataset: { key: el.props["data-key"] }, classList: { toggle: (_: string, on: boolean) => { el.props.class = on ? "row selected" : "row"; } }, append() {}, scrollIntoView() { scrolled++; }, querySelector: () => button, querySelectorAll: () => [button] };
    made.set(el, row); return row;
  };
  const rowEls = () => drawn.flatMap(all).filter((e) => e.tag === "li");
  const find = (key: string) => { const el = rowEls().find((e) => e.props["data-key"] === key); return el ? node(el) : null; };
  const view = { replaceChildren: (...kids: El[]) => { drawn = kids; document.activeElement = body; }, querySelector: (q: string) => find(/data-key="([^"]+)"/.exec(q)![1]!) };
  const state: any = { route: { area: "inbox" }, panels: new Map(), inbox: new Map(loaded.length ? [["demo", { items: loaded, failed: false }]] : []), selectedKey: null, peekKey: null, inboxSig: "", tools: [] };
  const handled = new Set<string>();
  const api: any = runInNewContext(`let reasonBox = null;
    ${between("const GROUPS =", "const NEEDS_ME")}
    ${between("// ---------- inbox ----------", "function whose(item)")}
    ${between("function rowFor(", "const selectedItem")}
    ${whole("function snooze(")}
    ${whole("async function runVerb(")}
    ${whole("function route(")}
    ${whole("function placeReason(")}
    ${whole("function closeReason(")}
    ${source.includes("const MODIFIERS =") ? between("const MODIFIERS =", "endWaitOnInput(document);") + "endWaitOnInput(document);" : "let untouched = true;"}
    ({ runVerb, route, renderInbox, pollInbox, sortedItems, moveSelection, selectKey, snooze, untouched: () => untouched, setReason: (value) => { reasonBox = value; } })`, {
    state, Date: class extends Date { static override now() { return now; } }, CSS: { escape: (value: string) => value }, SNOOZE_MS: 3600000, INBOX_MS: 5000, toast() {}, renderRail() {}, openPeek(key: string) { state.peekKey = `item:${key}`; },
    store: (_key: string, value?: Record<string, object>) => value ? (snoozed = { ...value }) : { ...snoozed },
    str: (value: unknown) => String(value ?? ""), plural: (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`,
    readyTools: () => ready.map((tool) => ({ tool, capabilities: { inbox: true } })), toolById: () => undefined, readOnly: () => false, validForm: () => true,
    h: (tag: string, props: any, ...kids: any[]): El => ({ tag, props: props ?? {}, kids: kids.flat().filter(Boolean) }), icon: () => null,
    $: (id: string) => id === "view-inbox" ? view : { contains: () => false, hidden: true, focus() { if (id === "main") document.activeElement = body; }, classList: { toggle() {} } }, document,
    adaptivePollMs: () => 5000, renderMini() {}, renderPeek() {}, clientError() {},
    post: (url: string) => loaded.length ? Promise.resolve({ status: 200, data: { items: loaded.filter((i) => !handled.has(i.id)) }, headers: {} }) : new Promise((resolve) => {
      const tool = decodeURIComponent(url.split("/")[2]!);
      asked.push({ tool, give: async (answer) => {
        resolve(answer === "fail" ? { status: 502, data: {}, headers: {} } : { status: 200, headers: {}, data: answer === "refused" ? { ok: false, items: [] } : answer === "same" ? { ok: true, changed: false } : { ok: true, items: answer } });
        await tick();
      } });
    }),
    runAction: async (_tool: string, act: { id: string }) => { handled.add(act.id); await actionDone; return { ok: true }; },
    staticTransport: null, parseRoute: () => next, pip: {}, updateReadOnly() {}, renderCrumbs() {}, renderTabs() {}, showTool() {}, hashFor: () => "", renderSystem() {}, pushState: { checked: true },
    whose: () => null, verbButtons: () => [], subline: () => "", markAllRead() {}, Event, consoleWindow: () => opener,
  });
  if (loaded.length) api.renderInbox();
  const keyOf = (el: El) => el.props["data-key"] as string;
  const h = {
    api, state, go: (value: object, opened?: boolean) => { next = value; opened === undefined ? api.route({ type: "hashchange" }) : api.route(opened); },
    link: (key: string) => h.go({ area: "inbox", params: { id: key } }),
    sections: () => drawn.filter((el) => el.tag === "section").map((el) => [el.kids[0]!.kids[0]!.props.text, el.kids[0]!.kids[1]!.props.text, all(el).filter((e) => e.tag === "li").map((e) => keyOf(e).slice(5))]), lead: () => drawn.slice(0, 2).map((el) => el.props.text),
    /** Starts a poll and returns once every tool was asked. */
    poll: async () => { for (const entry of state.inbox.values()) entry.next = 0; void api.pollInbox(false); await tick(); },
    answer: async (tool: string, answer: Answer) => { const at = asked.findIndex((a) => a.tool === tool); await asked.splice(at, 1)[0]!.give(answer); },
    waiting: (tool: string) => asked.some((a) => a.tool === tool),
    input,
    /** A verb button gets the focus, which does not select its row. */
    focusVerb: (key: string) => { const button = { closest: () => find(key) }; document.activeElement = button; input("focus", { target: button }); }, focusLog,
    /** The row has an open reason field with the focus. */
    openReason: (key: string) => { const field: any = { closest: () => find(key), focus: () => { document.activeElement = field; input("focus", { target: field }); } }; api.setReason({ key, el: { contains: (x: unknown) => x === field, remove() {} }, input: field }); field.focus(); },
    setOpener: (value: object) => { opener = value; },
    focusRow: (key: string) => find(key)!.querySelector().focus(), later: (ms: number) => { now += ms; }, setReady: (value: string[]) => { ready = value; },
    holdAction: () => { let done!: () => void; actionDone = new Promise((resolve) => { done = resolve; }); return done; },
    marked: () => rowEls().filter((el) => el.props.class === "row selected" && el.props.class).map(keyOf),
    current: () => rowEls().filter((el) => all(el).some((e) => e.props["aria-current"] === "true")).map(keyOf),
    focused: () => document.activeElement === body ? null : document.activeElement.closest().dataset.key as string, keys: () => rowEls().map(keyOf), scrolled: () => scrolled,
  };
  return h;
}
type H = ReturnType<typeof harness>;
/** AC4: one marked row, which is the row keys act on, and never a focused row that is another one. */
const coherent = (h: H) => {
  const at = h.keys().length ? [h.state.selectedKey] : [];
  return h.keys().length === 0 ? h.state.selectedKey === null && h.marked().length === 0
    : h.keys().includes(h.state.selectedKey) && String(h.marked()) === String(at) && String(h.current()) === String(at) && (h.focused() === null || h.focused() === h.state.selectedKey);
};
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

const early = [item("early", "alert", 99), item("other", "alert", 98)];
const target = [item("target", "decision", 50), item("second", "decision", 51)];
/** A link to slow:target with the fast tool loaded and the slow one still working. */
async function waitingLink(slow = "slow", first: Answer = early) {
  const h = harness([], ["fast", slow]);
  h.link(`${slow}:target`);
  await h.poll(); await h.answer("fast", first);
  return h;
}

test("a link selects and focuses its item when its tool answers last", async () => {
  for (const slow of ["slow", "node:slow"]) for (const first of [early, []]) {
    const h = await waitingLink(slow, first);
    expect(h.state.selectedKey).toBe(first.length ? "fast:other" : null); expect(coherent(h)).toBe(true);
    await h.answer(slow, target);
    expect([h.state.selectedKey, h.focused()]).toEqual([`${slow}:target`, `${slow}:target`]); expect(coherent(h)).toBe(true);
  }
});

test("Back to a link with another row focused still reaches the item; restored focus is not a choice", async () => {
  const h = harness([], ["fast", "slow"]);
  h.go({ area: "inbox", params: {} }); await h.poll(); await h.answer("fast", early);
  h.focusRow("fast:early"); h.state.peekKey = "item:fast:early";
  h.link("slow:target");
  expect(h.focused()).toBe("fast:early");
  // A window that regains focus fires the event again on the selected row.
  for (const key of ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "Fn"]) h.input("keydown", { key });
  h.input("focus", { target: { closest: () => ({ dataset: { key: "fast:early" } }) } }); h.api.renderInbox(true); h.api.renderInbox(true);
  await h.answer("slow", "fail"); await h.poll(); await h.answer("fast", early); await h.answer("slow", target);
  expect([h.state.selectedKey, h.focused(), h.state.peekKey]).toEqual(["slow:target", "slow:target", "item:slow:target"]);
});

test("focus the shell restores to another row keeps the wait, and arrival focuses only the linked row", async () => {
  const h = harness([], ["fast", "slow"]);
  h.go({ area: "inbox", params: {} }); await h.poll(); await h.answer("fast", early);
  // The focused verb button is gone after the redraw, so the shell falls back to the row, which selects it.
  h.focusVerb("fast:early"); h.link("slow:target");
  expect([h.focused(), h.state.selectedKey]).toEqual(["fast:early", "fast:early"]); expect(coherent(h)).toBe(true);
  h.focusLog.length = 0; await h.answer("slow", target);
  expect(h.focusLog).toEqual(["slow:target"]);
});

test("a reason field the shell puts back keeps its focus and the wait, until the linked item arrives", async () => {
  const h = harness([], ["fast", "slow"]);
  h.go({ area: "inbox", params: {} }); await h.poll(); await h.answer("fast", early);
  h.openReason("fast:early"); expect(h.state.selectedKey).toBe("fast:other");
  h.link("slow:target"); h.api.renderInbox(true); expect(h.focused()).toBe("fast:early");
  await h.answer("slow", target);
  expect([h.state.selectedKey, h.focused()]).toEqual(["slow:target", "slow:target"]);
});

test("input while the page loads ends the wait before it starts, and an address opened later starts one", async () => {
  const h = harness([], ["fast", "slow"]);
  expect(h.api.untouched()).toBe(true); h.input("keydown", { key: "Shift" }); expect(h.api.untouched()).toBe(true);
  h.input("click"); expect(h.api.untouched()).toBe(false);
  h.go({ area: "inbox", params: { id: "slow:target" } }, h.api.untouched());
  await h.poll(); await h.answer("fast", early); await h.answer("slow", target);
  expect(h.state.selectedKey).toBe("fast:other");
  h.input("click"); h.link("slow:target"); expect([h.state.selectedKey, h.api.untouched()]).toEqual(["slow:target", true]);
  const boot = source.slice(source.indexOf("async function boot()"));
  expect(boot.match(/\broute\([^)]*\);/g)).toEqual(["route(untouched);", "route(untouched);"]);
});

test("triage passes over an item that was snoozed while the action ran, and keeps one marked row", async () => {
  const h = harness([item("a", "review", 1), item("b", "review", 2), item("c", "review", 3)]);
  const done = h.holdAction(), [a, b] = h.api.sortedItems(), acting = h.api.runVerb(a, { id: "ok" });
  h.api.moveSelection(1); h.api.snooze(b); done(); await acting;
  expect(h.state.selectedKey).toBe("demo:c"); expect(coherent(h)).toBe(true);
  h.api.renderInbox(); expect(h.state.selectedKey).toBe("demo:c"); expect(coherent(h)).toBe(true);
  // The Mini can still show an item that is gone here; the next unchanged poll marks a listed row again.
  h.api.renderInbox(); h.api.selectKey("demo:gone"); h.api.renderInbox(); expect(coherent(h)).toBe(true);
});

test("the Mini popup tells its console about input, and opening one item twice opens it twice", () => {
  const sent: string[] = [], other = { location: { hash: "#/local/inbox" }, dispatchEvent: (e: Event) => { sent.push(e.type); }, focus() {} };
  const h = harness([]); h.setOpener(other);
  h.input("click"); expect(sent).toEqual([]);
  h.go({ area: "mini", params: {} }); h.input("keydown", { key: "Shift" }); h.input("wheel"); expect(sent).toEqual(["acon-input"]);
  const open = runInNewContext(`${whole("function openInConsole(")}; openInConsole`, { consoleWindow: () => other, hashFor: (_a: string, _p: unknown, q: { id: string }) => `#/local/inbox?id=${q.id}`, Event });
  open({ key: "slow:target" }); expect([other.location.hash, sent.length]).toEqual(["#/local/inbox?id=slow:target", 1]);
  open({ key: "slow:target" }); expect(sent.at(-1)).toBe("hashchange");
  expect(source).toContain('window.addEventListener("acon-input", inputSeen);');
});

test("losing the tool from the list ends the wait at once", () => {
  expect(whole("async function loadTools(")).toMatch(/state\.tools = [\s\S]*if \(!linkToolReady\(\)\) awaited = null;/);
});

test("any input, a focus move or leaving Inbox ends the wait, and a redraw does not start it again", async () => {
  const away = { area: "system", params: {} }, here = { area: "inbox", params: {} };
  const ends: [string, (h: H) => void][] = [
    ...["pointerdown", "wheel", "click"].map((type): [string, (h: H) => void] => [type, (h) => h.input(type)]),
    ["key", (h) => h.input("keydown", { key: "j" })], ["focus on another row", (h) => h.focusRow("fast:early")], ["focus on a button of another row", (h) => h.focusVerb("fast:early")], ["leave and return", (h) => { h.go(away); h.go(here); }],
    ["tool removed", (h) => { h.setReady(["fast"]); h.api.renderInbox(); h.setReady(["fast", "slow"]); }], ["tool not ready at arrival", (h) => h.setReady(["fast"])], ["one minute", (h) => h.later(60000)],
  ];
  for (const [name, end] of ends) {
    const h = await waitingLink(); end(h);
    h.go({ area: "inbox", params: { id: "slow:target" } }, false);
    const kept = h.state.selectedKey, focus = h.focused(), scrolled = h.scrolled();
    expect([name, kept]).not.toEqual([name, "slow:target"]);
    await h.answer("slow", target);
    expect([name, h.state.selectedKey, h.focused(), h.scrolled()]).toEqual([name, kept, focus, scrolled]); expect(coherent(h)).toBe(true);
    // Opening the same link again selects it.
    h.setReady(["fast", "slow"]);
    h.link("slow:target"); expect([name, h.state.selectedKey]).toEqual([name, "slow:target"]);
  }
});

test("only a good answer asked for after the link ends the wait without the item", async () => {
  for (const [name, answers, reached] of [["failed", ["fail"], true], ["refused with items", ["refused"], true], ["good", [[]], false]] as [string, Answer[], boolean][]) {
    const h = await waitingLink();
    for (const answer of answers) await h.answer("slow", answer);
    await h.poll(); await h.answer("fast", early); await h.answer("slow", target);
    expect([name, h.state.selectedKey]).toEqual([name, reached ? "slow:target" : "fast:other"]); expect(coherent(h)).toBe(true);
  }
  // An answer already on its way when the link was opened says nothing about the item; the next one does.
  for (const then of [target, "same"] as Answer[]) {
    const h = harness([], ["fast", "slow"]);
    await h.poll(); await h.answer("fast", early); h.link("slow:target"); await h.answer("slow", []);
    expect(h.state.selectedKey).toBe("fast:other");
    await h.poll(); await h.answer("fast", early); await h.answer("slow", then);
    if (then === "same") { await h.poll(); await h.answer("fast", early); await h.answer("slow", target); }
    expect(h.state.selectedKey).toBe(then === "same" ? "fast:other" : "slow:target");
  }
});

test("a good answer without the item ends the wait even while another tool has not answered", async () => {
  for (const good of [[], "same"] as Answer[]) for (const then of ["good", "failed"]) {
    const h = harness([], ["fast", "slow", "hang"]);
    await h.poll(); await h.answer("fast", early); await h.answer("slow", []);
    h.link("slow:target"); await h.poll(); await h.answer("slow", good);
    if (then === "failed") { await h.poll(); await h.answer("slow", "fail"); }
    await h.poll(); await h.answer("slow", target);
    expect([then, h.waiting("hang"), h.keys().includes("slow:target"), h.state.selectedKey]).toEqual([then, true, true, "fast:other"]);
  }
});

test("a link to a loaded item keeps its row focused when it is opened from another area", () => {
  const h = harness(list);
  h.go({ area: "system", params: {} }); expect(h.focused()).toBe(null);
  h.link("demo:s1"); expect([h.state.selectedKey, h.focused()]).toEqual(["demo:s1", "demo:s1"]);
});

test("input in the Mini window counts, and a reconnect is a redraw, not a new link", () => {
  expect(between('doc.title = "acon Mini"', "renderMini(true)")).toContain("endWaitOnInput(doc);");
  expect(between("const reconnect = async", "};")).toContain("route(false);");
});

test("a refused answer keeps the last good items and says so", async () => {
  const h = await waitingLink(); await h.answer("slow", target); await h.poll(); await h.answer("fast", early); await h.answer("slow", "refused");
  expect(h.keys()).toContain("slow:target"); expect(h.state.inbox.get("slow").failed).toBe(true);
});

test("a second link replaces the first, and an action that finishes later does not move away from it", async () => {
  const h = harness(list);
  h.api.selectKey("demo:a1"); h.state.peekKey = "item:demo:a1";
  const done = h.holdAction(), acting = h.api.runVerb(h.api.sortedItems().find((i: any) => i.id === "a1"), { id: "ok" });
  h.link("demo:r2"); done(); await acting;
  expect(h.keys()).not.toContain("demo:a1");
  expect([h.state.selectedKey, h.state.peekKey]).toEqual(["demo:r2", "item:demo:r2"]); expect(coherent(h)).toBe(true);
  const two = await waitingLink(); two.link("slow:second"); await two.answer("slow", target);
  expect(two.state.selectedKey).toBe("slow:second");
});

test("every pair of events leaves one marked row, the one keys act on", async () => {
  const first = (h: H) => h.api.sortedItems()[0];
  const events: [string, (h: H) => unknown][] = [
    ["slow answers", async (h) => { if (!h.waiting("slow")) await h.poll(); await h.answer("slow", target); }], ["slow answers empty", async (h) => { if (!h.waiting("slow")) await h.poll(); await h.answer("slow", []); }],
    ["slow fails", async (h) => { if (!h.waiting("slow")) await h.poll(); await h.answer("slow", "fail"); }], ["fast empties", async (h) => { if (!h.waiting("fast")) await h.poll(); await h.answer("fast", []); }],
    ["next row", (h) => { h.input("keydown", { key: "j" }); h.api.moveSelection(1); }], ["focus last", (h) => { const key = h.keys().at(-1); if (key) h.focusRow(key); }],
    ["snooze", (h) => { h.input("keydown", { key: "h" }); if (first(h)) h.api.snooze(first(h)); }], ["leave", (h) => h.go({ area: "system", params: {} })], ["inbox", (h) => h.go({ area: "inbox", params: {} })],
    ["link", (h) => h.link("slow:target")], ["link to a loaded item", (h) => h.link("fast:early")], ["link to nothing", (h) => h.link("slow:gone")], ["redraw", (h) => h.api.renderInbox(true)],
  ];
  const broken: string[] = [];
  for (const [a, one] of events) for (const [b, two] of events) {
    const h = await waitingLink();
    for (const [name, act] of [[a, one], [b, two]] as const) { await act(h); await tick(); if (h.state.route.area === "inbox" && !coherent(h)) broken.push(`${a} > ${b}: after ${name}`); }
  }
  expect(broken).toEqual([]);
});
