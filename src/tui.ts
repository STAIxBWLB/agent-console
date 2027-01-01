import { StringDecoder } from "node:string_decoder";
import { actionsFor, filterRows, filters, stateLabel, textLimit, type Fleet, type Preview, type Project, type Verb } from "../shell/fleet.js";

const esc = String.fromCharCode(27);
const csi = esc + "[";
const up = csi + "A", down = csi + "B";
const pasteStart = csi + "200~", pasteEnd = csi + "201~";
const commands = { m: "send", p: "pause", u: "resume", t: "propose" } as const;
const help = [
  "Projects", "j/k or arrows   Move", "Enter   Inspect peers", "/   Search project or peer", "f   Cycle filter",
  "Project detail", "j/k or arrows   Select peer", "m   Message peer", "p   Pause peer", "u   Resume peer",
  "t   Propose task for project", "Enter   Preview draft", "Esc   Cancel or return",
  "Bracketed paste is discarded. Type drafts and confirmations.",
  "r   Refresh (auto 10s)", "q   Quit   Ctrl-C/D   Exit",
];

// Clean every line before adding our own terminal sequences, including prompts and result messages.
const clean = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
const width = (s: string) => Bun.stringWidth(s, { ambiguousIsNarrow: true });
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function wrap(value: string, limit: number): string[] {
  const lines: string[] = [];
  let line = "", cells = 0;
  for (const { segment: ch } of graphemes.segment(clean(value))) {
    const n = width(ch);
    if (cells + n > limit) { lines.push(line); line = ""; cells = 0; }
    line += ch;
    cells += n;
  }
  lines.push(line);
  return lines;
}

function clip(value: string, limit: number): string {
  const text = clean(value);
  return width(text) <= limit ? text : wrap(text, limit - 1)[0] + "~";
}

function cell(value: string, size: number) {
  const text = clip(value, size);
  return text + " ".repeat(Math.max(0, size - width(text)));
}

interface Challenge {
  preview: Preview;
  answer: (confirmed: boolean) => void;
}

