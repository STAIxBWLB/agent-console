#!/usr/bin/env node
// Agent-run browser probe. Playwright is discovered at runtime, never a package dependency.
import { workerEntry, installWorkerProbe } from "./ui-check-worker.mjs";
import { fetchFullSnapshot, fulfillSnapshotFixture } from "./ui-check-snapshot-fixture.mjs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runVisualCheck } from "./ui-check-visual.mjs";
import { runLoginCheck } from "./ui-check-login.mjs";

// A route handler still running when its probe closes the context rejects with a disposed-context
// error. That is a teardown race, not a finding; any other unhandled rejection still stops the run.
process.on("unhandledRejection", (error) => {
  if (/Request context disposed|Target page, context or browser has been closed/.test(String(error?.message ?? error))) return;
  throw error;
});
import { runSpaceFoundation } from "./ui-check-space-foundation.mjs";
import { runSpaceTeam } from "./ui-check-space-team.mjs";
import { runFlowCanvas, runSpaceFlow } from "./ui-check-space-flow.mjs";
import { runSpaceBoard } from "./ui-check-space-board.mjs";
import { runDevTracker } from "./ui-check-dev-tracker.mjs";
import { runSpaceTracker } from "./ui-check-space-tracker.mjs";
import { runStaticCheck } from "./ui-check-static.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const options = { output: resolve("ui-check"), baseline: null, forceOverflow: false, staticOnly: false, shellDefectsOnly: false, governorOnly: false, devTrackerOnly: false, fleetOnly: false, flowCanvasOnly: false, paletteOnly: false, railIconsOnly: false, spaceMotionOnly: false, spaceViewsOnly: false, queuesOnly: false, loginOnly: false, visualOnly: false, artRoot: null };
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg === "--help") {
    console.log("Usage: node scripts/ui-check.mjs [--output DIR] [--baseline report.json] [--force-overflow] [--shell-defects-only] [--governor-only] [--dev-tracker-only] [--fleet-only] [--flow-canvas-only] [--palette-only] [--rail-icons-only] [--space-motion-only] [--space-views-only] [--space-tracker-only] [--queues-only] [--static-only] [--login-only] [--visual-only] [--art-root DIR]\n--login-only runs the bearer /login matrix (#65) only.\n--dev-tracker-only runs the local Dev Tracker board and table matrix (#182) only.\n--space-tracker-only runs the Space Tracker matrix (#124) only.\n--space-motion-only runs the single Space motion/regression context instead of the full matrix.\nEnvironment: PLAYWRIGHT_MODULE (absolute package path), PLAYWRIGHT_EXECUTABLE_PATH, BUN_BIN");
    process.exit(0);
  }
  if (arg === "--static-only") options.staticOnly = true;
  else if (arg === "--shell-defects-only") options.shellDefectsOnly = true;
  else if (arg === "--fleet-only") options.fleetOnly = true;
  else if (arg === "--dev-tracker-only") options.devTrackerOnly = true;
  else if (arg === "--governor-only") options.governorOnly = true;
  else if (arg === "--flow-canvas-only") options.flowCanvasOnly = true;
  else if (arg === "--palette-only") options.paletteOnly = true;
  else if (arg === "--rail-icons-only") options.railIconsOnly = true;
  else if (arg === "--force-overflow") options.forceOverflow = true;
  else if (arg === "--space-motion-only") options.spaceMotionOnly = true;
  else if (arg === "--space-views-only") options.spaceViewsOnly = true;
  else if (arg === "--space-tracker-only") options.spaceTrackerOnly = true;
  else if (arg === "--queues-only") options.queuesOnly = true;
  else if (arg === "--visual-only") options.visualOnly = true;
  else if (arg === "--login-only") options.loginOnly = true;
  else if (arg === "--art-root" && process.argv[i + 1]) options.artRoot = resolve(process.argv[++i]);
  else if ((arg === "--output" || arg === "--baseline") && process.argv[i + 1]) options[arg === "--output" ? "output" : "baseline"] = resolve(process.argv[++i]);
  else throw new Error(`Unknown or incomplete argument: ${arg}`);
}

if ([options.fleetOnly, options.shellDefectsOnly, options.governorOnly, options.devTrackerOnly, options.flowCanvasOnly, options.paletteOnly, options.railIconsOnly, options.spaceMotionOnly, options.spaceViewsOnly, options.spaceTrackerOnly, options.staticOnly, options.loginOnly, options.visualOnly, options.queuesOnly].filter(Boolean).length > 1) throw new Error("Choose only one focused probe mode");
if (options.artRoot && !options.spaceViewsOnly) throw new Error("--art-root requires --space-views-only");

if (options.visualOnly && options.forceOverflow) throw new Error("--force-overflow has no overflow control in --visual-only; remove --force-overflow or choose a probe that checks overflow");

async function findPlaywright() {
  const require = createRequire(join(root, "package.json"));
  if (process.env.PLAYWRIGHT_MODULE) {
    if (!isAbsolute(process.env.PLAYWRIGHT_MODULE)) throw new Error("PLAYWRIGHT_MODULE must be an absolute package or module path");
    return require.resolve(process.env.PLAYWRIGHT_MODULE);
  }
  for (const name of ["playwright", "playwright-core"]) {
    try { return require.resolve(name); } catch { /* try an existing npm runner install */ }
  }
  // Only the known npm runner cache, one directory deep. Never scan an agent home.
  const cache = join(homedir(), ".npm", "_npx");
  const entries = await readdir(cache, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 256)) {
    for (const name of ["playwright", "playwright-core"]) {
      try { return require.resolve(join(cache, entry.name, "node_modules", name)); } catch { /* next existing package */ }
    }
  }
  throw new Error("No Playwright install found. Set PLAYWRIGHT_MODULE to an existing absolute package path; this probe does not install browsers or dependencies.");
}

// Probe-only fixture: six long tabs, real plugin actions, and kit surfaces absent from the demo.
function fixturePanel(host) {
  const { ui } = host;
  const mount = ui.h("div", { "data-ui-check": "fixture" });
  host.mount.append(mount);
  mount.dataset.themeBg = host.theme.tokens["--acon-bg"];
  host.onTheme(({ mode, tokens }) => {
    mount.dataset.themeEvent = mode;
    mount.dataset.themeBg = tokens["--acon-bg"];
  });
  installWorkerProbe(host, mount);
  host.snapshot({ panel: "fixture-read" }).then((result) => { mount.dataset.readOk = String(result.fixtureRead === true); }, () => { mount.dataset.readOk = "false"; });
  let panel = "notes";
  let selected;
  host.onSnapshot((snapshot) => {
    const notes = snapshot.notes ?? [];
    const note = notes.find((item) => item.id === selected);
    const remove = (item) => ui.h("button", { type: "button", class: "btn danger", text: "Delete note...", onclick: () => host.action({ action: "delete", id: item.id }) });
    if (note) {
      mount.replaceChildren(ui.detail({
        kind: "Proposed knowledge note", title: note.title, state: { text: "Awaiting review", tone: "warn" }, whoseMove: "you",
        actions: [remove(note), ui.h("button", { type: "button", class: "btn", text: "Back to all notes", onclick: () => host.navigate(host.tool, panel) })],
        summary: "Review the proposed change and its source before choosing the next action. <script> is text here.",
        provenance: [{ label: "Source", value: "An extended fixture source description", at: "2026-10-31T00:00:00Z" }],
        sections: [{ title: "Additional context and supporting information", body: "This section starts collapsed and can be opened with the keyboard." }],
        footer: ["fixture: note provenance and revision metadata", note.id],
      }));
      return;
    }
    const rows = ui.rows(notes, (item) => ui.row({ title: item.title, sub: "Waiting for a review of the proposed change", onOpen: () => host.navigate(host.tool, panel, { id: item.id }), chip: { text: "Pending" }, verbs: [remove(item)] }));
    const status = ui.row({ title: "The index is ready for the next search", sub: "No action is required", chip: { text: "Ready", tone: "ok" } });
    status.dataset.uiCheck = "status-only";
    const form = ui.form([{ name: "reason", label: "Reason for this proposed update", required: true }], { label: "Save review reason", primary: true }, () => host.toast("Fixture reason saved"));
    form.dataset.uiCheck = "form";
    const metrics = ui.h("section", { "data-ui-check": "metrics" },
      ui.table({ caption: "Weights by holding with drift from target", columns: [{ key: "name", label: "Holding" }, { key: "current", label: "Current", align: "end", format: "percent" }, { key: "target", label: "Target", align: "end", format: "percent" }, { key: "drift", label: "Drift", align: "end", format: "number" }],
        rows: [{ name: "Long-duration government bonds", current: 38.5, target: 40, drift: -1.5 }, { name: "Equities", current: 51.2, target: 50, drift: 1.2 }, { name: "Cash", current: 10.3, target: 10, drift: 0.3 }] }),
      ui.bars({ caption: "Current versus target weight (%)", max: 100, items: [{ label: "Long-duration government bonds", value: 38.5, target: 40 }, { label: "Equities", value: 51.2, target: 50 }, { label: "Cash", value: 10.3, target: 10 }] }),
      ui.spark({ caption: "Daily usage", values: [3, 5, 4, 8, 6, 9, 12, 10, 14, 13] }));
    const text = "# Review fixture <b>draft</b>\n\nFirst paragraph that a reviewer comments on.\nIt continues on a second line.\n\nSecond paragraph.\n";
    const review = ui.h("section", { "data-ui-check": "review" }, ui.review({
      doc: { kind: "prose", path: "fixture.md", text, contentHash: "0".repeat(64) },
      threads: [
        { id: "q", author: "fixture", at: "2026-11-02T00:00:00Z", body: "Placed by quote.", anchor: { path: "fixture.md", selectors: [{ kind: "textQuote", exact: "Second paragraph.", prefix: "", suffix: "" }] } },
        { id: "u", author: "fixture", at: "2026-11-02T00:00:00Z", body: "Unplaced.", anchor: { path: "fixture.md", selectors: [{ kind: "textQuote", exact: "deleted text", prefix: "", suffix: "" }] } },
      ],
      onComment: (c) => { review.dataset.lastComment = JSON.stringify(c); },
    }));
    // #115: a pages document (demo assets), one region thread on page 2 and one on a page the deck no longer has.
    const pagesReview = ui.h("section", { "data-ui-check": "review-pages" }, ui.review({
      doc: { kind: "pages", path: "slides/deck.tex", pages: [1, 2, 3].map((n) => ({ asset: "figure.png", width: 1600, height: 900, label: `Slide ${n}` })) },
      threads: [
        { id: "pr", author: "fixture", at: "2026-11-02T00:00:00Z", body: "Region note.", anchor: { path: "slides/deck.tex", selectors: [{ kind: "page", page: 2, rect: [0.1, 0.2, 0.6, 0.7] }] } },
        { id: "pm", author: "fixture", at: "2026-11-02T00:00:00Z", body: "Missing page.", anchor: { path: "slides/deck.tex", selectors: [{ kind: "page", page: 9 }] } },
      ],
      onComment: (c) => { pagesReview.dataset.lastComment = JSON.stringify(c); },
    }));
    const visual = ui.h("section", { "data-ui-check": "visual" },
      ui.visual({ kind: "mermaid", title: "Fixture flow", source: "flowchart LR\n  A[Draft] --> B{Review}\n  B -->|ok| C[Ship]" }),
      ui.visual({ kind: "comparison", title: "Fixture options", options: [{ title: "First option with a longer name", pros: ["fast"], cons: ["new"], recommended: true }, { title: "Second", summary: "Kept for comparison" }] }),
      ui.visual({ kind: "beforeAfter", caption: "Fixture change", before: { text: "old <b>text</b>" }, after: { text: "new text" } }),
      ui.visual({ kind: "mermaid", title: "Fixture broken", source: "flowchart LR\n  A -->" }));
    mount.replaceChildren(rows ?? ui.empty("No pending notes"), ui.rows([status], (item) => item), ui.notice("These records are isolated browser-check fixtures."), form, metrics, review, pagesReview, visual);
  });
  return { show(id, params) { panel = id; selected = params?.id; }, hide() {}, destroy() { mount.remove(); } };
}

function serverSource(home) {
  return `import { startServer } from ${JSON.stringify(pathToFileURL(join(root, "src", "server.ts")).href)};
import fleetPlugin from ${JSON.stringify(pathToFileURL(join(root, "test", "fixtures", "fleet-plugin.ts")).href)};
import { createDemoPlugin } from ${JSON.stringify(pathToFileURL(join(root, "test", "fixtures", "demo-plugin.ts")).href)};
import { trackerFixture } from ${JSON.stringify(pathToFileURL(join(root, "scripts", "ui-check-dev-tracker.mjs")).href)};
import { fixtureGovernor } from ${JSON.stringify(pathToFileURL(join(root, "test", "fixtures", "govern", "plugin.ts")).href)};
import { loadAssetPacks } from ${JSON.stringify(pathToFileURL(join(root, "src", "assets.ts")).href)};
import { loadPets } from ${JSON.stringify(pathToFileURL(join(root, "src", "pets.ts")).href)};
import { writeAssetPack, pngImage } from ${JSON.stringify(pathToFileURL(join(root, "test", "fixtures", "asset-pack.ts")).href)};
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const home = ${JSON.stringify(home)};
const artRoot = ${JSON.stringify(options.artRoot)};
const assetsDir = artRoot ? join(artRoot,"assets") : join(home,"console","assets");
const petsDir = artRoot ? join(artRoot,"pets") : join(home,"console","pets");
if(!artRoot) {
const packDir = writeAssetPack(assetsDir,"office",{images:{floor:"floor.png",desk:"desk.png",wall:"wall.png",board:"board.png",shelf:"shelf.png"},models:{desk:"desk.glb",shelf:"desk.glb",board:"desk.glb"}});
for (const name of ["wall","board","shelf"]) writeFileSync(join(packDir,name+".png"),pngImage(8,8));
const petDir = join(petsDir,"fixture-pet");
mkdirSync(petDir,{recursive:true});
writeFileSync(join(petDir,"pet.json"),JSON.stringify({id:"fixture-pet",displayName:"Fixture pet",spriteVersionNumber:2,spritesheetPath:"spritesheet.png"}));
writeFileSync(join(petDir,"spritesheet.png"),pngImage(8,11));
}
mkdirSync(join(home,"console","logs"), {recursive:true,mode:0o700});
writeFileSync(join(home,"console","logs","principal.jsonl"), JSON.stringify({time:"2026-11-01T00:00:00.000Z",principal:"fixture-audit",tool:"demo.read",plugin:"demo",outcome:"ok",latencyMs:1})+"\\n", {mode:0o600});
const {pets,problems:petProblems} = loadPets([petsDir]);
const {packs:assetPacks,problems:assetProblems} = loadAssetPacks([assetsDir]);
if(petProblems.length || assetProblems.length || (!artRoot && pets.length!==1) || assetPacks.length!==1) throw new Error("Synthetic fixture packages failed validation: "+[...petProblems,...assetProblems].join("; "));
async function entry(tool) {
const plugin = createDemoPlugin(tool, {queues: tool === "demo"});
if(tool==="echo") {plugin.manifest.title="Echo";plugin.manifest.capabilities={space:true};plugin.manifest.commands=[];}
plugin.manifest.capabilities.reads=["fixture-read"];
plugin.manifest.pollMs=2000;
plugin.manifest.panels = [
  {id:"notes",title:"Notes and proposed changes"}, {id:"log",title:"Activity and provenance log"},
  {id:"lint",title:"Lint findings and suggested repairs"}, {id:"graph",title:"Knowledge graph relationships"},
  {id:"review",title:"Items awaiting a personal review"}, {id:"archive",title:"Archived decisions and reference notes"}
];
const provider = await plugin.open({home,log:()=>{}});
provider.assets = {js:${JSON.stringify(`const installWorkerProbe = ${installWorkerProbe.toString()}; export const worker = ${workerEntry.toString()}; export default ${fixturePanel.toString()};`)}};
const snapshot = provider.snapshot.bind(provider);
provider.snapshot = async (input) => {
  if (input.panel === "fixture-read") return {fixtureRead:true};
  const result = await snapshot(input);
  if (result.scene) return {...result,scene:{...result.scene,groups:result.scene.groups.map((group)=>({...group,title:tool==="echo"?"Echo "+group.title:group.title}))}};
  if (result.notes) return {...result,notes:result.notes.map((note)=>({...note,title:note.title+" with additional review context"}))};
  return result;
};
return {tool,file:"ui-check-fixture.json",status:"ready",manifest:plugin.manifest,provider};
}
async function makeServer(packed) {return startServer({plugins:[await entry("demo"),await entry("echo")],pets,petProblems,assetPacks:packed?assetPacks:[],assetProblems,version:"ui-check",home,pluginsDir:home,log:()=>{},idleMs:15*60*1000});}
const server = await makeServer(true);
const fallback = await makeServer(false);
let fleet;
async function fleetTicket() {
  fleet ??= startServer({ plugins:[{ tool:"ahub", file:"fleet-fixture", status:"ready", manifest:fleetPlugin.manifest,
    provider:await fleetPlugin.open({ home, log:()=>{} }) }], version:"ui-check", home, pluginsDir:home, log:()=>{}, idleMs:false });
  emit(fleet);
}
let tracker;
async function trackerTicket() {
  tracker ??= await trackerFixture(join(home, "dev-tracker"));
  emit(tracker);
}
let governor;
async function governorTicket() {
  if (!governor) {
    const plugin = fixtureGovernor();
    const provider = await plugin.open({ home, log:()=>{} });
    governor = await startServer({ plugins:[{ tool:"govern", file:"usage-fixture", status:"ready", manifest:plugin.manifest, provider }],
      version:"ui-check", home, pluginsDir:home, log:()=>{}, idleMs:15*60*1000 });
  }
  emit(governor);
}
const emit = (source=server) => console.log(JSON.stringify({url:source.issue(),origin:source.origin}));
emit();
let input="";
process.stdin.on("data",(chunk)=>{input+=chunk.toString();let end;while((end=input.indexOf("\\n"))>=0){const line=input.slice(0,end);input=input.slice(end+1);if(line==="ticket")emit();else if(line==="fallback")emit(fallback);else if(line==="governor")void governorTicket();else if(line==="fleet")void fleetTicket();else if(line==="tracker")void trackerTicket();}});
for (const signal of ["SIGTERM","SIGINT"]) process.on(signal,()=>{void Promise.all([server.stop(),fallback.stop(),governor?.stop(),fleet?.stop(),tracker?.stop()]).finally(()=>process.exit(0));});`;
}

