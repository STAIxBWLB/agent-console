/** Explicit CLI reads only. The node plugin and store have no dependency on gh. */
import { execFile } from "node:child_process";
import { parseTrackerUrl, TrackerError, type TrackerInput, type TrackerSource } from "./tracker.ts";

export type GhRunner = (argv: readonly string[]) => Promise<string>;
export interface ProjectRead { items: TrackerInput[]; archived: number; total: number }
type Row = Record<string, unknown>;
const DIRECT_BATCH = 50;
const MAX_INT = 2_147_483_647; // GraphQL Int
const fields = `number title state repository { nameWithOwner }
  labels(first:100) { totalCount nodes { name } }
  assignees(first:100) { totalCount nodes { login } }
  createdAt updatedAt closedAt`;
const content = `__typename ... on Issue { ${fields} } ... on PullRequest { ${fields} }`;
const projectQuery = `query($login:String!, $number:Int!, $after:String) {
  user(login:$login) {
    login projectV2(number:$number) {
      id number items(first:100, after:$after) {
        totalCount pageInfo { hasNextPage endCursor }
        nodes {
          id type isArchived
          fieldValueByName(name:"Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          content { ${content} }
        }
      }
    }
  }
}`;

const runGh: GhRunner = (argv) => new Promise((resolve, reject) => {
  execFile("gh", argv, {
    encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL", shell: false, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  }, (error, stdout) => error ? reject(Object.assign(error, { stdout })) : resolve(stdout));
});

function invalid(): never {
  throw new TrackerError("GitHub returned incomplete or invalid data. Check access to all items and retry the read.");
}

// Carries only the aliases GitHub could not resolve, never its diagnostic text.
class NotFound extends TrackerError {
  constructor(readonly aliases: string[]) {
    super("GitHub read failed. Run gh auth status and check access to the requested repositories or project.");
  }
}

function notFound(stdout: unknown): string[] | undefined {
  try {
    const errors = row(JSON.parse(String(stdout))).errors;
    if (!Array.isArray(errors) || !errors.length) return;
    const aliases = errors.map((error) => {
      const { type, path } = row(error);
      return type === "NOT_FOUND" && Array.isArray(path) && typeof path[0] === "string" && /^r\d+$/.test(path[0]) ? path[0] : "";
    });
    return aliases.every(Boolean) ? aliases : undefined;
  } catch { return; }
}

function gone(urls: string[]): never {
  throw new TrackerError("Not found on GitHub or no longer accessible: " + urls.join(", ") +
    ". Check access, or drop it from the board with acon tracker remove URL --apply.");
}

function row(value: unknown): Row {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Row;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid();
  return value;
}

async function query(run: GhRunner, document: string, args: string[]): Promise<Row> {
  let json: string;
  try { json = await run(["api", "graphql", "--hostname", "github.com", "-f", `query=${document}`, ...args]); }
  catch (error) {
    // gh errors may contain the full command, response and private diagnostic text.
    const cause = error as { code?: unknown; killed?: boolean; stdout?: unknown } | null;
    if (cause?.code === "ENOENT") throw new TrackerError("GitHub CLI is missing. Install gh and run gh auth login.");
    if (cause?.killed) throw new TrackerError("GitHub read timed out after 30 seconds. Check connectivity and retry.");
    const aliases = notFound(cause?.stdout);
    if (aliases) throw new NotFound(aliases);
    throw new TrackerError("GitHub read failed. Run gh auth status and check access to the requested repositories or project.");
  }
  let result: unknown;
  try { result = JSON.parse(json); } catch { invalid(); }
  const response = row(result);
  if (response.errors !== undefined && !(Array.isArray(response.errors) && response.errors.length === 0)) invalid();
  return row(response.data);
}

function names(connection: unknown, key: "name" | "login"): string[] {
  const { nodes, totalCount } = row(connection);
  if (!Array.isArray(nodes) || nodes.length !== totalCount || nodes.length > 100) invalid();
  return nodes.map((node: unknown) => text(row(node)[key]));
}

function instant(value: unknown): string {
  const date = text(value);
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 19) !== date.slice(0, 19)) invalid();
  return date;
}

function source(input: unknown): TrackerSource {
  const item = row(input);
  const { __typename, number, state } = item;
  if (__typename !== "Issue" && __typename !== "PullRequest") invalid();
  if (state !== "OPEN" && state !== "CLOSED" && !(state === "MERGED" && __typename === "PullRequest")) invalid();
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > MAX_INT) invalid();
  const repo = text(row(item.repository).nameWithOwner);
  const ref = parseTrackerUrl(`https://github.com/${repo}/${__typename === "Issue" ? "issues" : "pull"}/${number}`);
  if (ref.repo !== repo.toLowerCase()) invalid();
  return {
    ...ref, title: text(item.title), state,
    labels: names(item.labels, "name"), assignees: names(item.assignees, "login"),
    createdAt: instant(item.createdAt), updatedAt: instant(item.updatedAt),
    closedAt: item.closedAt === null ? null : instant(item.closedAt),
  };
}

function changed(): never {
  throw new TrackerError("GitHub project identity, counts or pagination changed. Retry the import on a stable project.");
}

