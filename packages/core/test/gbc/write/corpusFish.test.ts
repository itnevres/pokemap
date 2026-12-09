import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseConstDefs } from "../../../src/gbc/load/asm.js";
import { parseFishGroups } from "../../../src/gbc/load/encounters.js";
import {
  patchFishGroupChance,
  patchFishList,
  patchTimeGroup,
  type RodKind,
} from "../../../src/gbc/write/fishPatch.js";
import { gbcCorpusRoots } from "../helpers/corpus.js";

const roots = gbcCorpusRoots();
const RODS: readonly RodKind[] = ["old", "good", "super"];

it.skipIf(roots.length === 0)("every reference fish.asm has a zero-byte no-op patch", () => {
  let checked = 0;
  for (const root of roots) {
    const path = join(root, "data", "wild", "fish.asm");
    if (!existsSync(path)) continue;
    checked++;
    const text = readFileSync(path, "utf8");
    const consts = parseConstDefs(readFileSync(join(root, "constants", "map_data_constants.asm"), "utf8"));
    const names = [...consts]
      .filter(([name, value]) => name.startsWith("FISHGROUP_") && value !== 0)
      .sort((a, b) => a[1] - b[1])
      .map(([name]) => name);
    const parsed = parseFishGroups(text, names, "data/wild/fish.asm");

    for (const [groupIndex, group] of parsed.fishGroups.entries()) {
      const chance = Number(/^\d+/.exec(group.biteChance.raw)![0]);
      expect(patchFishGroupChance(text, groupIndex, chance), `${root}: group ${groupIndex} chance`).toBe(text);

      for (const rod of RODS) {
        const list = rod === "old" ? group.oldRod : rod === "good" ? group.goodRod : group.superRod;
        for (const [rowIndex, record] of list.entries()) {
          const threshold = Number(/^\d+/.exec(record.chance.raw)![0]);
          expect(
            patchFishList(text, groupIndex, rod, [{ index: rowIndex, threshold }]),
            `${root}: group ${groupIndex} ${rod} row ${rowIndex} threshold`,
          ).toBe(text);
          if (record.kind === "species") {
            expect(
              patchFishList(text, groupIndex, rod, [{ index: rowIndex, species: record.species, level: record.level }]),
              `${root}: group ${groupIndex} ${rod} row ${rowIndex} species/level`,
            ).toBe(text);
          }
        }
      }
    }

    for (const [rowIndex, row] of parsed.timeFishGroups.entries()) {
      expect(
        patchTimeGroup(text, rowIndex, { day: { species: row.day.species, level: row.day.level }, nite: { species: row.nite.species, level: row.nite.level } }),
        `${root}: time group row ${rowIndex}`,
      ).toBe(text);
    }
  }
  expect(checked).toBeGreaterThan(0);
});
