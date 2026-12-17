import { expect, test } from "bun:test";
import { readProject, refreshItems, type GhRunner } from "../src/tracker-github.ts";
import { TrackerError } from "../src/tracker.ts";

const timestamp = "2026-12-11T07:15:00Z";
const url = (n: number) => `https://github.com/desk/kit/issues/${n}`;
function issue(number: number) {
  return {
    __typename: "Issue", repository: { nameWithOwner: "Desk/Kit" }, number, state: "OPEN", title: `Report ${number}`,
    labels: { totalCount: 1, nodes: [{ name: "UI" }] }, assignees: { totalCount: 1, nodes: [{ login: "builder" }] },
    createdAt: timestamp, updatedAt: timestamp, closedAt: null,
  };
}
function item(n: number) {
  return { id: `item-${n}`, type: "ISSUE", isArchived: false, fieldValueByName: { name: "Todo" }, content: issue(n) };
}
function page(nodes: unknown[], totalCount = nodes.length, endCursor: string | null = null, id = "board-1") {
  const items = { nodes, totalCount, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
  return { data: { user: { login: "Desk", projectV2: { id, number: 9, items } } } };
}
function fake(...responses: unknown[]) {
  const calls: string[][] = [];
  const run: GhRunner = async (args) => {
    calls.push([...args]);
    if (!responses.length) throw new Error("Unexpected request");
    return JSON.stringify(responses.shift());
  };
  return { run, calls };
}

test("project import follows cursors, counts archived items and preserves status apart from GitHub state", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => item(i + 1));
  rows[0]!.fieldValueByName.name = "Done";
  const pr = { ...item(101), type: "PULL_REQUEST", fieldValueByName: { name: "In Progress" },
    content: { ...issue(101), __typename: "PullRequest", state: "MERGED", closedAt: timestamp, body: "private", url: "https://other.invalid" } };
  const { run, calls } = fake(page(rows, 102, "next=="), page([pr, { id: "old", isArchived: true, content: null }], 102));
  const result = await readProject("desk/9", run);
  expect(result).toMatchObject({ total: 102, archived: 1 });
  expect(result.items).toHaveLength(101);
  expect(result.items[0]).toEqual({ url: url(1), repo: "desk/kit", kind: "issue", number: 1, title: "Report 1",
    status: "Done", state: "OPEN", labels: ["UI"], assignees: ["builder"], createdAt: timestamp, updatedAt: timestamp, closedAt: null });
  expect(result.items[100]).toMatchObject({ kind: "pr", url: "https://github.com/desk/kit/pull/101", status: "In Progress", state: "MERGED" });
  expect(JSON.stringify(result)).not.toMatch(/private|other[.]invalid/);
  expect(calls).toHaveLength(2);
  expect(calls[0]!.slice(0, 4)).toEqual(["api", "graphql", "--hostname", "github.com"]);
  expect(calls[0]!.join(" ")).toContain("projectV2");
  expect(calls[0]!.join(" ")).not.toMatch(/mutation|after=|body/);
  expect(calls[1]!.slice(-2)).toEqual(["-f", "after=next=="]);
  expect(await readProject("desk/9", fake(page([])).run)).toEqual({ items: [], total: 0, archived: 0 });
});

test("a truncated pass, changing board, repeated cursor, item id or normalized reference aborts the whole read", async () => {
  const sameRef = { ...item(2), content: { ...issue(1), repository: { nameWithOwner: "desk/kit" } } };
  for (const responses of [
    [page([item(1)], 2)], [page([], 2, "a")], [page([item(1)], 1, "a")],
    [page([item(1)], 2, "a"), page([item(2)], 3)],
    [page([item(1)], 2, "a"), page([item(2)], 2, null, "board-2")],
    [page([item(1)], 3, "a"), page([item(2)], 3, "a")],
    [page([item(1)], 2, "a"), page([{ ...item(2), id: "item-1" }], 2)],
    [page([item(1)], 2, "a"), page([sameRef], 2)],
  ]) {
    const { run, calls } = fake(...responses);
    await expect(readProject("desk/9", run)).rejects.toThrow(/project identity, counts or pagination/);
    expect(calls).toHaveLength(responses.length);
  }
});