let child;
let browser;
let scratch;
let childLines;
let cleanupPromise;
const originalTmpdir = process.env.TMPDIR;
async function cleanup() {
  cleanupPromise ??= (async () => {
    await browser?.close().catch(() => {});
    childLines?.close();
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([new Promise((done) => child.once("exit", done)), new Promise((done) => setTimeout(done, 2000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    if (originalTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = originalTmpdir;
    if (scratch) await rm(scratch, { recursive: true, force: true });
  })();
  return cleanupPromise;
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { void cleanup().finally(() => process.exit(signal === "SIGINT" ? 130 : 143)); });

const report = {
  schema: 1, mode: options.fleetOnly ? "fleet-only" : options.governorOnly ? "governor-only" : options.devTrackerOnly ? "dev-tracker-only" : options.staticOnly ? "static-only" : options.loginOnly ? "login-only" : options.spaceMotionOnly ? "space-motion-only" : options.queuesOnly ? "queues-only" : "full", startedAt: new Date().toISOString(), matrix: { widths: [375, 768, 1024, 1440], themes: ["light", "dark"], textPercent: [100, 200] },
  supplementalMatrix: { widths: [320], themes: ["light", "dark"], textPercent: [100], view: "space-fallback" },
  miniPopout: { width: 320, height: 440, themes: ["light", "dark"], textPercent: [100, 200] }, miniFallback: { width: 375, theme: "light", textPercent: 100, pet: "off", pack: false },
  forceOverflow: options.forceOverflow, baseline: options.baseline, captures: [], findings: [], spaceChecks: [], workerChecks: [],
  screenReader: { status: "not_run", reason: "This browser probe does not run VoiceOver or establish screen-reader announcements. Record the separate macOS Safari pass in the PR." },
};

async function startFixture(env) {
  child = spawn(process.env.BUN_BIN ?? "bun", ["--eval", serverSource(join(scratch, "agenthub"))], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
  const messages = [];
  const waiting = [];
  childLines = createInterface({ input: child.stdout });
  childLines.on("line", (line) => {
    try { const message = JSON.parse(line); if (message.url) (waiting.shift() ?? ((value) => messages.push(value)))(message); } catch { /* only JSON ticket messages matter */ }
  });
  child.on("error", (error) => { stderr += error.message; });
  const next = () => new Promise((done, reject) => {
    if (messages.length) { done(messages.shift()); return; }
    const finish = (value) => { clearTimeout(timer); done(value); };
    const timer = setTimeout(() => { const index = waiting.indexOf(finish); if (index >= 0) waiting.splice(index, 1); reject(new Error(`Fixture server did not issue a ticket: ${stderr || "no output"}`)); }, 10000);
    waiting.push(finish);
  });
  const first = await next();
  let initial = first;
  return async (fallback = false) => { if (initial && !fallback) { const value = initial; initial = null; return value; } child.stdin.write((fallback === "fleet" || fallback === "tracker" || fallback === "governor" ? fallback : fallback ? "fallback" : "ticket") + "\n"); return next(); };
}

async function settle(page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function checkSkipKeyboard(page) {
  await page.locator("#main").focus();
  let reached = false;
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Shift+Tab");
    reached = await page.locator(".skip").evaluate((el) => document.activeElement === el);
    if (reached) break;
  }
  const visible = reached && await page.locator(".skip").evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
  });
  const findings = visible ? [] : [{ kind: "skip-link-focus", detail: "Keyboard traversal did not reveal a fully visible skip link" }];
  if (reached) {
    await page.keyboard.press("Enter");
    if (!(await page.locator("#main").evaluate((el) => document.activeElement === el))) findings.push({ kind: "skip-link-target", detail: "Activating the skip link did not focus main" });
  }
  await page.locator("#main").focus();
  return findings;
}

// Runs in the browser. Layout checks use actual rendered boxes; intentional tab scrolling is exempt.
function measurePage() {
  const findings = [];
  const fonts = {};
  const shown = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && !el.closest("[hidden],.space-roster");
  };
  const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : el.className ? `.${String(el.className).trim().replace(/\s+/g, ".")}` : ""}`;
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) findings.push({ kind: "horizontal-scroll", detail: `Document width ${document.documentElement.scrollWidth} exceeds viewport ${document.documentElement.clientWidth}` });
  // Hidden-until-focused controls must be completely offscreen, even by a fraction of a pixel.
  // Pairwise overlap tolerance cannot establish this accessibility invariant.
  const skip = document.querySelector(".skip");
  if (!skip) findings.push({ kind: "skip-link-missing", detail: "No skip-to-content link" });
  else if (document.activeElement !== skip) {
    const box = skip.getBoundingClientRect();
    if (box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth) findings.push({ kind: "skip-link-visible", detail: `Unfocused skip link intersects viewport: top ${box.top}, bottom ${box.bottom}` });
  }
  const dialog = document.querySelector("dialog[open]");
  const sheet = document.querySelector("#sheet:not([hidden])");
  const surface = dialog ?? sheet ?? document.querySelector("#app");
  const textSelectors = [".queue-selector summary", ".queue-item-title", ".queue-form .answer-label", ".queue-navigation .btn", ".search-label", ".row-title", ".row-sub", ".tab[aria-selected='true']", ".opt-title", ".opt-sub", ".sheet-head h2", ".ui-detail-head h2", ".space-actor strong", ".space-card-label", ".space-zone h2", ".space-roster-actor", ".space-roster-zone", ".space-roster-link"];
  for (const selector of textSelectors) {
    for (const el of surface.querySelectorAll(selector)) {
      if (!shown(el)) continue;
      // Compact name tags intentionally clamp; the full name is checked in the actor popover.
      if (el.matches(".space-actor-name")) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((rect) => rect.width && rect.height);
      let ancestor = el;
      const ownStyle = getComputedStyle(el);
      let clipped = (el.scrollWidth > el.clientWidth + 1 && ["hidden", "clip"].includes(ownStyle.overflowX)) ||
        (el.scrollHeight > el.clientHeight + 1 && ["hidden", "clip"].includes(ownStyle.overflowY));
      while (ancestor && surface.contains(ancestor)) {
        const style = getComputedStyle(ancestor);
        // Content beyond this scroll viewport is reachable by scrolling, not clipped text.
        // Keep checking its own card/zone bounds up to this boundary; viewport containment
        // is checked separately by checkRoomSurface.
        if (ancestor.classList.contains("space-scroll") && ["auto", "scroll"].includes(style.overflowX)) break;
        const clipsX = ["hidden", "clip"].includes(style.overflowX);
        const clipsY = ["hidden", "clip"].includes(style.overflowY);
        if (clipsX || clipsY) {
          const box = ancestor.getBoundingClientRect();
          if (rects.some((rect) => (clipsX && (rect.left < box.left - 1 || rect.right > box.right + 1)) ||
            (clipsY && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)))) clipped = true;
        }
        ancestor = ancestor.parentElement;
      }
      if (clipped) findings.push({ kind: "clipped-text", detail: describe(el), text: el.textContent.slice(0, 160) });
    }
  }
  const visibleBox = (el) => {
    const rect = el.getBoundingClientRect();
    const box = { left: Math.max(0, rect.left), right: Math.min(innerWidth, rect.right), top: Math.max(0, rect.top), bottom: Math.min(innerHeight, rect.bottom) };
    for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor); const clip = ancestor.getBoundingClientRect();
      if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) { box.left = Math.max(box.left, clip.left); box.right = Math.min(box.right, clip.right); }
      if (["hidden", "clip", "auto", "scroll"].includes(style.overflowY)) { box.top = Math.max(box.top, clip.top); box.bottom = Math.min(box.bottom, clip.bottom); }
    }
    return box;
  };
  const controls = [...surface.querySelectorAll("button,input,textarea,select,a,summary,[role='button']")].filter((el) => {
    if (!shown(el)) return false;
    const box = visibleBox(el);
    return box.right > box.left && box.bottom > box.top;
  });
  for (let i = 0; i < controls.length; i += 1) for (let j = i + 1; j < controls.length; j += 1) {
    const a = controls[i]; const b = controls[j];
    if (a.contains(b) || b.contains(a)) continue;
    // Projected 3D targets retain depth occlusion; their screen projection and keyboard order
    // are checked separately. CSS Room billboards keep the strict overlap check.
    if (a.closest("[data-space-view='3d'] .space-plane") && b.closest("[data-space-view='3d'] .space-plane")) continue;
    const ar = visibleBox(a); const br = visibleBox(b);
    if (Math.min(ar.right, br.right) - Math.max(ar.left, br.left) > 2 && Math.min(ar.bottom, br.bottom) - Math.max(ar.top, br.top) > 2) findings.push({ kind: "overlapping-controls", detail: `${describe(a)} overlaps ${describe(b)}` });
  }
  const fontSelectors = ["h1.lead", ".row-title", ".row-sub", ".tab", ".btn", ".chip", ".opt-title", ".opt-sub", ".ui-detail-head h2", ".ui-detail-kind", ".ui-detail-summary", ".ui-provenance", ".ui-detail-section > summary", ".ui-detail-footer", ".ui-field", "#confirm-title", "#palette-input", ".space-actor strong", ".space-card-label", ".space-zone h2", ".space-roster-actor", ".space-roster-zone", ".space-roster-link"];
  for (const selector of fontSelectors) [...surface.querySelectorAll(selector)].filter(shown).forEach((el, i) => { fonts[`${selector}#${i}`] = Number.parseFloat(getComputedStyle(el).fontSize); });
  return { findings, fonts, rootFontSize: Number.parseFloat(getComputedStyle(document.documentElement).fontSize), documentWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth };
}

async function checkTabs(page, requireLast = false) {
  return page.evaluate((last) => {
    const tabs = document.querySelector("#tabs");
    const active = tabs.querySelector(".tab[aria-selected='true']");
    if (!active || tabs.hidden) return [{ kind: "tabs-missing", detail: "No active fixture tab" }];
    const findings = [];
    const box = tabs.getBoundingClientRect(); const current = active.getBoundingClientRect();
    if (current.left < box.left - 1 || current.right > box.right + 1 || current.top < box.top - 1 || current.bottom > box.bottom + 1) findings.push({ kind: "active-tab-clipped", detail: active.textContent });
    if (last && active !== tabs.querySelector(".tab:last-child")) findings.push({ kind: "last-tab-inactive", detail: active.textContent });
    // Hit-test the label with pointer-transparent overlays and visible pseudo-elements enabled.
    // Pseudo-elements hit as their originating element, so a fade on the tab row is detected too.
    const range = document.createRange();
    range.selectNodeContents(active);
    const labelRects = [...range.getClientRects()].filter((rect) => rect.width && rect.height);
    const sheet = [...document.styleSheets].find((item) => { try { return Boolean(item.cssRules); } catch { return false; } });
    if (!sheet || !labelRects.length) findings.push({ kind: "tab-label-check", detail: "Cannot inspect the active tab label" });
    else {
      const marked = [];
      const rules = ["[data-ui-check-hit] { pointer-events: auto !important; }", "[data-ui-check-before]::before { pointer-events: auto !important; }", "[data-ui-check-after]::after { pointer-events: auto !important; }"];
      const start = sheet.cssRules.length;
      try {
        for (const rule of rules) sheet.insertRule(rule, sheet.cssRules.length);
        for (const el of document.querySelectorAll("body *")) {
          const box = el.getBoundingClientRect();
          if (!labelRects.some((rect) => box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top)) continue;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0) continue;
          const attrs = ["data-ui-check-hit"];
          for (const [pseudo, attr] of [["::before", "data-ui-check-before"], ["::after", "data-ui-check-after"]]) {
            const ps = getComputedStyle(el, pseudo);
            if (ps.content !== "none" && ps.content !== "normal" && ps.display !== "none" && ps.visibility === "visible" && Number(ps.opacity) > 0) attrs.push(attr);
          }
          for (const attr of attrs) el.setAttribute(attr, "");
          marked.push([el, attrs]);
        }
        let covered = false;
        for (const rect of labelRects) {
          for (let x = Math.floor(rect.left) + 1; x < rect.right && !covered; x += 2) {
            for (let y = Math.floor(rect.top) + 1; y < rect.bottom; y += 2) {
              const hit = document.elementFromPoint(x, y);
              if (!hit || !active.contains(hit)) { covered = true; break; }
            }
          }
        }
        if (covered) findings.push({ kind: "active-tab-label-covered", detail: active.textContent });
      } finally {
        for (const [el, attrs] of marked) for (const attr of attrs) el.removeAttribute(attr);
        while (sheet.cssRules.length > start) sheet.deleteRule(start);
      }
    }
    const before = tabs.querySelector(".tab:first-child").getBoundingClientRect().left < box.left - 1;
    const after = tabs.querySelector(".tab:last-child").getBoundingClientRect().right > box.right + 1;
    if ((before || after) && !tabs.classList.contains("has-overflow")) findings.push({ kind: "tab-overflow-indicator", detail: "Overflow exists without has-overflow" });
    for (const [hidden, className, pseudo] of [[before, "more-before", "::before"], [after, "more-after", "::after"]]) {
      if (!hidden) {
        if (tabs.classList.contains(className)) findings.push({ kind: "tab-overflow-indicator", detail: `No hidden tab at ${pseudo}, but the fade is on` });
        continue;
      }
      const style = getComputedStyle(tabs, pseudo);
      if (!tabs.classList.contains(className) || style.content === "none" || style.display === "none" || Number(style.opacity) === 0 || !(Number.parseFloat(style.width) > 0)) findings.push({ kind: "tab-overflow-indicator", detail: `Hidden edge has no visible ${pseudo} fade` });
    }
    return findings;
  }, requireLast);
}

/** Mini checks: pet sprite presence, Tab reaches every item verb/Open and footer button with visible focus, no /pets/ request without a pet. */
async function checkMini(page, resources, withPet) {
  await page.evaluate(() => { location.hash = "#/local/mini"; });
  await page.locator("#view-mini:not([hidden]) #mini-lead").waitFor();
  await settle(page);
  const findings = await page.locator("#view-mini").evaluate((view, expectPet) => {
    const out = [];
    const sprite = view.querySelector(".mini-head .pet-sprite");
    if (expectPet) {
      // Shown means painted: a box, the sheet as its computed background, and no ancestor hiding, clipping to zero or fading it out.
      const problems = [];
      if (!sprite) problems.push("no sprite");
      else {
        sprite.scrollIntoView({ block: "nearest" });
        const box = sprite.getBoundingClientRect();
        const css = getComputedStyle(sprite);
        if (!(box.width >= 8 && box.height >= 8)) problems.push(`box ${box.width}x${box.height}`);
        if (!css.backgroundImage.includes("/pets/fixture-pet/sheet")) problems.push(`background ${css.backgroundImage.slice(0, 120)}`);
        if (css.visibility !== "visible" || sprite.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) === false) problems.push("not visible");
        for (let node = sprite; node && node !== document.documentElement; node = node.parentElement) {
          const s = getComputedStyle(node);
          if (Number(s.opacity) < 0.5) problems.push(`opacity ${s.opacity} on ${node.className || node.tagName}`);
          if (s.filter !== "none" && /opacity\(0|brightness\(0/.test(s.filter)) problems.push(`filter ${s.filter}`);
          if (s.clipPath !== "none") problems.push(`clip-path ${s.clipPath}`);
        }
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit !== sprite && !sprite.contains(hit) && !(css.pointerEvents === "none" && hit.contains(sprite))) problems.push(`covered by ${hit.tagName.toLowerCase()}.${hit.className}`);
      }
      if (problems.length) out.push({ kind: "mini-pet", detail: `Mini does not show the fixture pet sprite: ${problems.join("; ")}` });
    } else if (sprite || document.querySelector(".pet-sprite")) out.push({ kind: "mini-no-pet", detail: "Mini without a pet still renders a sprite" });
    if (!view.querySelector(".mini-item")) out.push({ kind: "mini-items", detail: "Fixture inbox items that need the person are missing from Mini" });
    return out;
  }, withPet);
  const targets = await page.locator("#view-mini .mini-verbs button, #view-mini .mini-foot button").evaluateAll((nodes) => nodes.map((n) => n.dataset.fid));
  if (!targets.length) findings.push({ kind: "mini-buttons", detail: "Mini has no item or footer buttons" });
  const reached = new Set();
  const unfocused = [];
  await page.locator("#mini-lead").evaluate((el) => { el.tabIndex = -1; el.focus(); el.removeAttribute("tabindex"); });
  for (let i = 0; i < targets.length + 4 && reached.size < targets.length; i += 1) {
    await page.keyboard.press("Tab");
    const now = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el?.closest("#view-mini") || !el.dataset.fid) return null;
      const css = getComputedStyle(el);
      return { fid: el.dataset.fid, visible: el.matches(":focus-visible") && css.outlineStyle !== "none" && Number.parseFloat(css.outlineWidth) > 0 };
    });
    if (!now) continue;
    reached.add(now.fid);
    if (!now.visible) unfocused.push(now.fid);
  }
  const missed = targets.filter((fid) => !reached.has(fid));
  if (missed.length) findings.push({ kind: "mini-keyboard", detail: `Tab did not reach: ${missed.join(", ")}` });
  if (unfocused.length) findings.push({ kind: "mini-focus-visible", detail: `No visible focus on: ${unfocused.join(", ")}` });
  if (withPet && !resources.some((entry) => entry.path === "/pets/fixture-pet/sheet" && entry.status === 200)) findings.push({ kind: "mini-pet", detail: "No successful /pets/fixture-pet/sheet response for the Mini sprite" });
  if (!withPet && resources.some((entry) => entry.path.startsWith("/pets/"))) findings.push({ kind: "mini-pet-request", detail: "Mini without a pet requested a /pets/ resource" });
  await page.evaluate(() => { document.activeElement?.blur(); document.querySelector("#view-mini .mini-head")?.scrollIntoView({ block: "start" }); });
  return findings;
}

