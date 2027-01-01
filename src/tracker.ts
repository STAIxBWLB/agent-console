import { Database } from "bun:sqlite";
import { closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";

export class TrackerError extends Error {}
export const MAX_INT = 2_147_483_647; // GraphQL Int
export const STATUSES = ["Todo", "In Progress", "Done"] as const;
export type TrackerStatus = typeof STATUSES[number];
export interface TrackerSource {
  url: string;
  repo: string;
  kind: "issue" | "pr";
  number: number;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED" | null;
  labels: string[];
  assignees: string[];
  createdAt: string | null;
  updatedAt: string | null;
  closedAt: string | null;
}
export type TrackerInput = TrackerSource & { status: TrackerStatus };
export type TrackerItem = TrackerInput & { revision: number };
type Edit = { action: string; url?: unknown; title?: unknown; status?: unknown };
type Change = { before: TrackerItem | null; after: TrackerItem };

export function parseTrackerUrl(value: unknown) {
  const m = typeof value === "string" && /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/(issues|pull)\/([1-9][0-9]*)\/?$/i.exec(value);
  if (!m || m[2] === "." || m[2] === ".." || !Number.isSafeInteger(Number(m[4]))) {
    throw new TrackerError("Invalid reference. Use https://github.com/owner/repo/issues/1 or https://github.com/owner/repo/pull/1.");
  }
  const repo = (m[1] + "/" + m[2]).toLowerCase();
  const kind: TrackerSource["kind"] = m[3]!.toLowerCase() === "pull" ? "pr" : "issue";
  return { repo, kind, number: Number(m[4]), url: "https://github.com/" + repo + "/" + m[3]!.toLowerCase() + "/" + m[4] };
}

// Keep legacy references readable and removable even when GitHub cannot query them.
export function parseTrackerTarget(verb: string | undefined, value: unknown) {
  const ref = parseTrackerUrl(value);
  if (verb !== "remove" && ref.number > MAX_INT) {
    const recovery = verb === "move" || verb === "refresh"
      ? " If it is already on the board, drop it with acon tracker remove URL --apply." : "";
    throw new TrackerError("GitHub number exceeds the API limit. Check the issue or PR URL." + recovery);
  }
  return ref;
}

function titleText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /\p{Cc}/u.test(value)) {
    throw new TrackerError("Invalid title. Enter a single line of 1 to 1024 characters.");
  }
  return value.trim();
}

export function trackerStatus(value: unknown): TrackerStatus {
  if (value === "Todo" || value === "In Progress" || value === "Done") return value;
  throw new TrackerError("Unknown status. Choose Todo, In Progress or Done.");
}

export function manualItem(url: unknown, title: unknown): TrackerInput {
  return { ...parseTrackerUrl(url), title: titleText(title), state: null, labels: [], assignees: [],
    createdAt: null, updatedAt: null, closedAt: null, status: "Todo" };
}

// Project only source fields, even when refreshing from an object with a local status.
function source(row: TrackerSource): TrackerSource {
  const ref = parseTrackerUrl(row.url);
  if (ref.repo !== row.repo || ref.kind !== row.kind || ref.number !== row.number ||
      !(row.state === null || row.state === "OPEN" || row.state === "CLOSED" || (row.state === "MERGED" && ref.kind === "pr")) ||
      ![row.createdAt, row.updatedAt, row.closedAt].every((v) => v === null || (typeof v === "string" && Number.isFinite(Date.parse(v)))) ||
      ![row.labels, row.assignees].every((v) => Array.isArray(v) && v.every((s) => typeof s === "string"))) {
    throw new TrackerError("Invalid tracker metadata. Check the source reference and retry.");
  }
  return { ...ref, title: titleText(row.title), state: row.state, labels: row.labels, assignees: row.assignees,
    createdAt: row.createdAt, updatedAt: row.updatedAt, closedAt: row.closedAt };
}

export function trackerDirectory(dir: string, create: boolean, mask = 0o022): boolean {
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir, { throwIfNoEntry: false });
  if (!info) return false;
  if (!info.isDirectory() || (info.mode & mask) || (process.getuid && info.uid !== process.getuid())) {
    throw new TrackerError("Unsafe console directory. Use an owned directory with mode 0700 and no symlinks.");
  }
  return true;
}