/** Collect and verify the complete traversal before allowing the caller to write any rows. */
export async function readProject(project: string, run: GhRunner = runGh): Promise<ProjectRead> {
  const [login, rawNumber] = project.split("/");
  const number = Number(rawNumber);
  if (!login || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(login) || !rawNumber ||
      !/^[1-9][0-9]*$/.test(rawNumber) || number > MAX_INT || project !== `${login}/${rawNumber}`) {
    throw new TrackerError("Invalid project. Specify a GitHub user project as OWNER/NUMBER.");
  }
  const items: TrackerInput[] = [];
  const ids = new Set<string>(), urls = new Set<string>(), cursors = new Set<string>();
  let total: number | undefined, projectId: string | undefined, after: string | undefined, archived = 0;
  for (;;) {
    const args = ["-f", `login=${login}`, "-F", `number=${number}`];
    if (after) args.push("-f", `after=${after}`);
    const user = row((await query(run, projectQuery, args)).user);
    const board = row(user.projectV2);
    projectId ??= text(board.id);
    if (text(user.login).toLowerCase() !== login.toLowerCase() || board.number !== number || board.id !== projectId) changed();
    const { nodes, totalCount, pageInfo } = row(board.items);
    if (typeof totalCount !== "number" || !Number.isSafeInteger(totalCount) || totalCount < 0 ||
        !Array.isArray(nodes) || nodes.length > 100) invalid();
    total ??= totalCount;
    if (total !== totalCount || ids.size + nodes.length > total) changed();
    for (const node of nodes) {
      const item = row(node);
      const id = text(item.id);
      if (ids.has(id)) changed();
      ids.add(id);
      if (item.isArchived === true) { archived++; continue; }
      if (item.isArchived !== false) invalid();
      if (item.type === "DRAFT_ISSUE" || row(item.content).__typename === "DraftIssue") {
        throw new TrackerError(`Draft issue at project item ${ids.size}. Convert it to an issue or archive it before importing.`);
      }
      const entry = source(item.content);
      if (item.type !== (entry.kind === "issue" ? "ISSUE" : "PULL_REQUEST")) invalid();
      if (urls.has(entry.url)) changed();
      urls.add(entry.url);
      // A project item without a Status returns null even when the read succeeded.
      const status = item.fieldValueByName === null ? null : row(item.fieldValueByName).name;
      if (status !== "Todo" && status !== "In Progress" && status !== "Done") {
        throw new TrackerError("Unsupported project status. Set every active item to Todo, In Progress or Done before importing.");
      }
      items.push({ ...entry, status });
    }
    const { hasNextPage, endCursor } = row(pageInfo);
    if (typeof hasNextPage !== "boolean" || (endCursor !== null && typeof endCursor !== "string")) invalid();
    if (hasNextPage !== (ids.size < total)) changed();
    if (!hasNextPage) return { items, archived, total };
    after = text(endCursor);
    if (!nodes.length || cursors.has(after)) changed();
    cursors.add(after);
  }
}

/** Use fixed aliases and variables so neither repository names nor URLs become GraphQL syntax. */
export async function refreshItems(urls: readonly string[], run: GhRunner = runGh): Promise<TrackerSource[]> {
  const refs = urls.map(parseTrackerUrl);
  if (refs.some((ref) => ref.number > MAX_INT)) throw new TrackerError("GitHub number exceeds the API limit. Check the issue or PR URL.");
  if (new Set(refs.map((ref) => ref.url)).size !== refs.length) throw new TrackerError("Repeated GitHub reference. Supply each item once.");
  const items: TrackerSource[] = [];
  for (let start = 0; start < refs.length; start += DIRECT_BATCH) {
    const batch = refs.slice(start, start + DIRECT_BATCH);
    const variables: string[] = [], args: string[] = [];
    const selections = batch.map(({ repo, number }, i) => {
      const [owner, name] = repo.split("/");
      variables.push(`$o${i}:String!, $r${i}:String!, $n${i}:Int!`);
      args.push("-f", `o${i}=${owner}`, "-f", `r${i}=${name}`, "-F", `n${i}=${number}`);
      return `r${i}:repository(owner:$o${i}, name:$r${i}) { issueOrPullRequest(number:$n${i}) { ${content} } }`;
    });
    let data: Row;
    try { data = await query(run, `query(${variables.join(",")}) { ${selections.join(" ")} }`, args); }
    catch (error) {
      // Any alias outside this batch means an unexpected response: keep the generic error.
      const aliases = batch.map((_, i) => `r${i}`);
      const missing = error instanceof NotFound && error.aliases.every((alias) => aliases.includes(alias))
        ? batch.filter((_, i) => error.aliases.includes(aliases[i]!)) : [];
      if (missing.length) gone(missing.map((ref) => ref.url));
      throw error;
    }
    for (const [i, ref] of batch.entries()) {
      const value = row(data[`r${i}`]).issueOrPullRequest;
      if (value === null) gone([ref.url]);
      const item = source(value);
      if (item.url !== ref.url) {
        throw new TrackerError("GitHub returned a different repository, number or item kind for " + ref.url +
          ". The item may have moved: add the new URL and remove the old one with acon tracker remove URL --apply.");
      }
      items.push(item);
    }
  }
  return items;
}