/** Mini at the pop-out size popOutMini requests (320x440), rendered in the page; packed (with pet) or no-pack with the pet off. */
async function runMini(ticket, scenario, view, height, withPet) {
  const context = await browser.newContext({ viewport: { width: scenario.width, height }, colorScheme: scenario.theme, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const resources = [];
  page.on("pageerror", (error) => errors.push({ kind: "page-error", detail: error.message.slice(0, 500) }));
  page.on("console", (message) => { if (message.type() === "error") errors.push({ kind: "console-error", detail: message.text().slice(0, 500) }); });
  page.on("request", (request) => { const path = new URL(request.url()).pathname; if (path.startsWith("/pets/")) resources.push({ path }); });
  page.on("response", (response) => { const path = new URL(response.url()).pathname; if (path.startsWith("/pets/")) resources.push({ path, status: response.status() }); });
  const label = `${scenario.width}-${scenario.theme}-${scenario.textPercent}-${view}`;
  try {
    if (!withPet) await page.addInitScript(() => localStorage.setItem("acon.pet", JSON.stringify("off")));
    await page.goto((await ticket(!withPet)).url, { waitUntil: "networkidle" });
    await page.locator("#view-inbox .row-main").first().waitFor();
    await page.evaluate(({ theme, textPercent, force }) => {
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.fontSize = `${textPercent}%`;
      if (force) { const bad = document.createElement("div"); bad.style.width = "200vw"; bad.style.height = "1px"; bad.dataset.uiCheck = "forced-overflow"; document.body.append(bad); }
    }, { ...scenario, force: options.forceOverflow });
    await capture(page, scenario, view, await checkMini(page, resources, withPet));
  } catch (error) {
    report.findings.push({ capture: label, kind: "probe-error", detail: error.message.slice(0, 1000) });
  } finally {
    report.findings.push(...errors.map((error) => ({ capture: label, ...error })));
    await context.close();
  }
}

async function capture(page, scenario, view, extra = [], caret = "hide") {
  await settle(page);
  const metrics = await page.evaluate(measurePage);
  const key = `${scenario.width}-${scenario.theme}-${scenario.textPercent}-${view}`;
  const screenshot = `${key}.png`;
  const findings = [...metrics.findings, ...extra];
  const entry = { key, ...scenario, view, screenshot, ...metrics, findings };
  if (scenario.textPercent === 100 && baseline) {
    const previous = baseline.captures?.find((item) => item.key === key);
    if (!previous) findings.push({ kind: "baseline-missing", detail: `No baseline capture for ${key}` });
    else for (const [selector, size] of Object.entries(metrics.fonts)) {
      const old = previous.fonts?.[selector];
      if (typeof old === "number" && Math.abs(size - old) > 1) findings.push({ kind: "font-size-change", detail: `${selector}: ${old}px to ${size}px (allowed delta 1px)` });
    }
  }
  await page.screenshot({ path: join(options.output, screenshot), fullPage: true, caret });
  report.captures.push(entry);
  report.findings.push(...findings.map((finding) => ({ capture: key, ...finding })));
}

// Measure rendered text, including labels in narrow columns and controls in open dialogs.
function measureFleet() {
  const issues = [], pairs = {};
  const luminance = rgb => rgb.match(/[0-9]+/g).slice(0, 3).reduce((sum, channel, i) => {
    const c = Number(channel) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const root = document.querySelector("#view-fleet");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node; (node = walker.nextNode());) {
    const el = node.parentElement;
    if (!node.data.trim() || !el.getClientRects().length) continue;
    if (["null", "undefined"].includes(node.data.trim()))
      issues.push({ kind: "fleet-literal", detail: node.data.trim() + " in " + el.tagName });
    if (el.closest(".fleet-summary dt, .btn")) {
      for (const match of node.data.matchAll(/\S+/g)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rects = [...range.getClientRects()];
        if (rects.some(rect => rect.top >= rects[0].bottom))
          issues.push({ kind: "fleet-word-break", detail: match[0] });
      }
    }
    const fg = getComputedStyle(el).color;
    let bg = getComputedStyle(el).backgroundColor;
    for (let parent = el.parentElement; parent && bg === "rgba(0, 0, 0, 0)"; parent = parent.parentElement)
      bg = getComputedStyle(parent).backgroundColor;
    const pair = fg + " on " + bg;
    if (pair in pairs) continue;
    const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
    const ratio = (high + 0.05) / (low + 0.05);
    pairs[pair] = Number(ratio.toFixed(2));
    if (ratio < 4.5) issues.push({ kind: "fleet-contrast", detail: pair + " " + pairs[pair] });
  }
  return { issues, pairs };
}

async function runFleet(ticket) {
  report.fleetContrast = {};
  const scenarios = report.matrix.widths.flatMap(width => report.matrix.themes.flatMap(theme =>
    report.matrix.textPercent.map(textPercent => ({ width, theme, textPercent }))));
  for (const theme of report.matrix.themes) scenarios.push({ width: 1440, theme, textPercent: 100, maru: true });
  for (const scenario of scenarios) {
    const { width, theme, textPercent, maru } = scenario;
    const view = maru ? "fleet-maru" : "fleet";
    const key = width + "-" + theme + "-" + textPercent + "-" + view;
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: true, colorScheme: theme });
    const page = await context.newPage(), findings = [];
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => findings.push({ kind: "fleet-error", detail: error.message }));
    try {
      const inspect = async () => {
        const { issues, pairs } = await page.evaluate(measureFleet);
        findings.push(...issues);
        const palette = (maru ? "maru-" : "") + theme;
        Object.assign(report.fleetContrast[palette] ??= {}, pairs);
      };
      const url = new URL((await ticket("fleet")).url);
      if (maru) url.searchParams.set("palette", "maru");
      await page.goto(url.href);
      if (maru) await page.locator('html[data-palette="maru"]').waitFor();
      await page.locator('#areas a[href="#/local/fleet"]').click();
      await page.locator(".fleet-project").first().waitFor();
      await page.evaluate(({ textPercent, force }) => {
        document.documentElement.style.fontSize = textPercent + "%";
        if (force) {
          const label = document.querySelector(".fleet-summary dt");
          label.style.width = "1em";
          label.style.wordBreak = "break-all";
          const bad = document.createElement("div");
          bad.style.width = "200vw";
          bad.style.height = "1px";
          document.body.append(bad);
        }
      }, { textPercent, force: options.forceOverflow });
      await capture(page, scenario, view);
      await inspect();
      const search = page.locator("#fleet-search");
      await search.fill("operator");
      await search.press("Enter");
      await page.locator(".fleet-detail h2", { hasText: "riverside" }).waitFor();
      await inspect();
      await page.locator('[data-peer="operator"][data-verb="send"]').click();
      await page.locator("#fleet-compose textarea").fill("Review the smoke tests");
      await page.locator("#fleet-compose .primary").click();
      const preview = page.locator("#fleet-confirm");
      await preview.waitFor();
      if (!(await preview.textContent()).includes("run-two")) findings.push({ kind: "fleet-target", detail: "Missing target instance" });
      await capture(page, scenario, view + "-preview");
      await inspect();
      await preview.locator(".primary").click();
      await page.locator("#fleet-confirm pre", { hasText: "signed-in operator" }).waitFor();
      await preview.locator(".primary").click();
      const changed = preview.locator("pre", { hasText: "Updated delivery plan" });
      await changed.waitFor();
      const text = await changed.textContent();
      if (!text.includes("Something changed since the preview. Review it again.") || !text.includes("Review the smoke tests")
          || text.includes("signed-in operator") || !await preview.locator(".primary").isDisabled())
        findings.push({ kind: "fleet-drift", detail: "Changed preview did not replace the old challenge or require fresh confirmation" });
      await preview.locator("input").fill("send");
      await preview.locator(".primary").click();
      await page.locator(".fleet-result", { hasText: "Accepted send on p2" }).waitFor();
      await inspect();
    } finally {
      // Include errors raised during teardown and checks made after the final screenshot.
      try { await context.close(); }
      finally { report.findings.push(...findings.map(finding => ({ capture: key, ...finding }))); }
    }
  }
}

async function runQueues(ticket) {
  for (const width of report.matrix.widths) for (const theme of report.matrix.themes) for (const textPercent of report.matrix.textPercent) {
    const scenario = { width, theme, textPercent };
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: true, colorScheme: theme });
    const page = await context.newPage();
    const findings = [];
    page.on("pageerror", (error) => findings.push({ kind: "queues-page-error", detail: error.message }));
    const readOnly = width === 375 && theme === "dark" && textPercent === 200;
    try {
      if (readOnly) await page.route("**/tools", async (route) => {
        const response = await route.fetch();
        await fulfillSnapshotFixture(route, response, { ...await response.json(), readOnly: true });
      });
      await page.goto((await ticket()).url);
      const inbox = page.locator('#areas a[href="#/local/inbox"]');
      const queues = page.locator('#areas a[href="#/local/queues"]');
      await queues.waitFor();
      const inboxBefore = await inbox.textContent();
      await page.evaluate(({ theme, textPercent }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.style.fontSize = `${textPercent}%`;
      }, scenario);
      await queues.click();
      const view = page.locator("#view-queues");
      const title = view.locator(".queue-item-title");
      await title.waitFor();
      if ((await view.textContent()).includes("null")) findings.push({ kind: "queues-placeholder", detail: "A missing field rendered a placeholder" });
      const selector = view.locator(".queue-selector summary");
      if (!(await selector.textContent()).includes("Abstract screening")) findings.push({ kind: "queues-picker", detail: "The current queue label is missing" });
      if (options.forceOverflow) await page.evaluate(() => {
        // Match the existing document-level control. This stays in place during fixture refreshes.
        const bad = document.createElement("div");
        bad.style.width = "200vw";
        bad.style.height = "1px";
        bad.dataset.uiCheck = "forced-overflow";
        document.body.append(bad);
      });
      const short = await view.locator("select, button, .answer-opt, summary").evaluateAll((controls) => controls
        .filter((el) => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44)
        .map((el) => `${el.textContent.trim()} (${el.getBoundingClientRect().height}px)`));
      if (short.length) findings.push({ kind: "queues-touch-target", detail: short.join(", ") });
      if (await view.locator(".answer-submit").isDisabled() !== readOnly) findings.push({ kind: "queues-read-only", detail: "Submit availability disagrees with node status" });
      if (await inbox.textContent() !== inboxBefore) findings.push({ kind: "queues-inbox-badge", detail: "Opening the queue changed the inbox badge" });
      if (await view.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) findings.push({ kind: "queue-horizontal-overflow", detail: "Queue content is wider than the view" });
      await capture(page, scenario, "queues", findings);
      if (!options.forceOverflow && width === 768 && theme === "light" && textPercent === 100) {
        await selector.focus();
        await page.keyboard.press("Enter");
        await view.getByRole("button", { name: "Demo · Abstract screening" }).waitFor();
        await page.keyboard.press("Enter");
        await title.focus();
        await page.keyboard.press("2");
        const focus = await view.getByRole("radio", { name: "Exclude" }).evaluate((radio) => {
          const style = getComputedStyle(radio);
          return radio === document.activeElement && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2;
        });
        if (!focus) throw new Error("Numeric selection did not give its option visible keyboard focus");
        await page.keyboard.press("Enter");
        await view.locator(".answer-error").filter({ hasText: "Fixture label was refused." }).waitFor();
        if (!(await view.getByRole("radio", { name: "Exclude" }).isChecked())) throw new Error("A refused submission discarded the draft");
        await page.keyboard.press("1");
        await page.keyboard.press("Enter");
        await view.getByRole("heading", { name: "Review the second abstract" }).waitFor();
        await view.getByText("1 / 3 completed").waitFor();
        await page.keyboard.press("u");
        await view.getByRole("heading", { name: "Screen the first abstract" }).waitFor();
        await view.getByText("0 / 3 completed").waitFor();
        await page.keyboard.press("j");
        await view.getByRole("heading", { name: "Review the second abstract" }).waitFor();
        await view.locator(".ui-review-doc").waitFor();
        const commentControls = await view.locator(".ui-review-doc button").count();
        if (commentControls) throw new Error("Queue evidence exposed review comment controls");
        await page.keyboard.press("k");
        await view.getByRole("heading", { name: "Screen the first abstract" }).waitFor();
        await page.keyboard.press("s");
        await view.getByRole("heading", { name: "Review the second abstract" }).waitFor();
        await page.keyboard.press("j");
        await view.getByRole("heading", { name: "Screen the third abstract" }).waitFor();
        report.queueKeyboard = { passed: true, visibleFocus: true, refusalDraft: true, submitAndAdvance: true, undo: true, skip: true, pagination: true };
      }
    } catch (error) {
      report.findings.push({ capture: `${width}-${theme}-${textPercent}-queues`, kind: "queues-probe", detail: error.message.slice(0, 1250) });
    } finally { await context.close(); }
  }
}

async function waitSpacePoll(page) {
  const responses = await Promise.all(["demo", "echo"].map((tool) => page.waitForResponse((response) => {
    if (new URL(response.url()).pathname !== `/p/${tool}/snapshot` || response.request().method() !== "POST") return false;
    try { return response.request().postDataJSON().panel === "space"; } catch { return false; }
  }, { timeout: 12000 })));
  await Promise.all(responses.map((response) => response.finished()));
  await settle(page);
  return responses.flatMap((response) => response.status() === 200 ? [] : [{ kind: "space-poll-failed", detail: `${new URL(response.url()).pathname}: ${response.status()}` }]);
}

// The scene is the only Room scroll region. This check stays under the shell CSP.
async function checkRoomSurface(page) {
  return page.locator("#view-space").evaluate((view) => {
    const findings = [];
    const scroll = view.querySelector(".space-scroll"), content = view.querySelector(".space-content");
    if (!scroll || !content) return [{ kind: "space-room-viewport", detail: "Room scene scroller or content is missing" }];
    const box = scroll.getBoundingClientRect(), viewBox = view.getBoundingClientRect();
    const main = view.closest("main"), bottomPadding = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
    const columnBottom = view.closest(".column")?.getBoundingClientRect().bottom ?? innerHeight;
    if (document.documentElement.scrollWidth > innerWidth + 1 || document.documentElement.scrollHeight > innerHeight + 1) findings.push({ kind: "space-room-page-scroll", detail: `Page ${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight} exceeds ${innerWidth}x${innerHeight}` });
    if (box.left < -1 || box.right > innerWidth + 1 || box.top < -1 || box.bottom > innerHeight + 1 || box.width < viewBox.width - 2 || columnBottom - box.bottom > bottomPadding + 3) findings.push({ kind: "space-room-viewport", detail: `Scene box ${JSON.stringify({ left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width })}, Room width ${viewBox.width}` });
    for (const element of [view.closest(".column"), main, view, content].filter(Boolean)) {
      const css = getComputedStyle(element);
      if ((["auto", "scroll"].includes(css.overflowY) && element.scrollHeight > element.clientHeight + 1) || (["auto", "scroll"].includes(css.overflowX) && element.scrollWidth > element.clientWidth + 1)) findings.push({ kind: "space-room-nested-scroll", detail: `${element.tagName.toLowerCase()}.${element.className} scrolls outside the scene` });
    }
    if (!content.contains(view.querySelector(".space-view-bar"))) findings.push({ kind: "space-room-controls", detail: "Scene style controls are outside Room content" });
    const alternative = view.querySelector(".space-room-text-view");
    if (!alternative || alternative.offsetParent === null) findings.push({ kind: "space-text-alternative", detail: "Room has no visible Team text alternative" });
    const actors = [...view.querySelectorAll(".space-actor")];
    if (view.dataset.spaceView !== "3d") {
      for (const actor of actors) {
        const name = actor.querySelector(".space-actor-name"), css = name && getComputedStyle(name);
        const width = actor.offsetWidth, bound = 144 * (Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 14);
        if (!name || actor.querySelector(".row-sub,.space-marks") || width > bound + 1) findings.push({ kind: "space-compact-avatar", detail: `${actor.dataset.key}: width ${width}, expanded card content present` });
        if (name && css && name.getBoundingClientRect().height > Number.parseFloat(css.lineHeight) * 2 + 1) findings.push({ kind: "space-name-tag", detail: `${actor.dataset.key}: name exceeds two lines` });
      }
      const buttons = [...view.querySelectorAll(".space-actor,.space-card")];
      for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) {
        const a = buttons[i].getBoundingClientRect(), b = buttons[j].getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) findings.push({ kind: "space-room-billboard-overlap", detail: `${buttons[i].dataset.key} overlaps ${buttons[j].dataset.key}` });
      }
    }
    return findings;
  });
}

async function checkRoomPopover(page) {
  const findings = [];
  const popup = page.locator(".space-actor-popover:not([hidden])");
  const actor = page.locator(".space-actor[data-key='demo:claude']");
  try {
    // Start from no popover (#131): earlier steps can leave the pointer resting on another avatar, whose hover
    // popover (hoverable by design) then covers this one at narrow widths with large text.
    await page.mouse.move(0, 0);
    await page.locator(".space-actor-popover").waitFor({ state: "hidden" });
    await actor.hover(); await popup.waitFor();
    const hover = await popup.evaluate((node) => { const box = node.getBoundingClientRect(); return { text: node.textContent, id: node.id, role: node.getAttribute("role"), fits: box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 }; });
    if (!hover.fits || hover.role !== "tooltip" || !hover.text.includes("claude") || !hover.text.includes("planner") || !hover.text.includes("reviewer")) findings.push({ kind: "space-actor-popover", detail: JSON.stringify(hover) });
    const state = await actor.getAttribute("data-state");
    if (!hover.text.includes(state)) findings.push({ kind: "space-popover-state", detail: `Popover is missing the reported ${state} state` });
    const task = page.locator(".space-card[data-key='demo:n1'] .space-card-label");
    if (await task.count()) {
      const title = (await task.textContent()).replace(/^demo \/ /, "");
      if (!hover.text.includes(title)) findings.push({ kind: "space-popover-task", detail: `Popover does not contain the current task: ${title}` });
    }
    if ((await actor.getAttribute("aria-describedby")) !== hover.id) findings.push({ kind: "space-popover-description", detail: "Avatar does not reference its full popover description" });
    await page.mouse.move(0, 0); await page.locator(".space-actor-popover").waitFor({ state: "hidden" });
    await actor.focus(); await popup.waitFor();
    await page.keyboard.press("Escape"); await page.locator(".space-actor-popover").waitFor({ state: "hidden" });
    if (!(await actor.evaluate((node) => document.activeElement === node))) findings.push({ kind: "space-popover-keyboard", detail: "Dismissing the popover moved avatar focus" });
    await page.keyboard.press("Enter"); await page.locator(".space-agent-detail:not([hidden])").waitFor();
    await page.locator(".space-detail-back").click(); await page.locator(".space-agent-detail").waitFor({ state: "hidden" });
    if (!(await actor.evaluate((node) => document.activeElement === node))) findings.push({ kind: "space-avatar-detail-return", detail: "Detail Back did not restore the avatar invoker" });
    const approvals = page.locator(".space-actor[data-key='demo:codex']");
    await approvals.hover(); await popup.waitFor();
    if (!(await popup.textContent()).includes("1 approval")) findings.push({ kind: "space-popover-badges", detail: "Popover is missing the actor approval badge" });
  } catch (error) { findings.push({ kind: "space-popover-probe", detail: error.message.slice(0, 1500) }); }
  finally {
    await page.mouse.move(0, 0);
    await page.locator(".space-scroll").focus();
    await page.locator(".space-actor-popover").waitFor({ state: "hidden" }).catch(() => {});
  }
  return findings;
}

// Stress the complete public-fact description without giving tooltip focus away from its invoker.
async function runLongRoomPopover(ticket) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 560 }, colorScheme: "light", reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  const name = "Long public actor ".padEnd(200, "n"), task = "Long public task ".padEnd(200, "t");
  const roles = Array.from({ length: 4 }, (_, index) => `role-${index}-`.padEnd(32, "r"));
  const marks = [{ kind: "inbox", text: "inbox ".padEnd(200, "i") }, { kind: "approval", text: "approval ".padEnd(200, "a") }];
  try {
    await page.route("**/p/demo/snapshot", async (route) => {
      if (route.request().postDataJSON()?.panel !== "space") { await route.continue(); return; }
      const response = await fetchFullSnapshot(route), body = await response.json();
      if (body.scene) {
        const actor = body.scene.actors.find((item) => item.id === "claude");
        actor.name = name; actor.roles = roles; actor.marks = marks;
        const card = body.scene.cards.find((item) => item.id === actor.card); if (card) card.title = task;
      }
      await fulfillSnapshotFixture(route, response, body);
    });
    await page.goto((await ticket()).url);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; location.hash = "#/local/space?view=room"; });
    await page.locator(".space-actor").nth(5).waitFor();
    const actor = page.locator('.space-actor[data-key="demo:claude"]');
    await actor.focus();
    const popup = page.locator(".space-actor-popover:not([hidden])"); await popup.waitFor();
    const content = await popup.evaluate((node) => {
      const box = node.getBoundingClientRect(), task = node.querySelector(".space-popover-task");
      return { text: node.textContent, roles: [...node.querySelectorAll(".space-team-role")].map((role) => role.textContent),
        overflow: getComputedStyle(node).overflowY, height: node.clientHeight, scrollHeight: node.scrollHeight,
        fits: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1,
        taskUnclipped: task.scrollHeight <= task.clientHeight + 1, horizontal: node.scrollWidth <= node.clientWidth + 1 };
    });
    if (!content.fits || !content.horizontal || !content.taskUnclipped || !["auto", "scroll"].includes(content.overflow) || content.scrollHeight <= content.height || ![name, task, ...marks.map((mark) => mark.text)].every((text) => content.text.includes(text)) || JSON.stringify(content.roles) !== JSON.stringify(roles)) throw new Error(`Long public facts are not all reachable: ${JSON.stringify(content)}`);
    await page.keyboard.press("End");
    const keyboard = await popup.evaluate((node) => ({ bottom: node.scrollTop + node.clientHeight >= node.scrollHeight - 1, focus: document.activeElement?.dataset.key }));
    if (!keyboard.bottom || keyboard.focus !== "demo:claude") throw new Error(`Keyboard tooltip scroll lost focus or facts: ${JSON.stringify(keyboard)}`);
    await page.keyboard.press("Home"); await popup.hover(); await page.mouse.wheel(0, 10000); await settle(page);
    const pointer = await popup.evaluate((node) => ({ bottom: node.scrollTop + node.clientHeight >= node.scrollHeight - 1, focus: document.activeElement?.dataset.key }));
    if (!pointer.bottom || pointer.focus !== "demo:claude") throw new Error(`Pointer tooltip scroll lost focus or facts: ${JSON.stringify(pointer)}`);
    const screenshot = "room-long-popover-200-short.png";
    await page.screenshot({ path: join(options.output, screenshot) });
    report.captures.push({ key: "room-long-popover-200-short", screenshot, width: 1440, theme: "light", textPercent: 200, view: "space-popover" });
    report.roomLongPopover = { fits: content.fits, scrollHeight: content.scrollHeight, height: content.height, keyboard, pointer };
    await page.keyboard.press("Escape"); await page.locator(".space-actor-popover").waitFor({ state: "hidden" });
  } catch (error) { report.findings.push({ kind: "space-long-popover", detail: error.message.slice(0, 2000) }); }
  finally { await context.close(); }
}

