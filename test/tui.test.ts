import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { createFleet, type Fleet, type Post } from "../shell/fleet.js";
import { runTui } from "../src/tui.ts";

const esc = String.fromCharCode(27), enter = "\r";
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const project = {
  root: "/other/weekly", id: "p1", instanceId: "one", state: "running", tasks: { in_review: 2 },
  peers: { alpha: { state: "busy", queued: 3 }, beta: { state: "paused", needsReview: 1 } },
};

function terminal(fleet: Fleet, initialRaw = false) {
  let frame = "", paused = true;
  const input = Object.assign(new EventEmitter(), {
    isRaw: initialRaw, setRawMode(value: boolean) { this.isRaw = value; },
    pause() { paused = true; }, resume() { paused = false; },
  });
  const output = Object.assign(new EventEmitter(), {
    columns: 82, rows: 23, write(value: string) { frame = value; },
  });
  const done = runTui(fleet, input as unknown as NodeJS.ReadStream, output as unknown as NodeJS.WriteStream);
  return {
    input, output, done, get frame() { return frame; }, get text() { return stripVTControlCharacters(frame); },
    key(...chunks: string[]) { for (const chunk of chunks) input.emit("data", Buffer.from(chunk)); },
    async close() {
      input.emit("end");
      await done;
      expect(input.isRaw).toBe(initialRaw);
      expect(paused).toBe(true);
      expect(input.listenerCount("data")).toBe(0);
      expect(output.listenerCount("resize")).toBe(0);
      expect(frame).toContain(esc + "[?25h");
      expect(frame).toContain(esc + "[?1049l");
    },
  };
}

function model(post: Post, readOnly = false) {
  return createFleet(() => [{ tool: "ahub", status: "ready", readOnly,
    capabilities: { actions: ["pause", "resume", "send", "propose"] } }], post);
}

test("Fleet keyboard navigation preserves selection through reorder and never prints data as controls", async () => {
  let calls = 0, changed = false;
  const other = { ...project, id: "p2", instanceId: "two", tasks: {}, peers: { gamma: { state: "idle", doing: "ok" + esc + "[5m" } } };
  const fleet = model(async () => {
    calls++;
    return { status: 200, data: { projects: changed ? [{ ...other, tasks: { in_review: 1 } }, { ...project, tasks: {}, peers: {} }] : [project, other] } };
  });
  const ui = terminal(fleet);
  try {
    await settle();
    expect(calls).toBe(1);
    expect(ui.text).toContain("2 projects");
    ui.key("f");
    expect(ui.text).toContain("attention");
    expect(ui.text).toContain("1 of 2");
    ui.key("f", "f", "f", "f", "f", "/", "gamma", enter, enter);
    expect(ui.text).toContain("p2");
    expect(ui.frame).not.toContain(esc + "[5m");
    ui.output.columns = 28;
    ui.output.rows = 12;
    ui.output.emit("resize");
    expect(ui.text.split("\r\n").length).toBeLessThanOrEqual(12);
    expect(ui.text.split("\r\n").every(s => Bun.stringWidth(s) < 28)).toBe(true);
    ui.key(esc);
    await Bun.sleep(70);
    ui.key("/", String.fromCharCode(127), String.fromCharCode(127), String.fromCharCode(127), String.fromCharCode(127), String.fromCharCode(127), enter);
    ui.key(esc + "[B", enter);
    expect(ui.text).toContain("p2");
    changed = true;
    ui.key("r", "r");
    await settle();
    expect(calls).toBe(2);
    expect(ui.text).toContain("p2");
    expect(ui.text).toContain("gamma");
    ui.key("q");
    await ui.done;
  } finally { await ui.close(); }
});