/** Interactive branch only. Snapshot output and transport lifetime belong to the CLI. */
export async function runTui(fleet: Fleet, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout,
  afterRestore?: () => void): Promise<void> {
  let selected = "", peer = "", detail = false, query = "", filter = "all", note = "";
  let editor: "search" | "send" | "propose" | undefined, draft = "";
  let challenge: Challenge | undefined, showingHelp = false, scroll = 0;
  const waiting = "Wait for refresh, then try again.";
  const discarded = "Paste discarded. Type instead.";
  let reading = false, sending = false, closed = false, refreshFailed = false;
  const rows = () => filterRows(fleet.current.rows, editor === "search" ? draft : query, filter);
  const available = (row: Project) => row.stale || refreshFailed ? [] : actionsFor(row, peer);
  function select(row?: Project) {
    selected = row?.key ?? "";
    peer = row?.peers[0]?.id ?? "";
  }

  function reconcile() {
    const list = rows(), row = list.find(p => p.key === selected);
    if (!row || (peer && !row.peers.some(p => p.id === peer)) || (!peer && row.peers.length)) {
      if (detail && !note) note = "! Target changed. Select again.";
      detail = false;
      select(row ?? list[0]);
    }
  }

  function draw() {
    if (closed) return;
    const cols = Math.max(3, (output.columns || 80) - 1), height = Math.max(1, output.rows || 24);
    const gap = height >= 20 ? 1 : 0;
    const lines: string[] = [];
    const inventory = fleet.current, t = inventory.totals;
    const age = inventory.updatedAt ? new Date(inventory.updatedAt).toTimeString().slice(0, 8) : "pending";
    // Only the renderer supplies SGR. Clip clean fragments by display cells before decorating them.
    type Part = string | [string, number];
    const noColor = Boolean(process.env.NO_COLOR);
    const line = (parts: Part[], selected = false, muted = false) => {
      let left = cols, result = "";
      for (const part of parts) {
        if (left <= 0) break;
        const [value, role] = typeof part === "string" ? [part, 0] : part;
        const text = clip(value, left);
        left -= width(text);
        const code = muted ? 2 : role >= 30 && noColor ? 0 : role;
        if (selected || code) result += csi + "0" + (selected ? ";7" : "") + (code ? ";" + code : "") + "m";
        result += text;
        if (code && !selected) result += csi + "0m";
      }
      return selected ? result + " ".repeat(Math.max(0, left)) + csi + "0m" : result;
    };
    const state = (value: string, size = 0): Part => [size ? cell(value, size) : value,
      value === "running" ? 32 : value === "busy" ? 36 : value === "paused" ? 33 :
        ["missing", "unavailable", "stale"].includes(value) ? 31 : value === "stopped" ? 2 : 0];
    const number = (value: string, size: number): Part => [value.padStart(size), value === "0" || value === "-" ? 2 : 0];
    const frame = (body: string[], focus: number, footer: string, prompt = "", tail: string[] = []) => {
      const room = Math.max(1, height - lines.length - tail.length - gap - (prompt ? 2 : 1));
      const start = Math.min(Math.max(0, focus - Math.floor(room / 2)), Math.max(0, body.length - room));
      lines.push(...body.slice(start, start + room));
      if (gap) lines.push("");
      lines.push(...tail);
      if (prompt) lines.push(line([wrap(prompt, cols).at(-1)!]));
      const hints: Part[] = [];
      let remaining = cols;
      for (const item of footer.split("  ")) {
        const separator = hints.length ? "  " : "";
        const size = separator.length + item.length;
        if (size > remaining) break;
        remaining -= size;
        const [key, ...label] = item.split(" ");
        hints.push(separator, [key!, 1], [" " + label.join(" "), 2]);
      }
      lines.push(line(hints));
      output.write(csi + "H" + lines.slice(-height).map(s => csi + "2K" + s).join("\r\n") + csi + "J");
    };
    if (challenge || showingHelp) {
      const p = challenge?.preview;
      const body = p ? [p.title, "Target  " + p.target, ...p.text.split("\n"), "Type " + (p.confirmText || "yes") + " to confirm"]
        .flatMap(s => wrap(s, cols)) : help.flatMap(s => wrap(s, cols));
      scroll = Math.max(0, Math.min(scroll, body.length - 1));
      lines.push(line([[p ? "REVIEW   Esc cancels" : "HELP   ? to close", 1]]));
      if (note === discarded) lines.push(line([note]));
      return frame(body.map(text => line([text])), scroll, p ? "Arrows scroll  Enter confirm" : "Arrows scroll  Esc back", p ? "Confirm  " + draft + "_" : "");
    }

    const list = rows(), index = list.findIndex(p => p.key === selected), row = list[index];
    const title = "Fleet" + (reading ? "  refreshing" : sending ? "  submitting" : "");
    const time = (cols >= 62 ? "updated " : "") + age;
    lines.push(line([[cell(title, Math.max(1, cols - time.length)), 1], [time, 2]]));
    if (gap) lines.push("");
    if (inventory.errors.length) lines.push(line([["! " + inventory.errors.length + " source errors  " + inventory.errors[0], 31]]));
    if (note) lines.push(line([note]));
    if (detail && row) {
      lines.push(line([[row.name, 1], "  ", state(row.state), row.stale ? " (stale)" : ""]));
      for (const reason of row.reasons) if (reason !== row.state) lines.push(line([["! " + reason, 33]]));
      const tasks = Object.entries(row.tasks).map(([key, n]) => stateLabel(key) + " " + n);
      let taskLine = "Tasks";
      for (const task of tasks.length ? tasks : ["none reported"]) {
        if (width(taskLine + "  " + task) > cols) {
          lines.push(line([taskLine]));
          taskLine = task;
        } else taskLine += "  " + task;
      }
      lines.push(line([taskLine]));
      if (gap) lines.push("");
      const focus = row.peers.findIndex(p => p.id === peer);
      const size = Math.max(8, Math.min(26, Math.floor(cols / 4), cols - 38));
      const compact = cols < 46;
      if (!compact) lines.push(line([["    " + cell("PEER", size) + "  STATE      QUEUED  REVIEW  DOING", 2]]));
      const body = row.peers.map(p => {
        const selectedPeer = peer === p.id;
        const parts: Part[] = [selectedPeer ? "> " : "  "];
        if (compact) {
          const counts = (p.queued ? " q:" + p.queued : "") + (p.needsReview ? " !:" + p.needsReview : "");
          const budget = Math.max(8, cols - 3 - width(clean(p.state)) - counts.length);
          parts.push(cell(p.id, budget), " ", state(p.state), counts);
        } else {
          parts.push("  ", cell(p.id, size), "  ", state(p.state, 9), "  ", number(String(p.queued), 6),
            "  ", number(String(p.needsReview), 6), "  ", p.doing);
        }
        return line(parts, selectedPeer);
      });
      if (!body.length) body.push(line(["No peers reported"]));
      const ids = (row.node || row.tool) + " / " + row.id + " / " + (row.instanceId || "no instance");
      const wrapped = wrap(ids, cols);
      const room = height - lines.length - gap - (editor ? 2 : 1);
      const tail = (room >= wrapped.length + Math.min(3, body.length) ? wrapped : room >= 2 ? [ids] : [])
        .map(text => line([[text, 2]]));
      if (editor) return frame(body, focus, "Enter preview  Esc cancel", editor + "  " + draft + "_", tail);
      const verbs = available(row);
      const keys = Object.entries(commands).filter(([, verb]) => verbs.includes(verb))
        .map(([k, verb]) => k + " " + (verb === "send" ? "message" : verb === "propose" ? "propose task" : verb));
      return frame(body, focus, "Esc back  " + (keys.join("  ") || "Read only") + "  ? help", "", tail);
    }

    const attention = t.attention + (t.attention === 1 ? " needs attention" : " need attention");
    const summary: Part[] = [[attention, t.attention ? 33 : 1]];
    let usedCells = attention.length;
    for (const key of ["projects", "running", "peers", "busy", "queued"] as const) {
      const item = String(t[key]);
      const space = cols < 30 ? " " : "  ";
      usedCells += space.length + item.length + 1 + key.length;
      if (usedCells > cols) break;
      summary.push(space, [item, 1], [" " + key, 2]);
    }
    lines.push(line(summary));
    const choices = filters.map(f => f === filter ? "[" + stateLabel(f) + "]" : stateLabel(f));
    const count = list.length + " of " + inventory.rows.length;
    const full = choices.join("  ").length + count.length + 2 <= cols;
    const tabs: Part[] = [];
    for (const [i, f] of filters.entries()) if (full || f === filter) tabs.push([choices[i]!, f === filter ? 1 : 2], "  ");
    const used = full ? choices.join("  ").length : filter.length + 2;
    tabs.push([count.padStart(cols - used - 2), 2]);
    lines.push(line(tabs));
    if (query) lines.push(line(["/ " + query]));
    if (gap) lines.push("");
    const names = new Set<string>(), duplicates = new Set<string>();
    for (const p of inventory.rows) {
      if (names.has(p.name)) duplicates.add(p.name);
      names.add(p.name);
    }
    const multiple = new Set(inventory.rows.map(p => p.node || p.tool)).size > 1;
    const size = Math.min(36, Math.floor(cols / 3));
    const wide = cols >= 61;
    if (wide) lines.push(line([["    " + cell("PROJECT", size) + "  STATUS       BUSY/ALL  QUEUED  ATTENTION", 2]]));
    const body = list.map(p => {
      const queued = p.peers.reduce((n, a) => n + a.queued, 0);
      const flag = p.reasons.find(reason => reason !== p.state);
      const name = (multiple ? (p.node || p.tool) + "/" : "") + p.name;
      const suffix = duplicates.has(p.name) ? (wide ? "  " : " ") + p.id.slice(-6) : "";
      const active = p.peers.filter(peer => peer.state === "busy").length;
      const load = p.state === "running" && !p.stale ? active + "/" + p.peers.length : "-";
      const current = p.key === selected;
      const status = p.stale ? "stale" : p.state;
      const parts: Part[] = [current ? "> " : "  ", p.reasons.length ? "! " : "  "];
      const budget = wide ? size : Math.max(3, cols - 6 - status.length - load.length);
      parts.push(cell(clip(name, Math.max(1, budget - width(suffix))) + suffix, budget));
      if (wide) parts.push("  ", state(status, 11), "  ", number(load, 8), "  ",
        number(load === "-" && queued === 0 ? "-" : String(queued), 6), "  ", [flag || "", 33]);
      else parts.push(" ", state(status), " ", number(load, 1));
      return line(parts, current, status === "stopped");
    });
    if (!body.length) body.push(line([reading ? "Loading..." : inventory.errors.length ? "No matches / partial inventory" : "No matching projects"]));
    if (editor === "search") return frame(body, index, "Enter apply  Esc cancel", "/" + draft + "_");
    frame(body, index, "Enter open  / search  f filter  r refresh  ? help  q quit");
  }

  async function refresh() {
    if (reading || sending || editor || showingHelp || closed) return;
    reading = true;
    draw();
    try {
      await fleet.refresh();
      if (closed) return;
      if (refreshFailed || note === waiting) note = "";
      refreshFailed = false;
      if (editor !== "search") reconcile();
    } catch {
      refreshFailed = true;
      note = "! Refresh failed. Press r to retry.";
    } finally {
      reading = false;
      draw();
    }
  }

  function confirm(preview: Preview): Promise<boolean> {
    if (closed || challenge || (preview.confirmText !== undefined &&
      (typeof preview.confirmText !== "string" || clean(preview.confirmText) !== preview.confirmText))) return Promise.resolve(false);
    return new Promise(answer => {
      challenge = { preview, answer };
      draft = "";
      scroll = 0;
      draw();
    });
  }

  async function execute(row: Project, verb: Verb, text: string) {
    if (sending || reading || !available(row).includes(verb)) return;
    sending = true;
    editor = undefined;
    draft = note = "";
    draw();
    try {
      const result = await fleet.execute(row, verb, verb === "propose" ? "" : peer, text, confirm, () => !closed && selected === row.key);
      note = (result.ok ? "OK  " : "! ") + result.message;
    } catch {
      note = "! Outcome unknown. Check before retrying.";
    } finally {
      sending = false;
      if (!closed) { reconcile(); void refresh(); }
    }
  }

  function key(value: string) {
    if (note === discarded) note = "";
    const control = value.charCodeAt(0);
    const enter = value === "\r" || value === "\n";
    const arrow = value === up ? -1 : value === down ? 1 : 0;
    if (showingHelp) {
      if (value === esc || value === "?") showingHelp = false;
      else scroll += arrow;
    } else if (challenge || editor) {
      if (challenge && arrow) scroll += arrow;
      else if (value === esc) {
        challenge?.answer(false);
        challenge = undefined;
        editor = undefined;
        draft = "";
        reconcile();
      } else if (enter) {
        if (challenge) {
          const accepted = draft === (challenge.preview.confirmText || "yes");
          challenge.answer(accepted);
          challenge = undefined;
          draft = "";
        } else if (editor === "search") {
          query = draft;
          editor = undefined;
          reconcile();
        } else if (editor && draft.trim()) {
          const row = rows().find(p => p.key === selected);
          if (row) void execute(row, editor, draft.trim());
        }
      } else if (value.length === 1 && (control === 127 || control === 8)) draft = [...draft].slice(0, -1).join("");
      else if (clean(value) === value) {
        const limit = textLimit(editor ?? "send");
        if (draft.length + value.length > limit) {
          note = "Too long (max " + limit + "). Draft discarded.";
          challenge?.answer(false);
          challenge = undefined;
          editor = undefined;
          draft = "";
          reconcile();
        } else draft += value;
      }
    } else if (value === "q") return finish();
    else if (!sending) {
      const list = rows(), index = list.findIndex(p => p.key === selected), row = list[index];
      const delta = arrow || (value === "j" ? 1 : value === "k" ? -1 : 0);
      if (value === "?") { showingHelp = true; scroll = 0; }
      else if (value === "r") { note = ""; void refresh(); }
      else if (value === esc) { detail = false; note = ""; }
      else if (!detail && value === "/") { editor = "search"; draft = query; }
      else if (!detail && value === "f") { filter = filters[(filters.indexOf(filter) + 1) % filters.length]!; reconcile(); }
      else if (row && enter) detail = true;
      else if (row && delta) {
        if (detail) {
          const next = row.peers.findIndex(p => p.id === peer) + delta;
          peer = row.peers[next]?.id ?? peer;
        } else select(list[index + delta] ?? row);
      } else if (row && detail && Object.hasOwn(commands, value)) {
        const verb = commands[value as keyof typeof commands];
        if (reading) note = waiting;
        else if (!available(row).includes(verb)) note = "! Action unavailable. Check peer state and permissions.";
        else if (verb === "send" || verb === "propose") { editor = verb; draft = note = ""; }
        else void execute(row, verb, "");
      }
    }
  }

  // A bracketed paste can span chunks. Discard through its final marker. Ordinary reads
  // can combine navigation and UTF-8 drafts. Never let a read also submit its own text
  // as confirmation or answer a question that did not exist before that read.
  const decoder = new StringDecoder("utf8");
  let pasted = false, prefix = "", escapeTimer: ReturnType<typeof setTimeout> | undefined;
  function data(chunk: Buffer | string) {
    let text = prefix + (typeof chunk === "string" ? chunk : decoder.write(chunk));
    prefix = "";
    clearTimeout(escapeTimer);
    if (text.includes(String.fromCharCode(3)) || text.includes(String.fromCharCode(4))) return finish();
    if (pasted || text.includes(pasteStart)) {
      pasted = text.lastIndexOf(pasteEnd) < Math.max(0, text.lastIndexOf(pasteStart));
      if (pasted) prefix = text.slice(-(pasteEnd.length - 1));
      note = discarded;
      draw();
      return;
    }
    const last = text.lastIndexOf(esc);
    if (last >= 0 && pasteStart.startsWith(text.slice(last))) {
      prefix = text.slice(last);
      text = text.slice(0, last);
      if (prefix === esc) escapeTimer = setTimeout(() => { prefix = ""; key(esc); draw(); }, 50);
    }
    if (!text) return;
    if (challenge && text.length > 1 && /[\r\n]/.test(text)) { draft = ""; draw(); return; }
    for (let i = 0; i < text.length;) {
      const before = challenge;
      let end = i + 1;
      if (text.startsWith(up, i) || text.startsWith(down, i)) end = i + up.length;
      else if (text.startsWith(csi, i)) break;
      else if (editor || challenge) {
        while (end < text.length && text.charCodeAt(i) >= 32 && text.charCodeAt(i) !== 127 &&
          text.charCodeAt(end) >= 32 && text.charCodeAt(end) !== 127) end++;
      }
      const value = text.slice(i, end);
      key(value);
      if (before !== challenge || (value === "q" && !editor && !challenge)) break;
      i = end;
    }
    draw();
  }

  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  const raw = !!input.isRaw, paused = input.readableFlowing !== true;
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  let interval: ReturnType<typeof setInterval> | undefined;
  function restore() {
    if (closed) return;
    closed = true;
    clearTimeout(escapeTimer);
    clearInterval(interval);
    challenge?.answer(false);
    input.off("data", data).off("end", finish).off("error", finish);
    output.off("resize", draw).off("error", finish);
    for (const signal of signals) process.off(signal, finish);
    process.off("exit", restore);
    if (paused) input.pause();
    try {
      input.setRawMode(raw);
      output.write(csi + "?2004l" + csi + "0m" + csi + "?25h" + csi + "?1049l");
    } finally { afterRestore?.(); }
  }
  try {
    input.setRawMode(true);
    for (const signal of signals) process.once(signal, finish);
    process.once("exit", restore);
    output.on("resize", draw).once("error", finish);
    output.write(csi + "?1049h" + csi + "?25l" + csi + "?2004h");
    select(rows()[0]);
    input.on("data", data).once("end", finish).once("error", finish);
    input.resume();
    interval = setInterval(refresh, 10_000);
    if (!fleet.current.updatedAt) void refresh();
    else draw();
    await done;
  } finally {
    restore();
  }
}
