// One inventory and one command path for the browser and the terminal.
// Hub's board listing already includes task counts and peers for every project.
export const filters = ["all", "attention", "running", "busy", "stopped", "unavailable"];
const verbs = ["send", "pause", "resume", "propose"];
const object = (v) => v && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0 ? v : 0;
const clean = (s) => typeof s === "string" ? s.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim() : "";
const id = (s) => clean(s) === s && s ? s : "";
const unavailable = (row) => row.stale || !["running", "stopped"].includes(row.state);
const busy = (row) => row.peers.some((p) => p.state === "busy");
const sourceKey = (s) => JSON.stringify([s.tool, s.ref ?? s.tool]);

function project(source, item) {
  const projectId = id(item?.id);
  if (!projectId) throw new Error("Invalid project identifier");
  const node = source.node ?? "local", instanceId = id(item.instanceId);
  const state = clean(item.state) || "unavailable";
  const name = clean(item.root).split(/[\\/]/).filter(Boolean).pop() || projectId;
  const peers = Object.entries(object(item.peers) ? item.peers : {}).map(([peer, p]) => {
    if (!id(peer) || !object(p)) throw new Error("Invalid peer listing");
    return { id: peer, state: clean(p.state) || "unknown", queued: count(p.queued),
      needsReview: count(p.needsReview), doing: clean(p.doing?.text ?? p.doing) };
  });
  const tasks = Object.fromEntries(Object.entries(object(item.tasks) ? item.tasks : {})
    .filter(([k]) => /^[a-z_]+$/.test(k)).map(([k, v]) => [k, count(v)]));
  const reasons = [];
  if (!["stopped", "running"].includes(state)) reasons.push(state);
  if (state === "running" && !instanceId) reasons.push("No live instance");
  const held = peers.reduce((n, p) => n + p.needsReview, 0);
  if (held) reasons.push(held === 1 ? "1 delivery needs review" : held + " deliveries need review");
  if (tasks.changes_requested) reasons.push(tasks.changes_requested + " changes requested");
  if (tasks.in_review) reasons.push(tasks.in_review === 1 ? "1 task in review" : tasks.in_review + " tasks in review");
  const allowed = source.capabilities?.actions;
  const actions = state === "running" && instanceId && !source.readOnly && Array.isArray(allowed)
    ? verbs.filter((v) => allowed.includes(v)) : [];
  return { key: JSON.stringify([sourceKey(source), projectId, instanceId]), tool: source.tool, node,
    id: projectId, instanceId, name, state, peers, tasks, reasons, stale: false, actions };
}

function inventory(rows, errors, updatedAt) {
  rows.sort((a, b) => Number(!!b.reasons.length) - Number(!!a.reasons.length)
    || Number(b.state === "running") - Number(a.state === "running")
    || Number(busy(b)) - Number(busy(a)) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const totals = { projects: rows.length, running: 0, peers: 0, busy: 0, attention: 0, queued: 0 };
  for (const row of rows) {
    if (row.reasons.length) totals.attention++;
    if (row.stale || row.state !== "running") continue;
    totals.running++;
    totals.peers += row.peers.length;
    for (const p of row.peers) {
      if (p.state === "busy") totals.busy++;
      totals.queued += p.queued;
    }
  }
  return { rows, totals, errors, updatedAt };
}

export function filterRows(rows, query, filter) {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter === "attention" ? !row.reasons.length : filter === "unavailable" ? !unavailable(row)
      : filter === "busy" ? row.stale || !busy(row) : filter !== "all" && (row.stale || row.state !== filter)) return false;
    return !q || [row.name, row.node, row.id, row.state, ...row.reasons].some((s) => s.toLowerCase().includes(q))
      || row.peers.some((p) => p.id.toLowerCase().includes(q) || p.state.toLowerCase().includes(q));
  });
}

export function stateLabel(state) {
  return state.replaceAll("_", " ").replace(/^[a-z]/, first => first.toUpperCase());
}

export function actionsFor(row, peer) {
  if (row.stale || row.state !== "running" || !row.instanceId) return [];
  const p = row.peers.find((v) => v.id === peer);
  // Offline masks a manual pause, so both hold controls are meaningful.
  if (p?.state === "offline") return row.actions;
  return row.actions.filter((verb) => verb === "propose" || (p && ["busy", "idle", "paused"].includes(p.state)
    && (verb === "send" || verb === (p.state === "paused" ? "resume" : "pause"))));
}

export function textLimit(verb) {
  return verb === "propose" ? 300 : 8000;
}

