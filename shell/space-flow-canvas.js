import { FLOW_RESOURCES, flowActivity, flowEdges, flowRelativeTime, FLOW_HISTORY } from "./space-flow.js";

const STATES = ["working", "waiting", "blocked", "idle", "away"];
const KINDS = ["queue", "work", "review", "done"];
const CELL = { width: 140, height: 88, gap: 8, columns: 3 };
const HEADER = 58, GAP = 12;
const WIDTH = CELL.columns * (CELL.width + CELL.gap) + CELL.gap;
const STEPS = [0.25, 0.375, 0.5, 0.65, 0.8, 1, 1.2, 1.5, 2];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const relation = (kind) => kind !== "message" && kind !== "action";
const edgeKey = ({ kind, from, to }) => JSON.stringify([kind, ...(relation(kind) ? [from, to].sort() : [from, to])]);

export function flowBand(zoom, coarse = false) {
  if (zoom < 0.5 || (coarse && CELL.height * zoom < 44)) return "overview";
  if (zoom < 0.8) return "compact";
  return zoom < 1.2 ? "standard" : "detail";
}

export function flowCanvasLayout(model, events, { group = "", previous = [], available, columns, now = Date.now() } = {}) {
  const members = new Map(model.groups.filter((g) => !group || g.id === group).map((g) => [g.id, { ...g, nodes: [] }]));
  const actors = model.actors.filter((actor) => !group || (actor.group ?? "") === group);
  for (const actor of actors) {
    const id = actor.group ?? "";
    if (!members.has(id)) members.set(id, { id, title: "Ungrouped", nodes: [] });
    members.get(id).nodes.push(actor);
  }
  const ids = new Set(actors.map((actor) => actor.id));
  const actions = new Map();
  const resources = new Map();
  function action(from, to, active) {
    if (!ids.has(from)) return;
    const name = to.slice("resource:".length);
    if (!Object.hasOwn(FLOW_RESOURCES, name)) return;
    resources.set(to, { id: to, name: FLOW_RESOURCES[name], resource: true });
    const edge = { kind: "action", from, to, active };
    actions.set(edgeKey(edge), edge);
  }
  for (const event of events) if (event.kind === "action") action(event.from, event.to, false);
  for (const actor of actors) {
    const kind = flowActivity(actor);
    if (kind && !actor.stale) action(actor.id, `resource:${kind}`, true);
  }
  if (!group) members.set("~resources", { id: "~resources", title: "Resources", nodes: [...resources.values()] });
  else members.get(group)?.nodes.push(...resources.values());

  const lanes = [];
  const old = new Map(previous.map((lane) => [lane.id, lane]));
  const proposals = [...members.values()].map((lane, index) => ({
    ...lane, index, width: WIDTH,
    height: Math.max(176, HEADER + Math.ceil(lane.nodes.length / CELL.columns) * (CELL.height + CELL.gap) + CELL.gap),
  }));
  if (!columns) {
    columns = Math.min(3, Math.max(1, proposals.length));
    let best = 0;
    if (available?.width && available.height) for (let count = 1; count <= proposals.length; count++) {
      const heights = Array(count).fill(0);
      for (const lane of proposals) {
        const col = heights.indexOf(Math.min(...heights));
        heights[col] += lane.height + GAP;
      }
      const scale = Math.min(available.width / (count * (WIDTH + GAP) - GAP), available.height / (Math.max(...heights) - GAP));
      if (scale > best) { best = scale; columns = count; }
    }
  }
  const occupied = proposals.flatMap((lane) => {
    const prior = old.get(lane.id);
    return prior && lane.height <= prior.height ? [{ ...prior }] : [];
  });
  const nodes = new Map();
  for (const lane of proposals) {
    const kept = occupied.find((box) => box.id === lane.id);
    const prior = old.get(lane.id);
    const height = kept?.height ?? lane.height;
    let x = kept?.x ?? prior?.x ?? 0, y = kept?.y ?? prior?.y ?? 0;
    if (!kept) {
      const candidates = [0, ...occupied.map((box) => box.y + box.height + GAP)].sort((a, b) => a - b);
      const fits = (x, y) => occupied.every((box) => x + WIDTH + GAP <= box.x || box.x + WIDTH + GAP <= x ||
        y + height + GAP <= box.y || box.y + box.height + GAP <= y);
      if (!prior || !fits(x, y)) {
        for (const top of candidates) {
          const col = Array.from({ length: columns }, (_, index) => index).find((index) => fits(index * (WIDTH + GAP), top));
          if (col !== undefined) { x = col * (WIDTH + GAP); y = top; break; }
        }
      }
      occupied.push({ id: lane.id, x, y, width: WIDTH, height });
    }
    const states = Object.fromEntries(STATES.map((state) => [state, lane.nodes.filter((node) => node.state === state).length]));
    const counts = {};
    for (const zone of model.zones) {
      if ((zone.group ?? "") !== lane.id || !KINDS.includes(zone.kind) || !Number.isFinite(zone.count)) continue;
      counts[zone.kind] = (counts[zone.kind] ?? 0) + zone.count;
    }
    const positioned = lane.nodes.map((node, index) => {
      const box = { ...node, x: x + CELL.gap + index % CELL.columns * (CELL.width + CELL.gap),
        y: y + HEADER + Math.floor(index / CELL.columns) * (CELL.height + CELL.gap) };
      nodes.set(box.id, box);
      return box;
    });
    lanes.push({ ...lane, x, y, height, states, counts, nodes: positioned });
  }
  // A timestamped message still present in a producer snapshot can be counted
  // even if another producer's burst pushed its observation out of history.
  const retained = new Set(events.filter((event) => event.kind === "message").map((event) => event.identity));
  const extra = [];
  for (const { kind, from, to, label, at } of model.links) {
    if (kind !== "message") continue;
    const observedAt = Date.parse(at);
    const identity = JSON.stringify({ kind, from, to, label, at });
    if (!Number.isFinite(observedAt) || observedAt > now || now - observedAt >= 15 * 60000 || retained.has(identity)) continue;
    retained.add(identity);
    extra.push({ kind, from, to, observedAt });
  }
  const edges = [...flowEdges(model, [...events, ...extra], now), ...actions.values()].filter((edge) => nodes.has(edge.from) && nodes.has(edge.to))
    .map((edge) => ({ ...edge, id: edgeKey(edge) }));
  return { lanes, nodes, edges, columns, width: Math.max(1, ...lanes.map((lane) => lane.x + lane.width)),
    height: Math.max(1, ...lanes.map((lane) => lane.y + lane.height)) };
}

