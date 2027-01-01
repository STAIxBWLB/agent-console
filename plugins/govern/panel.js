const UNKNOWN = "Unknown";
const percent = (fraction) => fraction == null ? UNKNOWN : `${(100 * fraction).toFixed(1)}%`;
const value = (input) => input ?? UNKNOWN;
const date = (iso) => iso ? iso.slice(0, 16).replace("T", " ") : UNKNOWN;
const count = (n) => n == null ? UNKNOWN : n.toLocaleString("en-US");
const columns = (...labels) => labels.map((label, index) => ({ key: String(index), label }));

export default function governPanel(host) {
  const { ui } = host;
  const panel = ui.h("section", { "aria-label": "Usage readings", "data-govern": "usage" });
  host.mount.append(panel);
  const omitted = (table, n) => n > 0
    ? [ui.notice(`The ${table} table omits ${count(n)} ${n === 1 ? "row" : "rows"}. Warnings include those readings.`)] : [];
  function section(caption, headings, source, format) {
    if (!source) return ui.h("section", {}, ui.h("h2", { text: caption }), ui.notice("Unknown. Check the governor output for missing or invalid readings."));
    if (!source.length) return ui.h("section", {}, ui.h("h2", { text: caption }), ui.empty("No readings reported."));
    return ui.table({ caption, columns: columns(...headings), rows: source.map(format), sortable: false });
  }
  host.onSnapshot((snapshot) => {
    const status = snapshot.status ?? { unknown: "Status has not been reported" };
    const report = snapshot.report ?? { unknown: "Report has not been reported" };
    const usage = (row) => [value(row.label), count(row.calls), count(row.tokens), percent(row.aboveContextFraction)];
    const warnings = status.warnings?.map((warning) => ui.notice(
      warning.kind === "credit" ? `${value(warning.label)}: credits expire within 14 days with more than half unused.` :
        `${value(warning.label)} (${value(warning.tool)}, ${value(warning.window)}) is projected to run out more than a day before reset.`, "warn")) ?? [];
    panel.replaceChildren(
      ui.h("h1", { class: "lead", text: "Usage governor" }),
      ...warnings,
      ...(status.unknown ? [ui.notice(`Status unknown. ${status.unknown}. Check asuite govern status on the console host.`)] : [
        ...(status.incomplete ? [ui.notice("Some readings are unavailable. Check the sources in asuite govern status.", "warn")] : []),
        ...omitted("Account pace", status.omittedAccounts),
        section("Account pace", ["Account", "Pace", "Used", "Tool", "Window", "Reset (UTC)", "Exhaustion (UTC)"], status.accounts, (row) =>
          [value(row.label), percent(row.pace), percent(row.usedFraction), value(row.tool), value(row.window), date(row.resetAt), date(row.projectedExhaustionAt)]),
        ...omitted("Credits", status.omittedCredits),
        section("Credits", ["Credit", "Balance ($)", "Monthly cap ($)", "Expiry (UTC)", "Days left"], status.credits, (row) =>
          [value(row.label), value(row.balance), value(row.monthlyCap), date(row.expiresAt), value(row.daysLeft)]),
      ]),
      ...(report.unknown ? [ui.notice(`Report unknown. ${report.unknown}. Check asuite govern report --format json on the console host.`)] : [
        ...(report.stored ? [ui.notice("Weekly totals include stored calls from unavailable sources. Check asuite govern status.", "warn")] : []),
        section("Weekly usage by tool", ["Tool", "Calls", "Tokens", "Calls over 200K context"], report.tools, usage),
        section("Weekly usage by repo", ["Repo", "Calls", "Tokens", "Calls over 200K context"], report.repos, usage),
        ui.h("p", { text: "Placement decisions are unknown. The governor report does not include them." }),
      ]),
      ui.h("p", { text: "Unknown values indicate missing or invalid readings." }),
    );
  });
  return { show() {}, hide() {}, destroy() { panel.remove(); } };
}
