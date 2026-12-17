import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tracker from "../plugins/tracker/plugin.ts";
import { startServer } from "../src/server.ts";
import { registerConsoleConformance } from "../src/conformance.ts";
import { manualItem, parseTrackerUrl, TrackerStore, type TrackerInput } from "../src/tracker.ts";

const url = "https://github.com/sample/alpha/issues/42";
const add = { action: "add", url, title: "Improve renderer" };
registerConsoleConformance(tracker, { destructive: [add] });

const dirs: string[] = [];
function scratch() {
  const home = mkdtempSync(join(tmpdir(), "acon-tracker-"));
  dirs.push(home);
  return home;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

test("canonical GitHub references reject malformed numbers, paths and origins", () => {
  expect(parseTrackerUrl("https://github.com/Sample/Alpha/issues/42/")).toEqual({ repo: "sample/alpha", kind: "issue", number: 42, url });
  for (const value of [null, {}, "http://github.com/a/b/issues/1", url + "?q", url + "#fragment", url + "/../43",
    "https://github.com@evil.test/a/b/issues/1", "https://github.com/a/../pull/1", "https://github.com/a/b/pull/0",
    url + "000000000000000000000", url.replace("github.com", "github.com.invalid")]) {
    expect(() => parseTrackerUrl(value)).toThrow();
  }
});

test("preview on a blank home leaves no files, and the shared database is private and durable", () => {
  const home = scratch();
  const preview = new TrackerStore(home, true);
  expect(preview.importItems([manualItem(url, "One")], false)).toEqual({ added: 1, existing: 0 });
  preview.close();
  expect(existsSync(join(home, "console"))).toBe(false);
  const store = new TrackerStore(home);
  const input = [url, url.replace("alpha", "beta"), url.replace("/issues/", "/pull/")].map((u) => manualItem(u, "One"));
  expect(store.importItems(input)).toEqual({ added: 3, existing: 0 });
  store.edit({ action: "move", url, status: "In Progress" });
  store.close();
  const db = join(home, "console", "tracker", "board.sqlite");
  expect(statSync(db).mode & 0o777).toBe(0o600);
  const next = new TrackerStore(home);
  expect(next.importItems(input)).toEqual({ added: 0, existing: 3 });
  expect(next.list()).toHaveLength(3);
  expect(next.get(url)).toMatchObject({ status: "In Progress", revision: 2 });
  expect(() => next.importItems([manualItem(url + "1", "New"), { ...input[0]!, status: "bad" } as unknown as TrackerInput])).toThrow();
  expect(next.list()).toHaveLength(3);
  next.close();
  chmodSync(db, 0o644);
  expect(() => new TrackerStore(home)).toThrow();
  rmSync(db);
  symlinkSync(join(home, "other"), db);
  expect(() => new TrackerStore(home)).toThrow();
  expect(existsSync(join(home, "other"))).toBe(false);
});

test("refresh previews transitions, preserves deliberate differences and detects concurrent edits atomically", () => {
  const home = scratch();
  const a = new TrackerStore(home);
  const b = new TrackerStore(home);
  const refs = [url, url + "1", url.replace("issues", "pull"), url + "3"];
  const rows: TrackerInput[] = refs.map((u, i) => ({ ...manualItem(u, "Old"), status: i === 0 ? "Done" : "In Progress", state: i === 1 ? "CLOSED" : "OPEN" }));
  a.importItems(rows);
  const old = a.list();
  const sources = old.map((row) => ({ ...row, title: "New", state: (row.url === url + "3" ? "CLOSED" : row.kind === "pr" ? "MERGED" : "OPEN") as TrackerInput["state"] }));
  expect(a.refresh(old, sources, false)).toMatchObject({ updated: 4, moved: 3 });
  expect(a.list()).toEqual(old);
  b.edit({ action: "move", url, status: "Todo" });
  expect(() => a.refresh(old, sources, true)).toThrow(/changed/);
  expect(a.list().every((item) => item.title === "Old")).toBe(true);
  b.edit({ action: "move", url, status: "Done" });
  b.edit({ action: "add", url: url + "4", title: "Unrelated" });
  const current = a.list().filter((item) => item.title === "Old");
  a.refresh(current, sources, true);
  expect(refs.map((u) => b.get(u)?.status)).toEqual(["Done", "Todo", "Done", "Done"]);
  expect(b.get(url + "4")?.title).toBe("Unrelated");
  expect(() => a.refresh(current, [], true)).toThrow();
  // Removed and re-added during the GitHub read: same URL, revision 1 again, different row.
  const [first] = a.list().filter((item) => item.url === url + "4");
  b.remove(url + "4", true);
  b.importItems([{ ...manualItem(url + "4", "Unrelated"), status: "In Progress" }]);
  expect(b.get(url + "4")?.revision).toBe(first!.revision);
  expect(() => a.refresh([first!], [{ ...first!, state: "OPEN" }], true)).toThrow(/changed/);
  expect(b.get(url + "4")?.status).toBe("In Progress");
  a.close();
  b.close();
});

test("panel edits require confirmation, bind the revision and do not expose remote read actions", async () => {
  const home = scratch();
  const plugin = await tracker.open({ home, log() {} });
  const cli = new TrackerStore(home);
  try {
    const version = async () => (await plugin.revision!(["tracker"])).tracker;
    const empty = await version();
    const offer = await plugin.action(add);
    if (offer.ok || !("needsConfirm" in offer)) throw Error("missing preview");
    expect(cli.list()).toHaveLength(0);
    expect((await plugin.action({ ...add, confirmed: true, fingerprint: offer.fingerprint })).ok).toBe(true);
    const added = await version();
    expect(added).not.toBe(empty);
    const move = { action: "move", url, status: "Done" };
    const preview = await plugin.action(move);
    if (preview.ok || !("needsConfirm" in preview)) throw Error("missing move preview");
    cli.edit({ ...move, status: "In Progress" });
    cli.edit({ ...move, status: "Todo" });
    expect(await version()).not.toBe(added);
    const changed = await plugin.action({ ...move, confirmed: true, fingerprint: preview.fingerprint });
    if (changed.ok || !("needsConfirm" in changed)) throw Error("stale confirmation wrote state");
    expect(changed.fingerprint).not.toBe(preview.fingerprint);
    expect(cli.get(url)?.status).toBe("Todo");
    expect((await plugin.action({ ...move, confirmed: true, fingerprint: changed.fingerprint })).ok).toBe(true);
    expect(cli.get(url)?.status).toBe("Done");
    expect((await plugin.snapshot({ panel: "tracker", after: 0 })).items).toEqual(cli.list());
    for (const action of [{ action: "import" }, { action: "refresh" }, { ...add, url: "javascript:alert(1)" }, { ...move, status: "invalid" }]) {
      expect(await plugin.action(action)).toMatchObject({ ok: false, error: expect.any(String) });
    }
    expect(tracker.manifest.capabilities?.actions).toEqual(["add", "move"]);
    expect(tracker.manifest.capabilities?.principal).toBeUndefined();
    expect(tracker.manifest.capabilities?.space).toBeUndefined();
  } finally { await plugin.close?.(); cli.close(); }
});

test("the HTTP boundary owns confirmation tokens and read-only nodes refuse tracker writes", async () => {
  const home = scratch();
  for (const readOnly of [false, true]) {
    const provider = await tracker.open({ home, log() {} });
    const server = startServer({
      home, version: "test", pluginsDir: join(home, "console", "plugins"), log() {},
      plugins: [{ tool: "tracker", file: "tracker.json", status: "ready", manifest: tracker.manifest, provider }],
      serve: { mode: "loopback", hostname: "127.0.0.1", port: 0, hosts: [], origins: [], readOnly, authenticate: async () => "loopback" },
    });
    const post = (route: string, body: unknown) => fetch(server.origin + "/p/tracker/" + route, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: server.origin }, body: JSON.stringify(body),
    });
    try {
      if (readOnly) {
        const result = await post("action", { action: "move", url, status: "Done" });
        expect(result.status).toBe(403);
        expect(await result.json()).toMatchObject({ readOnly: true });
      } else {
        for (const extra of [{ confirmed: true }, { fingerprint: "guess" }]) {
          expect((await post("action", { ...add, ...extra })).status).toBe(400);
        }
        const offer = await (await post("action", add)).json() as { confirmToken: string };
        expect(offer.confirmToken).toBeString();
        const confirm = { ...add, confirmToken: offer.confirmToken };
        expect(await (await post("action", confirm)).json()).toMatchObject({ ok: true });
        expect((await post("action", confirm)).status).toBe(409);
      }
      const body = await (await post("snapshot", { panel: "tracker", after: 0 })).json();
      expect(body).toMatchObject({ items: [{ url, title: add.title, status: "Todo" }] });
    } finally { await server.stop(); }
  }
});
