import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseContestMons, parseRoamMaps } from "../../../src/gbc/load/encounters.js";
import { patchContestRow, patchRoamMap } from "../../../src/gbc/write/miscWildPatch.js";
import { gbcCorpusRoots } from "../helpers/corpus.js";

const roots = gbcCorpusRoots();

it.skipIf(roots.length === 0)("every reference roam/contest table has a zero-byte no-op patch", () => {
  for (const root of roots) {
    const roamPath = join(root, "data/wild/roammon_maps.asm");
    if (existsSync(roamPath)) {
      const text = readFileSync(roamPath, "utf8");
      const rows = parseRoamMaps(text);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        for (let jumpIndex = 0; jumpIndex < row.jumps.length; jumpIndex++) {
          expect(patchRoamMap(text, row.startMap, jumpIndex, row.jumps[jumpIndex]!), `${root}: ${row.startMap}[${jumpIndex}]`).toBe(text);
        }
      }
    }

    const contestPath = join(root, "data/wild/bug_contest_mons.asm");
    if (existsSync(contestPath)) {
      const text = readFileSync(contestPath, "utf8");
      const rows = parseContestMons(text);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(patchContestRow(text, row.index, { species: row.species, minLevel: row.minLevel, maxLevel: row.maxLevel }), `${root}: contest row ${row.index}`).toBe(text);
        if (row.percent !== -1) expect(patchContestRow(text, row.index, { percent: row.percent })).toBe(text);
      }
    }
  }
});