test("Fleet previews explicit targets, discards pasted submits and asks again on a server challenge", async () => {
  const writes: Record<string, unknown>[] = [];
  const ui = terminal(model(async (path, body) => {
    if (path.endsWith("/snapshot")) return { status: 200, data: { projects: [project] } };
    writes.push({ ...body });
    if (writes.length === 1) return { status: 200, data: {
      needsConfirm: true, confirmToken: "token", confirmText: "proceed", preview: ["Review this"],
    } };
    return { status: 200, data: { ok: true, message: "accepted" } };
  }));
  try {
    await settle();
    ui.key(enter, "j", "m", "hello", enter);
    expect(ui.text).toContain("beta");
    expect(ui.text).toContain("hello");
    ui.key(esc + "[20", "0~yes", enter, esc + "[20", "1~");
    expect(ui.text).toContain("Paste discarded");
    expect(writes).toHaveLength(0);
    expect(ui.text).toContain("REVIEW");
    ui.key("yes", enter, enter);
    await settle();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ projectId: "p1", instanceId: "one", to: ["beta"], body: "hello" });
    expect(ui.text).toContain("proceed");
    ui.key("proceed", enter, enter);
    await settle();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ to: ["beta"], confirmToken: "token" });
    expect(ui.text).toContain("accepted");
    ui.key("u", "yes", enter);
    await settle();
    ui.key("k", "p", "yes", enter);
    await settle();
    ui.key("t", "Add examples", enter, "yes", enter);
    await settle();
    expect(writes.slice(2).map(w => w.action)).toEqual(["resume", "pause", "propose"]);
    expect(writes[2]?.peer).toBe("beta");
    expect(writes[3]?.peer).toBe("alpha");
    expect(writes[4]?.title).toBe("Add examples");
    expect(writes[4]).not.toHaveProperty("peer");
  } finally { await ui.close(); }
});

test("Fleet cancellation, target restart, stale reads and read-only access send no writes", async () => {
  let writes = 0, instanceId = "one", fail = false;
  const post: Post = async path => {
    if (!path.endsWith("/snapshot")) writes++;
    return fail ? { status: 503, data: {} } : { status: 200, data: { projects: [{ ...project, instanceId }] } };
  };
  for (const readOnly of [false, true]) {
    const ui = terminal(model(post, readOnly));
    try {
      await settle();
      ui.key(enter, "m", "message", enter);
      if (readOnly) {
        expect(ui.text).not.toContain("REVIEW   Esc cancels");
      } else {
        ui.key(esc);
        await Bun.sleep(70);
        expect(ui.text).toContain("Cancelled");
        ui.key("p");
        instanceId = "changed";
        ui.key("yes", enter);
        await settle();
        expect(ui.text).toContain("Target changed");
        fail = true;
        ui.key("r");
        await settle();
        expect(ui.text).toContain("source error");
        ui.key(enter, "p");
        expect(ui.text).not.toContain("REVIEW   Esc cancels");
        fail = false;
      }
    } finally { await ui.close(); }
  }
  expect(writes).toBe(0);
});

test("Fleet exits with a pending confirmation and restores prior raw mode on EOF and Ctrl-C", async () => {
  for (const interrupt of [true, false]) {
    let writes = 0;
    const ui = terminal(model(async path => {
      if (!path.endsWith("/snapshot")) writes++;
      return { status: 200, data: { projects: [project] } };
    }), interrupt);
    try {
      await settle();
      expect(ui.input.isRaw).toBe(true);
      ui.key(enter, "p");
      expect(ui.text).toContain("REVIEW");
      if (interrupt) ui.key(String.fromCharCode(3));
      else ui.input.emit("end");
      await ui.done;
      expect(writes).toBe(0);
    } finally { await ui.close(); }
  }
});

test("Fleet handles coalesced navigation, split UTF-8 and drafts without auto-confirming or silently truncating", async () => {
  const writes: Record<string, unknown>[] = [];
  const ui = terminal(model(async (path, body) => {
    if (path.endsWith("/snapshot")) return { status: 200, data: { projects: [project] } };
    writes.push(body);
    return { status: 200, data: { ok: true } };
  }));
  try {
    await settle();
    ui.key("\rjkm");
    const text = Buffer.from("검증 요청\ryes\r");
    ui.input.emit("data", text.subarray(0, 2));
    ui.input.emit("data", text.subarray(2));
    expect(ui.text).toContain("검증 요청");
    ui.key("yes\r");
    await settle();
    expect(writes).toHaveLength(0);
    ui.key("yes", enter);
    await settle();
    expect(writes[0]).toMatchObject({ body: "검증 요청", to: ["alpha"] });
    ui.key("t" + "x".repeat(301) + enter);
    expect(ui.text).toContain("max 300");
    ui.key("m" + "x".repeat(8001) + enter);
    expect(ui.text).toContain("max 8000");
    expect(writes).toHaveLength(1);
  } finally { await ui.close(); }
});

test("actions during refresh explain the wait without dispatching", async () => {
  const gate = Promise.withResolvers<void>();
  let reads = 0;
  const ui = terminal(model(async () => {
    if (++reads > 1) await gate.promise;
    return { status: 200, data: { projects: [project] } };
  }));
  try {
    await settle();
    ui.key(enter, "r", "p");
    expect(ui.text).toContain("Wait for refresh");
    expect(reads).toBe(2);
  } finally { gate.resolve(); await ui.close(); }
});