function sourceError(reason) {
  const message = clean(reason).replace(/[.!?;:]+$/, "") || "Hub listing unavailable";
  // Static transport recovery steps can arrive in either the tool list or a failed snapshot.
  const advised = /[.;] (?:Its tools retry|enter this node's bearer token|start acon serve|add this shell origin|check its System log|reload the static console)\b/.test(message);
  return message + (advised || message.endsWith("Check acon plugins") ? "." : ". Check acon plugins.");
}

export function createFleet(tools, post, scanError) {
  let current = inventory([], [], 0), reading, executing = false;
  const sources = () => tools().filter((s) => (s.rawTool ?? s.tool) === "ahub");
  async function readSource(source) {
    if (source.status !== "ready") throw new Error("Hub is " + source.status + (clean(source.reason) ? ": " + clean(source.reason) : ""));
    const { status, data } = await post("/p/" + source.tool + "/snapshot", { panel: "board" }, { "X-Acon-Fresh": "1" });
    if (status !== 200 || data?.ok === false || !Array.isArray(data?.projects))
      throw new Error(clean(data?.error) || "Hub listing unavailable");
    const rows = data.projects.map((item) => project(source, item));
    if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error("Duplicate project identifier");
    return rows;
  }

  async function read() {
    const pending = sources();
    const rows = [], errors = [];
    if (!pending.length) errors.push(scanError ? sourceError(scanError) : "No Hub source. Check acon plugins and register the Hub plugin.");
    // Bound fan-out even in a static shell with many nodes.
    async function worker() {
      while (pending.length) {
        const source = pending.shift();
        try {
          const batch = await readSource(source);
          const live = sources().find((s) => sourceKey(s) === sourceKey(source));
          if (live?.status !== "ready" || live.readOnly !== source.readOnly) throw new Error("Hub source changed");
          rows.push(...batch);
        } catch (error) {
          errors.push(clean(source.tool) + ": " + sourceError(error?.message));
          for (const row of current.rows) if (row.tool === source.tool)
            rows.push({ ...row, stale: true, actions: [], reasons: ["Stale listing"] });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    current = inventory(rows, errors.sort(), Date.now());
    return current;
  }
  function refresh() {
    reading ??= read().finally(() => { reading = undefined; });
    return reading;
  }

  async function execute(row, verb, peer, text, confirm, active = () => true) {
    const fail = (message) => ({ ok: false, message });
    if (executing) return fail("Finish the current action first.");
    const body = text.trim();
    const limit = textLimit(verb);
    if ((verb === "send" || verb === "propose") && (!body || body.length > limit))
      return fail("Enter a " + (verb === "send" ? "message" : "title") + " of 1 to " + limit + " characters.");
    const isOffline = (project) => verb !== "propose" && project.peers.some(p => p.id === peer && p.state === "offline");
    const offline = isOffline(row);
    const valid = (rows) => {
      const live = rows.find((r) => r.key === row.key);
      return live && live.name === row.name && live.id === row.id && live.instanceId === row.instanceId
        && live.tool === row.tool && live.node === row.node && isOffline(live) === offline && actionsFor(live, peer).includes(verb);
    };
    const selected = () => {
      const matches = sources().filter((s) => s.tool === row.tool);
      const source = matches[0];
      if (matches.length === 1 && source.status === "ready" && !source.readOnly
        && Array.isArray(source.capabilities?.actions) && source.capabilities.actions.includes(verb)) return source;
    };
    const changed = "Target changed or unavailable. Refresh and select it again.";
    if (!active() || !selected() || !valid(current.rows)) return fail(changed);
    executing = true;
    try {
      const input = { projectId: row.id, instanceId: row.instanceId, action: verb,
        ...(verb === "send" ? { to: [peer], body } : verb === "propose" ? { class: "implement", title: body } : { peer }) };
      const target = row.node + " / " + row.name + " (" + row.id + " / " + row.instanceId + ")" + (verb === "propose" ? "" : " / " + peer);
      const description = verb === "pause" ? "Pause new deliveries. A turn already running may continue."
        : verb === "resume" ? "Allow deliveries and release any conductor hold on this peer." : body;
      const effect = !offline ? description : (verb === "send"
        ? "Peer is offline. The Hub can queue this message for later delivery."
        : "Peer is offline. Its pause status is hidden.") + "\n" + description;
      let preview = { title: verb === "propose" ? "Propose an implementation task" : verb, target, text: effect };
      for (;;) {
        if (!await confirm(preview)) return fail("Cancelled.");
        // The user may have left a preview open through a restart. Read after confirmation.
        const source = selected();
        if (!active() || !source) return fail(changed);
        let fresh;
        try { fresh = await readSource(source); }
        catch { return fail("Could not verify the target. Refresh the listing before retrying."); }
        const live = selected();
        if (!active() || !live || sourceKey(live) !== sourceKey(source) || !valid(fresh) || !valid(current.rows))
          return fail(changed);
        const result = await post("/p/" + row.tool + "/action", input);
        const data = result.data;
        if (result.status === 200 && data?.ok === true)
          return { ok: true, message: clean(data.message) || clean(data.text) || verb + " accepted by " + target };
        if (result.status === 200 && data?.needsConfirm === true && !data.indeterminate && !data.unconfirmed && id(data.confirmToken) && Array.isArray(data.preview)) {
          if (data.confirmText !== undefined && (!id(data.confirmText) || data.confirmText.length > 256))
            return fail("Invalid confirmation challenge. Cancel and check acon plugins before trying again.");
          // Keep the requested effect, but replace every part of the previous provider challenge.
          const notice = data.changed ? "Something changed since the preview. Review it again." : "";
          preview = { target, title: clean(data.verb) || verb,
            text: [notice, effect, ...data.preview, ...(data.warnings ?? []), ...(data.changes ?? []).map((c) => [c.op, c.target, c.note].filter(Boolean).join(" "))].filter(Boolean).join("\n"),
            confirmText: data.confirmText };
          input.confirmToken = data.confirmToken;
          continue;
        }
        if (!result.status || result.status >= 500 || data?.indeterminate || data?.unconfirmed
          || /^(no answer from the hub within [0-9]+ s|hub connection closed)$/.test(data?.error)) break;
        return fail((clean(data?.error) || "Action refused") + ". Check the target and preview again.");
      }
    } catch { /* The connection may have dropped after the request was dispatched. */ }
    finally { executing = false; }
    return fail("Outcome unknown. Check the project before retrying.");
  }
  return { get current() { return current; }, refresh, execute };
}
