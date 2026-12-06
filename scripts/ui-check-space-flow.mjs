// #101 Delivery 3: public-link observations, Flow layout and detail return paths.
import { fetchFullSnapshot, fulfillSnapshotFixture } from "./ui-check-snapshot-fixture.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";

function isSpaceResponse(response, tool = "demo") {
  if (new URL(response.url()).pathname !== `/p/${tool}/snapshot` || response.request().method() !== "POST") return false;
  try { return response.request().postDataJSON()?.panel === "space"; } catch { return false; }
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function enterFlow(page, ticket, textPercent) {
  await page.goto((await ticket()).url);
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = `${size}%`;
    location.hash = "#/local/space?view=flow&flow=list";
  }, textPercent);
  await page.locator(".space-flow:not([hidden])").waitFor();
  // Both producer responses must be rendered before observing an unchanged poll.
  await page.locator('.space-flow [data-space-actor="demo:claude"]').waitFor();
  await page.locator('.space-flow [data-space-actor="echo:claude"]').waitFor();
  await settle(page);
}

async function observeWrites(page, selector) {
  await page.evaluate((target) => {
    globalThis.flowProbeWrites = 0;
    globalThis.flowProbeObserver = new MutationObserver((records) => { globalThis.flowProbeWrites += records.length; });
    globalThis.flowProbeObserver.observe(document.querySelector(target), { subtree: true, attributes: true, childList: true, characterData: true });
  }, selector);
}

async function finishWrites(page) {
  await settle(page);
  return page.evaluate(() => {
    globalThis.flowProbeObserver.disconnect();
    return globalThis.flowProbeWrites;
  });
}

async function unchangedWrites(page) {
  await observeWrites(page, "#view-space");
  const responses = await Promise.all(["demo", "echo"].map((tool) => page.waitForResponse((response) => isSpaceResponse(response, tool), { timeout: 20000 })));
  await Promise.all(responses.map((response) => response.finished()));
  const writes = await finishWrites(page);
  assert.equal(writes, 0, `Unchanged Flow poll wrote ${writes} DOM mutations`);
  return writes;
}

