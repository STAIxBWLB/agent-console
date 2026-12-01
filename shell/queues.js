// All keys are scoped to the queue view. The owning tool remains the source of item and progress data.
export function createQueuesView(root, host) {
  const { h } = host;
  const drafts = new Map();
  const skipped = new Set();
  const skips = (id) => skipped.has(key(id));
  let tools = [], catalog = [], selected = null, items = [], cursor, position = 0;
  let loading = false, sending = false, visible = false, generation = 0, message = "", undo = null;
  let catalogSignature = "";
  const key = (id) => JSON.stringify([selected?.tool, selected?.id, id]);
  const current = () => items[position];
  const hd = () => root.querySelector(".queue-item-title");
  const focusItem = () => (hd() ?? root.querySelector(".queue-selector summary"))?.focus();
  const actionButton = (text, click, disabled = false) => h("button", { class: "btn", type: "button", disabled, onclick: click, text });

  function redraw(focus = false) {
    const queue = catalog.find((q) => q.tool === selected?.tool && q.id === selected.id);
    const item = current();
    const readOnly = selected && host.readOnly(selected.tool);
    const queueLabel = (q) => `${q.owner} · ${q.title}`;
    const picker = catalog.length ? h("details", { class: "queue-selector" },
      h("summary", { text: queue ? queueLabel(queue) : "Choose a queue" }),
      h("ul", {}, catalog.map((q) => h("li", {}, h("button", { class: "btn", type: "button",
        disabled: loading || sending, "aria-current": q === queue ? "true" : undefined,
        onclick: () => void select(q), text: queueLabel(q) }))))) : null;
    root.replaceChildren(...[
      h("h1", { class: "lead", id: "queues-lead", text: "Queues" }),
      h("div", { class: "queue-picker" }, picker,
        actionButton("Refresh", () => void loadCatalog(true), loading || sending)),
      queue ? h("div", { class: "queue-progress" },
        h("span", { id: "queue-progress-label", text: queue.total === undefined ? `${queue.remaining} remaining` : `${queue.total - queue.remaining} / ${queue.total} completed` }),
        queue.total > 0 ? h("progress", { "aria-labelledby": "queue-progress-label", max: queue.total, value: queue.total - queue.remaining }) : null) : null,
      item ? h("p", { class: "sub", text: "Keys in this view: 1–8 choose, Enter submits, J/K moves, S skips, U undoes." }) : null,
      queue?.hint ? h("p", { class: "sub", text: queue.hint }) : null,
      h("p", { class: "queue-status", role: "status", text: message || (loading ? "Loading queues…" : item ? "" : queue ? "No items on this page." : "No queues available.") }),
      item ? renderItem(item, readOnly) : null,
      queue ? h("div", { class: "queue-navigation" },
        actionButton("Previous", () => void move(-1), loading || sending || position === 0),
        actionButton("Next", () => void move(1), loading || sending || (!cursor && position >= items.length - 1)),
        actionButton("Skip for this session", () => void skip(), loading || sending || !item)) : null].filter(Boolean));
    if (focus) focusItem();
  }

  function renderItem(item, readOnly) {
    const draftKey = key(item.id);
    if (!drafts.has(draftKey)) drafts.set(draftKey, { step: "edit", error: "", q: Object.create(null) });
    const draft = drafts.get(draftKey);
    const form = host.answerForm({ tool: selected.tool, key: draftKey }, { form: item.form, label: "Save label" }, draft,
      (answers) => void submit(item, draft, answers), () => {}, { queue: true });
    const evidence = host.detail({ kind: "Queue item", title: item.title, summary: item.summary, sections: item.sections, provenance: item.provenance });
    return h("div", { class: "queue-work" },
      h("div", { class: "queue-evidence" },
        h("h2", { class: "queue-item-title", tabindex: "-1", text: item.title }),
        item.reviewDoc ? host.review(selected.tool, item.reviewDoc) : evidence),
      h("div", { class: "queue-form" }, readOnly ? h("p", { class: "notice", text: "Read-only node. Labels cannot be submitted here." }) : null, form));
  }

  async function loadCatalog(fresh = false) {
    const run = ++generation;
    loading = true;
    message = "";
    redraw();
    const replies = await Promise.all(tools.map(async (tool) => ({ tool, data: await host.snapshot(tool.tool, {}, fresh) })));
    if (run !== generation) return;
    catalog = replies.flatMap(({ tool, data }) => Array.isArray(data?.queues)
      ? data.queues.map((q) => ({ ...q, tool: tool.tool, owner: tool.node ? `${tool.node} · ${tool.title}` : tool.title })) : []);
    const failures = replies.filter(({ data }) => !Array.isArray(data?.queues)).length;
    await select(catalog.find((q) => q.tool === selected?.tool && q.id === selected.id) ?? catalog[0], false);
    if (failures && visible && !message) { message = "Some queues could not load. Refresh to retry."; redraw(); }
  }

  async function select(queue, focus = true) {
    selected = queue ?? null;
    items = [];
    cursor = undefined;
    position = 0;
    message = "";
    if (!selected) { loading = false; redraw(); return; }
    await loadPage(undefined, focus);
  }

  async function loadPage(after, focus, preferred, fresh = false) {
    const run = ++generation;
    const queue = selected;
    loading = true;
    if (!items.length) redraw();
    const data = await host.snapshot(queue.tool, { queueId: queue.id, ...(after ? { cursor: after } : {}) }, fresh);
    if (run !== generation) return;
    loading = false;
    const active = data?.active;
    if (!Array.isArray(data?.queues) || (active && (active.queueId !== queue.id || !Array.isArray(active.items)))) {
      message = "The queue page could not load. Refresh to retry.";
      redraw(focus);
      return;
    }
    const summary = data.queues.find((q) => q.id === queue.id);
    if (summary) Object.assign(queue, summary);
    const previous = after ? items : [];
    const ids = new Set(previous.map((item) => item.id));
    const freshItems = (active?.items ?? []).filter((item) => !skips(item.id) && !ids.has(item.id));
    items = [...previous, ...freshItems];
    cursor = active?.nextCursor === after ? undefined : active?.nextCursor;
    const preferredIndex = items.findIndex((item) => item.id === preferred);
    position = preferredIndex >= 0 ? preferredIndex : after ? Math.min(previous.length, Math.max(0, items.length - 1)) : 0;
    redraw(focus);
  }

  async function move(delta) {
    if (loading || sending) return;
    const next = position + delta;
    if (next >= 0 && next < items.length) { position = next; message = ""; redraw(true); }
    else if (delta > 0 && cursor) { message = ""; await loadPage(cursor, true); }
  }

  async function skip() {
    if (!current() || loading || sending) return;
    skipped.add(key(current().id));
    items.splice(position, 1);
    if (position >= items.length && cursor) { await loadPage(cursor, true); return; }
    position = Math.min(position, Math.max(0, items.length - 1));
    redraw(true);
  }

  function bindUndo(run, queue, item) {
    const deadline = Date.now() + 10_000;
    const invoke = async () => {
      if (undo?.invoke !== invoke || Date.now() >= deadline || sending || host.readOnly(queue.tool)) return;
      undo = null;
      sending = true;
      let result;
      try { result = await run(); }
      finally { sending = false; }
      if (result?.ok && visible && selected?.tool === queue.tool && selected.id === queue.id) {
        message = "Label undone.";
        await loadPage(undefined, true, item.id, true);
      }
    };
    undo = { invoke };
    return invoke;
  }

  async function submit(item, draft, answers) {
    if (!visible || current() !== item || loading || sending || host.readOnly(selected.tool)) return;
    const queue = selected;
    const preferred = items[position + 1]?.id;
    const sendGeneration = generation;
    const button = root.querySelector(".answer-submit");
    sending = true;
    button.disabled = true;
    let result;
    try {
      result = await host.runAction(queue.tool, { action: item.submitAction, queueId: queue.id, id: item.id, answers },
        { label: "Label", inbox: false, onUndo: (run) => bindUndo(run, queue, item) });
    } finally { sending = false; button.disabled = host.readOnly(queue.tool); }
    if (sendGeneration !== generation) {
      if (visible) redraw();
      return;
    }
    if (!result?.ok) {
      draft.error = result?.cancelled ? "" : result?.error || "The label was not saved. Review the answers and try again.";
      root.querySelector(".answer-error").textContent = draft.error;
      button.focus();
      return;
    }
    drafts.delete(key(item.id));
    items = items.filter((entry) => entry.id !== item.id);
    position = Math.min(position, Math.max(0, items.length - 1));
    message = "Label saved.";
    await loadPage(undefined, true, preferred, true);
  }

  root.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest(".queue-selector, select, textarea, input[type=text], [contenteditable]") || document.querySelector("dialog[open]")) return;
    if (event.key === "j" || event.key === "k") { event.preventDefault(); void move(event.key === "j" ? 1 : -1); }
    if (event.key === "s") { event.preventDefault(); void skip(); }
    if (event.key === "u" && undo && !loading) { event.preventDefault(); void undo.invoke(); }
    if (loading || sending || !current() || host.readOnly(selected.tool)) return;
    const form = root.querySelector(".answer-form");
    if (/^[1-8]$/.test(event.key)) {
      const question = event.target.closest(".answer-q") ?? form?.querySelector(".answer-q");
      const choice = question?.querySelectorAll("input[type=radio], input[type=checkbox]")[Number(event.key) - 1];
      if (choice) { event.preventDefault(); choice.focus(); choice.click(); }
    }
    if (event.key === "Enter" && !event.target.closest("button, summary, a, .ui-review")) {
      event.preventDefault(); form?.requestSubmit();
    }
  });

  return {
    show(nextTools) {
      const signature = JSON.stringify(nextTools.map((tool) => [tool.tool, tool.title, host.readOnly(tool.tool)]));
      if (visible && signature === catalogSignature) return;
      visible = true;
      tools = nextTools;
      catalogSignature = signature;
      void loadCatalog();
    },
    hide() { visible = false; generation++; },
  };
}
