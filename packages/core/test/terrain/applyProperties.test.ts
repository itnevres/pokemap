import { describe, it, expect } from "vitest";
import { applyTerrain } from "../../src/terrain/apply.js";
import { LAND, OTHER, EXTRA, CORE_IDS, coreBrush, gbaBlocks, gbcBlocks } from "./gridHelpers.js";

// Plan 14B-2, spec Verification 4: properties over many seeded random grids and strokes.
// Each property is checked for both families, paint and erase, with extra members and other-brush blocks in the grid.

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POOL = [LAND, LAND, LAND, OTHER, EXTRA, ...Object.values(CORE_IDS)];

interface Case { w: number; h: number; ids: number[]; targets: Array<{ x: number; y: number }>; mode: "paint" | "erase"; family: "gba" | "gbc" }

function makeCase(seed: number): Case {
  const r = rng(seed);
  const w = 3 + Math.floor(r() * 6);
  const h = 3 + Math.floor(r() * 6);
  const ids = Array.from({ length: w * h }, () => POOL[Math.floor(r() * POOL.length)]!);
  const n = 1 + Math.floor(r() * 12);
  const targets = Array.from({ length: n }, () => ({ x: Math.floor(r() * (w + 2)) - 1, y: Math.floor(r() * (h + 2)) - 1 })); // some out of bounds
  return { w, h, ids, targets, mode: r() < 0.6 ? "paint" : "erase", family: r() < 0.5 ? "gba" : "gbc" };
}

const blocksOf = (c: Case) => (c.family === "gba" ? gbaBlocks(c.ids) : gbcBlocks(c.ids));
const brushOf = (c: Case) => coreBrush(c.family, [EXTRA]);
const inBounds = (c: Case, t: { x: number; y: number }) => t.x >= 0 && t.y >= 0 && t.x < c.w && t.y < c.h;

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);

describe("applyTerrain properties", () => {
  it("any chunking of a stroke gives the same final grid as applying it in one go", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const brush = brushOf(c);
      const once = applyTerrain(blocksOf(c), c.w, c.h, brush, c.mode, c.targets);
      const r = rng(seed * 7919);
      let blocks = blocksOf(c);
      let i = 0;
      while (i < c.targets.length) {
        const size = 1 + Math.floor(r() * 4);
        blocks = applyTerrain(blocks, c.w, c.h, brush, c.mode, c.targets.slice(i, i + size)).blocks;
        i += size;
      }
      expect(blocks, `seed ${seed}`).toEqual(once.blocks);
    }
  });

  it("applying the same stroke twice changes nothing the second time", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const brush = brushOf(c);
      const first = applyTerrain(blocksOf(c), c.w, c.h, brush, c.mode, c.targets);
      const second = applyTerrain(first.blocks, c.w, c.h, brush, c.mode, c.targets);
      expect(second.blocks, `seed ${seed}`).toEqual(first.blocks);
      expect(second.changed, `seed ${seed}`).toEqual([]);
    }
  });

  it("never mutates its input and returns a fresh array", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const input = blocksOf(c);
      const snapshot = JSON.parse(JSON.stringify(input));
      for (const b of input) Object.freeze(b);
      Object.freeze(input);
      const { blocks } = applyTerrain(input, c.w, c.h, brushOf(c), c.mode, c.targets);
      expect(input, `seed ${seed}`).toEqual(snapshot);
      expect(blocks, `seed ${seed}`).not.toBe(input);
    }
  });

  it("`changed` is exactly the cells whose block differs, in row-major order", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const input = blocksOf(c);
      const { blocks, changed } = applyTerrain(input, c.w, c.h, brushOf(c), c.mode, c.targets);
      const expected: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < c.h; y++)
        for (let x = 0; x < c.w; x++) {
          const i = y * c.w + x;
          if (JSON.stringify(blocks[i]) !== JSON.stringify(input[i])) expected.push({ x, y });
        }
      expect(changed, `seed ${seed}`).toEqual(expected);
    }
  });

  it("only cells within one step of a valid target can change (repair is local)", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const { changed } = applyTerrain(blocksOf(c), c.w, c.h, brushOf(c), c.mode, c.targets);
      const valid = c.targets.filter((t) => inBounds(c, t));
      for (const cellPos of changed)
        expect(
          valid.some((t) => Math.abs(t.x - cellPos.x) <= 1 && Math.abs(t.y - cellPos.y) <= 1),
          `seed ${seed} cell ${cellPos.x},${cellPos.y}`,
        ).toBe(true);
    }
  });

  it("paint never changes a cell that is not terrain and not a target; erase writes the erase cell only on former terrain", () => {
    for (const seed of SEEDS) {
      const c = makeCase(seed);
      const before = blocksOf(c);
      const { blocks } = applyTerrain(before, c.w, c.h, brushOf(c), c.mode, c.targets);
      const targetSet = new Set(c.targets.filter((t) => inBounds(c, t)).map((t) => t.y * c.w + t.x));
      const roleIds = new Set<number>(Object.values(CORE_IDS));
      for (let i = 0; i < before.length; i++) {
        const was = before[i]!.metatileId;
        const now = blocks[i]!.metatileId;
        if (was === now) continue;
        if (c.mode === "paint") {
          // a changed cell is a target, or it was a role block (terrain) that got a better role; never land, other or extra.
          expect(targetSet.has(i) || roleIds.has(was), `seed ${seed} cell ${i}`).toBe(true);
          expect(roleIds.has(now), `seed ${seed} cell ${i}`).toBe(true);
        } else {
          // erase: only terrain targets become land; their neighbours may only move between role blocks.
          if (now === LAND) expect(targetSet.has(i) && (roleIds.has(was) || was === EXTRA), `seed ${seed} cell ${i}`).toBe(true);
          else expect(roleIds.has(was) && roleIds.has(now), `seed ${seed} cell ${i}`).toBe(true);
        }
      }
    }
  });
});