async function checkSpace(page, scenario, resources, packed) {
  await page.locator("#areas a[href='#/local/space']").waitFor();
  await page.evaluate(() => { location.hash = "#/local/space?view=room"; });
  await page.locator("#view-space:not([hidden]) .space-actor").first().waitFor();
  await page.locator("#view-space .space-actor").nth(5).waitFor();
  await settle(page);
  const facts = await page.locator("#view-space").evaluate((view, expectPack) => {
    const findings = [];
    const actors = [...view.querySelectorAll(".space-actor")];
    const cards = [...view.querySelectorAll(".space-card")];
    const zones = [...view.querySelectorAll(".space-zone")];
    const keys = (nodes) => nodes.map((node) => node.dataset.key).sort();
    const actorKeys = keys(actors); const cardKeys = keys(cards); const zoneKeys = keys(zones);
    const rosterActors = keys([...view.querySelectorAll(".space-roster-actor")]);
    const rosterZones = keys([...view.querySelectorAll(".space-roster-zone")]);
    const expectedActors = ["demo:claude", "demo:codex", "demo:local", "echo:claude", "echo:codex", "echo:local"].sort();
    const expectedCards = ["demo:n1", "demo:n2", "demo:n3", "echo:n1", "echo:n2", "echo:n3"].sort();
    const expectedZones = ["demo:queue", "demo:work", "demo:review", "demo:done", "echo:queue", "echo:work", "echo:review", "echo:done"].sort();
    for (const [name, actual, expected] of [["actors", actorKeys, expectedActors], ["cards", cardKeys, expectedCards], ["zones", zoneKeys, expectedZones], ["roster actors", rosterActors, expectedActors], ["roster zones", rosterZones, expectedZones]]) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) findings.push({ kind: "space-namespace", detail: `${name}: expected ${expected.join(", ")}, got ${actual.join(", ")}` });
    }
    for (const node of [...actors, ...cards]) {
      const name = node.getAttribute("aria-label")?.trim() || node.textContent.trim();
      if (node.tagName !== "BUTTON" || node.disabled || node.tabIndex < 0 || !name) findings.push({ kind: "space-accessible-control", detail: node.dataset.key ?? "unnamed actor/card" });
    }
    const plane = view.querySelector(".space-plane");
    if (plane?.dataset.pack !== (expectPack ? "office" : "fallback")) findings.push({ kind: "space-pack", detail: `Expected ${expectPack ? "office" : "fallback"} plane, got ${plane?.dataset.pack ?? "no plane"}` });
    const imageStyles = [...view.querySelectorAll("*")].map((node) => getComputedStyle(node).backgroundImage).filter((image) => image !== "none");
    const hasFloor = imageStyles.some((image) => image.includes("/assets/office/floor"));
    const hasWall = imageStyles.some((image) => image.includes("/assets/office/wall"));
    const hasZoneFurniture = ["board", "shelf"].every((name) => imageStyles.some((image) => image.includes(`/assets/office/${name}`)));
    if (expectPack && (!hasFloor || !hasWall || !hasZoneFurniture)) findings.push({ kind: "space-pack-images", detail: `Installed pack background use: floor=${hasFloor}, wall=${hasWall}, zones=${hasZoneFurniture}` });
    if (!expectPack && imageStyles.some((image) => image.includes("/assets/"))) findings.push({ kind: "space-fallback", detail: "No-pack scene still references an asset image" });
    const scroll = view.querySelector(".space-scroll"); const roster = view.querySelector(".space-roster");
    if (!scroll || !roster) findings.push({ kind: "space-equivalent", detail: "Scene scroll box or text roster missing" });
    else {
      if (roster.querySelector("button,a[href],input,select,textarea,[tabindex]")) findings.push({ kind: "space-hidden-roster-focus", detail: "The screen-reader roster contains an invisible focus target" });
      if (!view.querySelector(".space-room-text-view")) findings.push({ kind: "space-text-alternative", detail: "Room has no visible Team text alternative control" });
      if (scroll.scrollWidth > scroll.clientWidth + 1 && !["auto", "scroll"].includes(getComputedStyle(scroll).overflowX)) findings.push({ kind: "space-scroll-container", detail: "Wide scene lacks its own horizontal scroll box" });
    }
    const moving = [...view.querySelectorAll(".pet-sprite,[data-pose],.space-activity-dot")].filter((node) => {
      const css = getComputedStyle(node);
      return css.animationName !== "none" && css.animationDuration.split(",").some((duration) => Number.parseFloat(duration) > 0);
    });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches && moving.length) findings.push({ kind: "space-reduced-motion", detail: `${moving.length} sprites still animate` });
    return { findings, actorKeys, cardKeys, zoneKeys, rosterActors, rosterZones, pack: plane?.dataset.pack, hasFloor, hasWall, hasZoneFurniture };
  }, packed);
  const metadata = await page.evaluate(async () => {
    const response = await fetch("/tools", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await response.json();
    return { status: response.status, assetPacks: data.assetPacks ?? [], pets: (data.pets ?? []).map((pet) => pet.id) };
  });
  const findings = [...facts.findings, ...await checkRoomSurface(page), ...await checkRoomPopover(page)];
  if (metadata.status !== 200 || JSON.stringify(metadata.pets) !== JSON.stringify(["fixture-pet"])) findings.push({ kind: "space-fixture-pets", detail: "Fixture server did not expose only its explicit synthetic pet" });
  if (packed && (metadata.assetPacks.length !== 1 || metadata.assetPacks[0]?.id !== "office")) findings.push({ kind: "space-fixture-pack", detail: "Installed fixture pack missing from /tools" });
  if (!packed && metadata.assetPacks.length) findings.push({ kind: "space-fixture-pack", detail: "Fallback fixture server unexpectedly lists packs" });
  if (packed) {
    try {
      await page.waitForFunction(() => ["floor", "wall", "board", "shelf"].every((name) => performance.getEntriesByType("resource").some((entry) => new URL(entry.name).pathname === `/assets/office/${name}`)));
    } catch { findings.push({ kind: "space-image-request", detail: "Installed floor, wall and zone furniture did not all finish loading" }); }
    for (const name of ["floor", "wall", "board", "shelf"]) if (!resources.some((entry) => entry.path === `/assets/office/${name}` && entry.status === 200)) findings.push({ kind: "space-image-response", detail: `No successful /assets/office/${name} response` });
    if (!resources.some((entry) => entry.path === "/pets/fixture-pet/sheet" && entry.status === 200)) findings.push({ kind: "space-image-response", detail: "No successful synthetic pet sheet response" });
  } else if (resources.some((entry) => entry.path.startsWith("/assets/"))) findings.push({ kind: "space-fallback-request", detail: "No-pack context requested an asset image" });

  // Let the first real poll finish before observing, so a one-time ResizeObserver settle is complete.
  findings.push(...await waitSpacePoll(page));
  await page.evaluate(() => {
    const records = [];
    const observer = new MutationObserver((changes) => records.push(...changes.map((change) => `${change.type}:${change.attributeName ?? ""}:${change.target.nodeName}`)));
    observer.observe(document.querySelector("#view-space"), { subtree: true, childList: true, attributes: true, characterData: true });
    window.__aconUiSpaceWatch = { observer, records };
  });
  let writes;
  try { findings.push(...await waitSpacePoll(page)); }
  finally {
    writes = await page.evaluate(() => {
      const state = window.__aconUiSpaceWatch;
      state.records.push(...state.observer.takeRecords().map((change) => `${change.type}:${change.attributeName ?? ""}:${change.target.nodeName}`));
      state.observer.disconnect(); delete window.__aconUiSpaceWatch;
      return state.records;
    });
  }
  if (writes.length) findings.push({ kind: "space-unchanged-writes", detail: `${writes.length} DOM writes after unchanged polls: ${writes.slice(0, 5).join(", ")}` });
  await page.evaluate(() => { window.scrollTo(0, 0); const column = document.querySelector(".column"); if (column) column.scrollTop = 0; });
  await capture(page, scenario, packed ? "space" : "space-fallback", findings);
  await page.locator("#view-space .space-scroll").scrollIntoViewIfNeeded();
  await capture(page, scenario, packed ? "space-scene" : "space-fallback-scene");
  report.spaceChecks.push({ ...scenario, packed, ...facts, metadata, resources: resources.filter((entry) => entry.path.startsWith("/assets/") || entry.path.startsWith("/pets/")), unchangedWrites: writes.length });

  await page.locator("#view-space:not([hidden]) .space-actor[data-key='demo:claude']").click();
  await page.locator(".space-agent-detail[role='dialog']:not([hidden])").waitFor();
  if (await page.evaluate(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("actor")) !== "demo:claude") report.findings.push({ capture: `${scenario.width}-${scenario.theme}-${scenario.textPercent}-${packed ? "space" : "space-fallback"}`, kind: "space-actor-detail-route", detail: "Actor click did not select the namespaced actor route" });
  await page.locator(".space-detail-back").click();
  await page.locator(".space-agent-detail").waitFor({ state: "hidden" });
  await page.locator("#view-space:not([hidden]) .space-actor").first().waitFor();
  await page.locator("#view-space:not([hidden]) .space-card[data-key='echo:n2']").click();
  await page.waitForURL((url) => { const [route, query = ""] = url.hash.split("?"); return route === "#/local/echo/notes" && new URLSearchParams(query).get("id") === "n2"; });
  await page.locator(".panel-mount:not([hidden]) .ui-detail").waitFor();
  await page.evaluate(() => { location.hash = "#/local/space?view=room"; });
  await page.locator("#view-space:not([hidden]) .space-actor").first().waitFor();
}

let baseline;
/** Tablet landscape (#71): a touch context at 1024 px must give every control a 44 px target at any width. */
// Every visible interactive control; only inline text links (button.link, .ui-link) are exempt.
const COARSE_TARGETS = "button:not(.link), input:not([type=hidden]), select, textarea, [role=tab], [role=option], .areas a";
async function measureCoarse(page) {
  return page.evaluate((selector) => {
    if (!matchMedia("(pointer: coarse)").matches) return [{ kind: "coarse-media", detail: "The touch context does not match (pointer: coarse)" }];
    return [...document.querySelectorAll(selector)].flatMap((el) => {
      if (el.closest("[hidden], dialog:not([open])") || el.closest(".ui-link")) return [];
      // A radio or checkbox is hit through its wrapping label, so the label is the target that is measured.
      const target = el.matches("input[type=radio], input[type=checkbox]") ? el.closest("label") ?? el : el;
      const box = target.getBoundingClientRect();
      if (!box.width || !box.height || box.height >= 43.5) return [];
      return [{ kind: "coarse-target", detail: `${el.id ? `#${el.id}` : el.dataset.fid ? `[data-fid=${el.dataset.fid}]` : `${el.tagName.toLowerCase()}.${el.className}`}: ${Math.round(box.height)}px tall` }];
    });
  }, COARSE_TARGETS);
}
async function runCoarse(ticket, theme, width) {
  const scenario = { width, theme, textPercent: 100 };
  const context = await browser.newContext({ viewport: { width, height: 768 }, colorScheme: theme, reducedMotion: "reduce", hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const label = `${width}-${theme}-100-coarse`;
  try {
    await page.goto((await ticket(false)).url, { waitUntil: "networkidle" });
    await page.locator("#view-inbox .row-main").first().waitFor();
    await page.evaluate((t) => { localStorage.setItem("acon.theme", JSON.stringify(t)); document.documentElement.dataset.theme = t; }, theme);
    await capture(page, scenario, "coarse-inbox", await measureCoarse(page));
    // "Mark all read" only renders for a seen result group, which the fixture inbox lacks: measure the real
    // shell CSS on the same markup (section.group > h2 > button.btn.group-command), then remove it.
    await page.evaluate(() => {
      const group = document.createElement("section"); group.className = "group"; group.dataset.uiCheck = "coarse-probe";
      const head = document.createElement("h2"); const button = document.createElement("button");
      button.type = "button"; button.className = "btn group-command"; button.textContent = "Mark all read";
      head.append(button); group.append(head); document.querySelector("#view-inbox").append(group);
    });
    const groupFindings = await measureCoarse(page);
    await page.evaluate(() => document.querySelector("[data-ui-check='coarse-probe']")?.remove());
    report.findings.push(...groupFindings.map((finding) => ({ capture: `${width}-${theme}-100-coarse-group-command`, ...finding })));
    await page.keyboard.press("Control+k");
    await page.locator("#palette[open]").waitFor();
    await capture(page, scenario, "coarse-palette", await measureCoarse(page));
    await page.keyboard.press("Escape");
    await page.evaluate(() => { location.hash = "#/local/demo/notes"; });
    await page.locator(".panel-mount:not([hidden]) .ui-row-open").first().waitFor();
    await settle(page);
    await capture(page, scenario, "coarse-panel", [...await measureCoarse(page), ...await checkTabs(page)]);
    const review = page.locator("[data-ui-check='review']");
    await review.scrollIntoViewIfNeeded();
    await review.locator(".ui-review-gutter[tabindex='0']").focus();
    await page.keyboard.press("Enter");
    await settle(page);
    await capture(page, scenario, "coarse-review", await measureCoarse(page));
    // System holds the segmented theme and pet choices.
    await page.evaluate(() => { location.hash = "#/local/system"; });
    await page.locator("#view-system:not([hidden]) .segmented button").first().waitFor();
    await capture(page, scenario, "coarse-system", await measureCoarse(page));
    // Snoozing a row raises a toast with an Undo button.
    await page.evaluate(() => { location.hash = "#/local/inbox"; });
    await page.locator("#view-inbox .row-main").first().focus();
    await page.keyboard.press("h");
    await page.locator(".toast .btn").first().waitFor();
    const toastFindings = await measureCoarse(page);
    await page.locator(".toast .btn").first().click();
    await capture(page, scenario, "coarse-toast", toastFindings);
  } catch (error) {
    report.findings.push({ capture: label, kind: "probe-error", detail: error.message.slice(0, 1000) });
  } finally { await context.close(); }
}

async function runPanelWorker(ticket) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, reducedMotion: "reduce" });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  try {
    await page.goto((await ticket(false)).url, { waitUntil: "networkidle" });
    await page.evaluate(() => { location.hash = "#/local/demo/notes"; });
    const fixture = page.locator(".panel-mount:not([hidden]) [data-ui-check='fixture']");
    await fixture.waitFor();
    await fixture.dispatchEvent("ui-worker-probe");
    await page.locator(".panel-mount:not([hidden]) [data-worker-probe]").waitFor();
    const result = await fixture.evaluate((el) => ({ status: el.dataset.workerProbe, error: el.dataset.workerError }));
    if (result.status !== "pass") report.findings.push({ capture: "panel-worker", kind: "panel-worker", detail: result.error || "Worker probe failed; inspect the module and CSP." });
    else report.workerChecks.push({ host: "local", transferred: "Float32Array", blobBlocked: true });
  } catch (error) { report.findings.push({ capture: "panel-worker", kind: "panel-worker", detail: error.message.slice(0, 500) }); }
  finally { await context.close(); }
}

async function runPaletteChecks(ticket) {
  for (const width of report.matrix.widths) for (const theme of report.matrix.themes) for (const textPercent of report.matrix.textPercent) {
    const scenario = { width, theme, textPercent };
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    const key = `${width}-${theme}-${textPercent}-maru`;
    const clickProbe = width === 1440 && textPercent === 100;
    const bg = theme === "light" ? "#f5f1e6" : "#181510";
    const root = page.locator("html");
    const route = async (hash, ready) => {
      await page.evaluate((hash) => { location.hash = hash; }, hash);
      await page.locator(ready).first().waitFor();
    };
    const system = () => route("#/local/system", "#view-system:not([hidden]) #system-title");
    const tool = () => route("#/local/demo/notes", ".panel-mount:not([hidden]) [data-ui-check=fixture]");
    const requireMaru = () => page.locator('html[data-palette="maru"]').waitFor();
    try {
      page.setDefaultTimeout(8000);
      const url = new URL((await ticket()).url);
      if (!clickProbe) url.searchParams.set("palette", "maru");
      await page.goto(url.href);
      await page.evaluate((percent) => { document.documentElement.style.fontSize = `${percent}%`; }, textPercent);
      if (clickProbe) {
        await tool();
        await system();
        await page.getByRole("group", { name: "Palette" }).getByRole("button", { name: "Maru" }).click();
        await requireMaru();
        await tool();
        await page.locator(`.panel-mount:not([hidden]) [data-theme-event="${theme}"][data-theme-bg="${bg}"]`).waitFor();
        await page.reload();
        await requireMaru();
        await tool();
        await page.locator(`.panel-mount:not([hidden]) [data-theme-bg="${bg}"]`).waitFor();
      }
      await requireMaru();
      await system();
      const contrast = await root.evaluate((el) => {
        const css = getComputedStyle(el);
        const luminance = (token) => {
          const hex = css.getPropertyValue(`--acon-${token}`).trim();
          const rgb = hex.slice(1).match(/.{2}/g).map((channel) => Number.parseInt(channel, 16) / 255);
          return rgb.reduce((sum, c, index) => sum + [0.2126, 0.7152, 0.0722][index] *
            (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
        };
        const surfaces = ["bg", "surface", "surface-2"];
        const pairs = [
          ...["text", "text-2", "line-control", "focus"].flatMap((fg) =>
            surfaces.map((surface) => [fg, surface, ["line-control", "focus"].includes(fg) ? 3 : 4.5])),
          ["on-accent", "accent", 4.5], ["accent-text", "accent-soft", 4.5],
          ...["ok", "warn", "err"].flatMap((fg) => [[fg, `${fg}-soft`, 4.5], [fg, "surface", 4.5]]),
        ];
        return pairs.flatMap(([fg, bg, minimum]) => {
          const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
          const ratio = (high + 0.05) / (low + 0.05);
          return ratio >= minimum ? [] : [`${fg} on ${bg}: ${ratio.toFixed(2)} < ${minimum}`];
        });
      });
      const findings = contrast.map((detail) => ({ kind: "maru-contrast", detail }));
      await capture(page, scenario, "maru-system", findings);
      await route("#/local/inbox", "#view-inbox:not([hidden]) .row");
      await capture(page, scenario, "maru-inbox");

      if (clickProbe) {
        for (const [value, expected] of [["unknown", "maru"], ["default", "default"], ["maru", "maru"]]) {
          const url = new URL(page.url());
          url.searchParams.set("palette", value);
          await page.goto(url.href);
          await system();
          const active = await root.getAttribute("data-palette") ?? "default";
          const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("acon.palette")));
          if (active !== expected || saved !== expected) throw new Error(`?palette=${value}: got active ${active}, saved ${saved}`);
          if (new URL(page.url()).searchParams.has("palette")) throw new Error(`?palette=${value}: the palette parameter stays in the URL after boot`);
        }
        await page.locator('[data-fid="palette-default"]').click();
        await page.reload();
        await system();
        const reloaded = await root.getAttribute("data-palette") ?? "default";
        if (reloaded !== "default") throw new Error(`after ?palette=maru, choosing Default and reloading gave ${reloaded}`);
      }
    } catch (error) {
      report.findings.push({ capture: key, kind: "maru-palette", detail: error.message.slice(0, 1000) });
    } finally { await context.close(); }
  }
}

async function runGovernor(ticket) {
  for (const width of report.matrix.widths) for (const theme of report.matrix.themes)
  for (const textPercent of report.matrix.textPercent) for (const palette of ["default", "maru"]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    const scenario = { width, theme, textPercent };
    const view = `governor-${palette}`;
    try {
      page.setDefaultTimeout(8000);
      const url = new URL((await ticket("governor")).url);
      url.searchParams.set("palette", palette);
      await page.goto(url.href);
      await page.locator('#areas a[href="#/local/govern"]').click();
      const panel = page.locator('[data-govern="usage"]');
      await panel.getByText("Weekly usage by repo", { exact: true }).waitFor();
      await page.evaluate(({ textPercent, force }) => {
        document.documentElement.style.fontSize = `${textPercent}%`;
        if (force) {
          const bad = document.createElement("div");
          bad.style.width = "200vw";
          bad.style.height = "1px";
          document.body.append(bad);
        }
      }, { textPercent, force: options.forceOverflow });
      await settle(page);
      const details = await panel.evaluate((node) => {
        const rows = [...node.querySelectorAll("tbody tr")].map((row) => [...row.cells].map((cell) => cell.textContent).join("|"));
        return {
          text: node.textContent,
          captions: [...node.querySelectorAll("caption")].map((caption) => caption.textContent),
          inline: node.querySelectorAll("[style], script").length,
          wraps: [...node.querySelectorAll("tbody td, tbody th")].some((cell) => getComputedStyle(cell).whiteSpace !== "nowrap"),
          usable: Array.from(node.querySelectorAll(".ui-table-wrap")).every((table) =>
            table.getBoundingClientRect().right <= innerWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(table).overflowX)),
          rows,
        };
      });
      const applied = await page.locator("html").getAttribute("data-palette");
      const findings = [];
      if (applied !== (palette === "maru" ? "maru" : null) ||
          details.captions.join() !== "Account pace,Credits,Weekly usage by tool,Weekly usage by repo" ||
          !details.rows.includes("available-plan|0.0%|0.0%|claude|week|2026-12-20 12:00|Unknown") ||
          !details.rows.includes("fast-plan|175.0%|87.5%|claude|week|2026-12-20 12:00|2026-12-17 12:00") ||
          !details.rows.includes("monthly-credit|900|1000|2026-12-25 00:00|8") ||
          !details.rows.includes("claude|2|211,020|50.0%") || !details.rows.includes("console|3|612,420|66.7%") ||
          !details.text.includes("Placement decisions are unknown") ||
          !details.text.includes("fast-plan (claude, week) is projected to run out") || !details.text.includes("more than half unused") ||
          details.inline || details.wraps || !details.usable ||
          /pace-a|demo-code|demo-chat|example\.invalid|\/home\/example|\/Users\/example|confidential|secret-private-row|fixture attack|123456/.test(details.text)) {
        findings.push({ kind: "governor-fixture", detail: "Fixture did not preserve released readings, privacy, unknown placements or scrollable tables" });
      }
      await capture(page, scenario, view, findings);
    } catch (error) {
      report.findings.push({ capture: `${width}-${theme}-${textPercent}-${view}`, kind: "governor-fixture", detail: error.message.slice(0, 1000) });
    } finally { await context.close(); }
  }
}

