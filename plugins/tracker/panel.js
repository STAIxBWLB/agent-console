const STATUSES = ["Todo", "In Progress", "Done"];
const REPO = /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i;
const PAGE_SIZE = { Board: 8, Table: 20 };

// The kit deliberately has no external links. Reconstruct the allowed destination
// from the same identity the operator will see, never an arbitrary URL.
function reference(item) {
  const label = `${item.repo} #${item.number}`;
  if (!REPO.test(item.repo) || !["issue", "pr"].includes(item.kind) || !Number.isSafeInteger(item.number) || item.number < 1) return label;
  const href = `https://github.com/${item.repo}/${item.kind === "pr" ? "pull" : "issues"}/${item.number}`;
  if (href !== item.url) return label;
  const link = document.createElement("a");
  link.textContent = label;
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = "dt-ref";
  link.dataset.focus = href;
  link.setAttribute("aria-label", `${item.kind === "pr" ? "Pull request" : "Issue"} ${label} on GitHub`);
  return link;
}

function matches(item, terms) {
  const fields = [item.repo, `#${item.number}`, item.title, item.kind, item.state, item.url,
    ...item.labels, ...item.assignees.map((user) => `@${user}`)].join(" ").toLowerCase();
  return terms.every((word) => fields.includes(word));
}

