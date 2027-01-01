import { readFileSync } from "node:fs";
import type { ConsolePlugin } from "../../src/contract.ts";

// Four successes share one head. Only one belongs to this task and environment.
const target = { projectId: "alpha", taskId: "build", environment: "linux", head: "shared", revision: "r1" };
const observations = [
  { ...target, name: "Warnings", state: "success", value: 0 },
  { ...target, name: "Coverage", state: "unknown" },
  { ...target, name: "Report", state: "lost" },
  { ...target, name: "Details", state: "withheld" },
  { ...target, taskId: "publish", name: "Another task", state: "success", value: 1 },
  { ...target, environment: "macos", name: "Another environment", state: "success", value: 2 },
  { ...target, projectId: "beta", name: "Another project", state: "success", value: 3 },
  { ...target, revision: "r2", name: "New check", state: "unknown" },
] as const;

export function createEvidencePlugin(): ConsolePlugin {
  return {
    manifest: {
      api: 1, tool: "evidence", title: "Evidence", version: "1",
      panels: [{ id: "checks", title: "Checks", maxAgeMs: 0 }],
      capabilities: { revision: true },
    },
    async open() {
      return {
        assets: { js: readFileSync(new URL("./evidence-panel.js", import.meta.url), "utf8") },
        // The poll token covers this entire fixed dataset. The selected revision is plugin input.
        async revision(scopes) {
          return Object.fromEntries(scopes.map((scope) => [scope, scope === "checks" ? "dataset-1" : "0"]));
        },
        async snapshot(input) {
          const { projectId, taskId, environment, head, revision } = input;
          const rows = observations.filter((row) =>
            row.projectId === projectId && row.taskId === taskId && row.environment === environment &&
            row.head === head && row.revision === revision);
          return { rows: rows.map((row) => row.state === "success"
            ? { name: row.name, state: row.state, value: row.value }
            : { name: row.name, state: row.state }) };
        },
        async action() { return { ok: false, error: "Evidence is read-only. Open Checks to view results." }; },
      };
    },
  };
}