async function runRailIcons(ticket) {
  const tools = { ahub: "Agent Hub", amem: "Memory", vmem: "Vault", adec: "Decisions", ares: "Research", arev: "Agent Review" };
  const expected = ["Inbox", "Fleet", ...Object.values(tools), "Space", "Queues", "Audit", "System"].sort();
  for (const { width, theme } of [{ width: 1440, theme: "light" }, { width: 1440, theme: "dark" }, { width: 768, theme: "light" }]) {
    const context = await browser.newContext({ viewport: { width, height: 640 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const key = `${width}-${theme}-100-rail-icons`;
    const findings = [];
    let override = false;
    const links = page.locator("#areas a");
    const icons = () => links.evaluateAll((areas) => areas.map((area) => {
      const svg = area.querySelector("svg");
      const style = svg && getComputedStyle(svg);
      return {
        label: area.querySelector(".label").textContent,
        paths: JSON.stringify([...area.querySelectorAll("svg path")].map((path) => path.getAttribute("d"))),
        stroke: style?.stroke === style?.color && style?.fill === "none",
      };
    }));
    try {
      await page.route("**/tools", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const demo = body.tools.find((tool) => tool.tool === "demo");
        const fixtureTool = (tool, title, icon) => ({
          ...demo, tool, title, icon, capabilities: tool === "ahub" ? { space: true, queues: true } : {},
        });
        body.tools = Object.entries(tools).map(([tool, title]) => fixtureTool(tool, title, override && tool === "adec" ? "space" : undefined));
        if (override) body.tools.push(fixtureTool("unknown-icon", "Unknown icon", "custom-glyph"), fixtureTool("generic-icon", "Generic icon"));
        await route.fulfill({ response, json: body });
      });
      await page.goto((await ticket()).url);
      await links.filter({ hasText: "Agent Review" }).waitFor();
      const areas = await icons();
      if (areas.map(({ label }) => label).sort().join() !== expected.join() ||
          areas.some(({ paths, stroke }) => paths === "[]" || !stroke) ||
          new Set(areas.map(({ paths }) => paths)).size !== expected.length) {
        findings.push({ kind: "rail-icons", detail: `Expected all twelve fixture areas with distinct currentColor outlines: ${JSON.stringify(areas)}` });
      }
      const screenshot = `${key}.png`;
      await page.getByRole("navigation", { name: "Areas" }).screenshot({ path: join(options.output, screenshot) });
      report.captures.push({ key, width, theme, textPercent: 100, view: "rail-icons", screenshot });

      if (width === 1440 && theme === "light") {
        override = true;
        await page.reload();
        await links.filter({ hasText: "Unknown icon" }).waitFor();
        const byLabel = new Map((await icons()).map(({ label, paths }) => [label, paths]));
        if (byLabel.get("Decisions") !== byLabel.get("Space") ||
            byLabel.get("Decisions") === areas.find(({ label }) => label === "Decisions")?.paths ||
            !byLabel.has("Generic icon") || byLabel.get("Unknown icon") !== byLabel.get("Generic icon")) {
          findings.push({ kind: "rail-icon-manifest", detail: "A recognized manifest icon must beat the tool default, and an unknown name must use the generic icon." });
        }
      }
    } catch (error) {
      findings.push({ kind: "rail-icons", detail: error.message.slice(0, 1000) });
    } finally {
      for (const finding of findings) report.findings.push({ capture: key, ...finding });
      await context.close();
    }
  }
}

async function runShellDefects(ticket) {
  for (const scenario of [
    ...["light", "dark"].flatMap((theme) => [100, 200].map((textPercent) => ({ width: 375, theme, textPercent }))),
    ...["light", "dark"].map((theme) => ({ width: 1440, theme, textPercent: 100 })),
  ]) {
    const { width, theme, textPercent } = scenario;
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const findings = [];
    const find = (kind, detail) => findings.push({ kind, detail });
    let releaseSpace;
    const pendingScene = new Promise((resolve) => { releaseSpace = resolve; });
    const go = async (hash, target) => {
      await page.evaluate((hash) => { location.hash = hash; }, hash);
      await page.locator(target).first().waitFor();
      await settle(page);
    };
    const checkSprites = async (selector) => {
      const ratios = await page.locator(selector).evaluateAll((sprites) => {
        const ink = [20, 24, 31];
        const luminance = (rgb) => rgb.reduce((sum, channel, index) => {
          const s = channel / 255;
          return sum + [0.2126, 0.7152, 0.0722][index] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
        }, 0);
        return sprites.filter((sprite) => sprite.getClientRects().length).map((sprite) => {
          for (let node = sprite; node; node = node.parentElement) {
            const color = getComputedStyle(node).backgroundColor;
            const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number);
            if (rgb) return (Math.max(luminance(rgb), luminance(ink)) + 0.05) / (Math.min(luminance(rgb), luminance(ink)) + 0.05);
          }
          return 0;
        });
      });
      if (!ratios.length || ratios.some((ratio) => ratio < 3)) find("sprite-backing-contrast", `${selector}: ${ratios.map((ratio) => ratio.toFixed(2)).join(", ") || "no visible sprites"}`);
    };

    try {
      await page.route("**/tools", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const [pet] = body.pets;
        body.pets.push(...["Amber", "Bramble", "Clover", "Dandelion", "Fern", "Hazel"].map((name) => ({ ...pet, id: name.toLowerCase(), name })));
        body.snapshotCache = { entries: 2, bytes: 1024, metrics: [
          { tool: "demo", panel: "inbox", samples: 1 },
          { tool: "demo", panel: "space", samples: 2 },
        ] };
        await route.fulfill({ response, json: body });
      });
      await page.route("**/p/*/snapshot", async (route) => {
        const { panel } = route.request().postDataJSON();
        if (panel === "space") {
          await pendingScene;
          if (width !== 1440 || !route.request().url().endsWith("/p/demo/snapshot")) { await route.continue(); return; }
          const response = await fetchFullSnapshot(route);
          const body = await response.json();
          const [card] = body.scene.cards;
          body.scene.cards.push(...["neutral", "ok", "warn", "err"].map((tone) => ({ ...card, id: `tone-${tone}`, owner: undefined, tone })));
          await fulfillSnapshotFixture(route, response, body);
          return;
        }
        if (panel !== "inbox") { await route.continue(); return; }
        const response = await fetchFullSnapshot(route);
        const body = await response.json();
        const [item] = body.items;
        body.items = Array.from({ length: width === 375 ? 107 : 6 }, (_, index) => ({
          ...item, id: `bulk-${index}`,
          ...(width === 1440 ? { group: "review", title: `Pending review ${index + 1}`, verbs: [
            { id: "delete", label: "Delete", destructive: true },
            { id: "reject", label: "Reject", destructive: true, primary: true },
          ] } : {}),
        }));
        await fulfillSnapshotFixture(route, response, body);
      });
      await page.goto((await ticket()).url);
      await page.evaluate(({ width, theme, textPercent }) => {
        document.documentElement.style.fontSize = `${textPercent}%`;
        if (width === 1440) document.documentElement.dataset.theme = theme;
      }, scenario);
      const badge = page.locator('#areas a[href="#/local/inbox"] .badge').filter({ hasText: /^107$/ });
      if (width === 375) {
        await badge.waitFor();
        const countFits = await badge.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rects = [...range.getClientRects()];
          const box = el.getBoundingClientRect();
          return rects.length === 1 && rects[0].left >= box.left && rects[0].right <= box.right;
        });
        if (!countFits) find("inbox-badge-wrap", "The three-digit Inbox badge wraps or overflows at 375 px.");
      }
      if (width === 1440) {
        const inactive = page.locator("#view-inbox .row:not(.selected) .btn.danger").first();
        await inactive.waitFor();
        const colors = (button) => button.evaluate((el) => {
          const css = getComputedStyle(el);
          const ctx = document.createElement("canvas").getContext("2d");
          const paint = (color) => {
            ctx.fillStyle = color;
            return ctx.fillStyle;
          };
          const luminance = (rgb) => rgb.reduce((sum, channel, index) => {
            const c = channel / 255;
            return sum + [0.2126, 0.7152, 0.0722][index] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
          }, 0);
          const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          const channels = (color) => color.match(/\d+/g).map(Number);
          const border = paint(css.borderTopColor);
          const error = paint(css.getPropertyValue("--acon-err"));
          return {
            neutral: border === paint(css.getPropertyValue("--acon-line-control")), danger: border === error,
            red: paint(css.color) === error,
            contrast: contrast(luminance(channels(css.color)), luminance(channels(css.backgroundColor))),
          };
        });
        const idle = await colors(inactive);
        const selected = await colors(page.locator("#view-inbox .row.selected .btn.danger").first());
        await capture(page, scenario, "inbox-danger");
        await inactive.hover();
        await settle(page);
        const hovered = await colors(inactive);
        await page.mouse.move(0, 0);
        await page.keyboard.press("Tab");
        await inactive.focus();
        const focused = await colors(inactive);
        if (!idle.neutral || !idle.red || idle.contrast < 4.5 || !selected.danger || !hovered.danger || !focused.danger) {
          find("inbox-danger-state", JSON.stringify({ idle, selected, hovered, focused }));
        }
      }
      const areas = [
        ["inbox", "#view-inbox:not([hidden]) .row-main"],
        ["demo/notes", ".panel-mount:not([hidden]) .ui-row-open"],
        ["echo/notes", ".panel-mount:not([hidden]) .ui-row-open"],
        ["queues", "#view-queues:not([hidden])"],
        ["~audit", "#view-audit:not([hidden])"],
        ["system", "#view-system:not([hidden])"],
        ["space?view=team", "#view-space:not([hidden]) .space-team-attention"],
      ];
      const checkTopBar = async (label, { oneRow = false, wraps = false, fullTitle = false, singleLineStatus = false } = {}) => {
        const metrics = await page.locator(".top").evaluate((top) => {
          const boxes = [...top.children].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect());
          const centers = boxes.map((box) => box.top + box.height / 2);
          const title = top.querySelector(".crumbs > span");
          const status = top.querySelector(".live");
          const range = document.createRange();
          range.selectNodeContents(status.querySelector("span:last-child") ?? status);
          const text = [...range.getClientRects()];
          const statusBox = status.getBoundingClientRect();
          return {
            oneRow: Math.max(...centers) - Math.min(...centers) < 1,
            inViewport: boxes.every((box) => box.left >= 0 && box.right <= innerWidth),
            titleVisible: title.clientWidth > 0 && (title.scrollWidth <= title.clientWidth + 1 || title.clientWidth >= 24),
            fullTitle: title.scrollWidth <= title.clientWidth + 1,
            fullStatus: text.length > 0 && text.every((box) => box.left >= statusBox.left - 1 && box.right <= statusBox.right + 1 &&
              box.left >= 0 && box.right <= innerWidth),
            singleLineStatus: text.length === 1,
          };
        });
        if (!metrics.inViewport || !metrics.titleVisible || !metrics.fullStatus ||
            (oneRow && !metrics.oneRow) || (wraps && metrics.oneRow) || (fullTitle && !metrics.fullTitle) || (singleLineStatus && !metrics.singleLineStatus)) {
          find("phone-top-bar", `${label}: ${JSON.stringify(metrics)}`);
        }
      };
      if (width === 375) {
        await page.locator(".top .live").filter({ hasText: /Live/ }).waitFor();
        for (const [area, target] of areas.slice(0, -1)) {
          await go(`#/local/${area}`, target);
          const simpleTitle = area === "inbox" || area === "system";
          await checkTopBar(area, { oneRow: true, fullTitle: simpleTitle, singleLineStatus: simpleTitle && textPercent === 100 });
        }
        // Exercise both production chip labels with the same three-digit pet count.
        // The static-shell matrix also checks the real node response that produces its label.
        for (const label of ["Read-only", "1 read-only node"]) {
          await page.locator("#read-only").evaluate((chip, text) => {
            chip.textContent = text;
            chip.hidden = false;
          }, label);
          await checkTopBar(label, { fullTitle: true, wraps: label === "1 read-only node" && textPercent === 200 });
        }
      }
      const [spaceArea, spaceTarget] = areas.at(-1);
      await go(`#/local/${spaceArea}`, spaceTarget);
      if (width === 375) await checkTopBar(spaceArea, { oneRow: true, fullTitle: true });
      const header = await page.locator(".space-header").innerText();
      const attention = await page.locator(".space-team-attention").innerText();
      if (!header.includes("Waiting for agent data.") || /\b0 (working|waiting|blocked|away|idle|projects)\b/.test(header) ||
          !attention.includes("Waiting for agent data.") || attention.includes("No agents need attention.")) {
        find("space-first-scene-pending", `Header: ${header}; Team: ${attention}`);
      }
      const spaceHeader = await page.locator(".space-header").evaluate((header) => {
        const tabs = header.querySelectorAll(".segmented[role='group'][aria-label='Space sections']");
        const buttons = [...(tabs[0]?.querySelectorAll("[data-space-section-tab]") ?? [])];
        const project = getComputedStyle(header.querySelector("select"));
        const control = getComputedStyle(header.querySelector(".btn"));
        return {
          groups: tabs.length,
          sections: buttons.map((button) => button.dataset.spaceSectionTab),
          pressed: buttons.filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.dataset.spaceSectionTab),
          targets: buttons.every((button) => button.getBoundingClientRect().height >= 44) && header.querySelector("select").getBoundingClientRect().height >= 44,
          project: project.borderTopColor === control.borderTopColor && project.borderTopLeftRadius === control.borderTopLeftRadius &&
            project.backgroundColor === control.backgroundColor,
          leadGap: Number.parseFloat(getComputedStyle(header.querySelector(".lead")).marginBottom) > 0,
        };
      });
      if (spaceHeader.groups !== 1 || spaceHeader.sections.join() !== "team,flow,board,tracker,room" ||
          spaceHeader.pressed.join() !== "team" || !spaceHeader.targets || !spaceHeader.project || !spaceHeader.leadGap) {
        find("space-header-controls", JSON.stringify(spaceHeader));
      }
      await capture(page, scenario, "space-first-scene");
      releaseSpace();
      await page.locator(".space-team-avatar > .pet-sprite").first().waitFor();
      if (theme === "light" && textPercent === 100) {
        await page.locator('.space-team [data-space-actor="echo:claude"]').first().waitFor();
        const key = `${width}-light-100-space-header-loaded`;
        const screenshot = `${key}.png`;
        await page.locator(".space-header").screenshot({ path: join(options.output, screenshot) });
        report.captures.push({ key, ...scenario, view: "space-header", screenshot });
      }
      if (theme === "dark") {
        await checkSprites("#pet > .pet-sprite");
        await checkSprites(".space-team-avatar > .pet-sprite");
        await go("#/local/space?view=room", ".space-visual > .pet-sprite");
        await checkSprites(".space-visual > .pet-sprite");
        await go("#/local/mini", ".mini-head > .pet-sprite");
        await checkSprites(".mini-head > .pet-sprite");
      }
      if (width === 1440) {
        for (const view of ["board", "tracker"]) {
          await go(`#/local/space?view=${view}`, `[data-${view}-card="demo:tone-neutral"]`);
          const cards = await page.locator(`.space-${view} [data-${view}-card^="demo:tone-"]`).evaluateAll((buttons) => {
            const owner = buttons[0].closest(".space-board, .space-tracker").querySelector(".space-board-owner");
            return buttons.map((button) => {
              const item = button.closest(".space-board-item");
              return {
                tone: item.dataset.tone,
                label: button.querySelector(".space-board-tone")?.textContent ?? "",
                paddingMatches: getComputedStyle(item.querySelector(".space-board-unassigned")).paddingBottom === getComputedStyle(owner).paddingBottom,
              };
            });
          });
          if (cards.length !== 4 || cards.some(({ tone, label, paddingMatches }) => !paddingMatches || label !== (tone === "neutral" ? "" : tone))) {
            find("space-card-tone-padding", `${view}: ${JSON.stringify(cards)}`);
          }
        }
      }
      await go("#/local/system", "#system-title");
      const cache = page.locator("[data-snapshot-cache]");
      const cacheTable = await cache.evaluate((card) => ({
        collapsed: card.tagName === "DETAILS" && !card.open,
        heading: card.querySelector(":scope > summary > h2")?.textContent,
        caption: card.querySelector(".ui-table caption")?.textContent ?? "",
        headers: [...card.querySelectorAll(".ui-table th[scope=col]")].map((header) => header.textContent),
        tabular: getComputedStyle(card.querySelector(".ui-table") ?? card).fontVariantNumeric.includes("tabular-nums"),
      }));
      const cacheHeaders = ["Tool / panel", "Namespace", "Hits", "Misses", "Stale", "Provider p50 (ms)", "Provider p95 (ms)", "Timing samples"];
      if (!cacheTable.collapsed || cacheTable.heading !== "Snapshot cache" || !cacheTable.caption || cacheTable.headers.join() !== cacheHeaders.join() || !cacheTable.tabular) {
        find("snapshot-cache-table", JSON.stringify(cacheTable));
      }
      const metrics = await cache.locator(".ui-table tbody tr td:last-child").allTextContents();
      if (metrics[0] !== "1 sample" || metrics[1] !== "2 samples") find("snapshot-cache-samples", metrics.join("; "));
      const pet = page.locator('.segmented[aria-labelledby="pet-choice"]');
      const dividers = await pet.evaluate((group) => {
        const bounds = group.getBoundingClientRect();
        const rows = new Map();
        for (const button of group.querySelectorAll("button")) {
          const box = button.getBoundingClientRect();
          if (!rows.has(box.top)) rows.set(box.top, []);
          rows.get(box.top).push(box);
        }
        const css = getComputedStyle(group);
        const almost = (a, b) => Math.abs(a - b) < 0.2;
        const rowBoxes = [...rows.values()];
        const horizontal = rowBoxes.every((row) =>
          almost(row[0].left, bounds.left + 1) && almost(row.at(-1).right, bounds.right - 1) &&
          row.slice(1).every((box, index) => almost(box.left - row[index].right, 1)));
        const vertical = almost(rowBoxes[0][0].top, bounds.top + 1) && almost(rowBoxes.at(-1)[0].bottom, bounds.bottom - 1) &&
          rowBoxes.slice(1).every((row, index) => almost(row[0].top - rowBoxes[index][0].bottom, 1));
        const painted = css.backgroundColor === css.borderTopColor && css.backgroundColor !== "rgba(0, 0, 0, 0)";
        const noStrayEdge = [...group.querySelectorAll("button")].every((button) => getComputedStyle(button).borderLeftWidth === "0px");
        return { rows: rows.size, horizontal, vertical, painted, noStrayEdge };
      });
      if ((width === 375 && dividers.rows < 2) || !dividers.horizontal || !dividers.vertical || !dividers.painted || !dividers.noStrayEdge) {
        find("segmented-dividers", JSON.stringify(dividers));
      }
      await capture(page, scenario, "shell-defects-system");
      if (textPercent === 100) {
        const key = `${width}-${theme}-100-snapshot-cache-collapsed`;
        const screenshot = `${key}.png`;
        await cache.locator(":scope > summary").screenshot({ path: join(options.output, screenshot) });
        report.captures.push({ key, ...scenario, view: "snapshot-cache-collapsed", screenshot });
      }
      if (width === 1440 && theme === "light" && cacheTable.collapsed) {
        await cache.locator("summary").click();
        await cache.locator(".ui-table").waitFor();
        await capture(page, scenario, "snapshot-cache-expanded");
      }
    } catch (error) {
      find("shell-defects-probe", error.message.slice(0, 1000));
    } finally {
      releaseSpace();
      await context.close();
      for (const finding of findings) report.findings.push({ capture: `shell-defects-${width}-${theme}-${textPercent}`, ...finding });
    }
  }
}