function openBoard(home: string, readOnly: boolean): Database {
  const base = join(home, "console");
  const dir = join(base, "tracker");
  const file = join(dir, "board.sqlite");
  const exists = trackerDirectory(base, !readOnly) && trackerDirectory(dir, !readOnly, 0o077);
  if (!readOnly) {
    try { closeSync(openSync(file, "wx", 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  const info = exists && lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.nlink !== 1 || (process.getuid && info.uid !== process.getuid()))) {
    throw new TrackerError("Unsafe tracker database. Use a private, owned board.sqlite file with mode 0600.");
  }
  // An empty read or preview must not even create a directory on disk.
  if (!info && !readOnly) throw new TrackerError("Tracker database disappeared. Check console/tracker and retry.");
  const db = info ? new Database(file, readOnly ? { readonly: true } : { readwrite: true }) : new Database(":memory:");
  try {
    db.run("PRAGMA busy_timeout = 2000");
    if (!readOnly || !info) db.run("CREATE TABLE IF NOT EXISTS items (url TEXT PRIMARY KEY, data TEXT NOT NULL)");
    return db;
  } catch (error) { db.close(); throw error; }
}

function decode(row: { data: string }): TrackerItem {
  const item: TrackerItem = JSON.parse(row.data);
  return { ...source(item), status: trackerStatus(item.status), revision: item.revision };
}

export class TrackerStore {
  private readonly db: Database;
  constructor(home: string, readOnly = false) { this.db = openBoard(home, readOnly); }
  close() { this.db.close(); }

  // SQLite data_version detects other connections. total_changes covers this provider.
  revision(): string {
    const external = this.db.query<{ data_version: number }, []>("PRAGMA data_version").get()!;
    const local = this.db.query<{ n: number }, []>("SELECT total_changes() AS n").get()!;
    return external.data_version + "." + local.n;
  }

  list(): TrackerItem[] {
    return this.db.query<{ data: string }, []>("SELECT data FROM items ORDER BY rowid DESC").all().map(decode);
  }

  get(url: string): TrackerItem | null {
    const row = this.db.query<{ data: string }, [string]>("SELECT data FROM items WHERE url = ?").get(url);
    return row ? decode(row) : null;
  }

  private save(item: TrackerItem) {
    this.db.query("INSERT INTO items(url, data) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET data = excluded.data")
      .run(item.url, JSON.stringify(item));
  }

  // The plugin compares the preview with the locked row before authorizing the write.
  edit(input: Edit, authorize: (change: Change) => boolean = () => true) {
    const { url } = parseTrackerTarget(input.action, input.url);
    return this.db.transaction(() => {
      const before = this.get(url);
      let after: TrackerItem;
      if (input.action === "add") {
        const item = manualItem(url, input.title);
        after = before ?? { ...item, revision: 1 };
      } else if (input.action === "move") {
        if (!before) throw new TrackerError("Item is missing. Add it to Dev Tracker first.");
        const status = trackerStatus(input.status);
        after = before.status === status ? before : { ...before, status, revision: before.revision + 1 };
      } else throw new TrackerError("Unknown action. Choose Add or Move.");
      const change = { before, after };
      const authorized = authorize(change);
      if (authorized && before !== after) this.save(after);
      return { ...change, authorized };
    }).immediate();
  }

  // Additive on purpose. Only a direct refresh consumes source-state transitions.
  importItems(items: TrackerInput[], apply = true) {
    const transaction = this.db.transaction(() => {
      let added = 0;
      const seen = new Set<string>();
      for (const item of items) {
        const next = { ...source(item), status: trackerStatus(item.status), revision: 1 };
        if (seen.has(next.url)) throw new TrackerError("Duplicate reference. Check project membership and retry.");
        seen.add(next.url);
        if (this.get(next.url)) continue;
        added++;
        if (apply) this.save(next);
      }
      return { added, existing: items.length - added };
    });
    return apply ? transaction.immediate() : transaction();
  }

  // Local only: GitHub is never changed.
  remove(url: string, apply: boolean): TrackerItem {
    const transaction = this.db.transaction(() => {
      const item = this.get(url);
      if (!item) throw new TrackerError("Item is missing. Check the URL with acon tracker list.");
      if (apply) this.db.query("DELETE FROM items WHERE url = ?").run(url);
      return item;
    });
    return apply ? transaction.immediate() : transaction();
  }

  refresh(previous: TrackerItem[], sources: TrackerSource[], apply: boolean) {
    const transaction = this.db.transaction(() => {
      const incomplete = new TrackerError("Incomplete refresh. Check access to all selected references and retry.");
      if (previous.length !== sources.length) throw incomplete;
      let updated = 0, moved = 0;
      const changes: { url: string; from: TrackerStatus; to: TrackerStatus }[] = [];
      for (const [i, old] of previous.entries()) {
        const next = source(sources[i]!);
        if (next.url !== old.url || !next.state) throw incomplete;
        // Compare the whole row: remove and re-add restarts the revision at 1.
        if (JSON.stringify(this.get(old.url)) !== JSON.stringify(old)) {
          throw new TrackerError("The board changed during refresh. Preview again before applying.");
        }
        if (JSON.stringify(source(old)) === JSON.stringify(next)) continue;
        const status = old.state !== null && old.state !== next.state ? (next.state === "OPEN" ? "Todo" : "Done") : old.status;
        if (status !== old.status) moved++;
        updated++;
        changes.push({ url: old.url, from: old.status, to: status });
        if (apply) this.save({ ...next, status, revision: old.revision + 1 });
      }
      return { updated, moved, changes };
    });
    return apply ? transaction.immediate() : transaction();
  }
}
