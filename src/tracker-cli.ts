import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pluginDir, replaceableBy } from "./plugins.ts";
import { readProject, refreshItems, type GhRunner } from "./tracker-github.ts";
import { MAX_INT, parseTrackerTarget, STATUSES, trackerDirectory, TrackerError, TrackerStore, type TrackerItem } from "./tracker.ts";

type Values = Record<string, string[]>;
const verbs = {
  setup: { count: [1], options: ["--apply"] },
  list: { count: [1], options: ["--repo", "--status", "--query"] },
  add: { count: [2], options: ["--title"] },
  move: { count: [3], options: [] },
  import: { count: [2], options: ["--apply"] },
  refresh: { count: [1, 2], options: ["--apply"] },
  remove: { count: [2], options: ["--apply"] },
};

export function trackerUsage(args: string[], flags: Set<string>, values: Values): string | undefined {
  const verb = args[0];
  if (!verb || !Object.hasOwn(verbs, verb)) return "tracker takes setup, list, add, move, remove, import or refresh";
  const rule: { count: number[]; options: string[] } = verbs[verb as keyof typeof verbs];
  if (!rule.count.includes(args.length)) return "wrong number of arguments for tracker " + verb;
  if (verb === "import") {
    if (!args[1]) return "tracker import needs a project as OWNER/NUMBER";
  } else if (args[1] !== undefined) {
    try { parseTrackerTarget(verb, args[1]); }
    catch (error) {
      if (error instanceof TrackerError) return error.message;
      throw error;
    }
  }
  for (const name of [...flags, ...Object.keys(values)]) {
    if (name !== "--json" && !rule.options.includes(name)) return name + " is unavailable for tracker " + verb;
    if ((values[name]?.length ?? 0) > 1) return name + " may be given once";
  }
  const status = verb === "move" ? args[2] : values["--status"]?.[0];
  if (status !== undefined && !STATUSES.some((s) => s === status)) return 'choose Todo, "In Progress" or Done';
}

function setup(home: string, apply: boolean) {
  const entry = join(import.meta.dir, "..", "plugins", "tracker", "plugin.ts");
  if (!existsSync(entry)) throw new TrackerError("The tracker plugin is missing. Run setup from the full acon package.");
  const module = realpathSync(entry);
  if (replaceableBy(module)) throw new TrackerError("Unsafe plugin package. Check the install directory owner, permissions and links.");
  const sha256 = createHash("sha256").update(readFileSync(module)).digest("hex");
  const dir = pluginDir(home);
  const file = join(dir, "tracker.json");
  trackerDirectory(join(home, "console"), apply);
  trackerDirectory(dir, apply);
  const previous = lstatSync(file, { throwIfNoEntry: false });
  if (previous) {
    if (!previous.isFile() || previous.size > 65536 || previous.mode & 0o022 || (process.getuid && previous.uid !== process.getuid())) {
      throw new TrackerError("Unsafe tracker manifest. Inspect console/plugins/tracker.json before retrying.");
    }
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    if (manifest.tool !== "tracker" || manifest.module !== module) {
      throw new TrackerError("A different tracker is registered. Review and move console/plugins/tracker.json before switching packages.");
    }
  }
  if (apply) {
    const temp = join(dir, ".tracker-" + randomUUID());
    try {
      writeFileSync(temp, JSON.stringify({ api: 1, tool: "tracker", module, sha256 }) + "\n", { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally { rmSync(temp, { force: true }); }
  }
  return { applied: apply, file, module, sha256, message: apply ? "Dev Tracker registered. Open acon ui." :
    "Preview only. Run acon tracker setup --apply to share this board with users of this node." };
}

function selectItems(items: TrackerItem[], values: Values) {
  const repo = values["--repo"]?.[0]?.toLowerCase();
  const status = values["--status"]?.[0];
  const terms = values["--query"]?.[0]?.toLowerCase().split(/\s+/) ?? [];
  return items.filter((item) => {
    if ((repo && repo !== item.repo) || (status && status !== item.status)) return false;
    const text = [item.repo, "#" + item.number, item.title, item.kind, item.state, item.url,
      ...item.labels, ...item.assignees.map((user) => "@" + user)].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export async function trackerCommand(home: string, args: string[], flags: Set<string>, values: Values, run?: GhRunner) {
  const [verb, target, status] = args;
  const apply = flags.has("--apply");
  if (verb === "setup") return setup(home, apply);
  if (verb === "import") {
    const { total, archived, items } = await readProject(target!, run);
    const store = new TrackerStore(home, !apply);
    try {
      const result = store.importItems(items, apply);
      const counts = Object.fromEntries(STATUSES.map((s) => [s, items.filter((item) => item.status === s).length]));
      return { applied: apply, total, archived, counts, ...result,
        message: (apply ? "Imported" : "Preview only, would add") + " " + result.added + " items. " + result.existing + " already tracked, " + archived + " archived." };
    } finally { store.close(); }
  }
  const bulk = verb === "refresh" && target === undefined;
  const reference = verb === "list" || bulk ? undefined : parseTrackerTarget(verb, target);
  const store = new TrackerStore(home, verb === "list" || ((verb === "refresh" || verb === "remove") && !apply));
  try {
    if (verb === "list") {
      const all = store.list();
      const items = selectItems(all, values);
      return { total: all.length, items, message: items.length + " of " + all.length + " items" };
    }
    if (verb === "refresh") {
      const previous = reference === undefined ? store.list() : [store.get(reference.url)];
      const selected = previous.filter((row): row is TrackerItem => row !== null);
      if (selected.length !== previous.length) throw new TrackerError("Item is missing. Run acon tracker add first.");
      const oversized = bulk && selected.find((item) => item.number > MAX_INT);
      if (oversized) throw new TrackerError("GitHub number exceeds the API limit for " + oversized.url +
        ". Drop it from the board with acon tracker remove URL --apply.");
      const sources = await refreshItems(selected.map((item) => item.url), run);
      const result = store.refresh(selected, sources, apply);
      return { applied: apply, total: selected.length, ...result,
        message: (apply ? "Refreshed" : "Preview only, would update") + " " + result.updated + " of " + selected.length + " items. Status changes " + result.moved + "." };
    }
    const { url } = reference!;
    if (verb === "remove") {
      const item = store.remove(url, apply);
      return { applied: apply, item, message: (apply ? "Removed " : "Preview only, would remove ") + item.url +
        " from the local board. GitHub is unchanged." + (apply ? "" : " Run with --apply to remove it.") };
    }
    const title = values["--title"]?.[0];
    if (verb === "add" && title === undefined) {
      if (!store.get(url)) {
        const [item] = await refreshItems([url], run);
        if (!item) throw new TrackerError("Missing GitHub item. Check the URL and retry.");
        store.importItems([{ ...item, status: item.state === "OPEN" ? "Todo" : "Done" }]);
      }
    } else store.edit({ action: verb!, url, status, title });
    const item = store.get(url)!;
    return { item, message: item.status + "  " + item.url + "  " + item.title };
  } finally { store.close(); }
}
