const UNKNOWN = "Unknown (missing or invalid reading)";
const percent = (fraction) => fraction == null ? UNKNOWN : `${(100 * fraction).toFixed(1)}%`;
const value = (input) => input ?? UNKNOWN;
const columns = (...labels) => labels.map((label, index) => ({ key: String(index), label }));

export default function governPanel(host) {
  const { ui } = host;
  const panel = ui.h("section", { "aria-label": "Usage readings", "data-govern": "usage" });
  host.mount.append(panel);
  function section(caption, headings, source, format) {
    if (!source) return ui.h("section", {}, ui.h("h2", { text: caption }), ui.notice(UNKNOWN));
    if (!source.length) return ui.h("section", {}, ui.h("h2", { text: caption }), ui.empty("No readings reported."));
    return ui.table({ caption, columns: columns(...headings), rows: source.map(format), sortable: false });
  }
  host.onSnapshot((snapshot) => {
    const status = snapshot.status ?? { unknown: "Status has not been reported" };
    const report = snapshot.report ?? { unknown: "Report has not been reported" };
    const usage = (row) => [value(row.label), value(row.tokens), percent(row.aboveContextFraction)];
    const warnings = status.warnings?.map((warning) => ui.notice(
      warning.kind === "credit" ? `${value(warning.label)}: credits expire within 14 days with more than half unused.` :
        `${value(warning.label)}: projected exhaustion is more than a day before reset.`, "warn")) ?? [];
    panel.replaceChildren(
      ui.h("h1", { class: "lead", text: "Usage governor" }),
      ...warnings,
      ...(status.unknown ? [ui.notice(`Status unknown: ${status.unknown}.`)] : [
        section("Account pace", ["Account", "Pace", "Used", "Reset (UTC)", "Exhaustion (UTC)"], status.accounts, (row) =>
          [value(row.label), percent(row.pace), percent(row.usedFraction), value(row.resetAt), value(row.projectedExhaustionAt)]),
        section("Credits", ["Credit", "Balance", "Monthly cap", "Expiry (UTC)", "Days left"], status.credits, (row) =>
          [value(row.label), value(row.balance), value(row.monthlyCap), value(row.expiresAt), value(row.daysLeft)]),
      ]),
      ...(report.unknown ? [ui.notice(`Report unknown: ${report.unknown}.`)] : [
        section("Weekly usage by tool", ["Tool", "Tokens", "Above context threshold"], report.tools, usage),
        section("Weekly usage by repo", ["Repo", "Tokens", "Above context threshold"], report.repos, usage),
        section("Recent placement decisions", ["Time (UTC)", "Tool", "Account", "Mode", "Reason"], report.placements, (row) =>
          [value(row.at), value(row.tool), value(row.label), value(row.mode), value(row.reason)]),
      ]),
    );
  });
  return { show() {}, hide() {}, destroy() { panel.remove(); } };
}
