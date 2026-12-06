import { readFile } from "node:fs/promises";
import { createGovernorPlugin } from "../../../plugins/govern/plugin.ts";

export const governorFixtureTime = Date.parse("2026-12-06T00:00:00Z");
export function fixtureGovernor() {
  return createGovernorPlugin((argv) => {
    if (argv[0] !== "govern" || (argv[1] !== "status" && argv[1] !== "report") || argv[2] !== "--json" || argv.length !== 3) {
      throw new Error("Unexpected fixture argv");
    }
    return readFile(new URL(`./${argv[1]}.json`, import.meta.url), "utf8");
  }, () => governorFixtureTime);
}
