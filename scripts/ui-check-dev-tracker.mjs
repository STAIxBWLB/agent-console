// #182: real local store and panel, synthetic references only. Never follow the GitHub links.
import assert from "node:assert/strict";

// Only the isolated Bun fixture process calls this function.
export async function trackerFixture(home) {
  const { startServer } = await import("../src/server.ts");
  const { TrackerStore } = await import("../src/tracker.ts");
  const { default: plugin } = await import("../plugins/tracker/plugin.ts");
  const titles = [
    "Restore the selected page when navigating back",
    "Record the exact revision in the release notes",
    "Explain what changed when a review expires",
    "Retry only the failed export steps",
    "Make the benchmark report keyboard accessible",
    "Keep long branch names readable in small windows",
    "Include dependency status in the summary",
    "Show the source timestamp for cached results",
    "Add a preview before replacing a saved query",
    "Keep the offline queue across restarts",
    "Verify issue numbers after repository transfer",
    "Document the new contributor workflow",
    "Handle an empty response from the metadata service",
  ];
  const items = Array.from({ length: 1024 }, (_, index) => {
    const number = index + 1;
    const repo = ["paper/parser", "studio/reports", "studio/console"][index % 3];
    const kind = index % 5 === 1 ? "pr" : "issue";
    const done = index < 1000;
    const updatedAt = "2026-12-08T12:00:00Z";
    return {
      repo, kind, number, url: `https://github.com/${repo}/${kind === "pr" ? "pull" : "issues"}/${number}`,
      title: !index ? "Render <img> as text" : titles[index % titles.length],
      status: done ? "Done" : index % 2 ? "Todo" : "In Progress",
      state: !done ? "OPEN" : kind === "pr" ? "MERGED" : "CLOSED",
      labels: !index ? ["escaping"] : [index % 2 ? "enhancement" : "bug"],
      assignees: !index ? ["river"] : index % 4 ? [] : ["editor"],
      createdAt: "2026-11-30T11:00:00Z", updatedAt, closedAt: done ? updatedAt : null,
    };
  });
  const store = new TrackerStore(home);
  try { store.importItems(items); } finally { store.close(); }
  const provider = await plugin.open({ home, log() {} });
  return startServer({
    plugins: [{ tool: "tracker", file: "dev-tracker-fixture", status: "ready", manifest: plugin.manifest, provider }],
    version: "ui-check", home, pluginsDir: home, log() {}, idleMs: 15 * 60 * 1000,
  });
}

async function layoutFindings(panel) {
  return panel.evaluate((root) => {
    const findings = [];
    for (const el of [root, ...root.querySelectorAll(".dt-card, .dt-identity, th, td, .dt-batch")]) {
      if (el.closest("thead") && getComputedStyle(el.closest("thead")).position === "absolute") continue;
      if (el.scrollWidth > el.clientWidth + 1)
        findings.push({ kind: "tracker-overflow", detail: `${el.tagName}.${el.className} ${el.scrollWidth} > ${el.clientWidth}` });
    }
    for (const link of root.querySelectorAll("a")) {
      if (!/^https:\/\/github\.com\/[a-z]+\/[a-z]+\/(issues|pull)\/[1-9]\d*$/.test(link.href) ||
        link.rel !== "noopener noreferrer" || link.target !== "_blank") findings.push({ kind: "tracker-link", detail: link.href });
    }
    const unexpected = root.querySelector("[style],script,img");
    if (unexpected) findings.push({ kind: "tracker-markup", detail: unexpected.outerHTML.slice(0, 180) });
    return findings;
  });
}

