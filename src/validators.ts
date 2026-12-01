const within = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;

/** Problems with a verb's choice form against the #27 bounds; the shell skips an item whose form has any. */
export function verbFormProblems(form: unknown): string[] {
  const f = form as { questions?: unknown } | null;
  if (!f || typeof f !== "object" || !Array.isArray(f.questions)) return ["form.questions must be an array"];
  const out: string[] = [];
  if (f.questions.length < 1 || f.questions.length > 4) out.push("form needs 1-4 questions");
  const ids = new Set<unknown>();
  f.questions.forEach((q: Record<string, unknown> | null, i: number) => {
    const at = `form.questions[${i}]`;
    if (!q || typeof q !== "object") { out.push(`${at} must be an object`); return; }
    if (!within(q.id, 64) || ids.has(q.id)) out.push(`${at}.id must be a unique string of at most 64 characters`);
    ids.add(q.id);
    if (q.header !== undefined && !within(q.header, 80)) out.push(`${at}.header must be at most 80 characters`);
    if (!within(q.prompt, 1000)) out.push(`${at}.prompt must be 1-1000 characters`);
    if (q.multiple !== undefined && typeof q.multiple !== "boolean") out.push(`${at}.multiple must be a boolean`);
    const options = q.options as Record<string, unknown>[] | undefined;
    if (!Array.isArray(options) || options.length < 2 || options.length > 8) out.push(`${at}.options needs 2-8 options`);
    else {
      const oids = new Set<unknown>();
      options.forEach((o, j) => {
        if (!o || !within(o.id, 64) || oids.has(o.id)) out.push(`${at}.options[${j}].id must be a unique string of at most 64 characters`);
        oids.add(o?.id);
        if (!o || !within(o.label, 80)) out.push(`${at}.options[${j}].label must be 1-80 characters`);
        if (o?.description !== undefined && !within(o.description, 240)) out.push(`${at}.options[${j}].description must be at most 240 characters`);
      });
    }
    const other = q.other as Record<string, unknown> | undefined;
    if (other !== undefined) {
      if (!other || typeof other !== "object") out.push(`${at}.other must be an object`);
      else {
        if (other.label !== undefined && !within(other.label, 80)) out.push(`${at}.other.label must be at most 80 characters`);
        if (other.maxLength !== undefined && !(Number.isSafeInteger(other.maxLength) && (other.maxLength as number) >= 1 && (other.maxLength as number) <= 1000)) out.push(`${at}.other.maxLength must be 1-1000`);
      }
    }
  });
  return out;
}
export const isText = (v: unknown) => typeof v === "string" && v.length > 0;


/** Review bounds shared with agent-hub through test/fixtures/review/cases.json. */
export const REVIEW_BOUNDS = Object.freeze({ exact: 2000, context: 64, selectors: 4, threads: 200, body: 4000, pages: 100 });
export const SHA256 = /^[0-9a-f]{64}$/;
export const posInt = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;

/** Problems in a ReviewDoc passed to ui.review; a pages document over the cap is reported (the kit shows the first pages). */
export function reviewDocProblems(doc: unknown): string[] {
  const d = (doc ?? {}) as Record<string, unknown>;
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["doc must be an object"];
  if (!isText(d.path)) return ["doc.path must be a non-empty string"];
  if (d.kind === "text" || d.kind === "prose") return typeof d.text === "string" ? [] : ["doc.text must be a string"];
  if (d.kind === "diff") return typeof d.unified === "string" ? [] : ["doc.unified must be a string"];
  if (d.kind !== "pages") return ["doc.kind must be text, prose, diff or pages"];
  if (d.contentHash !== undefined && (typeof d.contentHash !== "string" || !SHA256.test(d.contentHash))) return ["doc.contentHash must be a lowercase hex sha256"];
  if (!Array.isArray(d.pages) || !d.pages.length) return ["doc.pages must be a non-empty array"];
  const out: string[] = [];
  if (d.pages.length > REVIEW_BOUNDS.pages) out.push(`doc.pages: ${d.pages.length} is over ${REVIEW_BOUNDS.pages}; ui.review shows the first ${REVIEW_BOUNDS.pages}`);
  d.pages.forEach((p: unknown, i: number) => {
    const at = `doc.pages[${i}]`;
    const page = (p ?? {}) as Record<string, unknown>;
    if (!p || typeof p !== "object" || Array.isArray(p)) { out.push(`${at} must be an object`); return; }
    for (const k of Object.keys(page)) if (!["asset", "width", "height", "label"].includes(k)) out.push(`${at}.${k} is not a page field`);
    if (!isText(page.asset) || (page.asset as string).length > 512) out.push(`${at}.asset must be an asset id of 1-512 characters`);
    for (const k of ["width", "height"]) if (!posInt(page[k])) out.push(`${at}.${k} must be an integer >= 1`);
    if (page.label !== undefined && !isText(page.label)) out.push(`${at}.label must be a non-empty string`);
  });
  return out;
}
