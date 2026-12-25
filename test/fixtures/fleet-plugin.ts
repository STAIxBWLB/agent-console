import type { ConsolePlugin } from "../../src/contract.ts";

export const projects = [
  { id: "p1", root: "/work/agent-console", state: "running", instanceId: "run-one",
    peers: { planner: { state: "busy", queued: 3, needsReview: 1, doing: { text: "Checking the release plan" } },
      worker: { state: "idle", queued: 1 }, reviewer: { state: "paused" } },
    tasks: { in_progress: 2, in_review: 1, approved: 25 } },
  { id: "p2", root: "/labs/riverside", state: "running", instanceId: "run-two",
    peers: { planner: { state: "idle" }, operator: { state: "busy", doing: { text: "Running smoke tests" } } },
    tasks: { in_progress: 1, backlog: 4 } },
  { id: "p3", root: "/archive/riverside", state: "stopped", instanceId: null },
  { id: "p4", root: "/archive/site", state: "missing", instanceId: null },
];

const fixture: ConsolePlugin = {
  manifest: { api: 1, tool: "ahub", version: "0.0.1", title: "Agent Hub", panels: [{ id: "board", title: "Board" }],
    pollMs: 5000, capabilities: { actions: ["send", "pause", "resume", "propose"], confirm: true } },
  async open() {
    return {
      assets: { js: "export default () => ({ show() {}, hide() {}, destroy() {} })" },
      async snapshot() { return { ok: true, projects }; },
      async action(input) {
        if (input.action === "send") {
          if (!input.confirmed)
            return { ok: false, needsConfirm: true, preview: ["Send as the signed-in operator."], fingerprint: "fixture" };
          if (input.projectId === "p2" && input.fingerprint === "fixture")
            return { ok: false, needsConfirm: true, preview: ["Updated delivery plan"], confirmText: "send", fingerprint: "updated" };
          if (input.fingerprint !== (input.projectId === "p2" ? "updated" : "fixture"))
            return { ok: false, error: "Unexpected fixture fingerprint" };
        }
        return { ok: true, message: "Accepted " + input.action + " on " + input.projectId };
      },
    };
  },
};
export default fixture;