test("a changed confirmation clears the old typed requirement and waits for fresh input", async () => {
  const tokens: unknown[] = [];
  const ui = terminal(model(async (path, input) => {
    if (path.endsWith("/snapshot")) return { status: 200, data: { projects: [project] } };
    tokens.push(input.confirmToken);
    if (tokens.length === 1) return { status: 200, data: {
      needsConfirm: true, confirmToken: "one", confirmText: "proceed", preview: ["Outdated"],
    } };
    if (tokens.length === 2) return { status: 200, data: {
      needsConfirm: true, changed: true, confirmToken: "two", preview: ["Current"],
    } };
    return { status: 200, data: { ok: true, message: "accepted" } };
  }));
  try {
    await settle();
    ui.key(enter, "p", "yes", enter);
    await settle();
    ui.key("proceed", enter);
    await settle();
    expect(tokens).toEqual([undefined, "one"]);
    expect(ui.text).toContain("Something changed since the preview. Review it again.");
    expect(ui.text).toContain("Current");
    expect(ui.text).not.toContain("Outdated");
    expect(ui.text).toContain("Type yes to confirm");
    ui.key("yes", enter);
    await settle();
    expect(tokens).toEqual([undefined, "one", "two"]);
    expect(ui.text).toContain("accepted");
  } finally { await ui.close(); }
});

test("Fleet cell widths, selection, long identity and state survive resize and NO_COLOR", async () => {
  const long = "x".repeat(64);
  const peers = Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    ["peer" + i, { state: i === 0 ? "busy" : "idle", queued: i, doing: "일감" + esc + "[5m" }]));
  const projects = Array.from({ length: 15 }, (_, i) => ({
    ...project, id: "id" + i + long, instanceId: "run" + long, peers,
    root: i === 0 ? "/tmp/z가나다" : "/tmp/team" + i,
  }));
  const original = process.env.NO_COLOR;
  const ui = terminal(model(async () => ({ status: 200, data: { projects } })));
  try {
    await settle();
    for (const color of [true, false]) {
      if (color) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = "1";
      for (const [columns, rows] of [[80, 24], [120, 36], [50, 20], [28, 12]] as const) {
        Object.assign(ui.output, { columns, rows });
        ui.output.emit("resize");
        const check = () => {
          const lines = ui.text.split("\r\n");
          expect(lines.length).toBeLessThanOrEqual(rows);
          expect(lines.every(s => Bun.stringWidth(s) < columns)).toBe(true);
          expect(lines.filter(s => s.startsWith("> "))).toHaveLength(1);
          expect(ui.frame).toContain(";7");
          expect(ui.frame).not.toContain(esc + "[5m");
          expect(/;3[1236]m/.test(ui.frame)).toBe(color);
          return lines;
        };
        ui.key(...Array(15).fill("k"));
        const list = check();
        expect(ui.text).toContain("running");
        expect(ui.text).toContain("attention");
        expect(ui.text).not.toContain("id0" + long);
        const offsets = list.filter(s => s.includes("running")).filter(s => !s.includes("projects"))
          .map(s => Bun.stringWidth(s.split("running")[0]!));
        expect(new Set(offsets).size).toBe(1);
        ui.key(...Array(15).fill("j"));
        const end = check();
        expect(ui.text).toContain("가나다");
        for (const text of end.filter(s => s.includes("running") && !s.includes("projects")))
          expect(Bun.stringWidth(text.split("running")[0]!)).toBe(offsets[0]!);
        ui.key(enter);
        check();
        if (columns >= 80) expect(ui.text.replaceAll("\r\n", "")).toContain("local / id0" + long + " / run" + long);
        if (columns === 28) expect(ui.text).toMatch(/local \/ id0x+~/);
        ui.key(...Array(12).fill("j"));
        check();
        expect(ui.text).toContain("> " + (columns >= 47 ? "  " : "") + "peer11");
        ui.key(esc);
        await Bun.sleep(70);
      }
    }
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
    await ui.close();
  }
});

test("Fleet footers show only complete hints at every width", async () => {
  const ui = terminal(model(async () => ({ status: 200, data: { projects: [project] } })));
  try {
    await settle();
    ui.output.rows = 20;
    for (const detail of [false, true]) {
      if (detail) ui.key(enter);
      for (let columns = 8; columns <= 120; columns++) {
        ui.output.columns = columns;
        ui.output.emit("resize");
        const footer = ui.text.split("\r\n").at(-1)!;
        expect(footer).not.toEndWith("~");
        expect(footer).toBe(footer.trimEnd());
        if (!detail && columns === 50) expect(footer).toEndWith("? help");
      }
    }
  } finally { await ui.close(); }
});