export default function trackerPanel(host) {
  const { h, button, empty, notice } = host.ui;
  const panel = h("section", { class: "dev-tracker", "aria-label": "Dev Tracker" });
  const results = h("div", { class: "dt-results" });
  const count = h("p", { class: "dt-count", role: "status", tabindex: "-1" });
  const label = (text, control) => h("label", {}, h("span", { text }), control);
  const option = (text, value = text) => h("option", { text, value });
  const pages = new Map();
  let items = [], view = "Board", busy = false, unavailable = "";

  // Keep form controls mounted while the shell polls, including unsaved input.
  const search = h("input", { type: "search", placeholder: "Title or #42", "aria-description": "Search titles, references, labels and assignees", oninput: filter });
  const repository = h("select", { "aria-label": "Repository", onchange: filter }, option("All repositories", ""));
  const status = h("select", { "aria-label": "Status", onchange: filter }, option("All statuses", ""), ...STATUSES.map((s) => option(s)));
  const clear = button("Clear", () => {
    search.value = repository.value = status.value = "";
    filter();
    search.focus();
  });
  const views = h("div", { class: "dt-views", role: "group", "aria-label": "Layout" },
    ...Object.keys(PAGE_SIZE).map((name) => button(name, () => { view = name; render(); })));
  const url = h("input", { type: "url", name: "url", required: true, placeholder: "https://github.com/owner/repo/issues/42" });
  const title = h("input", { type: "text", name: "title", maxlength: "1024", required: true });
  const add = button("Add item", () => toggleForm(form.hidden), { tone: "primary" });
  const form = h("form", { class: "dt-form", onsubmit: async (event) => {
    event.preventDefault();
    if (await act({ action: "add", url: url.value.trim(), title: title.value.trim() })) {
      form.reset();
      toggleForm(false);
    }
  } }, label("GitHub issue or pull request URL", url), label("Title", title),
  h("button", { type: "submit", class: "btn primary", text: "Add to Todo" }), button("Cancel", () => toggleForm(false)));
  function toggleForm(open) {
    form.hidden = !open;
    add.setAttribute("aria-expanded", String(open));
    (open ? url : add).focus();
  }
  form.hidden = true;
  add.setAttribute("aria-expanded", "false");
  panel.append(h("header", { class: "dt-head" }, h("div", {}, h("h1", { text: "Dev Tracker" }), count), views, add),
    form, h("div", { class: "dt-filters" }, label("Search", search), label("Repository", repository), label("Status", status), clear), results);
  host.mount.append(panel);

  async function act(input) {
    if (busy) return false;
    busy = true;
    try { return (await host.action(input))?.ok === true; }
    catch { host.toast("The tracker did not respond. Check the board before retrying."); return false; }
    finally { busy = false; }
  }

  function move(item) {
    const summary = h("summary", { text: "Move", "data-focus": `move:${item.url}`,
      "aria-label": `Move ${item.repo} #${item.number} from ${item.status}` });
    const choices = STATUSES.filter((s) => s !== item.status).map((target) => button(target, async () => {
      if (await act({ action: "move", url: item.url, status: target })) {
        details.open = false;
        summary.focus();
      }
    }));
    const details = h("details", { class: "dt-move" }, summary, h("div", {}, ...choices));
    return details;
  }

  function identity(item) {
    return h("div", { class: "dt-identity" }, reference(item), h("strong", { text: item.title }),
      item.labels.length ? h("span", { class: "dt-labels", text: item.labels.join(" · ") }) : null);
  }

  function source(item) {
    const state = { OPEN: "Open", CLOSED: "Closed", MERGED: "Merged" }[item.state] ?? "Unknown";
    return [item.kind === "pr" ? "PR" : "Issue", state, item.updatedAt?.slice(0, 10)].filter(Boolean).join(" · ");
  }

  const owners = (item) => item.assignees.map((user) => `@${user}`).join(", ");

  function card(item) {
    return h("article", { class: "dt-card" }, identity(item),
      item.assignees.length ? h("span", { class: "dt-owner", text: owners(item) }) : null,
      h("footer", {}, h("span", { text: source(item) }), move(item)));
  }

  // UI tables are text-only. Native cells preserve links and local move controls.
  function table(rows) {
    const node = document.createElement("table");
    node.setAttribute("aria-label", "Tracked issues and pull requests");
    const head = node.createTHead().insertRow();
    for (const title of ["Item", "Assignees", "GitHub", "Status"]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = title;
      head.append(cell);
    }
    const body = node.createTBody();
    for (const item of rows) {
      const row = body.insertRow();
      row.insertCell().append(identity(item));
      row.insertCell().textContent = owners(item) || "Unassigned";
      row.insertCell().textContent = source(item);
      row.insertCell().append(item.status, move(item));
    }
    return node;
  }

  function batch(name, rows) {
    const size = PAGE_SIZE[view];
    const page = Math.min(pages.get(name) ?? 0, Math.max(0, Math.ceil(rows.length / size) - 1));
    const heading = h("header", { class: "dt-heading" },
      h("h2", {}, name, h("span", { text: rows.length.toLocaleString("en-US") })));
    if (rows.length > size) {
      const select = h("select", { "aria-label": `${name} page`, "data-focus": name,
        onchange: () => { pages.set(name, select.selectedIndex); render(); } });
      for (let start = 0; start < rows.length; start += size) select.append(option(`${start + 1} - ${Math.min(start + size, rows.length)}`));
      select.selectedIndex = page;
      heading.append(select);
    }
    const visible = rows.slice(page * size, (page + 1) * size);
    const section = h("section", { class: "dt-batch", "aria-label": name }, heading);
    if (!visible.length) section.append(h("p", { text: "No items" }));
    else if (view === "Table") section.append(table(visible));
    else section.append(...visible.map(card));
    return section;
  }

  function filter() {
    pages.clear();
    render();
  }

  function render() {
    const active = document.activeElement;
    const focusKey = results.contains(active) ? active.closest("[data-focus], details") : null;
    const key = focusKey?.dataset.focus ?? focusKey?.querySelector("summary")?.dataset.focus;
    for (const control of views.children) control.setAttribute("aria-pressed", String(control.textContent === view));
    if (unavailable) {
      count.textContent = "Board unavailable";
      results.replaceChildren(notice(unavailable, "err"));
      return;
    }
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = items.filter((item) => (!repository.value || item.repo === repository.value) &&
      (!status.value || item.status === status.value) && (!terms.length || matches(item, terms)));
    const repos = new Set(filtered.map((item) => item.repo)).size;
    count.textContent = `${filtered.length.toLocaleString("en-US")} of ${items.length.toLocaleString("en-US")} items · ${repos} ${repos === 1 ? "repository" : "repositories"}`;
    results.className = view === "Board" && !status.value ? "dt-results dt-board" : "dt-results";
    if (!items.length) results.replaceChildren(empty("No tracked items", "Add a GitHub issue or pull request, or import a project with acon tracker import."));
    else if (!filtered.length) results.replaceChildren(empty("No matches", "Clear the filters to see all tracked items."));
    else if (view === "Table") results.replaceChildren(batch("Table", filtered));
    else results.replaceChildren(...(status.value ? [status.value] : STATUSES).map((s) => batch(s, filtered.filter((item) => item.status === s))));
    if (key) ([...results.querySelectorAll("[data-focus]")].find((node) => node.dataset.focus === key) ?? count).focus();
  }

  host.onSnapshot((data) => {
    unavailable = Array.isArray(data.items) ? "" : data.error || "Tracker data unavailable. Check the local tracker store.";
    items = data.items ?? [];
    if (unavailable) { render(); return; }
    const selected = repository.value;
    const repos = [...new Set(items.map((item) => item.repo))].sort();
    repository.replaceChildren(option("All repositories", ""), ...repos.map((repo) => option(repo)));
    if (repos.includes(selected)) repository.value = selected;
    render();
  });
  return { show() {}, hide() {}, destroy() { panel.remove(); } };
}
