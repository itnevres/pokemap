import { readFileSync } from "node:fs";
import { describe, expect } from "vitest";
import {
  addMapBlocks,
  addMapConstant,
  addMapHeader,
  addMapScript,
  pickAnchorMap,
} from "../../../src/gbc/write/mapListPatch.js";
import { addMapAttributes } from "../../../src/gbc/write/attributesPatch.js";
import { parseMapAttributes, parseMapConstants, parseMapGroupNames, parseMapHeaders } from "../../../src/gbc/load/map.js";
import { parseIncbins } from "../../../src/gbc/load/incbin.js";
import { gbcCorpusRoots, itWithGbcCorpus } from "../helpers/corpus.js";

/** Removes the one run of inserted lines; equals `before` only if nothing else changed. */
function withoutInsertion(before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  let k = 0;
  while (k < a.length && a[k] === b[k]) k++;
  b.splice(k, b.length - a.length);
  return b.join("\n");
}

const includes = (text: string): string[] => [...text.matchAll(/^INCLUDE "maps\/(.+)\.asm"/gm)].map((m) => m[1]!);

/** `blocks.asm` entries without their line numbers, which an insertion shifts. */
const entries = (text: string) => parseIncbins(text).map(({ labels, path }) => ({ labels, path }));

/** Read-only: every patch is applied in memory. */
describe("map list patchers over the real corpus", () => {
  itWithGbcCorpus(
    "adds one map to every group, changing only the inserted lines",
    () => {
      const roots = gbcCorpusRoots();
      expect(roots.length).toBeGreaterThan(0);
      for (const root of roots) {
        const read = (p: string): string => readFileSync(`${root}/${p}`, "utf8");
        const constants = read("constants/map_constants.asm");
        const maps = read("data/maps/maps.asm");
        const blocks = read("data/maps/blocks.asm");
        const scripts = read("data/maps/scripts.asm");
        const attributes = read("data/maps/attributes.asm");
        const oldConstants = parseMapConstants(constants);
        const oldHeaders = parseMapHeaders(maps);
        const oldBlocks = entries(blocks);
        const oldAttributes = parseMapAttributes(attributes);
        const groups = parseMapGroupNames(constants, "constants/map_constants.asm").length;
        expect(groups).toBeGreaterThan(20);

        for (let group = 1; group <= groups; group++) {
          const inGroup = oldHeaders.filter((h) => h.group === group);
          const last = inGroup[inGroup.length - 1]!;

          const newConstants = addMapConstant(constants, group, { constName: "ZZ_NEW", width: 7, height: 6 });
          const c = parseMapConstants(newConstants);
          const added = c.find((e) => e.constName === "ZZ_NEW")!;
          expect(added).toEqual({ constName: "ZZ_NEW", group, number: inGroup.length + 1, width: 7, height: 6 });
          expect(c.filter((e) => e !== added)).toEqual(oldConstants);
          expect(newConstants).toMatch(new RegExp(`map_const ZZ_NEW,.*; *${added.number}\\r?\\n`));
          expect(withoutInsertion(constants, newConstants)).toBe(constants);

          const { group: _g, number: _n, name: _name, ...rest } = last;
          const newMaps = addMapHeader(maps, group, { name: "ZzNew", ...rest });
          const h = parseMapHeaders(newMaps);
          const header = h.find((e) => e.name === "ZzNew")!;
          expect(header).toEqual({ name: "ZzNew", group, number: added.number, ...rest });
          expect(h.filter((e) => e !== header)).toEqual(oldHeaders);
          expect(withoutInsertion(maps, newMaps)).toBe(maps);

          const newBlocks = addMapBlocks(blocks, pickAnchorMap(blocks, "blocks", last.name), "ZzNew");
          const incbins = entries(newBlocks);
          const mine = incbins.filter((e) => e.labels.includes("ZzNew_Blocks"));
          expect(mine).toEqual([{ labels: ["ZzNew_Blocks"], path: "maps/ZzNew.blk" }]);
          expect(incbins.filter((e) => !e.labels.includes("ZzNew_Blocks"))).toEqual(oldBlocks);
          expect(withoutInsertion(blocks, newBlocks)).toBe(blocks);

          const newScripts = addMapScript(scripts, pickAnchorMap(scripts, "scripts", last.name), "ZzNew");
          expect(includes(newScripts).filter((n) => n === "ZzNew")).toHaveLength(1);
          expect(includes(newScripts).filter((n) => n !== "ZzNew")).toEqual(includes(scripts));
          expect(withoutInsertion(scripts, newScripts)).toBe(scripts);

          const newAttributes = addMapAttributes(attributes, pickAnchorMap(attributes, "attributes", last.name), {
            name: "ZzNew",
            constName: "ZZ_NEW",
            border: 0,
            connections: [],
          });
          const attrs = parseMapAttributes(newAttributes);
          expect(attrs.filter((e) => e.name === "ZzNew")).toHaveLength(1);
          expect(attrs.filter((e) => e.name !== "ZzNew")).toEqual(oldAttributes);
          expect(withoutInsertion(attributes, newAttributes)).toBe(attributes);
        }
      }
    },
    300_000,
  );
});