async function runScenario(ticket, scenario, fallback = false) {
  const context = await browser.newContext({ viewport: { width: scenario.width, height: 1000 }, colorScheme: scenario.theme, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const resources = [];
  page.on("pageerror", (error) => errors.push({ kind: "page-error", detail: error.message.slice(0, 500) }));
  page.on("console", (message) => { if (message.type() === "error") errors.push({ kind: "console-error", detail: message.text().slice(0, 500) }); });
  page.on("response", (response) => { const path = new URL(response.url()).pathname; if (path.startsWith("/assets/") || path.startsWith("/pets/")) resources.push({ path, status: response.status() }); });
  try {
    await page.goto((await ticket(fallback)).url, { waitUntil: "networkidle" });
    await page.locator("#view-inbox .row-main").first().waitFor();
    await page.evaluate(({ theme, textPercent, force }) => {
      localStorage.setItem("acon.theme", JSON.stringify(theme));
      document.documentElement.dataset.theme = theme;
      document.documentElement.style.fontSize = `${textPercent}%`;
      if (force) { const bad = document.createElement("div"); bad.style.width = "200vw"; bad.style.height = "1px"; bad.dataset.uiCheck = "forced-overflow"; document.body.append(bad); }
    }, { ...scenario, force: options.forceOverflow });
    if (fallback) { await checkSpace(page, scenario, resources, false); return; }
    await capture(page, scenario, "inbox", await checkSkipKeyboard(page));
    await page.evaluate(() => { location.hash = "#/local/~audit"; });
    await page.locator("#view-audit .ui-table tbody tr").first().waitFor();
    const auditText = await page.locator("#view-audit").innerText();
    const auditFindings = auditText.includes("fixture-audit") && auditText.includes("demo.read") ? [] : [{ kind: "audit-fixture", detail: "Audit view did not show the fixture and recorded operation" }];
    await capture(page, scenario, "audit", auditFindings);
    await page.evaluate(() => { location.hash = "#/local/inbox"; });
    await page.locator("#view-inbox:not([hidden]) .row-main").first().waitFor();
    await page.locator("#view-inbox .row-main").first().focus();
    await page.keyboard.press("Space");
    await page.locator("#sheet:not([hidden])").waitFor();
    await capture(page, scenario, "peek");
    await page.locator("#sheet-close").click();
    await page.keyboard.press("Control+k");
    await page.locator("#palette[open]").waitFor();
    await page.locator("#palette-input").fill("Delete the stale lint note");
    const command = page.locator("#palette-list [role='option']").filter({ hasText: "Delete the stale lint note" }).first();
    await command.waitFor();
    await capture(page, scenario, "palette");
    await command.click();
    await page.locator("#confirm[open]").waitFor();
    await capture(page, scenario, "confirm");
    await page.locator("#confirm button").filter({ hasText: /^Cancel$/ }).click();
    await page.evaluate(() => { location.hash = "#/local/demo/notes"; });
    await page.locator(".panel-mount:not([hidden]) .ui-row-open").first().waitFor();
    await settle(page);
    await page.locator("[data-ui-check=fixture][data-read-ok]").waitFor();
    if (await page.locator("[data-ui-check=fixture]").getAttribute("data-read-ok") !== "true") report.findings.push({ kind: "read-snapshot", detail: "Panel host failed to read its declared snapshot id" });
    const readNavigation = await page.evaluate(() => ({
      tabs: [...document.querySelectorAll("#tabs .tab")].map((tab) => tab.textContent),
      read: document.querySelector("#tabs .tab[aria-selected='true']")?.textContent,
    }));
    if (readNavigation.tabs.includes("fixture-read")) report.findings.push({ kind: "read-navigation-tab", detail: "A declared read appeared as a tab" });
    await page.evaluate(() => { location.hash = "#/local/demo/fixture-read"; });
    await settle(page);
    const selectedAfterRead = await page.locator("#tabs .tab[aria-selected='true']").textContent();
    if (selectedAfterRead !== readNavigation.read) report.findings.push({ kind: "read-navigation-target", detail: "A declared read became a navigation target" });
    await page.evaluate(() => { location.hash = "#/local/demo/notes"; });
    await settle(page);
    await capture(page, scenario, "panel-rows", await checkTabs(page));
    const statusFinding = await page.locator("[data-ui-check='status-only']").evaluate((row) => {
      const main = row.querySelector(".row-main").getBoundingClientRect();
      const chip = row.querySelector(".chip").getBoundingClientRect();
      const center = chip.top + chip.height / 2;
      return center < main.top - 1 || center > main.bottom + 1 ? [{ kind: "status-chip-wrapped", detail: "A status-only chip is below its row title" }] : [];
    });
    await capture(page, scenario, "status-only", statusFinding);
    await page.locator("#main").focus();
    await page.keyboard.press("j");
    const first = await page.locator(".ui-row-open").first().evaluate((el) => document.activeElement === el);
    await page.keyboard.press("j");
    const second = await page.locator(".ui-row-open").nth(1).evaluate((el) => document.activeElement === el);
    await page.keyboard.press("k");
    const keyboardFinding = await page.locator(".ui-row-open").first().evaluate((el, matches) => {
      const css = getComputedStyle(el);
      return matches.first && matches.second && document.activeElement === el && css.outlineStyle !== "none" && Number.parseFloat(css.outlineWidth) > 0 ? [] : [{ kind: "row-keyboard", detail: "j/k did not move between openable rows with visible focus" }];
    }, { first, second });
    await page.keyboard.press("Enter");
    await page.locator(".panel-mount:not([hidden]) .ui-detail").waitFor();
    await capture(page, scenario, "panel-detail", keyboardFinding);
    await page.evaluate(() => { location.hash = "#/local/demo/notes"; });
    const input = page.locator("[data-ui-check='form'] input");
    await input.waitFor();
    await input.scrollIntoViewIfNeeded();
    await input.focus();
    await page.keyboard.type("jk");
    const typingFinding = await input.evaluate((el) => el.value === "jk" && document.activeElement === el ? [] : [{ kind: "typing-shortcut", detail: "Panel row shortcuts intercepted form typing" }]);
    await capture(page, scenario, "panel-form", typingFinding);
    await capture(page, scenario, "panel-metrics", await checkMetrics(page));
    await capture(page, scenario, "panel-review", await checkReview(page));
    await capture(page, scenario, "panel-review-pages", await checkPagesReview(page));
    await capture(page, scenario, "panel-visual", await checkVisual(page));
    await page.evaluate(() => { location.hash = "#/local/demo/archive"; });
    await page.locator("#tabs .tab:last-child[aria-selected='true']").waitFor();
    await settle(page);
    await capture(page, scenario, "last-tab", await checkTabs(page, true));
    await checkSpace(page, scenario, resources, true);
    await capture(page, scenario, "mini", await checkMini(page, resources, true));
  } catch (error) {
    report.findings.push({ capture: `${scenario.width}-${scenario.theme}-${scenario.textPercent}`, kind: "probe-error", detail: error.message.slice(0, 1000) });
    await page.screenshot({ path: join(options.output, `${scenario.width}-${scenario.theme}-${scenario.textPercent}-error.png`), fullPage: true }).catch(() => {});
  } finally {
    report.findings.push(...errors.map((error) => ({ capture: `${scenario.width}-${scenario.theme}-${scenario.textPercent}`, ...error })));
    await context.close();
  }
}

/** Table and chart kit checks: keyboard sort, accessible names, text equivalents, token colors and no overflow. */
async function checkMetrics(page) {
  const section = page.locator("[data-ui-check='metrics']");
  await section.scrollIntoViewIfNeeded();
  const sort = section.locator(".ui-table thead th").nth(1).locator("button");
  await sort.focus();
  await page.keyboard.press("Enter");
  await settle(page);
  return section.evaluate((root) => {
    const findings = [];
    const add = (kind, detail) => findings.push({ kind, detail });
    const th = root.querySelectorAll(".ui-table thead th")[1];
    if (th?.getAttribute("aria-sort") !== "ascending") add("table-sort", "Enter on a header button did not sort ascending");
    const first = root.querySelector(".ui-table tbody tr th")?.textContent;
    if (first !== "Cash") add("table-sort", `First row after sort is ${first}`);
    for (const fig of root.querySelectorAll(".ui-chart")) {
      if (!fig.getAttribute("aria-label")) add("chart-name", "Chart has no accessible name");
      for (const svg of fig.querySelectorAll("svg")) if (svg.getAttribute("aria-hidden") !== "true") add("chart-svg", "Chart SVG is not hidden from assistive tech");
    }
    const values = [...root.querySelectorAll(".ui-bar-value")].map((n) => n.textContent);
    if (values.length !== 3 || !values[0]?.includes("target")) add("bars-text", `Bar text equivalents: ${values.join(" | ")}`);
    if (root.querySelectorAll(".ui-spark .ui-sr li").length !== 10) add("spark-text", "Spark has no hidden value list");
    const fill = getComputedStyle(root.querySelector(".ui-bar-fill")).fill;
    const stroke = getComputedStyle(root.querySelector(".ui-spark-line")).stroke;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--acon-accent").trim();
    if (!fill || fill === "none" || fill === "rgb(0, 0, 0)" || stroke === "none") add("chart-color", `Chart colors not from tokens (fill ${fill}, stroke ${stroke}, accent ${accent})`);
    if (root.querySelector("[style]")) add("inline-style", "Kit output carries a style attribute");
    const width = root.getBoundingClientRect().width;
    for (const el of root.querySelectorAll(".ui-bars, .ui-spark-svg, .ui-table-wrap")) if (el.getBoundingClientRect().width > width + 1) add("chart-overflow", `${el.className} wider than its panel`);
    return findings;
  });
}

/** Review kit checks: keyboard-only range selection and comment, placement, text-only rendering, no overflow. */
async function checkReview(page) {
  const section = page.locator("[data-ui-check='review']");
  await section.scrollIntoViewIfNeeded();
  await section.locator(".ui-review-gutter[tabindex='0']").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Enter");
  const typed = await page.evaluate(() => document.activeElement?.classList.contains("ui-review-input"));
  await page.keyboard.type("Keyboard comment jk");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await settle(page);
  const findings = await section.evaluate((root) => {
    const out = [];
    const add = (kind, detail) => out.push({ kind, detail });
    let comment;
    try { comment = JSON.parse(root.dataset.lastComment ?? "null"); } catch { comment = null; }
    const range = comment?.anchor?.selectors?.[0];
    if (!comment || comment.body !== "Keyboard comment jk" || range?.kind !== "lineRange" || range.startLine !== 3 || range.endLine !== 6) add("review-keyboard", `Keyboard comment did not submit the expected anchor: ${JSON.stringify(comment)?.slice(0, 300)}`);
    const view = root.querySelector(".ui-review");
    if (view?.getAttribute("data-placed") !== "1" || view?.getAttribute("data-unplaced") !== "1") add("review-placement", "Quote thread should place and the deleted one should be unplaced");
    if (root.querySelector("b, script, img")) add("review-markup", "Document text rendered as markup");
    { const styled = [...root.querySelectorAll("[style]")].find((n) => n.getAttribute("style").trim()); if (styled) add("inline-style", `Review output carries a style attribute: ${styled.tagName}.${styled.className} ${styled.getAttribute("style")}`); }
    const width = root.getBoundingClientRect().width;
    for (const el of root.querySelectorAll(".ui-review-doc, .ui-review-strip, .ui-review-box")) if (el.getBoundingClientRect().width > width + 1) add("review-overflow", `${el.className} wider than its panel`);
    return out;
  });
  if (!typed) findings.push({ kind: "review-keyboard", detail: "Enter on the gutter did not move focus to the comment box" });
  return findings;
}

/** Pages review (#115): keyboard whole-page comment, pointer region comment, unplaced strip, lazy images, no overflow. */
async function checkPagesReview(page) {
  const section = page.locator("[data-ui-check='review-pages']");
  await section.scrollIntoViewIfNeeded();
  const findings = [];
  const last = async () => section.evaluate((root) => { try { return JSON.parse(root.dataset.lastComment ?? "null"); } catch { return null; } });
  // Keyboard only: focus the first page button, move to page 3, Enter, type, Tab to Comment, Enter.
  await section.locator(".ui-review-page-btn[tabindex='0']").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const typed = await page.evaluate(() => document.activeElement?.classList.contains("ui-review-input"));
  await page.keyboard.type("Whole slide note");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await settle(page);
  const whole = await last();
  const sel = whole?.anchor?.selectors?.[0];
  if (!typed || whole?.body !== "Whole slide note" || sel?.kind !== "page" || sel.page !== 3 || sel.rect) findings.push({ kind: "review-pages-keyboard", detail: `Keyboard whole-page comment: ${JSON.stringify(whole)?.slice(0, 300)}` });
  // Pointer: drag on page 1 from 20%/30% to 70%/80% of its rendered box.
  const canvas = section.locator(".ui-review-page-canvas").first();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 4 });
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.8, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.type("Region note from pointer");
    await section.locator(".ui-review-box button[type='submit']").click();
    await settle(page);
    const region = await last();
    const r = region?.anchor?.selectors?.[0]?.rect;
    const near = (a, b) => Math.abs(a - b) < 0.03;
    if (region?.body !== "Region note from pointer" || region.anchor.selectors[0].page !== 1 || !Array.isArray(r) || !near(r[0], 0.2) || !near(r[1], 0.3) || !near(r[2], 0.7) || !near(r[3], 0.8)) findings.push({ kind: "review-pages-pointer", detail: `Pointer region comment: ${JSON.stringify(region)?.slice(0, 300)}` });
  } else findings.push({ kind: "review-pages-pointer", detail: "Page canvas has no box" });
  findings.push(...await section.evaluate((root) => {
    const out = [];
    const view = root.querySelector(".ui-review");
    if (view?.getAttribute("data-placed") !== "1" || view?.getAttribute("data-unplaced") !== "1") out.push({ kind: "review-pages-placement", detail: "Page 2 thread should place and the page 9 thread should be unplaced" });
    if (!root.querySelector(".ui-review-strip")?.textContent.includes("Page 9")) out.push({ kind: "review-pages-strip", detail: "Unplaced strip does not name the missing page" });
    if (![...root.querySelectorAll("img")].every((img) => img.loading === "lazy" && new URL(img.src).pathname.endsWith("/asset"))) out.push({ kind: "review-pages-images", detail: "Page images must be lazy plugin assets" });
    { const styled = [...root.querySelectorAll("[style]")].find((n) => n.getAttribute("style").trim()); if (styled) out.push({ kind: "inline-style", detail: `Pages review carries a style attribute: ${styled.tagName}.${styled.className} ${styled.getAttribute("style")}` }); }
    const width = root.getBoundingClientRect().width;
    for (const el of root.querySelectorAll(".ui-review-doc, .ui-review-page-canvas, .ui-review-strip, .ui-review-box")) if (el.getBoundingClientRect().width > width + 1) out.push({ kind: "review-overflow", detail: `${el.className} wider than its panel` });
    for (const btn of root.querySelectorAll(".ui-review-page-btn")) if (btn.getBoundingClientRect().height < 43) out.push({ kind: "review-pages-target", detail: "Page button under 44 px" });
    return out;
  }));
  return findings;
}

