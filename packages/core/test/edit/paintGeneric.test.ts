import { describe, it, expect } from "vitest";
import { paintCells, floodFill, type Stamp } from "../../src/edit/paint.js";
import type { Block } from "../../src/model/types.js";

// Task 14A-1: one generic paintCells/floodFill shared by both families. These
// cases pin the GBA behaviour, the clip rules, and parity with the previous
// per-family implementations (copied verbatim below as an independent oracle).

type Gba = { metatileId: number; collision: number; elevation: number };
type Gbc = { metatileId: number };

function gbaGrid(w: number, h: number, fill: number): Gba[] {
  return Array.from({ length: w * h }, () => ({ metatileId: fill, collision: 0, elevation: 0 }));
}
function gbcGrid(w: number, h: number, fill: number): Gbc[] {
  return Array.from({ length: w * h }, () => ({ metatileId: fill }));
}

// Deterministic pseudo-random (LCG) so parity grids are reproducible.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}

// --- legacy GBA implementation, verbatim from before 14A-1 (oracle) --------
function legacyGbaFloodFill(blocks: Block[], gw: number, gh: number, x: number, y: number, r: { metatileId?: number; collision?: number; elevation?: number }): Block[] {
  const inGrid = x >= 0 && y >= 0 && x < gw && y < gh;
  const startBlock = inGrid ? blocks[y * gw + x] : undefined;
  if (!startBlock) return blocks.map((b) => ({ ...b }));
  const targetId = startBlock.metatileId;
  const out = blocks.map((b) => ({ ...b }));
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
    out[index] = { metatileId: r.metatileId ?? here.metatileId, collision: r.collision ?? here.collision, elevation: r.elevation ?? here.elevation };
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
  return out;
}
function legacyGbaPaintCells(blocks: Block[], gw: number, gh: number, targets: { x: number; y: number }[], stamp: Stamp, ox: number, oy: number): Block[] {
  const out = blocks.map((b) => ({ ...b }));
  for (const t of targets) {
    if (t.x < 0 || t.y < 0 || t.x >= gw || t.y >= gh) continue;
    const sx = ((t.x - ox) % stamp.width + stamp.width) % stamp.width;
    const sy = ((t.y - oy) % stamp.height + stamp.height) % stamp.height;
    const cell = stamp.cells[sy * stamp.width + sx];
    if (!cell) continue;
    const index = t.y * gw + t.x;
    const existing = out[index];
    if (!existing) continue;
    out[index] = { metatileId: cell.metatileId ?? existing.metatileId, collision: cell.collision ?? existing.collision, elevation: cell.elevation ?? existing.elevation };
  }
  return out;
}

