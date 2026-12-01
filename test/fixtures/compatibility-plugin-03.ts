import type { ConsolePlugin, ReviewDoc, SpaceScene } from "acon-0-3/contract";
import { createCompatibilityPlugin } from "./compatibility-plugin.ts";

const scene: SpaceScene = {
  actors: [{ id: "compat", name: "Compatibility", state: "working", marks: [{ kind: "activity", text: "files" }], link: { panel: "notes" } }],
  zones: [{ id: "notes", title: "Notes", kind: "work", count: 1 }],
  cards: [{ id: "note-1", title: "Compatibility note", zone: "notes", owner: "compat",
    refs: [{ kind: "issue", repo: "sample/notes", number: 1 }], link: { panel: "notes" } }],
};
const reviewDoc: ReviewDoc = { kind: "pages", path: "notes/empty", pages: [{ asset: "cover.webp", width: 1, height: 1, label: "Cover" }] };

export function createCompatibilityPlugin03(): ConsolePlugin {
  const base = createCompatibilityPlugin();
  return {
    manifest: {
      ...base.manifest,
      version: "0.3.0",
      capabilities: {
        ...base.manifest.capabilities,
        reads: ["lineage"],
        revision: true,
        principal: { tools: [{ name: "compat.inspect", description: "Inspect public status", inputSchema: { type: "object" }, readOnly: true }] },
      },
    },
    async open(ctx) {
      const provider = await base.open(ctx);
      return {
        ...provider,
        async snapshot(input) {
          if (input.panel === "space") return { scene };
          if (input.panel === "lineage") return { refs: ["note-1"], reviewDoc };
          return provider.snapshot(input);
        },
        async revision(scopes) {
          return Object.fromEntries(scopes.map((scope) => [scope, scope === "notes" || scope === "lineage" ? "fixture-revision" : "0"]));
        },
        async principalSnapshot(input) { return { panel: input.panel }; },
        async principalAction() { return { ok: true, status: "ready" }; },
        async asset(input) {
          if (input.id === "cover.webp") {
            const bytes = new Uint8Array(Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64"));
            return { bytes, mime: "image/webp", name: "cover.webp" };
          }
          return provider.asset?.(input) ?? null;
        },
      };
    },
  };
}

export default createCompatibilityPlugin03();