/** Visual kit checks: sandboxed frame renders, broken source falls back to text, cards fit, no markup from data. */
async function checkVisual(page) {
  const section = page.locator("[data-ui-check='visual']");
  await section.locator(".ui-visual-mermaid").first().scrollIntoViewIfNeeded();
  await section.locator(".ui-visual-mermaid").last().scrollIntoViewIfNeeded();
  const done = await page.waitForFunction(() => {
    const root = document.querySelector("[data-ui-check='visual']");
    return root && root.querySelector(".ui-visual-frame[height]:not(.ui-visual-loading)") && root.querySelector(".ui-visual-source");
  }, null, { timeout: 8000 }).then(() => true, () => false);
  await section.locator(".ui-visual-mermaid").first().scrollIntoViewIfNeeded();
  await settle(page);
  const findings = await section.evaluate((root) => {
    const out = [];
    const add = (kind, detail) => out.push({ kind, detail });
    const frame = root.querySelector(".ui-visual-frame");
    if (!frame || frame.getAttribute("sandbox") !== "allow-scripts") add("visual-sandbox", "Diagram frame missing or not sandbox=allow-scripts only");
    const h = Number(frame?.getAttribute("height"));
    if (!(h >= 80 && h <= 2000)) add("visual-height", `Frame height ${frame?.getAttribute("height")}`);
    if (root.querySelector(".ui-visual-source")?.textContent !== "flowchart LR\n  A -->") add("visual-fallback", "Broken diagram did not fall back to its source");
    if (root.querySelector("b, script, svg")) add("visual-markup", "Visual data rendered as markup in the console document");
    const styled = [...root.querySelectorAll("[style]")].find((n) => n.getAttribute("style").trim());
    if (styled) add("inline-style", `Visual output carries a style attribute: ${styled.tagName}.${styled.className}`);
    if (!root.querySelector(".ui-visual-option.recommended .ui-visual-recommended")?.textContent.includes("Recommended")) add("visual-recommended", "Recommended option is not marked by text");
    const width = root.getBoundingClientRect().width;
    for (const el of root.querySelectorAll(".ui-visual-frame, .ui-visual-options, .ui-visual-pair, .ui-visual-source")) if (el.getBoundingClientRect().width > width + 1) add("visual-overflow", `${el.className} wider than its panel`);
    return out;
  });
  if (!done) findings.push({ kind: "visual-render", detail: "Diagram did not render or fall back within 8 s" });
  // Re-render the panel: the pooled frame is detached and reattached, so it must wait for a new handshake.
  const hash = await page.evaluate(() => location.hash);
  await page.evaluate(() => { location.hash = "#/local/demo/log"; });
  await settle(page);
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForFunction(() => document.querySelector(".panel-mount:not([hidden]) [data-ui-check='visual'] .ui-visual-mermaid")?.isConnected, null, { timeout: 8000 }).catch(() => {});
  await settle(page);
  await page.evaluate(() => document.querySelector(".panel-mount:not([hidden]) [data-ui-check='visual'] .ui-visual-mermaid")?.scrollIntoView({ block: "center" }));
  const redrawn = await page.waitForFunction(() => Boolean(document.querySelector(".panel-mount:not([hidden]) [data-ui-check='visual'] .ui-visual-mermaid .ui-visual-frame[height]:not(.ui-visual-loading)")), null, { timeout: 8000 }).then(() => true, () => false);
  if (!redrawn) findings.push({ kind: "visual-reuse", detail: "A reused diagram frame did not render after the panel re-rendered" });
  return findings;
}

/** One real-motion context; only public fixture facts in intercepted snapshot responses change. */
async function runSpaceMotion(ticket) {
  const scenario = { width: 1440, theme: "light", textPercent: 100 };
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "no-preference" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const findings = [];
  const evidence = { ...scenario, status: "in_progress", initial: null, factChange: null, bulkChange: null, gap: null, followUp: null, unchangedWrites: null };
  report.spaceMotion = evidence;
  let stage = 0;
  const initialAt = new Date().toISOString();
  let messageAt;
  let settledAt;
  let gapGate;
  let capturedCount = 0;
  let motionCapture;
  page.on("pageerror", (error) => findings.push({ kind: "page-error", detail: error.message.slice(0, 500) }));
  page.on("console", (message) => { if (message.type() === "error") findings.push({ kind: "console-error", detail: message.text().slice(0, 500) }); });
  await page.route("**/p/*/snapshot", async (route) => {
    let input;
    try { input = route.request().postDataJSON(); } catch { await route.continue(); return; }
    if (input?.panel !== "space") { await route.continue(); return; }
    const currentStage = stage;
    const gate = currentStage === 3 ? gapGate : null;
    const tool = new URL(route.request().url()).pathname.split("/")[2];
    const response = await fetchFullSnapshot(route);
    const body = await response.json();
    if (tool === "demo" && body.scene) {
      const { scene } = body;
      scene.links = [...(scene.links ?? []), { kind: "message", from: "claude", to: "codex", label: "Initial history", at: initialAt }];
      if (currentStage >= 1) {
        const actor = scene.actors.find((item) => item.id === "claude");
        const card = scene.cards.find((item) => item.id === "n1");
        actor.state = "blocked";
        card.zone = "done";
        for (const zone of scene.zones) {
          if (zone.id === "work") zone.count -= 1;
          if (zone.id === "done") zone.count += 1;
        }
        scene.links.push({ kind: "message", from: "claude", to: "codex", label: "Motion probe handoff", at: messageAt });
      }
      if (currentStage >= 2) {
        for (const item of scene.actors) item.name += " updated";
        for (const zone of scene.zones) zone.count += 1;
        scene.links.push({ kind: "message", from: "codex", to: "local", label: "Settled handoff", at: settledAt });
      }
      if (currentStage >= 3) {
        scene.actors.find((item) => item.id === "local").state = "working";
        scene.cards.find((item) => item.id === "n3").zone = "work";
        for (const zone of scene.zones) {
          if (zone.id === "queue") zone.count -= 1;
          if (zone.id === "work") zone.count += 1;
        }
      }
      if (currentStage >= 4) scene.actors.find((item) => item.id === "local").name += " follow-up";
    }
    if (gate) {
      gate.pending.add(tool);
      if (gate.pending.has("demo") && gate.pending.has("echo")) gate.markReady();
      await gate.promise;
    }
    await fulfillSnapshotFixture(route, response, body);
  });
  try {
    await page.goto((await ticket()).url, { waitUntil: "networkidle" });
    await page.locator("#areas a[href='#/local/space']").waitFor();
    await page.evaluate((force) => {
      document.documentElement.dataset.theme = "light"; document.documentElement.style.fontSize = "100%"; location.hash = "#/local/space?view=room";
      if (force) { const bad = document.createElement("div"); bad.style.width = "200vw"; bad.style.height = "1px"; bad.dataset.uiCheck = "forced-overflow"; document.body.append(bad); }
    }, options.forceOverflow);
    await page.locator("#view-space .space-actor").nth(5).waitFor();
    findings.push(...await waitSpacePoll(page));
    findings.push(...await checkRoomSurface(page));
    findings.push(...await waitSpacePoll(page));
    const actorCount = await page.locator("#view-space .space-actor").count();
    if (actorCount !== 6) findings.push({ kind: "space-motion-actors", detail: `Expected six namespaced actors, got ${actorCount}` });
    evidence.initial = await page.locator("#view-space").evaluate((view) => {
      const actor = view.querySelector(".space-actor[data-key='demo:claude']");
      const idle = view.querySelector(".space-actor[data-key='demo:local'] .pet-sprite");
      const card = view.querySelector(".space-card[data-key='demo:n1']");
      const working = actor.querySelector(".pet-sprite");
      const describeSprite = (sprite) => {
        if (!sprite) return null;
        const css = getComputedStyle(sprite);
        return { row: Number(css.getPropertyValue("--row")), animation: css.animationName, duration: css.animationDuration, timing: css.animationTimingFunction };
      };
      window.__aconUiMotionNodes = { actor, card, target: card.style.transform };
      return { settle: view.querySelector(".space-plane").dataset.settle, working: describeSprite(working), idle: describeSprite(idle), cardTarget: card.style.transform, messageLabels: [...view.querySelectorAll(".space-link[data-kind='message']")].map((node) => node.textContent), reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches };
    });
    const initial = evidence.initial;
    if (initial.reducedMotion || initial.settle !== "true") findings.push({ kind: "space-motion-initial", detail: `Initial non-reduced scene did not settle: ${JSON.stringify(initial)}` });
    if (initial.working?.row !== 7 || initial.working.animation !== "pet-6" || !/^steps\(6(?:, (?:end|jump-end))?\)$/.test(initial.working.timing) || !initial.working.duration.split(",").some((duration) => Number.parseFloat(duration) > 0)) findings.push({ kind: "space-working-pose", detail: `Working sprite is not animated row 7 with six frames: ${JSON.stringify(initial.working)}` });
    if (initial.idle?.row !== 0 || initial.idle.animation !== "none") findings.push({ kind: "space-idle-motion", detail: `Idle sprite is not a static row 0: ${JSON.stringify(initial.idle)}` });
    if (initial.messageLabels.length) findings.push({ kind: "space-initial-message-replay", detail: `First settled snapshot replayed message history: ${initial.messageLabels.join(", ")}` });

    // Measure the first settled paint before popover/detail interactions change route state.
    findings.push(...await checkRoomPopover(page));
    stage = 1;
    messageAt = new Date().toISOString(); // Constant for all following polls of this fact stage.
    findings.push(...await waitSpacePoll(page));
    evidence.factChange = await page.locator("#view-space").evaluate((view) => {
      const actor = view.querySelector(".space-actor[data-key='demo:claude']");
      const card = view.querySelector(".space-card[data-key='demo:n1']");
      const sprite = actor.querySelector(".pet-sprite");
      const link = [...view.querySelectorAll(".space-link[data-kind='message']")].find((node) => node.textContent === "Motion probe handoff");
      const css = getComputedStyle(card);
      const spriteCss = sprite && getComputedStyle(sprite);
      const linkCss = link && getComputedStyle(link);
      const seconds = (value) => value.split(",").map((duration) => Number.parseFloat(duration) / (duration.trim().endsWith("ms") ? 1000 : 1));
      return {
        actorRetained: actor === window.__aconUiMotionNodes.actor, cardRetained: card === window.__aconUiMotionNodes.card,
        beforeTarget: window.__aconUiMotionNodes.target, afterTarget: card.style.transform, settle: view.querySelector(".space-plane").dataset.settle,
        transitionProperty: css.transitionProperty, transitionSeconds: seconds(css.transitionDuration), activeTransformTransitions: card.getAnimations().filter((animation) => animation.transitionProperty === "transform").length,
        state: actor.dataset.state, row: spriteCss ? Number(spriteCss.getPropertyValue("--row")) : null,
        messageAnimation: linkCss?.animationName ?? null, messageSeconds: linkCss ? seconds(linkCss.animationDuration) : [],
        rosterMessage: [...view.querySelectorAll(".space-roster-link")].find((node) => node.textContent.includes("Motion probe handoff"))?.textContent ?? null,
        messageLabels: [...view.querySelectorAll(".space-link[data-kind='message']")].map((node) => node.textContent),
      };
    });
    const fact = evidence.factChange;
    if (!fact.actorRetained || !fact.cardRetained) findings.push({ kind: "space-keyed-identity", detail: "Actor/card nodes were replaced after a public fact changed" });
    if (fact.settle !== "false" || fact.beforeTarget === fact.afterTarget) findings.push({ kind: "space-card-motion", detail: `Single fact did not move the existing card with settle=false: ${JSON.stringify(fact)}` });
    if (!fact.transitionProperty.split(",").map((value) => value.trim()).includes("transform") || !fact.transitionSeconds.some((duration) => duration > 0) || fact.transitionSeconds.some((duration) => duration > 0.8)) findings.push({ kind: "space-card-transition", detail: `Expected a transform transition of at most 0.8s: ${fact.transitionProperty} ${fact.transitionSeconds.join(", ")}s` });
    if (fact.activeTransformTransitions < 1) findings.push({ kind: "space-card-transition", detail: "The changed card had no actual transform transition running" });
    if (fact.state !== "blocked" || fact.row !== 5) findings.push({ kind: "space-blocked-pose", detail: `Blocked actor did not use row 5: ${fact.state}, row ${fact.row}` });
    if (fact.messageAnimation !== "space-message" || fact.messageSeconds.length !== 1 || fact.messageSeconds[0] !== 10) findings.push({ kind: "space-message-motion", detail: `New message did not use its 10s CSS fade: ${fact.messageAnimation} ${fact.messageSeconds.join(", ")}s` });
    if (!fact.rosterMessage?.includes("demo / claude → demo / codex: message, Motion probe handoff")) findings.push({ kind: "space-message-equivalent", detail: "The full relationship label was missing from the readable roster" });
    if (fact.messageLabels.length !== 1 || fact.messageLabels[0] !== "Motion probe handoff") findings.push({ kind: "space-initial-message-replay", detail: `An unrelated fact replayed initial message history: ${fact.messageLabels.join(", ")}` });
    // Observe the actual CSS transition completion, never a guessed sleep interval.
    await page.locator(".space-card[data-key='demo:n1']").evaluate(async (card) => { await Promise.all(card.getAnimations().filter((animation) => animation.transitionProperty === "transform").map((animation) => animation.finished.catch(() => {}))); });
    await page.locator("#view-space .space-scroll").scrollIntoViewIfNeeded();
    await capture(page, scenario, "space-motion", findings);
    motionCapture = report.captures.at(-1);
    capturedCount = findings.length;

    await page.evaluate(() => {
      const records = [];
      const observer = new MutationObserver((changes) => records.push(...changes.map((change) => `${change.type}:${change.attributeName ?? ""}:${change.target.nodeName}`)));
      observer.observe(document.querySelector("#view-space"), { subtree: true, childList: true, attributes: true, characterData: true });
      window.__aconUiSpaceWatch = { observer, records };
    });
    let writes;
    try { findings.push(...await waitSpacePoll(page)); }
    finally {
      writes = await page.evaluate(() => {
        const watch = window.__aconUiSpaceWatch;
        watch.records.push(...watch.observer.takeRecords().map((change) => `${change.type}:${change.attributeName ?? ""}:${change.target.nodeName}`));
        watch.observer.disconnect(); delete window.__aconUiSpaceWatch;
        return watch.records;
      });
    }
    evidence.unchangedWrites = writes.length;
    if (writes.length) findings.push({ kind: "space-motion-unchanged-writes", detail: `${writes.length} DOM writes when the fact stage was unchanged: ${writes.slice(0, 5).join(", ")}` });

    settledAt = new Date().toISOString();
    stage = 2; // Three actor names plus four zone counts change, exceeding the six-record motion cap.
    findings.push(...await waitSpacePoll(page));
    evidence.bulkChange = await page.locator("#view-space").evaluate((view) => ({
      settle: view.querySelector(".space-plane").dataset.settle,
      transitionSeconds: [...view.querySelectorAll(".space-card")].flatMap((card) => getComputedStyle(card).transitionDuration.split(",").map((duration) => Number.parseFloat(duration))),
      messageLinks: view.querySelectorAll(".space-link[data-kind='message']").length,
      updatedActors: [...view.querySelectorAll(".space-actor strong")].filter((node) => node.textContent.includes("updated")).length,
      zoneCounts: Object.fromEntries([...view.querySelectorAll(".space-roster-zone")].filter((node) => node.dataset.key.startsWith("demo:")).map((node) => [node.dataset.key, Number(node.textContent.slice(node.textContent.lastIndexOf(":") + 1).trim())])),
    }));
    const bulk = evidence.bulkChange;
    const expectedCounts = { "demo:queue": 2, "demo:work": 1, "demo:review": 2, "demo:done": 2 };
    const countsUpdated = Object.keys(bulk.zoneCounts).length === 4 && Object.entries(expectedCounts).every(([key, value]) => bulk.zoneCounts[key] === value);
    if (bulk.settle !== "true" || bulk.updatedActors !== 3 || !countsUpdated || bulk.transitionSeconds.some((duration) => duration !== 0) || bulk.messageLinks !== 0) findings.push({ kind: "space-bulk-settle", detail: `Bulk fact change replayed motion or failed to update seven records: ${JSON.stringify(bulk)}` });

    // Hold both next responses while the normal one-second shell ticks keep running.
    // This distinguishes the true snapshot gap from render/no-op calls in between.
    await page.evaluate(() => {
      window.__aconUiLastSpaceObservedAt = Date.now();
      window.__aconUiGapCard = document.querySelector(".space-card[data-key='demo:n3']");
      window.__aconUiGapTarget = window.__aconUiGapCard.style.transform;
    });
    let releaseGate;
    let markReady;
    gapGate = {
      pending: new Set(),
      promise: new Promise((done) => { releaseGate = done; }),
      ready: new Promise((done) => { markReady = done; }),
      release: () => releaseGate(),
      markReady: () => markReady(),
    };
    stage = 3; // One actor state, one card zone and two zone counts change: four records only.
    const gapPoll = waitSpacePoll(page);
    await Promise.race([gapGate.ready, gapPoll]);
    if (!gapGate.pending.has("demo") || !gapGate.pending.has("echo")) throw new Error("Both fixture Space responses were not held at the gap gate");
    const waitedMs = await page.evaluate(async () => {
      const deadline = window.__aconUiLastSpaceObservedAt + 3000;
      await new Promise((done) => {
        const check = () => {
          const remaining = deadline - Date.now();
          if (remaining < 0) done();
          else setTimeout(check, remaining + 1);
        };
        check();
      });
      return Date.now() - window.__aconUiLastSpaceObservedAt;
    });
    gapGate.release();
    findings.push(...await gapPoll);
    evidence.gap = await page.locator("#view-space").evaluate((view, held) => {
      const card = view.querySelector(".space-card[data-key='demo:n3']");
      return {
        ...held, settle: view.querySelector(".space-plane").dataset.settle,
        cardRetained: card === window.__aconUiGapCard, beforeTarget: window.__aconUiGapTarget, afterTarget: card.style.transform,
        transitionSeconds: getComputedStyle(card).transitionDuration.split(",").map((duration) => Number.parseFloat(duration)),
        localState: view.querySelector(".space-actor[data-key='demo:local']").dataset.state,
        messageLabels: [...view.querySelectorAll(".space-link[data-kind='message']")].map((node) => node.textContent),
      };
    }, { waitedMs, pendingTools: [...gapGate.pending].sort() });
    const gap = evidence.gap;
    if (!(gap.waitedMs > 3000) || !gap.cardRetained || gap.beforeTarget === gap.afterTarget || gap.localState !== "working" || gap.settle !== "true" || gap.transitionSeconds.some((duration) => duration !== 0)) findings.push({ kind: "space-receipt-gap-settle", detail: `An actual >3s receipt gap did not move directly to the final facts: ${JSON.stringify(gap)}` });
    if (gap.messageLabels.length) findings.push({ kind: "space-settled-message-replay", detail: `A gap replayed consumed messages: ${gap.messageLabels.join(", ")}` });

    stage = 4; // A single unrelated actor name changes while all message identities stay unchanged.
    findings.push(...await waitSpacePoll(page));
    evidence.followUp = await page.locator("#view-space").evaluate((view, at) => ({
      settle: view.querySelector(".space-plane").dataset.settle,
      name: view.querySelector(".space-actor[data-key='demo:local'] strong").textContent,
      messageLabels: [...view.querySelectorAll(".space-link[data-kind='message']")].map((node) => node.textContent),
      settledMessageAgeMs: Date.now() - Date.parse(at),
    }), settledAt);
    const followUp = evidence.followUp;
    if (followUp.settle !== "false" || !followUp.name.includes("follow-up")) findings.push({ kind: "space-follow-up-fact", detail: `A single subsequent fact did not enter the non-settled state: ${JSON.stringify(followUp)}` });
    if (!(followUp.settledMessageAgeMs < 10000)) findings.push({ kind: "space-replay-probe-age", detail: `Settled handoff was already ${followUp.settledMessageAgeMs}ms old; the replay check did not exercise the 10s window` });
    if (followUp.messageLabels.length) findings.push({ kind: "space-settled-message-replay", detail: `A small unrelated fact replayed consumed messages: ${followUp.messageLabels.join(", ")}` });
  } catch (error) {
    findings.push({ kind: "space-motion-probe", detail: error.message.slice(0, 1000) });
    await page.screenshot({ path: join(options.output, "1440-light-100-space-motion-error.png"), fullPage: true }).catch(() => {});
  } finally {
    gapGate?.release();
    const pending = findings.slice(capturedCount);
    if (motionCapture) motionCapture.findings.push(...pending);
    report.findings.push(...pending.map((finding) => ({ capture: "1440-light-100-space-motion", ...finding })));
    evidence.findings = findings;
    evidence.status = findings.length || motionCapture?.findings.length ? "failed" : "passed";
    await context.close();
  }
}

