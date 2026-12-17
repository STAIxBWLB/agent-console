import { readFile } from "node:fs/promises";
import { createGovernorPlugin } from "../../../plugins/govern/plugin.ts";

// Captured with asuite 0.1.28 using an isolated AGENT_SUITE_HOME and a synthetic ledger.
export const governorFixtureTime = Date.parse("2026-12-17T00:00:00Z");
export function fixtureGovernor() {
  return createGovernorPlugin((argv) => {
    const command = JSON.stringify(argv);
    if (command === JSON.stringify(["govern", "status", "--json"])) return readFile(new URL("./status.json", import.meta.url), "utf8");
    if (command === JSON.stringify(["govern", "report", "--format", "json"])) return readFile(new URL("./report.json", import.meta.url), "utf8");
    throw new Error("Unexpected fixture argv");
  }, () => governorFixtureTime);
}