async function exerciseActions(page, panel) {
  const add = panel.getByRole("button", { name: "Add item" });
  await add.press("Enter");
  const url = panel.locator('input[name="url"]');
  assert(await url.evaluate((el) => el === document.activeElement), "Add did not focus the URL");
  await url.fill("https://github.com/paper/parser/issues/2050");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Add a keyboard shortcut for search");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const dialog = page.locator("#confirm[open]");
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await panel.locator(".dt-count").textContent(), "1,024 of 1,024 items · 3 repositories");
  await panel.getByRole("button", { name: "Add to Todo" }).press("Enter");
  await dialog.getByRole("button", { name: "Add item" }).press("Enter");
  const item = panel.locator('a[href="https://github.com/paper/parser/issues/2050"]');
  await item.waitFor();
  await item.focus();
  await page.keyboard.press("Tab");
  assert(await panel.locator(".dt-move summary:focus-visible").count(), "Move has no keyboard focus");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Move item" }).press("Enter");
  await panel.locator('[aria-label="In Progress"] a[href$="/2050"]').waitFor();
  await page.reload();
  await panel.locator('[aria-label="In Progress"] a[href$="/2050"]').waitFor();
}

export async function runDevTracker({ browser, ticket, report, capture, forceOverflow }) {
  report.devTracker = [];
  for (const width of report.matrix.widths) for (const theme of report.matrix.themes) for (const textPercent of report.matrix.textPercent) {
    const scenario = { width, theme, textPercent };
    const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => report.findings.push({ ...scenario, kind: "tracker-browser", detail: error.message }));
    try {
      await page.goto((await ticket("tracker")).url);
      await page.locator('#areas a[href="#/local/tracker"]').click();
      const panel = page.locator(".dev-tracker");
      await panel.locator(".dt-card").first().waitFor();
      await page.evaluate(({ textPercent, forceOverflow }) => {
        document.documentElement.style.fontSize = `${textPercent}%`;
        if (forceOverflow) {
          const bad = document.createElement("div");
          bad.style.width = "200vw";
          bad.style.height = "1px";
          document.body.append(bad);
        }
      }, { textPercent, forceOverflow });
      assert.equal(await panel.locator(".dt-count").textContent(), "1,024 of 1,024 items · 3 repositories");
      assert.deepEqual(await panel.locator(".dt-heading h2 span").allTextContents(), ["12", "12", "1,000"]);
      assert.equal(await panel.locator(".dt-card").count(), 24, "Only one batch per status should be mounted");
      // Playwright's caret hiding leaves empty style attributes on inputs after a screenshot.
      // Leave the caret alone so the next markup check sees only the panel's DOM.
      await capture(page, scenario, "dev-tracker-board", await layoutFindings(panel), "initial");
      await panel.getByLabel("Done page").selectOption({ index: 124 });
      await panel.getByText("Render <img> as text", { exact: true }).waitFor();
      await panel.getByRole("button", { name: "Table" }).press("Enter");
      assert.equal(await panel.locator("tbody tr").count(), 20);
      await capture(page, scenario, "dev-tracker-table", await layoutFindings(panel), "initial");
      const query = panel.locator('input[type="search"]');
      await query.fill("escaping @river");
      await panel.getByRole("combobox", { name: "Repository", exact: true }).selectOption("paper/parser");
      const status = panel.getByRole("combobox", { name: "Status", exact: true });
      await status.selectOption("Todo");
      await panel.getByText("No matches", { exact: true }).waitFor();
      await status.selectOption("Done");
      assert.equal(await panel.locator("tbody tr").count(), 1);
      assert.equal(await panel.locator("tbody a").getAttribute("href"), "https://github.com/paper/parser/issues/1");
      assert.equal(await panel.locator("img").count(), 0, "Title markup was parsed");
      await panel.getByRole("button", { name: "Board" }).press("Enter");
      assert.equal(await panel.locator(".dt-card").count(), 1, "Switching layouts lost filters");
      await panel.getByRole("button", { name: "Clear" }).press("Enter");
      // The fixture is shared by all matrix cells. Write only after the last captures.
      if (!forceOverflow && width === 1440 && theme === "dark" && textPercent === 200) await exerciseActions(page, panel);
      report.devTracker.push({ ...scenario, layouts: ["Board", "Table"] });
    } catch (error) {
      report.findings.push({ ...scenario, kind: "dev-tracker", detail: error.message.slice(0, 1000) });
    } finally { await context.close(); }
  }
}