describe("generic paintCells, GBA-shaped blocks", () => {
  it("a multi-cell 3-field stamp keeps metatileId, collision and elevation on every painted cell", () => {
    const blocks = gbaGrid(4, 2, 1);
    const stamp: Stamp = { width: 2, height: 1, cells: [{ metatileId: 10, collision: 1, elevation: 4 }, { metatileId: 20, collision: 2, elevation: 9 }] };
    const out = paintCells(blocks, 4, 2, [{ x: 1, y: 1 }, { x: 2, y: 1 }], stamp, 1, 1);
    expect(out[5]).toEqual({ metatileId: 10, collision: 1, elevation: 4 });
    expect(out[6]).toEqual({ metatileId: 20, collision: 2, elevation: 9 });
    expect(Object.keys(out[5]!)).toEqual(["metatileId", "collision", "elevation"]);
    // untouched cells stay as they were
    expect(out[0]).toEqual({ metatileId: 1, collision: 0, elevation: 0 });
    expect(blocks[5]).toEqual({ metatileId: 1, collision: 0, elevation: 0 });
  });

  it("a partial stamp cell (collision only) keeps the target's other two fields", () => {
    const blocks = gbaGrid(2, 1, 7);
    blocks[1] = { metatileId: 8, collision: 3, elevation: 6 };
    const stamp: Stamp = { width: 1, height: 1, cells: [{ collision: 1 }] };
    const out = paintCells(blocks, 2, 1, [{ x: 1, y: 0 }], stamp, 1, 0);
    expect(out[1]).toEqual({ metatileId: 8, collision: 1, elevation: 6 });
  });

  // The rectangle of a stamp placed at (ox,oy), exactly as a pattern placement
  // would feed it: every cell of the stamp is a target, some off the map.
  const rectTargets = (ox: number, oy: number, w: number, h: number) =>
    Array.from({ length: w * h }, (_, i) => ({ x: ox + (i % w), y: oy + Math.floor(i / w) }));
  const stamp3: Stamp = {
    width: 3, height: 3,
    cells: Array.from({ length: 9 }, (_, i) => ({ metatileId: 100 + i, collision: 1 + (i % 3), elevation: 2 + i })),
  };

  for (const [name, ox, oy] of [
    ["left edge", -1, 1], ["right edge", 3, 1], ["top edge", 1, -1], ["bottom edge", 1, 3],
    ["top-left corner", -2, -2], ["bottom-right corner", 3, 3],
  ] as const) {
    it(`a 3x3 stamp overlapping the ${name} of a 5x5 map paints only the in-bounds cells and never throws`, () => {
      const blocks = gbaGrid(5, 5, 1);
      let out: Gba[] = [];
      expect(() => { out = paintCells(blocks, 5, 5, rectTargets(ox, oy, 3, 3), stamp3, ox, oy); }).not.toThrow();
      expect(out).toHaveLength(25);
      expect(Object.keys(out)).toHaveLength(25); // no stray property from an out-of-bounds index
      for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
        const sx = x - ox, sy = y - oy;
        const inside = sx >= 0 && sx < 3 && sy >= 0 && sy < 3;
        const want = inside
          ? { metatileId: 100 + sy * 3 + sx, collision: 1 + ((sy * 3 + sx) % 3), elevation: 2 + sy * 3 + sx }
          : { metatileId: 1, collision: 0, elevation: 0 };
        expect(out[y * 5 + x], `cell ${x},${y}`).toEqual(want);
      }
    });
  }

  it("a stamp larger than the map clips to the map: no throw, no growth, the visible window of the stamp", () => {
    const blocks = gbaGrid(3, 3, 1);
    const big: Stamp = { width: 5, height: 5, cells: Array.from({ length: 25 }, (_, i) => ({ metatileId: 200 + i, collision: 1, elevation: 1 })) };
    // placed so the map sees stamp cells (1..3, 1..3): origin (-1,-1)
    const out = paintCells(blocks, 3, 3, rectTargets(-1, -1, 5, 5), big, -1, -1);
    expect(out).toHaveLength(9);
    expect(out.map((b) => b.metatileId)).toEqual([206, 207, 208, 211, 212, 213, 216, 217, 218]);
  });

  it("parity with the previous GBA implementation on random grids, stamps and targets", () => {
    const rand = rng(14);
    for (let n = 0; n < 60; n++) {
      const w = 1 + Math.floor(rand() * 7), h = 1 + Math.floor(rand() * 7);
      const blocks: Block[] = Array.from({ length: w * h }, () => ({ metatileId: Math.floor(rand() * 4), collision: Math.floor(rand() * 4), elevation: Math.floor(rand() * 4) }));
      const sw = 1 + Math.floor(rand() * 4), sh = 1 + Math.floor(rand() * 4);
      const cells = Array.from({ length: sw * sh }, () => {
        const c: { metatileId?: number; collision?: number; elevation?: number } = {};
        if (rand() < 0.8) c.metatileId = 10 + Math.floor(rand() * 5);
        if (rand() < 0.5) c.collision = Math.floor(rand() * 4);
        if (rand() < 0.5) c.elevation = Math.floor(rand() * 16);
        return c;
      });
      const ox = Math.floor(rand() * (w + 4)) - 2, oy = Math.floor(rand() * (h + 4)) - 2;
      const targets = rectTargets(ox, oy, sw + 1, sh + 1);
      const stamp: Stamp = { width: sw, height: sh, cells };
      expect(paintCells(blocks, w, h, targets, stamp, ox, oy)).toEqual(legacyGbaPaintCells(blocks, w, h, targets, stamp, ox, oy));
    }
  });
});

