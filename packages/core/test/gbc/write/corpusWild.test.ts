import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseGrassFile, parseWaterFile } from "../../../src/gbc/load/encounters.js";
import { patchGrassBlock, patchWaterBlock } from "../../../src/gbc/write/wildPatch.js";
import { gbcCorpusRoots } from "../helpers/corpus.js";

const roots = gbcCorpusRoots();

it.skipIf(roots.length === 0)("every reference wild block has a zero-byte no-op patch", () => {
  for (const root of roots) {
    const directory = join(root, "data/wild");
    const files = readdirSync(directory).filter((file) => /(?:grass|water)\.asm$/.test(file));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(join(directory, file), "utf8");
      const swarm = file.startsWith("swarm");
      if (file.endsWith("grass.asm")) {
        for (const entry of parseGrassFile(text, file, { swarm }).entries) {
          expect(patchGrassBlock(text, entry.mapConst, {}, { swarm }), `${root}/${file}: ${entry.mapConst}`).toBe(text);
          expect(patchGrassBlock(text, entry.mapConst, { slots: [{ time: "morn", slot: 0, ...entry.slots.morn[0]! }] }, { swarm })).toBe(text);
        }
      } else {
        for (const entry of parseWaterFile(text, file, { swarm }).entries) {
          expect(patchWaterBlock(text, entry.mapConst, {}), `${root}/${file}: ${entry.mapConst}`).toBe(text);
          expect(patchWaterBlock(text, entry.mapConst, { slots: [{ slot: 0, ...entry.slots[0]! }] })).toBe(text);
        }
      }
    }
  }
});