/** Room/WebGL share the actual keyed DOM controls; projected graphics have separate geometry checks. */
async function runSpaceViews(ticket) {
  report.spaceViews = [];
  const keyboardOrder = async (page, keys) => {
    const actual = []; let visibleFocus = true;
    // Park the pointer off the scene: Tab scrolls billboards under a resting pointer, and its hover rewrites the description.
    await page.mouse.move(0, 0);
    await page.locator(".space-scroll").focus();
    for (let index = 0; index < keys.length; index += 1) {
      await page.keyboard.press("Tab");
      const current = await page.evaluate(() => {
        const el = document.activeElement, css = getComputedStyle(el), actor = el.matches(".space-actor");
        const description = document.querySelector(actor ? ".space-actor-popover" : ".space-selection");
        const described = description && !description.hidden && (actor ? el.getAttribute("aria-describedby") === description.id : description.textContent === el.getAttribute("aria-label"));
        return { key: el.dataset.key, outline: css.outlineStyle !== "none" && Number.parseFloat(css.outlineWidth) > 0 && described };
      });
      actual.push(current.key); visibleFocus &&= current.outline;
    }
    return { expected: keys, actual, visibleFocus, passed: JSON.stringify(keys) === JSON.stringify(actual) && visibleFocus };
  };
  for (const width of [375, 768, 1024, 1440]) for (const theme of ["light", "dark"]) for (const textPercent of [100, 200]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    const findings = [], requests = [], errors = [];
    page.on("pageerror", (error) => errors.push({ kind: "page-error", detail: error.message }));
    page.on("console", (message) => { if (message.type() === "error") errors.push({ kind: "console-error", detail: message.text().slice(0, 1000) }); });
    page.on("response", (response) => requests.push({ path: new URL(response.url()).pathname, status: response.status() }));
    const evidence = { width, theme, textPercent, requests, findings };
    try {
      await page.goto((await ticket()).url, { waitUntil: "networkidle" });
      await page.evaluate(({ size, force }) => {
        document.documentElement.style.fontSize = `${size}%`; location.hash = "#/local/space?view=room";
        if (force) { const bad = document.createElement("div"); bad.style.width = "200vw"; bad.style.height = "1px"; bad.dataset.uiCheck = "forced-overflow"; document.body.append(bad); }
      }, { size: textPercent, force: options.forceOverflow });
      await page.locator(".space-actor").nth(5).waitFor();
      await page.locator(".space-card").nth(5).waitFor();
      findings.push(...await checkRoomSurface(page), ...await checkRoomPopover(page));
      if (width === 375 && theme === "light" && textPercent === 100) {
        await page.locator(".space-room-text-view").click();
        await page.locator(".space-team:not([hidden])").waitFor();
        await page.locator(".space-content").waitFor({ state: "hidden" });
        await page.locator("[data-space-section-tab='room']").click();
        await page.locator(".space-content:not([hidden]) .space-actor").first().waitFor();
        evidence.textAlternative = "Team round trip";
      }
      const keys = await page.locator(".space-plane button").evaluateAll((nodes) => nodes.map((n) => n.dataset.key));
      await page.locator("[data-space-view='room']").click();
      await settle(page);
      evidence.room = await page.locator("#view-space").evaluate((view) => ({
        view: view.dataset.spaceView, keys: [...view.querySelectorAll(".space-plane button")].map((n) => n.dataset.key),
        transform: getComputedStyle(view.querySelector(".space-plane")).transform,
        preserve: getComputedStyle(view.querySelector(".space-plane")).transformStyle,
        transition: getComputedStyle(view.querySelector(".space-plane")).transitionDuration,
        // Every billboard must be reachable by scrolling: none may sit above or left of the scroll origin.
        outside: (() => {
          const scroll = view.querySelector(".space-scroll"), box = scroll.getBoundingClientRect();
          return [...view.querySelectorAll(".space-actor,.space-card")].map((el) => {
            const r = el.getBoundingClientRect();
            const x = r.left - box.left + scroll.scrollLeft, y = r.top - box.top + scroll.scrollTop;
            return { key: el.dataset.key, x: Math.round(x), y: Math.round(y), right: Math.round(x + r.width), bottom: Math.round(y + r.height), sw: scroll.scrollWidth, sh: scroll.scrollHeight };
          }).filter((p) => p.x < -1 || p.y < -1 || p.right > p.sw + 1 || p.bottom > p.sh + 1);
        })(),
      }));
      findings.push(...await checkRoomSurface(page));
      if (evidence.room.outside.length) findings.push({ kind: "space-room-clipped", detail: JSON.stringify(evidence.room.outside.slice(0, 6)) });
      if (JSON.stringify(keys) !== JSON.stringify(evidence.room.keys) || evidence.room.view !== "room" || evidence.room.preserve !== "preserve-3d" || evidence.room.transform === "none" || evidence.room.transition !== "0s") findings.push({ kind: "space-room-contract", detail: JSON.stringify(evidence.room) });
      await page.locator(".space-scroll").focus(); await page.keyboard.press("ArrowRight"); await settle(page);
      const rotated = await page.locator(".space-plane").evaluate((el) => getComputedStyle(el).transform);
      findings.push(...await checkRoomSurface(page));
      if (rotated === evidence.room.transform) findings.push({ kind: "space-room-keyboard", detail: "ArrowRight did not rotate the Room camera" });
      if (requests.some((r) => (r.path.startsWith("/vendor/") && !r.path.startsWith("/vendor/icons/")) || r.path === "/space3d.js")) findings.push({ kind: "space-lazy-vendor", detail: "Flat or Room loaded WebGL code" });
      await page.locator(".space-scroll").scrollIntoViewIfNeeded();
      await capture(page, { width, theme, textPercent }, "space-room", findings);
      evidence.roomKeyboard = await keyboardOrder(page, keys);
      if (!evidence.roomKeyboard.passed) findings.push({ kind: "space-room-focus", detail: JSON.stringify(evidence.roomKeyboard) });
      const button = page.locator("button[data-space-view='3d']");
      if (await button.count() !== 1) throw new Error("Browser fixture must support WebGL2 to verify 3D");
      if (width === 1440 && theme === "light" && textPercent === 100) await page.emulateMedia({ reducedMotion: "no-preference" });
      await button.click();
      await page.locator(".space-webgl[data-ready='true'][data-pending-frames='0']").waitFor();
      const geometry = () => page.locator("#view-space").evaluate((view) => {
        const plane = view.querySelector(".space-plane").getBoundingClientRect();
        const canvas = view.querySelector("canvas").getBoundingClientRect(), scroll = view.querySelector(".space-scroll").getBoundingClientRect();
        const canvasVisible = canvas.width > 0 && canvas.height > 0 && canvas.left >= scroll.left - 1 && canvas.top >= scroll.top - 1 && canvas.right <= scroll.right + 1 && canvas.bottom <= scroll.bottom + 1;
        return { canvasVisible, canvas: { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height }, scroll: { x: scroll.x, y: scroll.y, width: scroll.width, height: scroll.height }, view: view.dataset.spaceView, keys: [...view.querySelectorAll(".space-plane button")].map((n) => n.dataset.key),
          errors: [...view.querySelectorAll(".space-actor,.space-card")].map((el) => { const box = el.getBoundingClientRect(); return Math.hypot(box.left + box.width / 2 - plane.left - Number(el.dataset.projectedX), box.top + box.height / 2 - plane.top - Number(el.dataset.projectedY)); }),
          ...view.querySelector(".space-webgl").dataset };
      });
      evidence.initial3d = await geometry();
      findings.push(...await checkRoomSurface(page));
      await page.locator(".space-camera button").filter({ hasText: "Rotate left" }).click(); await settle(page);
      evidence.rotated3d = await geometry();
      // Navigating to Space while on Space (navigate() on the same hash calls route()) forces a refresh with unchanged
      // facts; the overlay must stay projected. A link to the same hash fires no hashchange, so dispatch the route.
      await page.evaluate(() => window.dispatchEvent(new HashChangeEvent("hashchange"))); await settle(page);
      evidence.renavigated3d = await geometry();
      if (evidence.renavigated3d.errors.some((error) => !Number.isFinite(error) || error > 8)) findings.push({ kind: "space-overlay-renavigate", detail: JSON.stringify(evidence.renavigated3d.errors) });
      // Read the current drawing buffer in the same frame as a camera invalidation.
      // This catches an opaque backdrop accidentally painting over every pet sprite.
      evidence.spritePixels = await page.evaluate(() => {
        document.querySelector(".space-scroll").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
        return new Promise((done) => requestAnimationFrame(() => {
          const canvas = document.querySelector(".space-canvas"), gl = canvas.getContext("webgl2");
          const scale = canvas.width / canvas.getBoundingClientRect().width;
          const pixels = [...document.querySelectorAll(".space-actor")].map((actor) => {
            const bytes = new Uint8Array(4);
            gl.readPixels(Math.floor(Number(actor.dataset.projectedX) * scale), canvas.height - 1 - Math.floor(Number(actor.dataset.projectedY) * scale), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
            return { id: actor.dataset.key, rgba: [...bytes] };
          });
          done(pixels);
        }));
      });
      if (!evidence.spritePixels.some(({ rgba }) => rgba.slice(0, 3).some((channel) => channel < 190))) findings.push({ kind: "space-sprite-occluded", detail: JSON.stringify(evidence.spritePixels) });
      for (const sample of [evidence.initial3d, evidence.rotated3d]) {
        if (!sample.canvasVisible || sample.view !== "3d" || JSON.stringify(sample.keys) !== JSON.stringify(keys) || sample.errors.some((error) => !Number.isFinite(error) || error > 8)) findings.push({ kind: "space-projected-overlay", detail: JSON.stringify(sample) });
        if (!(Number(sample.modelCount) > 0)) findings.push({ kind: "space-model-fixture", detail: "Installed GLB fixture did not produce model furniture" });
      }
      // At the default camera each model must read as furniture, not a few pixels: 40 px on its longer side on
      // desktop. A 375 px phone fits a 10-unit floor into ~340 px, so its floor is 24 px; zoom in for detail there.
      // 200% text grows the DOM-measured layout (not the furniture), so the floor applies at 100% text; 200% is recorded.
      if (!options.artRoot && !requests.some((entry) => entry.path === "/assets/office/desk" && entry.status === 200)) findings.push({ kind: "space-3d-desk-response", detail: "3D did not load its installed desk texture" });
      const modelFloor = width >= 1024 ? 40 : 24;
      if (textPercent === 100 && Number(evidence.initial3d.modelCount) > 0 && !(Number(evidence.initial3d.modelMinPx) >= modelFloor)) findings.push({ kind: "space-model-size", detail: `smallest model ${evidence.initial3d.modelMinPx}px on its longer side (needs ${modelFloor}); ${evidence.initial3d.modelSides}` });
      await page.locator(".space-scroll").scrollIntoViewIfNeeded();
      await capture(page, { width, theme, textPercent }, "space-3d");
      if (width === 1440 && theme === "light" && textPercent === 100) {
        const beforeBurst = await page.locator(".space-webgl").evaluate((el) => Number(el.dataset.renderCount));
        await page.route("**/p/demo/snapshot", async (route) => {
          const response = await fetchFullSnapshot(route), body = await response.json();
          if (body.scene) body.scene.actors[0].state = "blocked";
          await fulfillSnapshotFixture(route, response, body);
        });
        findings.push(...await waitSpacePoll(page));
        await page.locator(".space-webgl[data-pending-frames='0']").waitFor();
        evidence.burst = await page.locator(".space-webgl").evaluate((el, before) => ({ before, after: Number(el.dataset.renderCount), reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, pending: Number(el.dataset.pendingFrames) }), beforeBurst);
        if (evidence.burst.reduced || evidence.burst.after <= evidence.burst.before + 1 || evidence.burst.pending !== 0) findings.push({ kind: "space-bounded-burst", detail: JSON.stringify(evidence.burst) });
        evidence.idle = await page.locator(".space-webgl").evaluate(async (mount) => {
          const before = Number(mount.dataset.renderCount), started = performance.now();
          await new Promise((done) => setTimeout(done, 10000));
          return { milliseconds: performance.now() - started, before, after: Number(mount.dataset.renderCount), pending: Number(mount.dataset.pendingFrames) };
        });
        if (evidence.idle.after !== evidence.idle.before || evidence.idle.pending !== 0 || evidence.idle.milliseconds < 10000) findings.push({ kind: "space-idle-cost", detail: JSON.stringify(evidence.idle) });
      }
      evidence.webglKeyboard = await keyboardOrder(page, keys);
      if (!evidence.webglKeyboard.passed) findings.push({ kind: "space-3d-focus", detail: JSON.stringify(evidence.webglKeyboard) });
      await page.locator(".space-webgl canvas").evaluate((canvas) => canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
      await page.locator("#view-space[data-space-view='room']").waitFor();
      if (!(await page.locator(".space-view-notice").isVisible())) findings.push({ kind: "space-context-loss", detail: "Context loss failed to reveal Room fallback notice" });
      evidence.contextLoss = "Room with notice";
    } catch (error) { findings.push({ kind: "space-views-probe", detail: error.message.slice(0, 1500) }); }
    finally {
      findings.push(...errors); report.findings.push(...findings.map((f) => ({ capture: `${width}-${theme}-${textPercent}-space-views`, ...f })));
      report.spaceViews.push(evidence); await context.close();
    }
  }
  // Real WebGL2 with no pack must still render usable box furniture.
  const boxContext = await browser.newContext({ viewport: { width: 375, height: 1000 }, reducedMotion: "reduce" });
  const boxPage = await boxContext.newPage();
  try {
    await boxPage.goto((await ticket(true)).url, { waitUntil: "networkidle" });
    await boxPage.evaluate(() => { location.hash = "#/local/space?view=room"; });
    await boxPage.locator(".space-actor").first().waitFor();
    await boxPage.locator("button[data-space-view='3d']").click();
    await boxPage.locator(".space-webgl[data-ready='true'][data-pending-frames='0']").waitFor();
    const stats = await boxPage.locator(".space-webgl").evaluate((el) => ({ ...el.dataset }));
    if (!(Number(stats.boxCount) > 0) || Number(stats.modelCount) !== 0) report.findings.push({ kind: "space-box-fallback", detail: JSON.stringify(stats) });
    report.spaceViews.push({ pack: false, ...stats });
    await boxPage.locator(".space-scroll").scrollIntoViewIfNeeded();
    await capture(boxPage, { width: 375, theme: "light", textPercent: 100 }, "space-3d-boxes");
  } catch (error) { report.findings.push({ kind: "space-box-fallback", detail: error.message }); }
  finally { await boxContext.close(); }
  // Explicit no-WebGL2 path, including a persisted 3D preference.
  const context = await browser.newContext({ viewport: { width: 375, height: 1000 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => { const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...args) { return type === "webgl2" ? null : original.call(this, type, ...args); }; localStorage.setItem("acon.space.view", "3d"); });
    await page.goto((await ticket(true)).url, { waitUntil: "networkidle" });
    await page.evaluate(() => { location.hash = "#/local/space?view=room"; });
    await page.locator("#view-space[data-space-view='room'] .space-actor").first().waitFor();
    const hidden = await page.locator("button[data-space-view='3d']").count() === 0;
    const notice = await page.locator(".space-view-notice").isVisible();
    if (!hidden || !notice) report.findings.push({ kind: "space-no-webgl", detail: `3D hidden=${hidden}, fallback notice=${notice}` });
    report.spaceViews.push({ webgl2: false, hidden, notice });
  } catch (error) { report.findings.push({ kind: "space-no-webgl", detail: error.message }); }
  finally { await context.close(); }
}

try {
  await mkdir(options.output, { recursive: true });
  if (options.baseline) baseline = JSON.parse(await readFile(options.baseline, "utf8"));
  const modulePath = await findPlaywright();
  const playwright = await import(pathToFileURL(modulePath).href);
  const chromium = playwright.chromium ?? playwright.default?.chromium;
  if (!chromium) throw new Error("The selected Playwright module does not export chromium");
  scratch = await mkdtemp(join(tmpdir(), "acon-ui-check-"));
  for (const directory of ["home", "tmp", "agenthub"]) await mkdir(join(scratch, directory));
  const env = { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: join(scratch, "home"), TMPDIR: join(scratch, "tmp"), AGENTHUB_HOME: join(scratch, "agenthub") };
  const ticket = await startFixture(env);
  process.env.TMPDIR = env.TMPDIR;
  browser = await chromium.launch({ headless: true, env, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
  report.browserVersion = browser.version();
  const focused = options.fleetOnly || options.shellDefectsOnly || options.governorOnly || options.devTrackerOnly || options.flowCanvasOnly || options.paletteOnly || options.railIconsOnly || options.staticOnly || options.spaceMotionOnly || options.spaceViewsOnly || options.spaceTrackerOnly || options.loginOnly || options.visualOnly || options.queuesOnly;
  if (!focused) {
    await runPanelWorker(ticket);
    for (const width of report.matrix.widths) for (const theme of report.matrix.themes) for (const textPercent of report.matrix.textPercent) await runScenario(ticket, { width, theme, textPercent });
    for (const theme of report.supplementalMatrix.themes) await runScenario(ticket, { width: 320, theme, textPercent: 100 }, true);
    for (const width of [768, 1024]) for (const theme of report.matrix.themes) await runCoarse(ticket, theme, width);
    for (const theme of report.miniPopout.themes) for (const textPercent of report.miniPopout.textPercent) await runMini(ticket, { width: report.miniPopout.width, theme, textPercent }, "mini-popout", report.miniPopout.height, true);
    await runMini(ticket, { width: 375, theme: "light", textPercent: 100 }, "mini-fallback", 1000, false);
  }
  if (!focused || options.fleetOnly) await runFleet(ticket);
  if (!focused || options.governorOnly) await runGovernor(ticket);
  if (!focused || options.devTrackerOnly) await runDevTracker({ browser, ticket, report, capture, forceOverflow: options.forceOverflow });
  if (!focused || options.paletteOnly) await runPaletteChecks(ticket);
  if (!focused || options.railIconsOnly) await runRailIcons(ticket);
  if (!focused || options.shellDefectsOnly) await runShellDefects(ticket);
  if (!focused || options.queuesOnly) await runQueues(ticket);
  if (!focused || options.spaceMotionOnly) await runSpaceMotion(ticket);
  if (!focused || options.spaceViewsOnly) {
    await runSpaceViews(ticket);
    await runLongRoomPopover(ticket);
    await runSpaceFoundation({ browser, ticket, report, output: options.output });
    await runSpaceTeam({ browser, ticket, report, output: options.output });
    await runSpaceFlow({ browser, ticket, report, output: options.output });
    await runSpaceBoard({ browser, ticket, report, output: options.output });
  }
  if (!focused || options.spaceViewsOnly || options.flowCanvasOnly) await runFlowCanvas({ browser, ticket, report, output: options.output });
  if (!focused || options.spaceViewsOnly || options.spaceTrackerOnly) await runSpaceTracker({ browser, ticket, report, output: options.output });
  if (!focused || options.visualOnly) await runVisualCheck({ browser, root, report, output: options.output, env, scratch });
  if (!focused || options.loginOnly) await runLoginCheck({ browser, root, report, output: options.output, forceOverflow: options.forceOverflow, env, scratch });
  if (!focused || options.staticOnly) await runStaticCheck({ browser, root, capture, report, output: options.output, forceOverflow: options.forceOverflow });
} catch (error) {
  report.findings.push({ kind: "setup-error", detail: error.message.slice(0, 1500) });
} finally {
  await cleanup();
  report.finishedAt = new Date().toISOString();
  report.summary = { captures: report.captures.length, findings: report.findings.length, passed: report.findings.length === 0 };
  await mkdir(options.output, { recursive: true });
  await writeFile(join(options.output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`ui-check: ${report.summary.captures} captures, ${report.summary.findings} findings; ${join(options.output, "report.json")}`);
  process.exitCode = report.summary.passed ? 0 : 1;
}
