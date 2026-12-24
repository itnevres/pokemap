import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect } from "vitest";
import { loadGbcRegionMap } from "../../src/gbc/load/regionMap.js";
import { gbcCorpusRoots, itWithGbcCorpus } from "../gbc/helpers/corpus.js";

describe("loadGbcRegionMap on the real projects (read only)", () => {
  itWithGbcCorpus("loads 96 landmarks and 24 fly points with no defect", () => {
    for (const root of gbcCorpusRoots()) {
      const m = loadGbcRegionMap(root);
      expect(m.findings, root).toEqual([]);
      // 96 table rows: the 95 drawn below and the special one.
      expect(readFileSync(join(root, "data/maps/landmarks.asm"), "utf8").match(/^\s*landmark\s/gm), root).toHaveLength(96);
      const items = m.pages.flatMap(p => p.items);
      expect(items.filter(i => i.kind === "landmark"), root).toHaveLength(95);
      expect(items.filter(i => i.kind === "flypoint"), root).toHaveLength(24);
      expect(m.pages.map(p => p.items.filter(i => i.kind === "flypoint").length), root).toEqual([12, 12]);
      // The scratch copy has no root .asm files, so only the two files that engine/ includes can be checked.
      expect([m.sources[0]!.liveness, m.sources[2]!.liveness], root).toEqual(["included", "included"]);
      expect(m.pages[0]!.items[0], root).toMatchObject({ label: "NEW BARK TOWN", point: { x: 140, y: 100 } });
    }
  });
});
