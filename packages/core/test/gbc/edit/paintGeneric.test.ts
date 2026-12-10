import { describe, it, expect } from "vitest";
import { paintCells, floodFill, type GbcStamp } from "../../../src/gbc/edit/paint.js";
import type { Block } from "../../../src/gbc/model/types.js";

// Task 14A-1: the GBC module now delegates to the one generic implementation in
// core/src/edit/paint.ts. Call shapes and results must stay exactly as before;
// the previous GBC implementations are copied below as an independent oracle.

function grid(w: number, h: number, fill: number): Block[] {
  return Array.from({ length: w * h }, () => ({ metatileId: fill }));
}
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}
const rect = (ox: number, oy: number, w: number, h: number) =>
  Array.from({ length: w * h }, (_, i) => ({ x: ox + (i % w), y: oy + Math.floor(i / w) }));

// --- legacy GBC implementations, verbatim from before 14A-1 (oracle) -------
function legacyPaintCells(blocks: Block[], gw: number, gh: number, targets: { x: number; y: number }[], stamp: GbcStamp, ox: number, oy: number): Block[] {
  const out = blocks.map((b) => ({ metatileId: b.metatileId }));
  for (const t of targets) {
    if (t.x < 0 || t.y < 0 || t.x >= gw || t.y >= gh) continue;
    const sx = ((t.x - ox) % stamp.width + stamp.width) % stamp.width;
    const sy = ((t.y - oy) % stamp.height + stamp.height) % stamp.height;
    const cell = stamp.cells[sy * stamp.width + sx];
    if (!cell) continue;
    out[t.y * gw + t.x] = { metatileId: cell.metatileId };
  }
  return out;
}
function legacyFloodFill(blocks: Block[], gw: number, gh: number, x: number, y: number, metatileId: number): Block[] {
  const out = blocks.map((b) => ({ metatileId: b.metatileId }));
  const inGrid = x >= 0 && y >= 0 && x < gw && y < gh;
  const start = inGrid ? out[y * gw + x] : undefined;
  if (!start) return out;
  const targetId = start.metatileId;
  const visited = new Uint8Array(gw * gh);
  const stack: [number, number][] = [[x, y]];
  while (stack.length > 0) {
    const [cx, cy] = stack.pop()!;
    if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) continue;
    const index = cy * gw + cx;
    if (visited[index]) continue;
    const here = out[index];
    if (!here || here.metatileId !== targetId) continue;
    visited[index] = 1;
    out[index] = { metatileId };
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
  return out;
}