test("Fleet detail groups identity with the footer at 80x24", async () => {
  const ui = terminal(model(async () => ({ status: 200, data: { projects: [project] } })));
  try {
    await settle();
    Object.assign(ui.output, { columns: 80, rows: 24 });
    ui.key(enter);
    const lines = ui.text.split("\r\n");
    expect(lines.at(-4)).toContain("beta");
    expect(lines.at(-3)).toBe("");
    expect(lines.at(-2)).toBe("local / p1 / one");
    expect(lines.at(-1)).toStartWith("Esc back");
  } finally { await ui.close(); }
});

test("wide Fleet rows retain queued deliveries on stopped and stale projects", async () => {
  const projects = [
    { ...project, state: "stopped" },
    { id: "empty", state: "stopped", peers: {} },
    { id: "live", state: "running", instanceId: "two", peers: {} },
  ];
  let offline = false;
  const ui = terminal(model(async () => offline ? { status: 503, data: {} } : { status: 200, data: { projects } }));
  try {
    await settle();
    const current = ui.text;
    offline = true;
    ui.key("r");
    await settle();
    expect(current).toMatch(/weekly +stopped +- +3\b/);
    expect(current).toMatch(/empty +stopped +- +-/);
    expect(current).toMatch(/live +running +0\/0 +0\b/);
    expect(ui.text).toMatch(/weekly +stale +- +3\b/);
  } finally { await ui.close(); }
});

test("duplicate project names keep their names and six-character ID endings", async () => {
  const projects = ["123abc", "456def"].map(end => ({
    ...project, id: "p_" + "0".repeat(18) + end, root: "/work/riverside", tasks: {}, peers: {},
  }));
  const ui = terminal(model(async () => ({ status: 200, data: { projects } })));
  try {
    await settle();
    for (const columns of [80, 50]) {
      ui.output.columns = columns;
      ui.output.emit("resize");
      expect(ui.text).toMatch(/riverside +123abc +running/);
      expect(ui.text).toMatch(/riverside +456def +running/);
    }
  } finally { await ui.close(); }
});

test("empty NO_COLOR leaves terminal colors enabled", async () => {
  const original = process.env.NO_COLOR;
  const ui = terminal(model(async () => ({ status: 200, data: { projects: [project] } })));
  try {
    process.env.NO_COLOR = "";
    await settle();
    expect(ui.frame).toContain(";32m");
  } finally {
    if (original === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = original;
    await ui.close();
  }
});

test("selected doing text with a warning emoji cannot overflow padding at 80x24", async () => {
  const peers = { alpha: { state: "busy", doing: "⚠️" + "x".repeat(100) } };
  const ui = terminal(model(async () => ({ status: 200, data: { projects: [{ ...project, peers }] } })));
  try {
    await settle();
    Object.assign(ui.output, { columns: 80, rows: 24 });
    expect(() => ui.key(enter)).not.toThrow();
    expect(ui.text).toContain("⚠️");
    expect(ui.text.split("\r\n").every(s => Bun.stringWidth(s) < 80)).toBe(true);
  } finally { await ui.close(); }
});

test("Fleet clips whole emoji in selected and unselected projects and peers", async () => {
  for (const emoji of ["⚠️", "🇰🇷", "1️⃣", "👍🏽"]) {
    const long = emoji + "x".repeat(100);
    const peers = Object.fromEntries(["a", "b"].map(id => [id + long, { state: "busy", doing: long }]));
    const projects = ["a", "b"].map(id => ({ ...project, id, root: "/" + id + long, peers }));
    for (const columns of [80, 50, 28]) {
      const ui = terminal(model(async () => ({ status: 200, data: { projects } })));
      try {
        await settle();
        Object.assign(ui.output, { columns, rows: 24 });
        ui.output.emit("resize");
        const check = (detail: boolean) => {
          const lines = ui.text.split("\r\n");
          expect(lines.every(s => Bun.stringWidth(s) < columns)).toBe(true);
          const rows = lines.filter(s => s.includes(detail ? "busy" : "running") && s.includes(emoji));
          expect(rows).toHaveLength(2);
          expect(rows.filter(s => s.startsWith("> "))).toHaveLength(1);
          // Compact detail omits the doing column.
          for (const row of rows) expect(row.split(emoji).length - 1).toBe(detail && columns >= 50 ? 2 : 1);
        };
        check(false);
        ui.key("j");
        check(false);
        ui.key(enter);
        check(true);
        ui.key("j");
        check(true);
      } finally { await ui.close(); }
    }
  }
});
