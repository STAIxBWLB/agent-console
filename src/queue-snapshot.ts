import { ACTION_ID } from "./contract.ts";
import { isPlainObject } from "./public.ts";
import { isText, reviewDocProblems, SHA256, verbFormProblems } from "./validators.ts";

const MAX_QUEUES = 20;
const MAX_ITEMS = 100;
const MAX_BYTES = 256 * 1024;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const timestamp = (value: unknown) => typeof value === "string" && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
const id = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

interface QueueSnapshotOptions {
  actions?: readonly string[];
  queueId?: string;
}

export function queueItemProblems(item: unknown, actions?: readonly string[]): string[] {
  if (!isPlainObject(item)) return ["item must be an object"];
  const out: string[] = [];
  if (!id(item.id)) out.push("id must be a nonempty string");
  if (!id(item.title)) out.push("title must be a nonempty string");
  if (!timestamp(item.at)) out.push("at must be an ISO timestamp");
  if (item.summary !== undefined && typeof item.summary !== "string") out.push("summary must be text");
  if (typeof item.submitAction !== "string" || !ACTION_ID.test(item.submitAction)) out.push("submitAction must be a valid action id");
  else if (actions && !actions.includes(item.submitAction)) out.push("submitAction must be declared in capabilities.actions");
  if (item.provenance !== undefined && (!Array.isArray(item.provenance) || item.provenance.some((entry) =>
    !isPlainObject(entry) || !isText(entry.label) || typeof entry.value !== "string" || (entry.at !== undefined && !timestamp(entry.at))))) {
    out.push("provenance must contain text labels and values, with optional ISO timestamps");
  }
  if (item.sections !== undefined && (!Array.isArray(item.sections) || item.sections.some((section) =>
    !isPlainObject(section) || !isText(section.title) || typeof section.body !== "string" || (section.open !== undefined && typeof section.open !== "boolean")))) {
    out.push("sections must contain text titles and bodies, with optional boolean open flags");
  }
  if (item.reviewDoc !== undefined) {
    out.push(...reviewDocProblems(item.reviewDoc));
    if (isPlainObject(item.reviewDoc)) {
      const { kind, contentHash, projection } = item.reviewDoc;
      if ((kind === "text" || kind === "prose" || kind === "diff") && (typeof contentHash !== "string" || !SHA256.test(contentHash))) {
        out.push("reviewDoc.contentHash must be a lowercase hex sha256");
      }
      if ((kind === "text" || kind === "prose") && projection !== undefined &&
        (!isPlainObject(projection) || !isText(projection.name) || !isText(projection.version))) {
        out.push("reviewDoc.projection must contain a text name and version");
      }
    }
  }
  out.push(...verbFormProblems(item.form));
  return out;
}

function catalogIds(queues: unknown[], out: string[]): Set<string> {
  const ids = new Set<string>();
  queues.forEach((queue, index) => {
    const at = `queues[${index}]`;
    if (!isPlainObject(queue)) { out.push(`${at} must be an object`); return; }
    if (!id(queue.id) || ids.has(queue.id)) out.push(`${at}.id must be a unique nonempty string`);
    else ids.add(queue.id);
    if (!id(queue.title)) out.push(`${at}.title must be a nonempty string`);
    if (typeof queue.remaining !== "number" || !Number.isSafeInteger(queue.remaining) || queue.remaining < 0) {
      out.push(`${at}.remaining must be a non-negative integer`);
    }
    if (queue.total !== undefined && (typeof queue.total !== "number" || !Number.isSafeInteger(queue.total) ||
      queue.total < 0 || (typeof queue.remaining === "number" && queue.total < queue.remaining))) {
      out.push(`${at}.total must be a non-negative integer at least as large as remaining`);
    }
    if (queue.hint !== undefined && typeof queue.hint !== "string") out.push(`${at}.hint must be text`);
  });
  return ids;
}

function shapeProblems(snapshot: Record<string, unknown>, { actions, queueId }: QueueSnapshotOptions): string[] {
  if (!Array.isArray(snapshot.queues) || snapshot.queues.length > MAX_QUEUES) return [`queues must be an array of at most ${MAX_QUEUES} queues`];
  const out: string[] = [];
  const ids = catalogIds(snapshot.queues, out);
  const active = snapshot.active;
  if (active === undefined) return out;
  if (!isPlainObject(active)) return [...out, "active must be an object"];
  if (!id(active.queueId) || !ids.has(active.queueId)) out.push("active.queueId must name a queue in the catalog");
  else if (queueId !== undefined && active.queueId !== queueId) out.push("active.queueId must match the requested queueId");
  if (active.nextCursor !== undefined && !id(active.nextCursor)) out.push("active.nextCursor must be a nonempty string");
  if (!Array.isArray(active.items) || active.items.length > MAX_ITEMS) return [...out, `active.items must be an array of at most ${MAX_ITEMS} items`];
  const items = new Set<string>();
  active.items.forEach((item, index) => {
    const at = `active.items[${index}]`;
    for (const problem of queueItemProblems(item, actions)) out.push(`${at}: ${problem}`);
    if (isPlainObject(item) && id(item.id)) {
      if (items.has(item.id)) out.push(`${at}.id is duplicated`);
      items.add(item.id);
    }
  });
  return out;
}

/** Validate the actual UTF-8 JSON reply before it enters the console snapshot cache. */
function inspect(snapshot: unknown, options: QueueSnapshotOptions, allowFailure: boolean):
  { value: Record<string, unknown>; problems: string[] } | { problems: string[] } {
  if (!isPlainObject(snapshot)) return { problems: ["queue snapshot must be an object"] };
  let value: unknown;
  try {
    const json = JSON.stringify(snapshot);
    if (typeof json !== "string") return { problems: ["queue snapshot must serialize to a JSON object"] };
    if (Buffer.byteLength(json, "utf8") > MAX_BYTES) return { problems: ["queue snapshot exceeds 256 KiB"] };
    value = JSON.parse(json);
  } catch {
    return { problems: ["queue snapshot must be JSON-serializable"] };
  }
  if (!isPlainObject(value)) return { problems: ["queue snapshot must serialize to a JSON object"] };
  const problems = allowFailure && value.ok === false ? [] : shapeProblems(value, options);
  return { value, problems };
}

export function queueSnapshotProblems(snapshot: unknown, options: QueueSnapshotOptions = {}): string[] {
  return inspect(snapshot, options, false).problems;
}

export function readQueueSnapshot(snapshot: unknown, options: QueueSnapshotOptions = {}): Record<string, unknown> {
  const result = inspect(snapshot, options, true);
  if (result.problems.length || !("value" in result)) {
    throw new Error(`${result.problems[0]}; return a valid queue snapshot within the catalog, page and byte limits`);
  }
  return result.value;
}