describe("GBC paintCells over the generic implementation", () => {
  it("a { metatileId } stamp leaves no collision or elevation key on any result cell", () => {
    const blocks = grid(4, 3, 1);
    const stamp: GbcStamp = { width: 2, height: 2, cells: [{ metatileId: 5 }, { metatileId: 6 }, { metatileId: 7 }, { metatileId: 8 }] };
    const out = paintCells(blocks, 4, 3, rect(1, 1, 2, 2), stamp, 1, 1);
    expect(out.map((b) => b.metatileId)).toEqual([1, 1, 1, 1, 1, 5, 6, 1, 1, 7, 8, 1]);
    for (const b of out) {
      expect(Object.keys(b)).toEqual(["metatileId"]);
      expect("collision" in b).toBe(false);
      expect("elevation" in b).toBe(false);
    }
  });

  for (const [name, ox, oy] of [["left", -1, 1], ["right", 3, 1], ["top", 1, -1], ["bottom", 1, 3]] as const) {
    it(`a 3x3 stamp overlapping the ${name} edge of a 5x5 map clips: in-bounds cells painted, nothing else touched, no throw`, () => {
      const blocks = grid(5, 5, 0);
      const stamp: GbcStamp = { width: 3, height: 3, cells: Array.from({ length: 9 }, (_, i) => ({ metatileId: 10 + i })) };
      let out: Block[] = [];
      expect(() => { out = paintCells(blocks, 5, 5, rect(ox, oy, 3, 3), stamp, ox, oy); }).not.toThrow();
      expect(out).toHaveLength(25);
      expect(Object.keys(out)).toHaveLength(25); // no stray property from an out-of-bounds index
      for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
        const sx = x - ox, sy = y - oy;
        const inside = sx >= 0 && sx < 3 && sy >= 0 && sy < 3;
        expect(out[y * 5 + x], `cell ${x},${y}`).toEqual({ metatileId: inside ? 10 + sy * 3 + sx : 0 });
      }
    });
  }

  it("a stamp larger than the map clips to the visible window", () => {
    const stamp: GbcStamp = { width: 5, height: 5, cells: Array.from({ length: 25 }, (_, i) => ({ metatileId: 300 + i })) };
    const out = paintCells(grid(3, 3, 0), 3, 3, rect(-1, -1, 5, 5), stamp, -1, -1);
    expect(out.map((b) => b.metatileId)).toEqual([306, 307, 308, 311, 312, 313, 316, 317, 318]);
  });

  it("parity with the previous GBC implementation on random grids, stamps and targets (foreign fields dropped as before)", () => {
    const rand = rng(21);
    for (let n = 0; n < 60; n++) {
      const w = 1 + Math.floor(rand() * 7), h = 1 + Math.floor(rand() * 7);
      const blocks = Array.from({ length: w * h }, () => ({ metatileId: Math.floor(rand() * 4), ...(rand() < 0.3 ? { collision: 3 } : {}) })) as unknown as Block[];
      const sw = 1 + Math.floor(rand() * 4), sh = 1 + Math.floor(rand() * 4);
      const cells = Array.from({ length: sw * sh }, () => ({ metatileId: 10 + Math.floor(rand() * 5) }));
      const ox = Math.floor(rand() * (w + 4)) - 2, oy = Math.floor(rand() * (h + 4)) - 2;
      const targets = rect(ox, oy, sw + 1, sh + 1);
      const stamp: GbcStamp = { width: sw, height: sh, cells };
      expect(paintCells(blocks, w, h, targets, stamp, ox, oy)).toEqual(legacyPaintCells(blocks, w, h, targets, stamp, ox, oy));
    }
  });
});

describe("GBC floodFill over the generic implementation", () => {
  it("keeps the number call shape: floodFill(blocks, w, h, x, y, metatileId)", () => {
    const blocks = [2, 2, 1, 1, 2, 2].map((metatileId) => ({ metatileId }));
    expect(floodFill(blocks, 3, 2, 2, 0, 7).map((b) => b.metatileId)).toEqual([2, 2, 7, 1, 2, 2]);
  });

  it("every filled and unfilled block is exactly { metatileId }", () => {
    const out = floodFill(grid(3, 3, 1), 3, 3, 0, 0, 5);
    for (const b of out) expect(Object.keys(b)).toEqual(["metatileId"]);
  });

  it("parity with the previous GBC implementation on random grids (start may be off the grid)", () => {
    const rand = rng(55);
    for (let n = 0; n < 80; n++) {
      const w = 1 + Math.floor(rand() * 8), h = 1 + Math.floor(rand() * 8);
      const blocks = Array.from({ length: w * h }, () => ({ metatileId: Math.floor(rand() * 3), ...(rand() < 0.3 ? { collision: 2 } : {}) })) as unknown as Block[];
      const x = Math.floor(rand() * (w + 2)) - 1, y = Math.floor(rand() * (h + 2)) - 1;
      const id = 10 + Math.floor(rand() * 4);
      expect(floodFill(blocks, w, h, x, y, id)).toEqual(legacyFloodFill(blocks, w, h, x, y, id));
    }
  });
});

describe("GBC paintCells on a short block array (as before 14A-1)", () => {
  it("a target index past the end of the array is still written as { metatileId }", () => {
    const out = paintCells([], 1, 1, [{ x: 0, y: 0 }], { width: 1, height: 1, cells: [{ metatileId: 7 }] }, 0, 0);
    expect(out).toEqual([{ metatileId: 7 }]);
  });
});
