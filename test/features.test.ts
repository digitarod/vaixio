import { describe, expect, it } from "vitest";
import { CustomerFeature } from "../core/domain/schemas.js";
import { toolsForFeatures } from "../core/registry/features.js";
import { loadConnectors } from "../core/registry/index.js";
import { Router } from "../core/router/index.js";

describe("機能とツールの対応（specs/admin-console.md §3）", () => {
  it("すべて実在するツールを指し、自己診断ツールを含まない", async () => {
    const known = new Set(new Router(await loadConnectors()).listAll().map((e) => e.definition.name));
    for (const feature of CustomerFeature.options) {
      const tools = toolsForFeatures([feature]);
      expect(tools.length, feature).toBeGreaterThan(0);
      for (const tool of tools) expect(known.has(tool), tool).toBe(true);
    }
    const all = toolsForFeatures(CustomerFeature.options);
    expect(all.filter((t) => t.startsWith("vaixio.") && !t.startsWith("vaixio.post.schedule"))).toEqual([]);
  });
});
