import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect } from "vitest";
import { loadGbcRegionMap, renderGbcRegionMapPage } from "../../src/gbc/load/regionMap.js";
import { gbcCorpusRoots, itWithGbcCorpus } from "../gbc/helpers/corpus.js";

// Read by hand from the files (working in the 15-2b task report): map cell, pixel in the cell, RGB.
const PIXELS: [number, number, number, number, number[]][] = [
  // page, tile column, tile row, pixel (x = y = this), colour
  [0, 0, 0, 3, [173, 173, 173]], // $06 border, shade 1
  [0, 1, 1, 3, [123, 57, 0]], // $14 mountain, shade 2
  [0, 3, 1, 3, [0, 255, 0]], // $11 earth, shade 1
  [0, 8, 5, 3, [255, 123, 0]], // $0a city, shade 1
  [0, 13, 3, 3, [255, 0, 0]], // $0e point of interest, shade 3
  [1, 1, 5, 3, [0, 255, 0]], // $11 earth, shade 1
  [1, 14, 5, 3, [123, 57, 0]], // $05 mountain, shade 2
  [1, 6, 6, 3, [255, 123, 0]], // $0a city, shade 1
  [1, 8, 16, 3, [255, 0, 0]], // $0e point of interest, shade 3
];

describe("Crystal town map art on the real projects (read only)", () => {
  itWithGbcCorpus("draws both pages with no defect", () => {
    for (const root of gbcCorpusRoots()) {
      const m = loadGbcRegionMap(root);
      expect(m.findings, root).toEqual([]);
      expect(m.sources.filter(s => s.kind === "art").map(s => s.liveness), root).toEqual(Array(5).fill("included"));
      expect(m.pages.map(p => Math.max(...readFileSync(join(root, p.art!.bin)).subarray(0, 360))), root).toEqual([43, 47]);
      for (const page of m.pages) expect(renderGbcRegionMapPage(root, page), root).toMatchObject({ ok: true });
      for (const [p, tx, ty, at, colour] of PIXELS) {
        const res = renderGbcRegionMapPage(root, m.pages[p]!);
        if (!res?.ok) throw new Error("no art");
        const o = ((ty * 8 + at) * 160 + tx * 8 + at) * 4;
        expect(Array.from(res.raster.data.slice(o, o + 3)), `${root} page ${p} cell ${tx},${ty}`).toEqual(colour);
      }
    }
  });
});
