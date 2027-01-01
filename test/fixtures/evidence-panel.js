// Direct reads belong to the view that requested them. Each show gets its own
// identity, even when the user returns to a previously selected revision.
export default function evidencePanel(host) {
  const { ui, mount } = host;
  let active;
  return {
    async show(panel, params) {
      const { projectId = "alpha", taskId = "build", environment = "linux", head = "shared", revision = "r1" } = params;
      const request = { panel, projectId, taskId, environment, head, revision };
      active = request;
      mount.replaceChildren(ui.notice("Loading checks..."));
      const reply = await host.snapshot(request).catch(() => null);
      if (active !== request) return;
      if (!Array.isArray(reply?.rows)) {
        mount.replaceChildren(ui.notice("Checks could not load. Reopen this panel to retry.", "err"));
        return;
      }
      const rows = reply.rows;
      const successes = rows.filter((row) => row.state === "success").length;
      const labels = {
        unknown: "Unknown (no observation)",
        lost: "Lost (work started, result unrecoverable)",
        withheld: "Withheld by source",
      };
      mount.replaceChildren(
        ui.h("h2", { text: `${projectId} / ${taskId} / ${environment} / ${head} / ${revision}` }),
        ...(successes ? [ui.h("p", { text: `Successful checks (${successes})` })] : []),
        ui.rows(rows, (row) => ui.row({
          title: row.name,
          chip: row.state === "success"
            ? { text: `Success (${row.value})`, tone: "ok" }
            : { text: labels[row.state], tone: "warn" },
        })) ?? ui.empty("No checks for this selection"),
      );
    },
    hide() { active = undefined; },
  };
}