async function fitsPage(page, label) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${label} caused horizontal page scroll`);
}

async function keyboardDetail(page) {
  const actor = page.locator(".space-flow [data-space-actor]").first();
  const actorKey = await actor.getAttribute("data-space-actor");
  const focusKey = await actor.getAttribute("data-flow-focus");
  assert(actorKey && focusKey, "Flow actor has no stable focus key");
  await actor.focus();
  await page.keyboard.press("Enter");
  await page.locator(".space-agent-detail[role='dialog']:not([hidden])").waitFor();
  assert.equal(await page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("actor")), actorKey, "Keyboard open selected the wrong actor");
  await fitsPage(page, "Flow detail");
  assert(await page.locator(".space-agent-detail").getByRole("heading", { name: "Interactions", exact: true }).isVisible(), "Flow detail has no Interactions section");
  assert(await page.evaluate(() => [...document.querySelector("#view-space").children].filter((node) => !node.matches(".space-agent-detail")).every((node) => node.inert)), "A root child remains interactive behind the actor detail");
  await page.keyboard.press("Escape");
  await page.locator(".space-agent-detail").waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-flow-focus")), focusKey, "Escape did not restore Flow actor focus");
  await page.keyboard.press("Enter");
  await page.locator(".space-agent-detail[role='dialog']:not([hidden])").waitFor();
  await page.locator(".space-detail-back").click();
  await page.locator(".space-agent-detail").waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-flow-focus")), focusKey, "Back did not restore Flow actor focus");
  return { actorKey, keyboardReturn: true, backReturn: true };
}

async function changedLinkProbe({ browser, ticket, report }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "no-preference" });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let stage = 0;
  const at = new Date().toISOString();
  try {
    await page.route("**/p/demo/snapshot", async (route) => {
      let input;
      try { input = route.request().postDataJSON(); } catch { await route.continue(); return; }
      if (input?.panel !== "space") { await route.continue(); return; }
      const observedStage = stage;
      const response = await fetchFullSnapshot(route);
      const body = await response.json();
      if (body.scene) {
        if (observedStage >= 1) body.scene.links.push({ kind: "message", from: "claude", to: "codex", label: "Flow changed-link probe", at });
        if (observedStage >= 2) body.scene.actors.find((actor) => actor.id === "local").name = "Flow rerender probe";
        if (observedStage >= 3) body.scene.links.push({ kind: "message", from: "codex", to: "local", label: "Flow hidden-link probe", at });
      }
      await fulfillSnapshotFixture(route, response, body);
    });
    await enterFlow(page, ticket, 100);
    await page.evaluate(() => {
      globalThis.flowProbeAnimations = [];
      document.querySelector(".space-flow").addEventListener("animationstart", (event) => {
        const target = event.target.closest("[data-flow-event]");
        if (target) globalThis.flowProbeAnimations.push({ id: target.dataset.flowEvent, name: event.animationName });
      });
    });
    stage = 1;
    const changed = page.locator(".space-flow-activity [data-flow-event]").filter({ hasText: "Flow changed-link probe" });
    await changed.waitFor();
    const eventId = await changed.getAttribute("data-flow-event");
    assert.equal(await changed.getAttribute("data-new"), "true", "Changed link was not highlighted on arrival");
    // Waiting for the event's finite CSS animation also ensures animationstart was observed.
    await changed.evaluate(async (node) => { await Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))); });
    const writes = await unchangedWrites(page);
    assert.equal(await changed.getAttribute("data-flow-event"), eventId, "An unchanged poll duplicated the link event");
    assert.equal(await changed.count(), 1, "A changed link appeared more than once");
    stage = 2;
    await page.locator(".space-flow-actor").filter({ hasText: "Flow rerender probe" }).waitFor();
    assert.equal(await changed.getAttribute("data-new"), "false", "An old event highlighted again after an unrelated change");
    const starts = await page.evaluate((id) => globalThis.flowProbeAnimations.filter((event) => event.id === id), eventId);
    assert.equal(starts.length, 1, `Changed link animation started ${starts.length} times`);
    await page.locator("[data-space-section-tab='team']").click();
    await page.locator(".space-flow").waitFor({ state: "hidden" });
    await page.locator(".space-team:not([hidden])").waitFor();
    await observeWrites(page, ".space-flow");
    stage = 3;
    const response = await page.waitForResponse(async (item) => {
      if (!isSpaceResponse(item)) return false;
      return (await item.json()).scene?.links?.some((link) => link.label === "Flow hidden-link probe");
    }, { timeout: 20000 });
    await response.finished();
    const hiddenWrites = await finishWrites(page);
    assert.equal(hiddenWrites, 0, "Hidden Flow wrote DOM after an observed link change");
    await page.locator("[data-space-section-tab='flow']").click();
    await page.locator(".space-flow-activity [data-flow-event]").filter({ hasText: "Flow hidden-link probe" }).waitFor();
    report.spaceFlowMotion = { changedLink: true, eventId, highlightStarts: starts.length, unchangedWrites: writes, hiddenWrites };
  } catch (error) {
    report.findings.push({ kind: "space-flow-motion", detail: error.message });
  } finally { await context.close(); }
}

// Preserve SWR headers in this protocol case. Body-rewriting motion fixtures
// intentionally remove upstream metadata because it no longer describes their body.
async function staleGraceProbe({ browser, ticket, report, output }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const sampledAt = new Date(Date.now() - 10000).toISOString();
  let replies = 0;
  try {
    await page.route("**/p/*/snapshot", async (route) => {
      if (route.request().postDataJSON()?.panel !== "space") { await route.continue(); return; }
      const response = await fetchFullSnapshot(route);
      replies++;
      // No body mutation: the upstream version remains valid. SWR reuses a good sample.
      await route.fulfill({ response, headers: { ...response.headers(), "x-acon-cache": "stale", "x-acon-sampled-at": sampledAt } });
    });
    await enterFlow(page, ticket, 100);
    assert.equal(await page.locator(".space-flow-actor").filter({ hasText: /\(stale\)/ }).count(), 0, "Routine SWR marked healthy actors stale");
    assert.equal(await page.locator("#view-space > .notice").filter({ hasText: "could not refresh" }).isVisible(), false, "Routine SWR showed a failure banner");
    const writes = await unchangedWrites(page);
    assert(replies >= 4, "SWR probe did not preserve headers across both producers and a repeat poll");
    const screenshot = "space-swr-grace.png";
    await page.screenshot({ path: join(output, screenshot), fullPage: true });
    report.captures.push({ key: "space-swr-grace", screenshot, width: 1440, theme: "light", textPercent: 100, view: "space-flow" });
    report.spaceCacheFreshness = { cacheHeader: "stale", sampledAt, replies, failureBanner: false, staleActors: 0, unchangedWrites: writes };
  } catch (error) {
    report.findings.push({ kind: "space-swr-grace", detail: error.message });
  } finally { await context.close(); }
}

export async function runSpaceFlow({ browser, ticket, report, output }) {
  report.spaceFlow = [];
  for (const width of [375, 768, 1024, 1440]) for (const theme of ["light", "dark"]) for (const textPercent of [100, 200]) {
    // All assertions use locator waits and browser evaluations under the shell CSP.
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    try {
      await enterFlow(page, ticket, textPercent);
      assert(await page.locator(".space-flow-group").count() >= 2, "Flow has no per-project panels");
      assert((await page.locator(".space-flow").innerText()).includes("History starts when this page opens"), "Flow does not state the history boundary");
      await page.locator(".space-flow-activity [data-flow-event]").first().waitFor();
      const writes = await unchangedWrites(page);
      await fitsPage(page, "Flow");
      const screenshots = `space-flow-${width}-${theme}-${textPercent}.png`;
      await page.screenshot({ path: join(output, screenshots), fullPage: true });
      report.captures.push({ key: `space-flow-${width}-${theme}-${textPercent}`, screenshot: screenshots, width, theme, textPercent, view: "space-flow" });
      const reducedAnimations = await page.locator(".space-flow-activity").evaluate((node) => node.getAnimations({ subtree: true }).length);
      assert.equal(reducedAnimations, 0, "Reduced-motion Flow animates new activity");
      const detail = await keyboardDetail(page);
      report.spaceFlow.push({ width, theme, textPercent, unchangedWrites: writes, reducedAnimations, ...detail });
    } catch (error) {
      report.findings.push({ kind: "space-flow", width, theme, textPercent, detail: error.message });
    } finally { await context.close(); }
  }
  await changedLinkProbe({ browser, ticket, report });
  await staleGraceProbe({ browser, ticket, report, output });
}

async function installCanvasFixture(page, observation = () => false) {
  const at = new Date(Date.now() - 10000).toISOString();
  await page.route("**/p/*/snapshot", async (route) => {
    if (route.request().postDataJSON()?.panel !== "space") { await route.continue(); return; }
    const response = await fetchFullSnapshot(route);
    const body = await response.json();
    const echo = new URL(route.request().url()).pathname.includes("/echo/");
    const states = ["working", "waiting", "blocked", "idle", "away"];
    const resources = ["memory", "hub", "files", "shell", "network", "model"];
    const groups = Array.from({ length: 5 }, (_, index) => ({ id: `g${index}`, title: `${echo ? "Echo" : "Demo"} hub ${index + 1}` }));
    const actors = Array.from({ length: 50 }, (_, index) => ({
      id: `a${index}`, name: `Agent ${index + 1}`, group: groups[Math.floor(index / 10)].id, state: states[index % 5],
      roles: ["implementer"], since: at,
      marks: [{ kind: "activity", text: resources[index % 6] }], link: { tool: echo ? "echo" : "demo", panel: "notes" },
    }));
    const links = Array.from({ length: 75 }, (_, index) => ({
      kind: "message", from: actors[index % 50].id, to: actors[(index + 1 + Math.floor(index / 50)) % 50].id, at,
    }));
    if (!echo && observation()) links.push({ kind: "message", from: "a49", to: "a0", at, label: "Canvas motion probe" });
    const zones = groups.flatMap(({ id }) => ["queue", "work", "review", "done"].map((kind, index) => ({
      id: `${id}-${kind}`, group: id, kind, title: kind, count: index + 1,
    })));
    await fulfillSnapshotFixture(route, response, { ...body, scene: { groups, actors, links, zones, cards: [] } });
  });
}

async function canvasMotionProbe({ browser, ticket, report }) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    let observe = false;
    try {
      await installCanvasFixture(page, () => observe);
      await page.goto((await ticket()).url);
      await page.evaluate(() => { location.hash = "#/local/space?view=flow&flow=canvas"; });
      const view = page.locator(".flow-canvas-viewport");
      await page.locator('[data-node="echo:a49"]').waitFor({ state: "attached" });
      await view.focus();
      for (let i = 0; i < 8; i++) await page.keyboard.press("-");
      assert.equal(await view.getAttribute("data-band"), "overview");
      const action = view.locator('[data-flow-bundle][data-kind="action"][data-active="true"] .flow-edge-stroke').first();
      const animation = await action.evaluate((node) => getComputedStyle(node).animationName);
      assert.equal(animation, reducedMotion === "reduce" ? "none" : "flow-action-dash");
      await page.evaluate(() => {
        const viewport = document.querySelector(".flow-canvas-viewport");
        globalThis.pulseCount = 0;
        new MutationObserver((changes) => {
          for (const change of changes) globalThis.pulseCount += [...change.addedNodes].filter((node) => node.matches?.("[data-flow-pulse]")).length;
        }).observe(viewport, { subtree: true, childList: true });
      });
      observe = true;
      const eventRow = page.locator(".flow-canvas-feed button").filter({ hasText: "Canvas motion probe" });
      await eventRow.waitFor();
      const target = view.locator('[data-kind="message"][aria-label="message: Agent 50 to Agent 1"]').first();
      const bundle = view.locator('[data-flow-bundle][data-kind="message"][aria-label^="Demo hub 1 · Demo hub 5"]');
      if (reducedMotion === "reduce") assert.equal(await bundle.getAttribute("data-new"), "true");
      const reply = await page.waitForResponse((response) => isSpaceResponse(response), { timeout: 15000 });
      await reply.finished();
      await settle(page);
      assert.equal(await page.evaluate(() => globalThis.pulseCount), reducedMotion === "reduce" ? 0 : 1);
      await eventRow.click();
      assert.equal(await target.getAttribute("data-selected"), "true");
      assert.equal(await bundle.getAttribute("data-selected"), "true");
      await page.keyboard.press("Escape");
      assert(await eventRow.evaluate((node) => document.activeElement === node));
      await page.locator(".flow-canvas-activity > summary").click();
      await page.waitForFunction(() => localStorage.getItem("acon.space.flowActivity") === "closed");
      await page.reload();
      await page.locator('[data-node="echo:a49"]').waitFor({ state: "attached" });
      assert.equal(await page.locator(".flow-canvas-activity").evaluate((node) => node.open), false);
    } catch (error) {
      report.findings.push({ kind: "space-flow-canvas-motion", reducedMotion, detail: error.message });
    } finally { await context.close(); }
  }
}

async function checkCanvasInputs(page, canvas, viewport) {
  const stage = await viewport.boundingBox();
  assert(stage);
  const origin = await canvas.locator('[data-node="demo:a0"]').evaluate((node) => [node.style.left, node.style.top]);
  await viewport.focus();
  for (let index = 0; index < 8; index++) await page.keyboard.press("-");
  assert.equal(await viewport.getAttribute("data-band"), "overview");
  assert.equal(await canvas.locator(".flow-lane-button:visible").count(), 11);

  for (const [steps, band] of [[2, "compact"], [2, "standard"], [2, "detail"]]) {
    for (let index = 0; index < steps; index++) await page.keyboard.press("Equal");
    assert.equal(await viewport.getAttribute("data-band"), band);
    assert.deepEqual(await canvas.locator('[data-node="demo:a0"]').evaluate((node) => [node.style.left, node.style.top]), origin);
    const shapes = await canvas.locator('[data-lane="demo:g0"] .flow-state-mark').evaluateAll((marks) => marks.slice(5, 10).map((mark) => {
      const css = getComputedStyle(mark);
      return [css.borderRadius, css.borderTopStyle, css.borderTopWidth, css.transform].join("|");
    }));
    assert.equal(new Set(shapes).size, 5, `State shapes are not distinct in ${band}`);
    const first = await canvas.locator('[data-node="demo:a0"]').getAttribute("data-flow-focus");
    await viewport.focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-flow-focus")), first);
    await viewport.focus();
    assert.equal(await canvas.locator(".flow-node-standard").first().isVisible(), band !== "compact");
    assert.equal(await canvas.locator(".flow-node-detail").first().isVisible(), band === "detail");
  }
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  if (!(await page.evaluate(() => /Mac/.test(navigator.platform)))) await page.keyboard.down("Control");
  else await page.keyboard.down("Meta");
  try {
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => Number(document.querySelector(".flow-canvas-viewport").dataset.zoom) > 120);
  } finally {
    await page.keyboard.up("Control");
    await page.keyboard.up("Meta");
  }
  await viewport.focus();
  await page.keyboard.press("0");
  const before = await viewport.getAttribute("data-zoom");
  const cdp = await page.context().newCDPSession(page);
  const cx = stage.x + stage.width / 2, cy = stage.y + stage.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx - 80, y: cy, id: 1 }, { x: cx + 80, y: cy, id: 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert(Number(await viewport.getAttribute("data-zoom")) > Number(before), "Pinch did not zoom");
  await viewport.focus();
  await page.keyboard.press("0");
  assert.equal(await canvas.getByRole("button", { name: "Fit canvas" }).innerText(), "AUTO");
}

export async function runFlowCanvas({ browser, ticket, report, output }) {
  for (const width of [375, 768, 1024, 1440]) for (const theme of ["light", "dark"]) for (const palette of ["default", "maru"]) for (const textPercent of [100, 200]) {
    const key = `flow-canvas-${width}-${theme}-${palette}-${textPercent}`;
    const coarse = width === 768 || width === 1024;
    const context = await browser.newContext({ viewport: { width, height: width === 1440 && textPercent === 100 ? 900 : 1000 }, colorScheme: theme,
      reducedMotion: "reduce", hasTouch: coarse, isMobile: coarse });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    try {
      await installCanvasFixture(page);
      const url = new URL((await ticket()).url);
      url.searchParams.set("palette", palette);
      await page.goto(url.href);
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}%`;
        location.hash = "#/local/space?view=flow";
      }, textPercent);
      const canvas = page.locator(".space-flow-canvas:not([hidden])");
      const viewport = canvas.locator(".flow-canvas-viewport");
      await canvas.locator('[data-node="echo:a49"]').waitFor({ state: "attached" });
      assert.equal(await page.locator("html").getAttribute("data-palette"), palette === "maru" ? "maru" : null);
      assert.equal(new URL(page.url()).searchParams.has("palette"), false, "The palette request remains on the document URL");
      await settle(page);
      assert.equal(await canvas.locator("[data-lane]").count(), 11);
      assert.equal(await canvas.locator("[data-node]").count(), 106);
      assert.equal(await canvas.locator('.flow-canvas-individual [data-flow-edge][data-kind="message"]').count(), 150);
      const snapshot = await canvas.evaluate((root) => {
        const area = root.querySelector(".flow-canvas-viewport").getBoundingClientRect();
        const controls = root.querySelector(".flow-canvas-zoom").getBoundingClientRect();
        const activity = root.querySelector(".flow-canvas-activity").getBoundingClientRect();
        const lane = root.querySelector('[data-lane="demo:g0"]');
        const nodes = [...root.querySelectorAll("[data-node]")].map((node) => node.getBoundingClientRect());
        const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const visibleControls = [...root.querySelectorAll("button")].filter((node) => node.checkVisibility({ visibilityProperty: true }));
        return {
          area: [area.width, area.height], nodeBounds: [Math.min(...nodes.map((box) => box.left)) - area.left, Math.min(...nodes.map((box) => box.top)) - area.top, Math.max(...nodes.map((box) => box.right)) - area.right, Math.max(...nodes.map((box) => box.bottom)) - area.bottom],
          noOverlap: nodes.every((box, i) => !nodes.slice(i + 1).some((other) => overlaps(box, other))),
          fits: nodes.every((box) => box.left >= area.left - 1 && box.right <= area.right + 1 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1),
          controlsSeparate: !overlaps(controls, activity),
          height: Math.min(...visibleControls.map((item) => item.getBoundingClientRect().height)),
          coarse: matchMedia("(pointer: coarse)").matches,
          lane: lane.querySelector(".flow-lane-tally").textContent,
          order: [...lane.querySelectorAll("[data-node]")].map((node) => node.dataset.node),
        };
      });
      assert(snapshot.noOverlap && snapshot.fits && snapshot.controlsSeparate, JSON.stringify(snapshot));
      assert.deepEqual(snapshot.order, Array.from({ length: 10 }, (_, index) => `demo:a${index}`));
      assert.match(snapshot.lane, /^22222queue 1work 2review 3done 4$/);
      if (coarse) assert(snapshot.coarse && snapshot.height >= 44, `Coarse controls: ${JSON.stringify(snapshot)}`);
      await fitsPage(page, key);
      assert.equal(await canvas.getByRole("button", { name: "Fit canvas" }).innerText(), "AUTO");
      const screenshot = `${key}.png`;
      await page.screenshot({ path: join(output, screenshot) });
      report.captures.push({ key, screenshot, width, theme, textPercent, view: "space-flow-canvas" });
      if (theme === "light" && palette === "default" && textPercent === 100 && [375, 1440].includes(width)) {
        const overview = await viewport.evaluate((view) => {
          const paint = (node) => node.checkVisibility({ visibilityProperty: true });
          const bundles = [...view.querySelectorAll("[data-flow-bundle]")].filter(paint);
          const headers = [...view.querySelectorAll(".flow-lane-overview h2, .flow-overview-counts")].filter(paint);
          const marks = [...view.querySelectorAll(".flow-canvas-node .flow-state-mark")].filter(paint).map((mark) => mark.getBoundingClientRect());
          const height = (el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return Math.max(...[...range.getClientRects()].map((rect) => rect.height));
          };
          const crossesMark = bundles.some((bundle) => {
            const line = bundle.querySelector(".flow-edge-stroke");
            const matrix = line.getScreenCTM(), length = line.getTotalLength();
            for (let distance = 0; distance <= length; distance += 4) {
              const { x, y } = line.getPointAtLength(distance).matrixTransform(matrix);
              if (marks.some((mark) => x > mark.left && x < mark.right && y > mark.top && y < mark.bottom)) return true;
            }
            return false;
          });
          const rect = view.getBoundingClientRect();
          // AC1 (#175): no two bundles share a vertical x or a horizontal y over an overlapping range.
          const segments = bundles.map((bundle) => {
            const tokens = bundle.querySelector(".flow-edge-stroke").getAttribute("d").trim().split(/\s+/);
            const out = [];
            let x = 0, y = 0;
            for (let i = 0; i < tokens.length;) {
              const command = tokens[i++];
              let nx = x, ny = y;
              if (command === "M" || command === "L") { nx = Number(tokens[i++]); ny = Number(tokens[i++]); }
              else if (command === "V") ny = Number(tokens[i++]);
              else if (command === "H") nx = Number(tokens[i++]);
              if (command !== "M") out.push(nx === x ? { axis: "v", at: x, lo: Math.min(y, ny), hi: Math.max(y, ny) } : { axis: "h", at: y, lo: Math.min(x, nx), hi: Math.max(x, nx) });
              x = nx; y = ny;
            }
            return { id: bundle.dataset.flowBundle, out };
          });
          const shared = [];
          for (const [i, a] of segments.entries()) for (const b of segments.slice(i + 1)) for (const s of a.out) for (const t of b.out)
            if (s.axis === t.axis && Math.abs(s.at - t.at) < 0.01 && Math.min(s.hi, t.hi) > Math.max(s.lo, t.lo)) shared.push(`${a.id} ${b.id}`);
          const lanes = [...view.querySelectorAll("[data-lane]")].map((lane) => lane.getBoundingClientRect());
          const fullness = Math.max((Math.max(...lanes.map((lane) => lane.right)) - Math.min(...lanes.map((lane) => lane.left))) / rect.width,
            (Math.max(...lanes.map((lane) => lane.bottom)) - Math.min(...lanes.map((lane) => lane.top))) / rect.height);
          return { band: view.dataset.band, bundles: bundles.length, unique: new Set(bundles.map((el) => el.dataset.flowBundle)).size,
            fontHeight: Math.min(...headers.filter((el) => el.textContent).map(height)), crossesMark, fullness, shared,
            individualHidden: getComputedStyle(view.querySelector(".flow-canvas-individual")).display === "none" };
        });
        assert(overview.band === "overview" && overview.bundles > 0 && overview.bundles < 100 && overview.bundles === overview.unique &&
          !overview.crossesMark && !overview.shared.length && overview.fontHeight >= 11 && overview.individualHidden && overview.fullness >= .8, JSON.stringify(overview));
        await page.getByRole("group", { name: "Flow view" }).getByRole("button", { name: "List" }).focus();
        const visited = [];
        for (let i = 0; i < 8; i++) {
          await page.keyboard.press("Tab");
          const focus = await page.evaluate(() => document.activeElement?.getAttribute("data-flow-focus"));
          if (focus) { visited.push(focus); break; }
        }
        assert(visited[0]?.startsWith("lane:"), `First canvas focus was ${visited[0]}`);
      }
      if (width === 1440 && theme === "light" && palette === "default" && textPercent === 100) {
        await unchangedWrites(page);
        await checkCanvasInputs(page, canvas, viewport);
      }
      if (width === 1440 && textPercent === 100) {
        await viewport.focus();
        await page.keyboard.press("-");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("0");
        assert.equal(await canvas.getByRole("button", { name: "Fit canvas" }).innerText(), "AUTO");
        await page.locator("#space-project").selectOption("demo:g0");
        assert.equal(await canvas.locator("[data-lane]").count(), 1);
        await page.locator(".space-summary").getByRole("button", { name: /^\d+ waiting$/ }).click();
        await canvas.locator('[data-node="demo:a0"][data-dim="true"]').waitFor({ state: "attached" });
        assert.equal(await canvas.locator('[data-node="demo:a1"]').getAttribute("data-dim"), "false");
        await viewport.focus();
        await page.keyboard.press("Equal");
        assert.notEqual(await viewport.getAttribute("data-band"), "overview");
        const resource = canvas.locator('[data-node="resource:memory"]');
        await resource.focus();
        await page.keyboard.press("Enter");
        const detail = canvas.locator(".flow-canvas-detail:not([hidden])");
        await detail.waitFor();
        const bounds = await detail.boundingBox(), stage = await canvas.locator(".flow-canvas-stage").boundingBox();
        assert(bounds && stage && bounds.x >= stage.x && bounds.y >= stage.y &&
          bounds.x + bounds.width <= stage.x + stage.width && bounds.y + bounds.height <= stage.y + stage.height, "Details leave the canvas");
        await page.keyboard.press("Escape");
        await canvas.locator(".flow-canvas-detail").waitFor({ state: "hidden" });
        assert(await resource.evaluate((node) => document.activeElement === node));
        await page.getByRole("group", { name: "Flow view" }).getByRole("button", { name: "List" }).click();
        await page.locator(".space-flow:not([hidden])").waitFor();
        await page.reload();
        await page.locator(".space-flow:not([hidden])").waitFor();
      }
    } catch (error) {
      report.findings.push({ capture: key, kind: "space-flow-canvas", detail: error.message.slice(0, 2000) });
    } finally { await context.close(); }
  }
  await canvasMotionProbe({ browser, ticket, report });
}