test("an unset Status suggests the same three choices as an unsupported value", async () => {
  for (const fieldValueByName of [null, { name: "Later" }]) {
    const run = fake(page([{ ...item(1), fieldValueByName }])).run;
    await expect(readProject("desk/9", run)).rejects.toThrow(
      "Unsupported project status. Set every active item to Todo, In Progress or Done before importing.");
  }
});

test("active drafts need conversion or archiving even without a status, archived drafts are skipped", async () => {
  const draft = { ...item(2), type: "DRAFT_ISSUE", content: { __typename: "DraftIssue" }, fieldValueByName: null };
  for (const active of [draft, { ...draft, type: "ISSUE" }, { ...draft, content: null }]) {
    const pages = fake(page([item(1)], 2, "second"), page([active], 2));
    await expect(readProject("desk/9", pages.run)).rejects.toThrow(
      "Draft issue at project item 2. Convert it to an issue or archive it before importing.");
  }
  const skipped = await readProject("desk/9", fake(page([{ ...draft, isArchived: true }])).run);
  expect(skipped).toEqual({ items: [], archived: 1, total: 1 });
});

test("missing content or malformed fields still report an incomplete read", async () => {
  for (const bad of [{ ...item(1), content: null, fieldValueByName: null }, { ...item(1), fieldValueByName: [] }]) {
    await expect(readProject("desk/9", fake(page([bad])).run)).rejects.toThrow(
      "GitHub returned incomplete or invalid data. Check access to all items and retry the read.");
  }
});

test("malformed or inaccessible active items and partial GraphQL responses are never skipped", async () => {
  const base = item(1);
  for (const bad of [
    null, { ...base, isArchived: 0 }, { ...base, type: "PULL_REQUEST" }, { ...base, content: null },
    { ...base, fieldValueByName: null }, { ...base, fieldValueByName: { name: "Later" } },
    ...[{ __typename: "DraftIssue" }, { state: "MERGED" }, { title: "" }, { number: "1" }, { updatedAt: "2026-02-31T00:00:00Z" },
      { labels: { totalCount: 2, nodes: [{ name: "UI" }] } }, { assignees: { totalCount: 1, nodes: [null] } },
    ].map((patch) => ({ ...base, content: { ...issue(1), ...patch } })),
  ]) {
    await expect(readProject("desk/9", fake(page([bad])).run)).rejects.toThrow(TrackerError);
  }
  const partial = { ...page([item(2)], 2), errors: [{ message: "private details" }] };
  await expect(readProject("desk/9", fake(page([base], 2, "a"), partial).run)).rejects.toThrow(/incomplete or invalid/);
});

test("direct refresh uses bounded github.com queries, checks exact identities and restores input order", async () => {
  const urls = Array.from({ length: 51 }, (_, i) => url(i + 1));
  const batch = Object.fromEntries(urls.slice(0, 50).map((_, i) => [`r${i}`, { issueOrPullRequest: issue(i + 1) }]).reverse());
  const { run, calls } = fake({ data: batch }, { data: { r0: { issueOrPullRequest: issue(51) } } });
  expect((await refreshItems(urls, run)).map((item) => item.url)).toEqual(urls);
  expect(calls).toHaveLength(2);
  for (const args of calls) {
    expect(args.slice(0, 4)).toEqual(["api", "graphql", "--hostname", "github.com"]);
    expect(args.join(" ")).not.toMatch(/projectV2|mutation|fieldValueByName|body/);
    expect(args).toContain("o0=desk");
    expect(args).toContain("r0=kit");
    expect(args[5]).toContain("issueOrPullRequest");
    expect(args[5]).not.toContain("desk");
  }
  expect(calls[1]).toContain("n0=51");
  for (const mismatch of [null, issue(2), { ...issue(1), __typename: "PullRequest" }, { ...issue(1), repository: { nameWithOwner: "desk/new" } }]) {
    await expect(refreshItems([url(1)], fake({ data: { r0: { issueOrPullRequest: mismatch } } }).run)).rejects.toThrow(TrackerError);
  }
  await expect(refreshItems(urls, fake({ data: batch }, { data: {} }).run)).rejects.toThrow(TrackerError);
});

