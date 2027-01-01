// This example reads only on show() and does not live-update. Each request
// captures its own selection, including the revision to read.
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
      if (reply?.ok === false || !Array.isArray(reply?.rows)) {
        const cause = (typeof reply?.error === "string" && reply.error.trim()) || "The snapshot request failed. Check System for details.";
        const message = /[.!?]$/.test(cause) ? cause : `${cause}.`;
        mount.replaceChildren(ui.notice(`${message} Reopen this panel to retry.`, "err"));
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