describe("generic paintCells, GBC-shaped blocks (no collision/elevation)", () => {
  it("a { metatileId } stamp leaves exactly the key metatileId on every cell, painted or not", () => {
    const blocks = gbcGrid(4, 3, 1);
    const stamp = { width: 2, height: 2, cells: [{ metatileId: 5 }, { metatileId: 6 }, { metatileId: 7 }, { metatileId: 8 }] };
    const out = paintCells(blocks, 4, 3, rectTargets2(1, 1, 2, 2), stamp, 1, 1);
    expect(out.map((b) => b.metatileId)).toEqual([1, 1, 1, 1, 1, 5, 6, 1, 1, 7, 8, 1]);
    for (const b of out) expect(Object.keys(b)).toEqual(["metatileId"]);
  });

  it("never adds a collision or elevation key, even when the stamp cell carries one", () => {
    const blocks = gbcGrid(2, 1, 1);
    const stamp = { width: 1, height: 1, cells: [{ metatileId: 9, collision: 3, elevation: 4 }] };
    const out = paintCells(blocks, 2, 1, [{ x: 0, y: 0 }], stamp, 0, 0);
    expect(out[0]).toEqual({ metatileId: 9 });
    expect("collision" in out[0]!).toBe(false);
    expect("elevation" in out[0]!).toBe(false);
  });

  it("a stamp overlapping every edge of a 4x4 map clips without writing outside the grid", () => {
    const blocks = gbcGrid(4, 4, 0);
    const stamp = { width: 6, height: 6, cells: Array.from({ length: 36 }, (_, i) => ({ metatileId: 1 + i })) };
    const out = paintCells(blocks, 4, 4, rectTargets2(-1, -1, 6, 6), stamp, -1, -1);
    expect(out).toHaveLength(16);
    // map cell (x,y) shows stamp cell (x+1, y+1) of the 6-wide stamp
    expect(out.map((b) => b.metatileId)).toEqual([8, 9, 10, 11, 14, 15, 16, 17, 20, 21, 22, 23, 26, 27, 28, 29]);
  });
});

function rectTargets2(ox: number, oy: number, w: number, h: number) {
  return Array.from({ length: w * h }, (_, i) => ({ x: ox + (i % w), y: oy + Math.floor(i / w) }));
}

