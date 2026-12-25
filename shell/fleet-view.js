// Browser adapter for the same registry, targeting and previews as the terminal.
import { actionsFor, filterRows, filters, stateLabel, textLimit } from "./fleet.js";

const labels = { send: "Message", pause: "Pause", resume: "Resume", propose: "Propose task" };
const filterLabels = { all: "All", attention: "Needs attention", running: "Running", busy: "Busy", stopped: "Stopped", unavailable: "Unavailable" };
const source = (row) => row.node || row.tool;
const target = (row, peer) => [source(row), row.name, row.id, row.instanceId, peer].filter(Boolean).join(" / ");

export function createFleetView(root, { h, icon, readOnly, fleet }) {
  let active = false, refreshing = false, submitting = false, next = 0, generation = 0;
  let rows = [], selected = null, filter = "all", signature = "", dialog;
  const button = (text, onclick, extra) => h("button", { type: "button", class: "btn", text, onclick, ...extra });
  const meta = (text) => h("span", { class: "fleet-meta", text });
  const status = (value) => {
    const color = { running: "ok", busy: "accent", paused: "warn", unavailable: "err", missing: "err" };
    return h("span", { class: "chip " + (Object.hasOwn(color, value) ? color[value] : ""), text: value });
  };
  const summary = h("dl", { class: "fleet-summary", "aria-label": "All registered projects" });
  const freshness = meta("");
  const refresh = button("Refresh", () => tick(true));
  const errors = h("ul", { class: "warnings", hidden: true, role: "status" });
  const result = h("p", { class: "fleet-result", role: "status", hidden: true });
  const search = h("input", { type: "search", id: "fleet-search", "aria-label": "Search projects and peers",
    placeholder: "Search", autocomplete: "off", spellcheck: "false", oninput: () => render(true) });
  const count = meta("");
  count.setAttribute("role", "status");
  const chips = filters.map((id) => button(filterLabels[id], () => { filter = id; render(true); },
    { class: "btn fleet-filter", "aria-pressed": String(id === filter) }));
  const list = h("ul", { class: "fleet-list", "aria-label": "Projects" });
  const detail = h("section", { class: "fleet-detail", "aria-label": "Project detail", tabindex: "-1" });
  const browse = h("div", { class: "fleet-browse" },
    h("div", { class: "fleet-toolbar" },
      h("label", { class: "fleet-search" }, icon("search"), search),
      h("div", { class: "fleet-filters", role: "group", "aria-label": "Project filters" }, chips)),
    h("div", { class: "fleet-between fleet-help" }, count, h("span", { class: "fleet-meta" },
      h("kbd", { text: "↑ ↓" }), " Select ", h("kbd", { text: "Enter" }), " Open ", h("kbd", { text: "Esc" }), " Back")));
  root.replaceChildren(
    h("div", { class: "fleet-between" }, h("h1", { class: "lead", id: "fleet-lead", text: "Fleet" }),
      h("div", { class: "fleet-actions" }, freshness, refresh)),
    summary, errors, result, browse, h("div", { class: "fleet-layout" }, list, detail));

  // One modal at a time. Escape and navigation always discard the pending answer.
  function ask(id, title, body, input, label, valid) {
    return new Promise((resolve) => {
      const modal = h("dialog", { class: "fleet-dialog", id, "aria-labelledby": id + "-title" });
      const cancel = button("Cancel", () => modal.close());
      const accept = button(label, () => { if (valid()) modal.close("yes"); }, { class: "btn primary" });
      const update = () => { accept.disabled = !valid(); };
      input?.addEventListener("input", update);
      update();
      modal.append(h("div", { class: "dialog-body" }, h("h2", { id: id + "-title", text: title }), ...body),
        h("div", { class: "dialog-foot" }, cancel, accept));
      modal.addEventListener("close", () => {
        modal.remove();
        dialog = null;
        resolve(modal.returnValue === "yes");
      }, { once: true });
      dialog = modal;
      root.append(modal);
      modal.showModal();
      (id === "fleet-compose" ? input : cancel).focus();
    });
  }

  async function operate(row, verb, peer = "") {
    if (submitting || !active || readOnly(row.tool)) return;
    const epoch = generation;
    const current = () => active && generation === epoch && !readOnly(row.tool);
    const describe = target(row, peer);
    const report = (text, ok) => {
      result.hidden = false;
      result.className = "fleet-result " + (ok ? "ok" : "warn");
      result.textContent = labels[verb] + " · " + describe + " · " + text;
    };
    submitting = true;
    try {
      let text = "";
      if (verb === "send" || verb === "propose") {
        const input = h("textarea", { rows: 5, "aria-label": verb === "send" ? "Message" : "Task proposal",
          placeholder: verb === "send" ? "Write a direct message" : "Enter a task title", required: true });
        const limit = textLimit(verb);
        const hint = h("span", { id: "fleet-limit", role: "status" });
        input.setAttribute("aria-describedby", "fleet-limit");
        if (!await ask("fleet-compose", labels[verb], [meta(describe), input, hint], input, "Preview", () => {
          const length = input.value.trim().length;
          hint.textContent = (length > limit ? "Too long. " : "") + length + " / " + limit + " characters";
          return length > 0 && length <= limit;
        })) return;
        text = input.value;
      }
      if (!current()) return;
      report("Awaiting confirmation...", true);
      const answer = await fleet.execute(row, verb, peer, text, async (preview) => {
        if (!current()) return false;
        const typed = preview.confirmText;
        const input = typed ? h("input", { type: "text", autocomplete: "off", spellcheck: "false" }) : null;
        const parts = [h("strong", { text: preview.target }), h("pre", { text: preview.text })];
        if (input) parts.push(h("label", { class: "typed" }, "Type ", h("code", { text: typed }), " to confirm", input));
        const yes = await ask("fleet-confirm", Object.hasOwn(labels, preview.title) ? labels[preview.title] : preview.title, parts, input, "Confirm", () => !input || input.value === typed);
        if (!yes || !current()) return false;
        report("Waiting for the project...", true);
        return true;
      }, () => current() && selected === row.key);
      report(answer.message, answer.ok);
    } catch {
      report("Outcome unknown. Check the project before trying again.", false);
    } finally {
      submitting = false;
      next = 0;
    }
  }

  function renderDetail(row) {
    const back = button("Back to projects", goBack, { class: "btn fleet-back" });
    if (!row) {
      detail.replaceChildren(back, meta(rows.length ? "Select a project to view its agents." : "No project selected."));
      return;
    }
    const locked = readOnly(row.tool) || row.stale;
    const actions = (peer = "") => locked ? [] : actionsFor(row, peer)
      .filter((verb) => peer ? verb !== "propose" : verb === "propose")
      .map((verb) => button(labels[verb], () => operate(row, verb, peer), {
        class: "btn", "data-verb": verb, "data-peer": peer,
      }));
    const tasks = Object.entries(row.tasks);
    const reasons = row.reasons.filter(reason => reason !== row.state);
    const peers = row.peers.map(peer => {
      const counts = [peer.queued && peer.queued + " queued", peer.needsReview && peer.needsReview + " awaiting review"].filter(Boolean);
      return h("li", { class: "fleet-peer" },
        h("div", { class: "fleet-person" },
          h("div", { class: "fleet-actions" }, h("strong", { text: peer.id }), status(peer.state)),
          peer.doing ? h("p", { text: peer.doing }) : null,
          counts.length ? meta(counts.join(" · ")) : null),
        h("div", { class: "fleet-actions", role: "group", "aria-label": peer.id + " actions" }, actions(peer.id)));
    });
    detail.replaceChildren(back,
      h("div", { class: "fleet-between" }, h("h2", { text: row.name }), status(row.state)),
      h("dl", { class: "fleet-identity" },
        h("dt", { text: "Source" }), h("dd", { text: source(row) }),
        h("dt", { text: "Project" }), h("dd", { text: row.id }),
        h("dt", { text: "Instance" }), h("dd", { text: row.instanceId || "None" })),
      ...(reasons.length ? [h("p", { class: "fleet-notice", text: reasons.join(" · ") })] : []),
      h("div", { class: "fleet-between" }, h("h3", { text: "Tasks" }), ...actions()),
      tasks.length ? h("div", { class: "fleet-actions" }, tasks.map(([kind, n]) => h("span", { class: "chip", text: stateLabel(kind) + " " + n }))) : meta("No task counts reported."),
      h("h3", { text: "Peers · " + peers.length }),
      ...(row.stale || readOnly(row.tool) || !row.actions.length
        ? [meta(row.stale ? "Last known data. Actions are unavailable." : readOnly(row.tool) ? "Read-only source." : "No controls available for this project.")] : []),
      peers.length ? h("ul", { class: "fleet-peers" }, peers) : meta("No peers reported."));
  }

  function select(row, open) {
    selected = row.key;
    root.classList.toggle("fleet-open", open);
    for (const [i, li] of [...list.children].entries()) {
      const el = li.firstElementChild;
      const chosen = rows[i].key === selected;
      el.setAttribute("aria-current", String(chosen));
      el.tabIndex = chosen ? 0 : -1;
    }
    renderDetail(row);
    if (open) { detail.focus(); detail.scrollIntoView({ block: "nearest" }); }
    else goBack();
  }
  function goBack() {
    root.classList.remove("fleet-open");
    (list.querySelector('[tabindex="0"]') || search).focus();
  }
  function render(reset) {
    const { rows: projects, totals } = fleet.current;
    const focus = document.activeElement;
    const onList = list.contains(focus);
    const inside = detail.contains(focus);
    rows = filterRows(projects, search.value, filter);
    const selection = rows.find((row) => row.key === selected);
    if (reset) root.classList.remove("fleet-open");
    if (!selection && (reset || selected === null)) selected = rows[0]?.key ?? null;
    const current = rows.find((row) => row.key === selected);
    if (!current) root.classList.remove("fleet-open");
    chips.forEach((chip, i) => chip.setAttribute("aria-pressed", String(filter === filters[i])));
    summary.replaceChildren(...Object.entries({ "Needs attention": totals.attention, Projects: totals.projects, Running: totals.running, Peers: totals.peers, Busy: totals.busy, Queued: totals.queued })
      .map(([label, n]) => h("div", { class: label === "Needs attention" && n ? "fleet-warning" : "" }, h("dt", { text: label }), h("dd", { text: n }))));
    count.textContent = rows.length + " of " + projects.length + " projects";
    const empty = projects.length ? "No matches. Try another filter." : fleet.current.errors.length ? "Could not load projects." : "No registered projects.";
    const multiple = new Set(projects.map(source)).size > 1;
    const names = new Map();
    for (const project of projects) names.set(project.name, (names.get(project.name) || 0) + 1);
    list.replaceChildren(...rows.map((row, i) => {
      const reasons = row.reasons.filter(reason => reason !== row.state);
      const queued = row.peers.reduce((n, peer) => n + peer.queued, 0);
      const busy = row.peers.filter((peer) => peer.state === "busy").length;
      return h("li", {}, h("button", { type: "button", class: "fleet-project", "data-state": row.state, "aria-current": String(row === current),
        tabindex: (row === current || (!current && !i)) ? 0 : -1, onclick: () => select(row, true) },
        h("span", { class: "fleet-between" }, h("strong", { text: row.name }), status(row.state)),
        meta([multiple && source(row), names.get(row.name) > 1 && row.id, row.peers.length + (row.peers.length === 1 ? " peer" : " peers"), busy ? busy + " busy" : "", queued ? queued + " queued" : ""].filter(Boolean).join(" · ")),
        reasons.length ? h("span", { class: "fleet-reason", text: reasons.join(" · ") }) : null));
    }));
    if (!rows.length) list.append(h("li", { class: "fleet-empty", text: empty }));
    renderDetail(current);
    if (onList || (inside && !current)) goBack();
    else if (inside) {
      const match = [...detail.querySelectorAll("button")].find((b) => b.dataset.verb === focus.dataset.verb && b.dataset.peer === focus.dataset.peer);
      (focus === detail || !match ? detail : match).focus({ preventScroll: true });
    }
  }

  async function tick(force = false) {
    if (!active || document.visibilityState !== "visible" || refreshing || submitting || (!force && Date.now() < next)) return;
    refreshing = true;
    const epoch = generation;
    refresh.setAttribute("aria-disabled", "true");
    freshness.textContent = "Refreshing...";
    try {
      const inventory = await fleet.refresh();
      if (!active || generation !== epoch || submitting) return;
      freshness.textContent = "Updated " + new Date(inventory.updatedAt).toLocaleTimeString() + " · Every 10s";
      errors.hidden = !inventory.errors.length;
      errors.replaceChildren(...inventory.errors.map((text) => h("li", { text })));
      const changed = JSON.stringify([inventory.rows, inventory.errors]);
      if (signature !== changed || force) { signature = changed; render(false); }
    } catch {
      if (active && generation === epoch) {
        freshness.textContent = "Update failed";
        errors.hidden = false;
        errors.replaceChildren(h("li", { text: "Could not refresh the registry. Check the source and refresh." }));
        root.classList.remove("fleet-open");
        detail.replaceChildren();
        list.replaceChildren();
        rows = [];
        signature = "";
      }
    } finally {
      refreshing = false;
      refresh.removeAttribute("aria-disabled");
      next = generation === epoch && !submitting ? Date.now() + 10000 : 0;
    }
  }

  function keydown(e) {
    if (e.key === "/") { e.preventDefault(); root.classList.remove("fleet-open"); search.focus(); return; }
    if (e.key === "Escape" && detail.contains(e.target)) { e.preventDefault(); goBack(); return; }
    if (!(list.contains(e.target) || e.target === document.getElementById("main") || e.target === document.body)) return;
    const step = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 };
    if (!Object.hasOwn(step, e.key) || !rows.length) return;
    e.preventDefault();
    const index = list.contains(e.target) ? rows.findIndex((row) => row.key === selected) : -1;
    select(rows[index < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, index + step[e.key]))], false);
  }
  search.addEventListener("keydown", (e) => {
    if (!e.isComposing && (e.key === "Enter" || e.key === "ArrowDown") && rows.length) {
      e.preventDefault();
      select(rows[0], e.key === "Enter");
    }
  });
  return {
    show() { active = true; tick(true); },
    hide() { active = false; generation++; next = 0; if (dialog?.open) dialog.close(); },
    tick, keydown,
  };
}
