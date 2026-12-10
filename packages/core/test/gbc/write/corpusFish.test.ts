import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseConstDefs } from "../../../src/gbc/load/asm.js";
import { parseFishGroups } from "../../../src/gbc/load/encounters.js";
import {
  FISH_FILE,
  fishSharing,
  stageFishRod,
  thresholdsToProbabilities,
  type FishContext,
} from "../../../src/gbc/edit/fish.js";
import {
  patchFishGroupChance,
  patchFishList,
  patchTimeGroup,
  type RodKind,
} from "../../../src/gbc/write/fishPatch.js";
import type { GbcEditSession } from "../../../src/gbc/write/save.js";
import { gbcCorpusRoots, itWithGbcCorpus } from "../helpers/corpus.js";

const roots = gbcCorpusRoots();
const RODS: readonly RodKind[] = ["old", "good", "super"];

function fishNames(root: string): string[] {
  const consts = parseConstDefs(readFileSync(join(root, "constants", "map_data_constants.asm"), "utf8"));
  return [...consts]
    .filter(([name, value]) => name.startsWith("FISHGROUP_") && value !== 0)
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);
}

const rodList = (group: ReturnType<typeof parseFishGroups>["fishGroups"][number], rod: RodKind) =>
  rod === "old" ? group.oldRod : rod === "good" ? group.goodRod : group.superRod;

// Reads every corpus root's fish.asm itself (the subject snapshot only carries
// `constants`/`maps`/`home`, not `data/`): a no-op patch of every row is
// byte-equal, and set-then-restore reproduces the original bytes.
it.skipIf(roots.length === 0)("every reference fish.asm has a zero-byte no-op patch and restores after a change", () => {
  let checked = 0;
  for (const root of roots) {
    const path = join(root, "data", "wild", "fish.asm");
    if (!existsSync(path)) continue;
    checked++;
    const text = readFileSync(path, "utf8");
    const parsed = parseFishGroups(text, fishNames(root), "data/wild/fish.asm");

    for (const [groupIndex, group] of parsed.fishGroups.entries()) {
      const chance = Number(/^\d+/.exec(group.biteChance.raw)![0]);
      expect(patchFishGroupChance(text, groupIndex, chance), `${root}: group ${groupIndex} chance`).toBe(text);

      for (const rod of RODS) {
        const list = rodList(group, rod);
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

        const firstThreshold = Number(/^\d+/.exec(list[0]!.chance.raw)![0]);
        const bumped = firstThreshold >= 99 ? firstThreshold - 1 : firstThreshold + 1;
        const once = patchFishList(text, groupIndex, rod, [{ index: 0, threshold: bumped }]);
        expect(patchFishList(once, groupIndex, rod, [{ index: 0, threshold: firstThreshold }]), `${root}: group ${groupIndex} ${rod} threshold round trip`).toBe(text);

        const speciesRow = list.findIndex((record) => record.kind === "species");
        const record = list[speciesRow];
        if (record?.kind === "species") {
          const bumpedLevel = record.level === 100 ? 99 : record.level + 1;
          const levelOnce = patchFishList(text, groupIndex, rod, [{ index: speciesRow, level: bumpedLevel }]);
          expect(patchFishList(levelOnce, groupIndex, rod, [{ index: speciesRow, level: record.level }]), `${root}: group ${groupIndex} ${rod} level round trip`).toBe(text);
        }
      }
    }

    for (const [rowIndex, row] of parsed.timeFishGroups.entries()) {
      expect(
        patchTimeGroup(text, rowIndex, { day: { species: row.day.species, level: row.day.level }, nite: { species: row.nite.species, level: row.nite.level } }),
        `${root}: time group row ${rowIndex}`,
      ).toBe(text);
      const bumped = row.day.level === 100 ? 99 : row.day.level + 1;
      const once = patchTimeGroup(text, rowIndex, { day: { level: bumped } });
      expect(patchTimeGroup(once, rowIndex, { day: { level: row.day.level } }), `${root}: time group row ${rowIndex} round trip`).toBe(text);
    }
  }
  expect(checked).toBeGreaterThan(0);
});

// Real data: `.Qwilfish_NoSwarm_*` is stacked directly above `.Qwilfish_*`, so
// groups 10 and 12 read the same bytes. Staging an edit to either must pass
// the dry parse and show up in both groups. Staging never writes a root.
itWithGbcCorpus("stages edits to the stacked Qwilfish rod lists (groups 10 and 12) on every corpus root", () => {
  let checked = 0;
  for (const root of roots) {
    if (!existsSync(join(root, FISH_FILE))) continue;
    checked++;
    const text = readFileSync(join(root, FISH_FILE), "utf8");
    const names = fishNames(root);
    const ctx: FishContext = { speciesList: [], groupNames: names };
    const original = parseFishGroups(text, names, FISH_FILE);

    for (const [target, sibling] of [[10, 12], [12, 10]] as const) {
      for (const rod of RODS) {
        const label = `${root}: group ${target} ${rod}`;
        const session: Pick<GbcEditSession, "constEdits" | "isDirty"> = { constEdits: undefined, isDirty: false };
        expect(fishSharing(root, session, { groupIndex: target, rod }), label).toEqual([{ groupIndex: sibling, rod }]);

        // A level edit on the first species row.
        const list = rodList(original.fishGroups[target]!, rod);
        const row = list.findIndex((record) => record.kind === "species");
        const record = list[row]!;
        if (record.kind !== "species") throw new Error(`${label}: no species row`);
        const level = record.level === 100 ? 99 : record.level + 1;
        stageFishRod(root, session, { groupIndex: target, rod }, { slots: [{ index: row, level }] }, ctx);
        const edited = parseFishGroups(session.constEdits![0]!.after, names, FISH_FILE);
        for (const group of [target, sibling]) {
          const changed = rodList(edited.fishGroups[group]!, rod)[row];
          expect(changed?.kind === "species" ? changed.level : undefined, `${label}: level seen by group ${group}`).toBe(level);
        }

        // A probability edit through the sibling group: move one point from row 1 to row 0.
        const probabilities = thresholdsToProbabilities(list.map((entry) => Number(/^\d+/.exec(entry.chance.raw)![0])));
        if (probabilities.length < 2 || probabilities[1]! < 1) continue;
        const moved = probabilities.map((value, index) => (index === 0 ? value + 1 : index === 1 ? value - 1 : value));
        const second: Pick<GbcEditSession, "constEdits" | "isDirty"> = { constEdits: undefined, isDirty: false };
        stageFishRod(root, second, { groupIndex: sibling, rod }, { probabilities: moved }, ctx);
        const reparsed = parseFishGroups(second.constEdits![0]!.after, names, FISH_FILE);
        expect(rodList(reparsed.fishGroups[target]!, rod), `${label}: probabilities`).toEqual(rodList(reparsed.fishGroups[sibling]!, rod));
        expect(rodList(reparsed.fishGroups[target]!, rod)[0]!.chance.raw).not.toBe(list[0]!.chance.raw);
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
});