test("invalid inputs never invoke gh and read failures never copy private diagnostics", async () => {
  const { run, calls } = fake();
  expect(await refreshItems([], run)).toEqual([]);
  for (const project of ["--login/4", "desk/-1", "desk/9/extra", "desk/2147483648", "desk/9 --help"]) {
    await expect(readProject(project, run)).rejects.toThrow(/OWNER\/NUMBER/);
  }
  await expect(refreshItems([url(1), url(1)], run)).rejects.toThrow(TrackerError);
  await expect(refreshItems([url(1), "https://other.invalid/desk/kit/issues/2"], run)).rejects.toThrow(TrackerError);
  expect(calls).toHaveLength(0);
  await expect(readProject("desk/9", async () => { throw new Error("PRIVATE TOKEN"); })).rejects.toThrow(
    "GitHub read failed. Run gh auth status and check access to the requested repositories or project.");
  await expect(refreshItems([url(1)], async () => "PRIVATE TOKEN")).rejects.toThrow(
    "GitHub returned incomplete or invalid data. Check access to all items and retry the read.");
});

test("refresh names references GitHub cannot resolve and keeps other GraphQL errors generic", async () => {
  const failing = (path: unknown[], type = "NOT_FOUND"): GhRunner => async () => {
    throw Object.assign(new Error("gh: PRIVATE DETAIL"), { stdout: JSON.stringify({
      data: { r0: { issueOrPullRequest: issue(1) }, r1: { issueOrPullRequest: null } },
      errors: [{ type, path, message: "PRIVATE DETAIL" }] }) });
  };
  const message = await refreshItems([url(1), url(2)], failing(["r1", "issueOrPullRequest"])).catch((error: Error) => error.message);
  expect(message).toStartWith("Not found on GitHub or no longer accessible: " + url(2) + ". ");
  expect(message).toContain("acon tracker remove URL --apply");
  expect(message).not.toContain(url(1));
  expect(message).not.toContain("PRIVATE");
  await expect(refreshItems([url(1), url(2)], failing(["r1"], "FORBIDDEN"))).rejects.toThrow(
    "GitHub read failed. Run gh auth status and check access to the requested repositories or project.");
  await expect(refreshItems([url(1), url(2)], failing(["r7"]))).rejects.toThrow("GitHub read failed.");
  const mixed: GhRunner = async () => {
    throw Object.assign(new Error("gh"), { stdout: JSON.stringify({ errors: [{ type: "NOT_FOUND", path: ["r1"] }, { type: "NOT_FOUND", path: ["r7"] }] }) });
  };
  await expect(refreshItems([url(1), url(2)], mixed)).rejects.toThrow("GitHub read failed.");
  const padded: GhRunner = async () => {
    throw Object.assign(new Error("gh"), { stdout: JSON.stringify({ errors: [{ type: "NOT_FOUND", path: ["r1"] }, { type: "NOT_FOUND", path: ["r01"] }] }) });
  };
  await expect(refreshItems([url(1), url(2)], padded)).rejects.toThrow("GitHub read failed.");
  await expect(refreshItems([url(1)], fake({ data: { r0: { issueOrPullRequest: null } } }).run)).rejects.toThrow(url(1));
  await expect(refreshItems([url(1)], fake({ data: { r0: { issueOrPullRequest: { ...issue(1), repository: { nameWithOwner: "desk/new" } } } } }).run))
    .rejects.toThrow(url(1) + ". The item may have moved");
});