describe("generic floodFill", () => {
  it("GBA: replacement { metatileId } keeps collision and elevation; { metatileId, collision, elevation } overwrites all", () => {
    const blocks = gbaGrid(3, 1, 2);
    blocks[0] = { metatileId: 2, collision: 3, elevation: 7 };
    const keep = floodFill(blocks, 3, 1, 0, 0, { metatileId: 9 });
    expect(keep[0]).toEqual({ metatileId: 9, collision: 3, elevation: 7 });
    const all = floodFill(blocks, 3, 1, 0, 0, { metatileId: 9, collision: 1, elevation: 2 });
    expect(all[2]).toEqual({ metatileId: 9, collision: 1, elevation: 2 });
  });

  it("GBC-shaped blocks fill with exactly { metatileId } and 4-connectivity (no diagonal leak)", () => {
    const blocks = [1, 2, 1, 2, 1, 2, 1, 2, 1].map((metatileId) => ({ metatileId }));
    const out = floodFill(blocks, 3, 3, 1, 1, { metatileId: 5 });
    expect(out.map((b) => b.metatileId)).toEqual([1, 2, 1, 2, 5, 2, 1, 2, 1]);
    for (const b of out) expect(Object.keys(b)).toEqual(["metatileId"]);
  });

  it("an out-of-grid start returns an equal fresh array", () => {
    const blocks = gbaGrid(3, 3, 4);
    const out = floodFill(blocks, 3, 3, 3, 0, { metatileId: 1 });
    expect(out).toEqual(blocks);
    expect(out).not.toBe(blocks);
    expect(out[0]).not.toBe(blocks[0]);
  });

  it("parity with the previous GBA implementation on random grids and replacements", () => {
    const rand = rng(77);
    for (let n = 0; n < 80; n++) {
      const w = 1 + Math.floor(rand() * 8), h = 1 + Math.floor(rand() * 8);
      const blocks: Block[] = Array.from({ length: w * h }, () => ({ metatileId: Math.floor(rand() * 3), collision: Math.floor(rand() * 3), elevation: Math.floor(rand() * 3) }));
      const x = Math.floor(rand() * (w + 2)) - 1, y = Math.floor(rand() * (h + 2)) - 1;
      const r: { metatileId?: number; collision?: number; elevation?: number } = {};
      if (rand() < 0.8) r.metatileId = 10 + Math.floor(rand() * 4);
      if (rand() < 0.5) r.collision = Math.floor(rand() * 4);
      if (rand() < 0.5) r.elevation = Math.floor(rand() * 16);
      expect(floodFill(blocks, w, h, x, y, r)).toEqual(legacyGbaFloodFill(blocks, w, h, x, y, r));
    }
  });
});

describe("generic key list (`keys`) edge cases", () => {
  it("floodFill connectivity reads the original blocks even when `keys` leaves metatileId out", () => {
    const blocks = [{ metatileId: 1, collision: 0 }, { metatileId: 1, collision: 0 }, { metatileId: 2, collision: 0 }];
    const out = floodFill(blocks, 3, 1, 0, 0, { collision: 3 }, ["collision"]);
    expect(out).toEqual([{ collision: 3 }, { collision: 3 }, { collision: 0 }]);
  });

  it("paintCells with `keys` returns exactly those keys on every block, painted or not", () => {
    const blocks = gbaGrid(2, 1, 4);
    const stamp: Stamp = { width: 1, height: 1, cells: [{ metatileId: 9, collision: 2, elevation: 3 }] };
    const out = paintCells(blocks, 2, 1, [{ x: 0, y: 0 }], stamp, 0, 0, ["metatileId"]);
    expect(out).toEqual([{ metatileId: 9 }, { metatileId: 4 }]);
  });

  it("without `keys`, a stamp cell key the block lacks is ignored and null values keep the block's own", () => {
    const blocks = [{ metatileId: 1 }, { metatileId: 2, collision: 5 }];
    const stamp = { width: 1, height: 1, cells: [{ metatileId: 8, collision: 3, elevation: 4 }] };
    const out = paintCells(blocks, 2, 1, [{ x: 0, y: 0 }, { x: 1, y: 0 }], stamp as never, 0, 0);
    expect(out).toEqual([{ metatileId: 8 }, { metatileId: 8, collision: 3 }]);
  });
});

describe("overlay of own keys only", () => {
  it("a JSON stamp with a __proto__ key never changes a block's prototype or adds keys", () => {
    const blocks = gbaGrid(1, 1, 1);
    const cell = JSON.parse('{"metatileId":9,"__proto__":{"collision":3}}');
    const out = paintCells(blocks, 1, 1, [{ x: 0, y: 0 }], { width: 1, height: 1, cells: [cell] }, 0, 0);
    expect(Object.getPrototypeOf(out[0])).toBe(Object.prototype);
    expect(out[0]).toEqual({ metatileId: 9, collision: 0, elevation: 0 });
  });

  it("a getter-backed stamp value still paints", () => {
    class Cell { get metatileId() { return 9; } }
    const out = paintCells(gbaGrid(1, 1, 1), 1, 1, [{ x: 0, y: 0 }], { width: 1, height: 1, cells: [new Cell()] }, 0, 0);
    expect(out[0]!.metatileId).toBe(9);
  });
});
