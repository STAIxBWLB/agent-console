import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ConsolePlugin } from "../../src/contract.ts";
import { TrackerError, TrackerStore } from "../../src/tracker.ts";

const plugin: ConsolePlugin = {
  manifest: {
    api: 1, tool: "tracker", title: "Dev Tracker", version: "1.0.0", icon: "queues",
    panels: [{ id: "tracker", title: "Items", maxAgeMs: 0 }], pollMs: 10_000,
    capabilities: { multiProject: true, revision: true, actions: ["add", "move"], confirm: true },
  },
  async open({ home }) {
    const js = await readFile(new URL("./panel.js", import.meta.url), "utf8");
    const css = await readFile(new URL("./panel.css", import.meta.url), "utf8");
    const store = new TrackerStore(home);
    return {
      assets: { js, css },
      async revision(scopes) {
        return Object.fromEntries(scopes.map((scope) => [scope, scope === "tracker" ? store.revision() : "0"]));
      },
      async snapshot({ panel }) {
        if (panel !== "tracker") return { ok: false, error: "Unknown panel. Open Dev Tracker." };
        return { items: store.list() };
      },
      async action(input) {
        try {
          let fingerprint = "";
          const { before, after, authorized } = store.edit(input, (change) => {
            fingerprint = createHash("sha256").update(JSON.stringify(change)).digest("hex");
            return input.confirmed === true && input.fingerprint === fingerprint;
          });
          const verb = !before ? "Add item" : before === after ? "Keep item" : "Move item";
          const summary = !before ? "Add to Todo" : before === after ? "Already tracked in " + before.status : before.status + " → " + after.status;
          if (!authorized) return {
            ok: false, needsConfirm: true, verb, fingerprint,
            preview: [after.url, after.title, summary, "Only the local board changes."],
          };
          return { ok: true, message: summary };
        } catch (error) {
          if (error instanceof TrackerError) return { ok: false, error: error.message };
          throw error;
        }
      },
      async close() { store.close(); },
    };
  },
};
export default plugin;