function svg(document, tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function edgePath(edge, nodes) {
  const a = nodes.get(edge.from), b = nodes.get(edge.to);
  const ax = a.x + CELL.width / 2, ay = a.y + CELL.height / 2;
  const bx = b.x + CELL.width / 2, by = b.y + CELL.height / 2;
  const d = Math.max(Math.abs(bx - ax) / CELL.width, Math.abs(by - ay) / CELL.height);
  if (!d) return { path: `M ${ax} ${ay} q 100 -90 0 -45`, x: ax + 40, y: ay - 56 };
  const dx = (bx - ax) / (2 * d), dy = (by - ay) / (2 * d);
  const start = [ax + dx, ay + dy], end = [bx - dx, by - dy];
  const points = [0.5, 0.4, 0.6, 0.25, 0.75].map((t) => [start[0] + t * (end[0] - start[0]), start[1] + t * (end[1] - start[1])]);
  const clear = ([x, y]) => [...nodes.values()].every((node) =>
    x < node.x - 20 || x > node.x + CELL.width + 20 || y < node.y - 12 || y > node.y + CELL.height + 12);
  const [x, y] = points.find(clear) ?? points[0];
  return { path: `M ${start.join(" ")} L ${end.join(" ")}`, x, y };
}

export function flowLaneBundles(layout) {
  const laneByNode = new Map(layout.lanes.flatMap((lane) => lane.nodes.map((node) => [node.id, lane])));
  const bundles = new Map();
  for (const edge of layout.edges) {
    const a = laneByNode.get(edge.from), b = laneByNode.get(edge.to);
    const [from, to] = a.index <= b.index ? [a, b] : [b, a];
    const kind = relation(edge.kind) ? "relation" : edge.kind;
    const id = JSON.stringify(["bundle", kind, from.id, to.id]);
    const bundle = bundles.get(id) ?? { id, kind, from, to, members: [], count: 0, active: false };
    bundle.members.push(edge);
    bundle.count += edge.count ?? 1;
    bundle.active ||= Boolean(edge.active);
    bundles.set(id, bundle);
  }
  return [...bundles.values()];
}

// Each bundle gets its own track in every gutter or run band it uses: sort the
// users by (upper lane, lower lane, kind) and spread them evenly across GAP.
export function flowBundleTracks(bundles, height) {
  const kinds = { message: 0, relation: 1, action: 2 };
  const order = (a, b) => a.from.index - b.from.index || a.to.index - b.to.index || kinds[a.kind] - kinds[b.kind];
  const groups = new Map();
  const use = (key, bundle) => { const list = groups.get(key) ?? []; list.push(bundle); groups.set(key, list); };
  const mid = (lane) => lane.y + Math.min(80, lane.height / 2);
  const band = (bundle) => mid(bundle.from) + mid(bundle.to) < height ? "above" : "below";
  for (const bundle of bundles) {
    use(`x:${bundle.from.x}`, bundle);
    if (bundle.to.x !== bundle.from.x) { use(`x:${bundle.to.x}`, bundle); use(`y:${band(bundle)}`, bundle); }
  }
  const offsets = new Map();
  for (const [key, list] of groups) list.sort(order).forEach((bundle, i) => offsets.set(`${key}|${bundle.id}`, (i + 1) * GAP / (list.length + 1)));
  return new Map(bundles.map((bundle) => {
    const { from, to, id } = bundle;
    const ax = from.x - offsets.get(`x:${from.x}|${id}`), ay = mid(from), by = mid(to);
    if (from.id === to.id) {
      const y = ay - 25;
      return [id, { path: `M ${ax} ${y} L ${ax} ${y + 50}`, reverse: `M ${ax} ${y + 50} L ${ax} ${y}`, x: ax, y: ay }];
    }
    if (from.x === to.x) return [id, { path: `M ${ax} ${ay} L ${ax} ${by}`, reverse: `M ${ax} ${by} L ${ax} ${ay}`, x: ax, y: (ay + by) / 2 }];
    // Vertical gutters run between columns. Cross columns only outside every lane.
    const bx = to.x - offsets.get(`x:${to.x}|${id}`), side = band(bundle), run = offsets.get(`y:${side}|${id}`);
    return [id, bundlePath(ax, ay, bx, by, side === "above" ? -run : height + run)];
  }));
}

function bundlePath(ax, ay, bx, by, y) {
  return {
    path: `M ${ax} ${ay} V ${y} H ${bx} V ${by}`,
    reverse: `M ${bx} ${by} V ${y} H ${ax} V ${ay}`,
    x: (ax + bx) / 2, y,
  };
}

function readPreference(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function createSpaceFlowCanvas(root, host) {
  const { h, activity } = host;
  const document = root.ownerDocument;
  const coarse = matchMedia("(pointer: coarse)");
  const wide = matchMedia("(min-width: 1024px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let model, group = "", state = "", stamp = "", activityStamp = "", layout;
  let zoom = 1, x = 0, y = 0, auto = true, visible = true, selected, detailFrom, returnCamera;
  let newest = 0, read = 0, newUntil = 0, selectedEvent;
  const freshMessages = new Set();
  let eventRows = [], pointers = new Map(), dragged = false;
  let cards = new Map(), paths = new Map(), bundles = new Map(), bundleByEdge = new Map();
  let layoutSize = "", laneKeys = "";

  const art = svg(document, "svg", { class: "flow-canvas-lines", role: "group", "aria-label": "Connections" });
  const defs = svg(document, "defs", {});
  const arrow = svg(document, "marker", { id: "flow-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto" });
  arrow.append(svg(document, "path", { d: "M 0 0 L 10 5 L 0 10 Z", class: "flow-canvas-arrow" }));
  defs.append(arrow);
  const lines = svg(document, "g", {});
  const bundleLayer = svg(document, "g", { class: "flow-canvas-bundles" });
  const pulses = svg(document, "g", {});
  lines.setAttribute("class", "flow-canvas-individual");
  art.append(defs, lines, bundleLayer, pulses);
  const lanes = h("div", { class: "flow-canvas-lanes" });
  const content = h("div", { class: "flow-canvas-world" }, lanes, art);
  const viewport = h("div", { class: "flow-canvas-viewport", tabindex: "0", role: "region", "aria-label": "Flow canvas. Arrow keys pan, plus and minus zoom, zero fits." }, content);
  const indicator = h("button", { class: "btn", type: "button", "aria-label": "Fit canvas", onclick: () => fit() });
  const controls = h("div", { class: "flow-canvas-zoom", role: "group", "aria-label": "Canvas zoom" },
    h("button", { type: "button", class: "btn", text: "−", "aria-label": "Zoom out", onclick: () => step(-1) }),
    indicator, h("button", { type: "button", class: "btn", text: "+", "aria-label": "Zoom in", onclick: () => step(1) }));
  const details = h("section", { class: "flow-canvas-detail", hidden: true, "aria-label": "Connection details" });
  const stage = h("div", { class: "flow-canvas-stage" }, viewport, controls, details);
  const feed = h("ol", { class: "flow-canvas-feed" });
  const activityTitle = h("summary", { text: "Activity" });
  const dock = h("details", { class: "flow-canvas-activity" }, activityTitle, h("p", { class: "sub", text: FLOW_HISTORY }), feed);
  const dockChoice = readPreference("acon.space.flowActivity", "");
  dock.open = dockChoice ? dockChoice === "open" : wide.matches;
  let lastDock = dock.open;
  dock.addEventListener("toggle", () => {
    if (lastDock === dock.open) return;
    lastDock = dock.open;
    try { localStorage.setItem("acon.space.flowActivity", dock.open ? "open" : "closed"); } catch { /* optional preference */ }
    if (dock.open) { read = newest; renderActivity(); }
    if (auto) relayout();
  });
  root.replaceChildren(stage, dock);

  function place(el, x, y, width, height) {
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    if (width !== undefined) el.style.width = `${width}px`;
    if (height !== undefined) el.style.height = `${height}px`;
  }
  function camera() {
    const band = flowBand(zoom, coarse.matches);
    viewport.dataset.band = band;
    content.style.setProperty("--flow-scale", String(zoom));
    for (const { el } of paths.values()) el.setAttribute("tabindex", band === "overview" || coarse.matches ? "-1" : "0");
    viewport.dataset.zoom = String(Math.round(zoom * 100));
    indicator.textContent = auto ? "AUTO" : `${Math.round(zoom * 100)}%`;
    content.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }
  function fit(box = layout, lane = false) {
    if (!box || !viewport.clientWidth || !viewport.clientHeight) return;
    auto = !lane;
    zoom = clamp(Math.min((viewport.clientWidth - 16) / box.width, (viewport.clientHeight - 16) / box.height),
      lane ? 0.5 : 0.25, lane ? 2 : 1);
    x = (viewport.clientWidth - box.width * zoom) / 2 - (box.x ?? 0) * zoom;
    y = (viewport.clientHeight - box.height * zoom) / 2 - (box.y ?? 0) * zoom;
    camera();
  }
  function zoomAt(next, px = viewport.clientWidth / 2, py = viewport.clientHeight / 2) {
    next = clamp(next, 0.25, 2);
    x = px - (px - x) * next / zoom;
    y = py - (py - y) * next / zoom;
    zoom = next;
    auto = false;
    camera();
  }
  function step(direction, px, py) {
    const next = direction > 0 ? STEPS.find((value) => value > zoom + 0.001) : STEPS.findLast((value) => value < zoom - 0.001);
    if (next !== undefined) zoomAt(next, px, py);
  }
  function pan(dx, dy) {
    auto = false;
    x += dx;
    y += dy;
    camera();
  }
  function pointerPosition(event) {
    const box = viewport.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }
  viewport.addEventListener("focusin", (event) => {
    if (!event.target.matches(".flow-canvas-node, .flow-lane-button")) return;
    const item = event.target.getBoundingClientRect(), area = viewport.getBoundingClientRect();
    const dx = item.left < area.left ? area.left - item.left + 5 : item.right > area.right ? area.right - item.right - 5 : 0;
    const dy = item.top < area.top ? area.top - item.top + 5 : item.bottom > area.bottom ? area.bottom - item.bottom - 5 : 0;
    if (dx || dy) pan(dx, dy);
  });
  viewport.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) step(event.deltaY < 0 ? 1 : -1, ...pointerPosition(event));
    else pan(-event.deltaX, -event.deltaY);
  }, { passive: false });
  viewport.addEventListener("pointerdown", (event) => {
    if (!pointers.size) dragged = false;
    if (event.button !== 0 || (event.pointerType !== "touch" && event.target.closest("button,[data-flow-edge]"))) return;
    pointers.set(event.pointerId, pointerPosition(event));
    if (pointers.size > 1 || event.pointerType !== "touch") viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const point = pointerPosition(event);
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
      if (before > 0) {
        const centre = [(previous[0] + other[0]) / 2, (previous[1] + other[1]) / 2];
        zoomAt(zoom * Math.hypot(point[0] - other[0], point[1] - other[1]) / before, ...centre);
        pan((point[0] - previous[0]) / 2, (point[1] - previous[1]) / 2);
      }
      dragged = true;
    } else if (dragged || Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 3) {
      dragged = true;
      pan(point[0] - previous[0], point[1] - previous[1]);
    } else return;
    pointers.set(event.pointerId, point);
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) root.addEventListener(event, (e) => pointers.delete(e.pointerId));
  viewport.addEventListener("click", (event) => {
    if (dragged) {
      dragged = false;
      // Suppress a pointer click after panning, but keep synthetic keyboard activation.
      if (event.detail !== 0) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    }
    if (!event.target.closest("button,[data-flow-edge]")) clear(true);
  }, true);
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && selected) { clear(true); event.preventDefault(); event.stopPropagation(); return; }
    if (event.target !== viewport) return;
    const arrows = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] };
    if (Object.hasOwn(arrows, event.key)) pan(...arrows[event.key]);
    else if (event.key === "+" || event.key === "=") step(1);
    else if (event.key === "-") step(-1);
    else if (event.key === "0") fit();
    else return;
    event.preventDefault();
  });

  function clear(restore) {
    const focusKey = detailFrom?.getAttribute("data-flow-focus");
    const origin = detailFrom?.isConnected ? detailFrom : focusKey ? root.querySelector(`[data-flow-focus="${CSS.escape(focusKey)}"]`) : undefined;
    selected = undefined;
    selectedEvent = undefined;
    detailFrom = undefined;
    details.hidden = true;
    selectionStyle();
    if (restore && origin?.isConnected) origin.focus({ preventScroll: true });
  }
  function selectionStyle() {
    if (!layout) return;
    const edge = layout.edges.find((item) => item.id === selected) ?? selectedEvent;
    const bundle = bundles.get(selected)?.bundle;
    const direct = new Set(bundle ? bundle.members.flatMap((item) => [item.from, item.to]) : edge ? [edge.from, edge.to] : selected ? [selected] : []);
    if (selected && !edge && !bundle) for (const item of layout.edges) {
      if (item.from === selected) direct.add(item.to);
      if (item.to === selected) direct.add(item.from);
    }
    for (const [id, card] of cards) {
      card.dataset.selected = String(id === selected);
      card.dataset.dim = String(Boolean((selected && !direct.has(id)) || (state && layout.nodes.get(id)?.state && layout.nodes.get(id).state !== state)));
    }
    for (const [id, item] of bundles) {
      const on = selected === id || bundleByEdge.get(selected) === item;
      item.el.dataset.dim = String(Boolean(selected && !on && !item.bundle.members.some((edge) => edge.from === selected || edge.to === selected)));
      item.el.dataset.selected = String(on);
    }
    for (const [id, item] of paths) {
      const connected = item.edge.from === selected || item.edge.to === selected;
      item.el.dataset.dim = String(Boolean(selected && id !== selected && !connected));
      item.el.dataset.selected = String(id === selected);
    }
  }
  function select(id, origin, event) {
    selected = id; detailFrom = origin; selectedEvent = event;
    selectionStyle();
    const node = layout.nodes.get(id);
    if (node && !node.resource) {
      returnCamera = { x, y, zoom, auto };
      if (wide.matches) {
        const left = viewport.getBoundingClientRect().left, usable = Math.max(44, Math.min(viewport.clientWidth, window.innerWidth - 480 - left));
        x = usable / 2 - (node.x + CELL.width / 2) * zoom;
        y = viewport.clientHeight / 2 - (node.y + CELL.height / 2) * zoom;
        camera();
      }
      host.openActor(id, origin);
      return;
    }
    renderDetails();
    details.querySelector("button")?.focus({ preventScroll: true });
  }
  function renderDetails() {
    const node = layout.nodes.get(selected);
    const edge = layout.edges.find((item) => item.id === selected) ?? selectedEvent;
    const bundle = bundles.get(selected)?.bundle;
    if (!node?.resource && !edge && !bundle) return;
    const relevant = bundle?.members ?? (edge ? [edge] : layout.edges.filter((item) => item.to === selected || item.from === selected));
    const memberIds = new Set(relevant.map((item) => item.id ?? edgeKey(item)));
    const events = eventRows.filter((event) => memberIds.has(edgeKey(event))).slice(0, 10);
    const counts = new Map();
    for (const item of relevant) {
      for (const id of [item.from, item.to]) {
        const agent = layout.nodes.get(id);
        if (agent && !agent.resource) counts.set(agent.name, (counts.get(agent.name) ?? 0) + (item.count ?? 1));
      }
    }
    details.replaceChildren(h("button", { class: "btn", type: "button", text: "Close", onclick: () => clear(true) }),
      h("h2", { text: bundle ? `${bundle.from.title} · ${bundle.to.title}` : node?.name ?? `${layout.nodes.get(edge.from)?.name ?? edge.fromName} → ${layout.nodes.get(edge.to)?.name ?? edge.toName}` }),
      h("ul", {}, [...counts].map(([name, count]) => h("li", { text: `${name} · ${count}` }))),
      h("ol", { class: "space-flow-events" }, events.map((event) => h("li", { text: eventText(event) }))));
    details.hidden = false;
  }
  function eventText(event) {
    return `${event.fromName} → ${event.toName} · ${event.kind}${event.label ? `: ${event.label}` : ""} · ${flowRelativeTime(event.observedAt)}`;
  }
  function renderActivity() {
    if (!layout) return;
    const unread = dock.open ? 0 : eventRows.filter((event) => event.id > read).length;
    const next = JSON.stringify([unread, eventRows.map(eventText), layout.edges.map((edge) => edge.id)]);
    if (next === activityStamp) return;
    activityStamp = next;
    activityTitle.textContent = unread ? `Activity (${unread} new)` : "Activity";
    const focus = document.activeElement?.getAttribute("data-flow-focus");
    feed.replaceChildren(...eventRows.map((event) => h("li", {}, h("button", { class: "btn", type: "button",
      "data-flow-focus": `event:${event.id}`, "data-flow-event": event.id, text: eventText(event),
      onclick: (e) => select(edgeKey(event), e.currentTarget, event) }))));
    if (focus?.startsWith("event:")) feed.querySelector(`[data-flow-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
  function nodeCard(node, lane, tasks) {
    const marks = node.marks ?? [];
    const activity = flowActivity(node);
    const badges = marks.filter(({ kind }) => kind === "inbox" || kind === "approval").map(({ kind, text }) => `${kind} ${text}`);
    const extra = marks.filter(({ kind }) => kind === "paused" || kind === "mode").map(({ text }) => text);
    const button = h("button", { type: "button", class: "flow-canvas-node", "data-state": node.state, "data-stale": String(Boolean(node.stale)),
      "data-flow-focus": `canvas:${node.id}`, "data-node": node.id, "aria-label": `${node.name}${node.state ? `, ${node.state}` : ""}${node.stale ? ", stale" : ""}`,
      onclick: (event) => select(node.id, event.currentTarget) },
    h("span", { class: "flow-canvas-node-head" },
      h("span", { class: "flow-state-mark", "data-state": node.state, "aria-hidden": "true" }),
      node.resource ? null : h("span", { class: "flow-node-avatar", "aria-hidden": "true" }, host.sprite(node)),
      h("strong", { class: "flow-node-name", title: node.name, text: node.name })),
    node.state ? h("span", { class: "flow-node-standard" },
      h("span", { class: "flow-node-state", text: `${node.state}${activity ? ` · ${activity}` : ""}` }),
      h("span", { class: "flow-node-task", text: tasks.get(node.card) ?? "" }),
      h("span", { text: badges.join(" · ") })) : null,
    h("span", { class: "flow-node-detail", text: [...(node.roles ?? []), ...extra, ...(node.since ? [flowRelativeTime(Date.parse(node.since))] : [])].join(" · ") }),
    node.stale ? h("span", { class: "flow-stale-marker", title: "Stale", text: "!" }) : null);
    place(button, node.x - lane.x, node.y - lane.y, CELL.width, CELL.height);
    cards.set(node.id, button);
    return button;
  }
  function paint() {
    const focus = document.activeElement?.getAttribute("data-flow-focus");
    cards = new Map(); paths = new Map(); bundles = new Map(); bundleByEdge = new Map();
    const tasks = new Map(model.cards.map((card) => [card.id, card.title]));
    const label = (state, number) => h("span", { "aria-label": `${state} ${number}` },
      h("span", { class: "flow-state-mark", "data-state": state, "aria-hidden": "true" }), String(number));
    lanes.replaceChildren(...layout.lanes.map((lane) => {
      const title = `${String(lane.index + 1).padStart(2, "0")} / ${lane.title}`;
      const work = KINDS.filter((kind) => lane.counts[kind] !== undefined);
      const tally = h("div", { class: "flow-lane-tally" }, STATES.map((state) => label(state, lane.states[state])),
        work.map((kind) => h("span", { text: `${kind} ${lane.counts[kind]}` })));
      const overview = h("header", { class: "flow-lane-overview", "aria-hidden": "true" },
        h("h2", { text: title, title }),
        h("div", { class: "flow-overview-counts" }, STATES.map((state) => label(state, lane.states[state]))),
        h("div", { class: "flow-overview-counts" }, work.map((kind) =>
          h("span", { title: kind, text: `${kind[0].toUpperCase()}${lane.counts[kind]}` }))));
      const counts = [...STATES.map((state) => `${state} ${lane.states[state]}`), ...work.map((kind) => `${kind} ${lane.counts[kind]}`)];
      const button = h("button", { class: "flow-lane-button", type: "button", "aria-label": `Zoom to ${lane.title}. ${counts.join(", ")}`,
        "data-flow-focus": `lane:${lane.id}`, onclick: () => { fit(lane, true); cards.get(lane.nodes[0]?.id)?.focus({ preventScroll: true }); } });
      const section = h("section", { class: "flow-canvas-lane", "data-lane": lane.id },
        h("header", { class: "flow-lane-standard" }, h("h2", { text: title }), tally), overview, button, lane.nodes.map((node) => nodeCard(node, lane, tasks)));
      place(section, lane.x, lane.y, lane.width, lane.height);
      return section;
    }));
    art.setAttribute("width", layout.width);
    art.setAttribute("height", layout.height);
    lines.replaceChildren(...layout.edges.map((edge) => {
      const position = edgePath(edge, layout.nodes);
      const title = `${edge.kind}: ${layout.nodes.get(edge.from).name} to ${layout.nodes.get(edge.to).name}`;
      const path = svg(document, "path", { d: position.path, class: "flow-edge-stroke",
        ...(edge.kind === "message" ? { "marker-end": "url(#flow-arrow)" } : {}) });
      const hit = svg(document, "path", { d: position.path, class: "flow-edge-hit" });
      const count = svg(document, "text", { x: position.x, y: position.y, class: "flow-edge-label" });
      count.textContent = edge.kind === "message" ? String(edge.count) : edge.kind;
      const el = svg(document, "g", { "data-flow-edge": edge.id, "data-kind": edge.kind, "data-active": String(Boolean(edge.active)), "data-flow-focus": `edge:${edge.id}`,
        role: "button", tabindex: viewport.dataset.band === "overview" || coarse.matches ? "-1" : "0", "aria-label": title });
      el.append(path, hit, count);
      el.addEventListener("click", () => select(edge.id, el));
      el.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(edge.id, el); }
      });
      paths.set(edge.id, { el, edge, position });
      return el;
    }));
    const laneBundles = flowLaneBundles(layout), tracks = flowBundleTracks(laneBundles, layout.height);
    bundleLayer.replaceChildren(...laneBundles.map((bundle) => {
      const position = tracks.get(bundle.id);
      const title = `${bundle.from.title} · ${bundle.to.title}, ${bundle.kind}: ${bundle.count}`;
      const el = svg(document, "g", { "data-flow-edge": bundle.id, "data-flow-bundle": bundle.id,
        "data-kind": bundle.kind, "data-count": bundle.count, "data-active": String(bundle.active),
        "data-flow-focus": `edge:${bundle.id}`, "aria-label": title, role: "button", tabindex: "-1" });
      const stroke = svg(document, "path", { d: position.path, class: "flow-edge-stroke" });
      stroke.style.strokeWidth = String(1 + Math.min(4, Math.log2(bundle.count)));
      const hit = svg(document, "path", { d: position.path, class: "flow-edge-hit" });
      const count = svg(document, "text", { x: position.x, y: position.y, class: "flow-edge-label" });
      count.textContent = String(bundle.count);
      el.append(stroke, hit, count);
      el.addEventListener("click", () => select(bundle.id, el));
      const entry = { el, bundle, position };
      bundles.set(bundle.id, entry);
      for (const edge of bundle.members) bundleByEdge.set(edge.id, entry);
      return el;
    }));
    if (focus) root.querySelector(`[data-flow-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    selectionStyle();
  }
  function pulse(edge, event) {
    const { el, position } = edge;
    if (reduced.matches) { el.dataset.new = "true"; return; }
    const dot = svg(document, "circle", { r: 5, class: "flow-message-pulse", "data-flow-pulse": event.id });
    const animation = svg(document, "animateMotion", { dur: getComputedStyle(root).getPropertyValue("--acon-duration-slow").trim() || "800ms",
      path: edge.bundle && !edge.bundle.from.nodes.some((node) => node.id === event.from) ? position.reverse : position.path, begin: "indefinite", fill: "remove" });
    dot.append(animation);
    pulses.append(dot);
    animation.addEventListener("endEvent", () => dot.remove(), { once: true });
    animation.beginElement();
  }
  function update(next, project, filter) {
    const changedGroup = group !== project;
    model = next; group = project;
    const events = activity.events();
    const at = Date.now();
    if (at >= newUntil) { freshMessages.clear(); newUntil = (Math.floor(at / 60000) + 1) * 60000; }
    const available = { width: viewport.clientWidth - 16, height: viewport.clientHeight - 16 };
    const size = JSON.stringify(available), keys = JSON.stringify(model.groups.map((lane) => lane.id));
    const sameGrid = !changedGroup && size === layoutSize && keys === laneKeys;
    layoutSize = size; laneKeys = keys;
    const current = flowCanvasLayout(model, events, { group, previous: sameGrid ? layout?.lanes : [],
      columns: sameGrid ? layout?.columns : undefined, available, now: at });
    eventRows = events.filter((event) => current.nodes.has(event.from) || current.nodes.has(event.to));
    const justObserved = events.filter((event) => event.kind === "message" && event.id > newest);
    newest = Math.max(newest, ...events.map((event) => event.id));
    if (dock.open) read = newest;
    const nextStamp = JSON.stringify([group, current.lanes, current.edges, model.cards, host.petIds()]);
    const repaint = nextStamp !== stamp;
    const changedState = state !== filter;
    state = filter;
    if (changedGroup) { clear(false); auto = true; }
    layout = current;
    if (repaint) { stamp = nextStamp; paint(); if (auto) fit(); }
    else if (changedState) selectionStyle();
    for (const event of justObserved) {
      const key = edgeKey(event);
      const overview = viewport.dataset.band === "overview";
      const edge = overview ? bundleByEdge.get(key) : paths.get(key);
      if (edge) { freshMessages.add(key); pulse(edge, event); }
    }
    if (reduced.matches) for (const [id, edge] of paths) {
      const value = freshMessages.has(id);
      if (value) { if (edge.el.dataset.new !== "true") edge.el.dataset.new = "true"; }
      else if (edge.el.hasAttribute("data-new")) delete edge.el.dataset.new;
    }
    if (reduced.matches) for (const { el, bundle } of bundles.values()) {
      const value = bundle.members.some((edge) => freshMessages.has(edge.id));
      if (value) { if (el.dataset.new !== "true") el.dataset.new = "true"; }
      else if (el.hasAttribute("data-new")) delete el.dataset.new;
    }
    if (selected && !layout.nodes.has(selected) && !paths.has(selected) && !bundles.has(selected) && !eventRows.some((event) => event.id === selectedEvent?.id)) clear(false);
    renderActivity();
  }
  function relayout() { if (visible && model) update(model, group, state); if (visible && auto) fit(); }
  const observer = new ResizeObserver(relayout);
  observer.observe(viewport);
  return {
    update,
    setVisible(on) { if (on === visible) return; visible = on; if (on && auto) fit(); },
    setDetail(open) {
      if (!open && returnCamera) {
        ({ x, y, zoom, auto } = returnCamera);
        returnCamera = undefined;
        camera();
      }
    },
    destroy() { observer.disconnect(); root.replaceChildren(); },
  };
}
