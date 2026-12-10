import { describe, it, expect } from "vitest";
import { applyTerrain } from "../../src/terrain/apply.js";
import {
  LAND,
  OTHER,
  EXTRA,
  CORE_IDS,
  coreBrush,
  pathBrush,
  parseGrid,
  gbcBlocks,
  gbaBlocks,
  gbaCell,
  idsOf,
  pic,
  picture,
  cell,
  rect,
} from "./gridHelpers.js";

// Plan 14B-2. Every grid below was drawn and worked out by hand from the rules in the spec (T2 membership, T4 erase,
// T5 repair, T8 out-of-map neighbours are terrain), using the 13-role water brush (ids in gridHelpers CORE_IDS):
//   centre 10, edge-N 11, edge-E 12, edge-S 13, edge-W 14, outer-NE 15, outer-SE 16, outer-SW 17, outer-NW 18,
//   inner-NE 19, inner-SE 20, inner-SW 21, inner-NW 22; land is 1; 99 is another brush's block; 60 is an extra member.
// A cell's role comes from which of its 8 neighbours are terrain: outer-NW 18 has terrain E, SE, S (mask 28), and so on.

type Run = { before: string; w?: number; mode: "paint" | "erase"; targets: Array<{ x: number; y: number }>; brush?: ReturnType<typeof coreBrush> };

function run({ before, mode, targets, brush = coreBrush("gbc") }: Run) {
  const { w, h, ids } = parseGrid(before);
  const input = gbcBlocks(ids);
  const result = applyTerrain(input, w, h, brush, mode, targets);
  return { ...result, w, input };
}

describe("applyTerrain paint (GBC blocks)", () => {
  it("the first stroke cell on open land is an isolated cell: fallback shape 0 resolves to outer-SW (17)", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: [cell(2, 2)],
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 1 1 1 1
1 1 17 1 1
1 1 1 1 1
1 1 1 1 1`),
    );
    expect(r.changed).toEqual([cell(2, 2)]);
  });

  it("a 3x3 pond gets four outer corners, four edges and a centre", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: rect(1, 1, 3, 3),
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 18 11 15 1
1 14 10 12 1
1 17 13 16 1
1 1 1 1 1`),
    );
    expect(r.changed).toEqual(rect(1, 1, 3, 3));
  });

  it("an L-shaped stroke makes an inner corner where the missing cell leaves one diagonal open", () => {
    // 3x3 pond with the south-east cell missing; the middle cell has all four sides terrain but not its SE diagonal.
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: rect(1, 1, 3, 3).filter((t) => !(t.x === 3 && t.y === 3)),
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 18 11 15 1
1 14 20 16 1
1 17 16 1 1
1 1 1 1 1`),
    );
  });

  it("repairs a hand-drawn terrain neighbour that has the wrong shape (a lone centre block next to the stroke)", () => {
    // (3,2) is a stray centre block; painting (2,2) next to it must rewrite it too (T5), and each is nearest-role fallback:
    // (2,2) has only E terrain (mask 4): 7 and 28 tie at distance 5, lower wins -> 17.
    // (3,2) has only W terrain (mask 64): 112 and 193 tie at distance 5, lower wins -> 15.
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 10 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: [cell(2, 2)],
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 1 1 1 1
1 1 17 15 1
1 1 1 1 1
1 1 1 1 1`),
    );
    expect(r.changed).toEqual([cell(2, 2), cell(3, 2)]);
  });

  it("neighbouring cells that are not terrain are never rewritten, and a block of another brush stays put", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 99 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: [cell(2, 2)],
    });
    // 99 above the target is not terrain, so the target is still isolated (17); 99 and the land are untouched.
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 1 99 1 1
1 1 17 1 1
1 1 1 1 1
1 1 1 1 1`),
    );
    expect(r.changed).toEqual([cell(2, 2)]);
  });

  it("cells two steps away are never touched, even when they are terrain with the wrong shape", () => {
    const r = run({
      before: `
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 1 1 10 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1`,
      mode: "paint",
      targets: [cell(2, 2)],
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 17 1 10 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1`),
    );
  });

  it("targets outside the grid are skipped; with no valid target nothing changes", () => {
    const land = `
1 1 1
1 1 1
1 1 1`;
    const bad = [cell(-1, 0), cell(3, 0), cell(0, -1), cell(0, 3), cell(99, 99)];
    const none = run({ before: land, mode: "paint", targets: bad });
    expect(idsOf(none.blocks)).toEqual(Array(9).fill(LAND));
    expect(none.changed).toEqual([]);
    const some = run({ before: land, mode: "paint", targets: [...bad, cell(1, 1)] });
    expect(picture(some.blocks, some.w)).toBe(
      pic(`
1 1 1
1 17 1
1 1 1`),
    );
    expect(some.changed).toEqual([cell(1, 1)]);
  });

  it("an extra member counts as terrain for its neighbours but a repair never rewrites it", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 60 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: rect(1, 1, 3, 3).filter((t) => !(t.x === 2 && t.y === 2)),
      brush: coreBrush("gbc", [EXTRA]),
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 18 11 15 1
1 14 60 12 1
1 17 13 16 1
1 1 1 1 1`),
    );
    expect(r.changed).not.toContainEqual(cell(2, 2));
    expect(r.changed).toHaveLength(8);
  });

  it("painting directly onto an extra member does overwrite it (the user chose that cell)", () => {
    const r = run({
      before: `
1 1 1
1 60 1
1 1 1`,
      mode: "paint",
      targets: [cell(1, 1)],
      brush: coreBrush("gbc", [EXTRA]),
    });
    expect(idsOf(r.blocks)[4]).toBe(17);
  });
});

describe("applyTerrain at the map edge (T8: out-of-map neighbours count as terrain)", () => {
  it("a stroke along the top edge has no north shore: the pond is open to the map edge", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: rect(1, 0, 3, 0),
    });
    // (1,0): N, NE (out of map) and E terrain -> mask 7 -> outer-SW 17. (2,0): N NE E W NW -> 199 edge-S 13.
    // (3,0): N, W, NW -> 193 outer-SE 16.
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 17 13 16 1
1 1 1 1 1
1 1 1 1 1`),
    );
  });

  it("a single cell in the top-left corner: out-of-map N, NW and W are terrain, so the shape is outer-SE (16)", () => {
    const r = run({
      before: `
1 1 1
1 1 1
1 1 1`,
      mode: "paint",
      targets: [cell(0, 0)],
    });
    expect(idsOf(r.blocks)[0]).toBe(16);
    expect(r.changed).toEqual([cell(0, 0)]);
  });
});

describe("applyTerrain erase (T4)", () => {
  const POND = `
1 1 1 1 1 1 1
1 18 11 11 11 15 1
1 14 10 10 10 12 1
1 14 10 10 10 12 1
1 14 10 10 10 12 1
1 17 13 13 13 16 1
1 1 1 1 1 1 1`;

  it("erasing the middle of a 5x5 pond writes the erase cell and repairs its eight neighbours", () => {
    const r = run({ before: POND, mode: "erase", targets: [cell(3, 3)] });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1 1 1
1 18 11 11 11 15 1
1 14 20 13 21 12 1
1 14 12 1 14 12 1
1 14 19 11 22 12 1
1 17 13 13 13 16 1
1 1 1 1 1 1 1`),
    );
    expect(r.changed).toEqual(rect(2, 2, 4, 4));
  });

  it("erase converts only cells that are terrain: a land target is a no-op and does not repair a pond beside it", () => {
    const r = run({ before: POND, mode: "erase", targets: [cell(6, 3), cell(0, 0)] });
    expect(picture(r.blocks, r.w)).toBe(pic(POND));
    expect(r.changed).toEqual([]);
  });

  it("erase leaves a block of another brush alone", () => {
    const r = run({
      before: `
1 1 1
1 99 1
1 1 1`,
      mode: "erase",
      targets: [cell(1, 1)],
    });
    expect(idsOf(r.blocks)[4]).toBe(OTHER);
    expect(r.changed).toEqual([]);
  });

  it("erase does convert an extra-member cell (it is terrain) and repairs the pond around it", () => {
    const r = run({
      before: `
1 1 1 1 1
1 18 11 15 1
1 14 60 12 1
1 17 13 16 1
1 1 1 1 1`,
      mode: "erase",
      targets: [cell(2, 2)],
      brush: coreBrush("gbc", [EXTRA]),
    });
    expect(idsOf(r.blocks)[12]).toBe(LAND);
  });

  it("erasing a whole pond leaves only land", () => {
    const r = run({ before: POND, mode: "erase", targets: rect(1, 1, 5, 5) });
    expect(idsOf(r.blocks)).toEqual(Array(49).fill(LAND));
    expect(r.changed).toEqual(rect(1, 1, 5, 5));
  });
});

describe("applyTerrain narrow sections and junctions (one-wide path brush)", () => {
  it("a straight run with a T: end caps, straights and a three-way junction", () => {
    const r = run({
      before: `
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 1 1 1 1 1 1`,
      mode: "paint",
      targets: [cell(1, 2), cell(2, 2), cell(3, 2), cell(4, 2), cell(5, 2), cell(3, 3), cell(3, 4)],
      brush: pathBrush(),
    });
    // (1,2) E only -> 32; (2,2) E,W -> 36; (3,2) E,S,W -> 42; (4,2) 36; (5,2) W only -> 34; (3,3) N,S -> 35; (3,4) N only -> 31.
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1 1 1
1 1 1 1 1 1 1
1 32 36 42 36 34 1
1 1 1 35 1 1 1
1 1 1 31 1 1 1
1 1 1 1 1 1 1`),
    );
  });

  it("a corner", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: [cell(1, 1), cell(2, 1), cell(3, 1), cell(3, 2), cell(3, 3)],
      brush: pathBrush(),
    });
    // (1,1) E -> 32; (2,1) E,W -> 36; (3,1) W,S -> 80 -> 39; (3,2) N,S -> 35; (3,3) N -> 31.
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 32 36 39 1
1 1 1 35 1
1 1 1 31 1
1 1 1 1 1`),
    );
  });

  it("a four-way junction", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "paint",
      targets: [cell(2, 1), cell(1, 2), cell(2, 2), cell(3, 2), cell(2, 3)],
      brush: pathBrush(),
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 1 33 1 1
1 32 45 34 1
1 1 31 1 1
1 1 1 1 1`),
    );
  });

  it("erasing the middle of a straight run turns the two neighbours into end caps", () => {
    const r = run({
      before: `
1 1 1 1 1
1 1 1 1 1
1 32 36 34 1
1 1 1 1 1
1 1 1 1 1`,
      mode: "erase",
      targets: [cell(2, 2)],
      brush: pathBrush(),
    });
    // (1,2) loses its E neighbour: it is alone -> 30; same for (3,2).
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 1 1 1 1
1 30 1 30 1
1 1 1 1 1
1 1 1 1 1`),
    );
  });
});

describe("applyTerrain permissions per family (T6, T7)", () => {
  it("GBA: every role writes its own collision and elevation; other cells keep theirs", () => {
    const { w, h, ids } = parseGrid(`
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`);
    const input = gbaBlocks(ids).map((b) => ({ ...b, collision: 3, elevation: 5 })); // land everywhere has (3, 5)
    const { blocks, changed } = applyTerrain(input, w, h, coreBrush("gba"), "paint", rect(1, 1, 3, 3));
    const expectedIds = [1, 1, 1, 1, 1, 1, 18, 11, 15, 1, 1, 14, 10, 12, 1, 1, 17, 13, 16, 1, 1, 1, 1, 1, 1];
    expect(idsOf(blocks)).toEqual(expectedIds);
    blocks.forEach((b, i) => {
      const id = expectedIds[i]!;
      if (Object.values(CORE_IDS).includes(id)) expect(b, `cell ${i}`).toEqual(gbaCell(id));
      else expect(b, `cell ${i}`).toEqual({ metatileId: 1, collision: 3, elevation: 5 });
    });
    expect(changed).toHaveLength(9);
  });

  it("GBA: erase writes the erase cell's metatile, collision and elevation", () => {
    const { w, h, ids } = parseGrid(`
1 1 1
1 10 1
1 1 1`);
    const { blocks } = applyTerrain(gbaBlocks(ids), w, h, coreBrush("gba"), "erase", [cell(1, 1)]);
    expect(blocks[4]).toEqual({ metatileId: 1, collision: 2, elevation: 7 });
  });

  it("GBA: a repair that only changes collision or elevation counts as a change", () => {
    const { w, h, ids } = parseGrid(`
1 1 1
1 17 1
1 1 1`);
    const input = gbaBlocks(ids);
    input[4] = { metatileId: 17, collision: 0, elevation: 0 }; // right block, wrong permissions (17 % 4 = 1)
    const { blocks, changed } = applyTerrain(input, w, h, coreBrush("gba"), "paint", [cell(1, 1)]);
    expect(blocks[4]).toEqual(gbaCell(17));
    expect(changed).toEqual([cell(1, 1)]);
  });

  it("GBC: only metatileId is written, even when a (hand-edited) role cell carries collision and elevation", () => {
    const brush = coreBrush("gbc");
    for (const key of Object.keys(brush.roles)) brush.roles[key] = { ...brush.roles[key]!, collision: 3, elevation: 9 } as typeof brush.roles[string];
    brush.erase = { metatileId: LAND, collision: 3, elevation: 9 } as typeof brush.erase;
    const { w, h, ids } = parseGrid(`
1 1 1
1 1 1
1 1 1`);
    const painted = applyTerrain(gbcBlocks(ids), w, h, brush, "paint", [cell(1, 1)]);
    expect(painted.blocks[4]).toEqual({ metatileId: 17 });
    expect(Object.keys(painted.blocks[4]!)).toEqual(["metatileId"]);
    const erased = applyTerrain(painted.blocks, w, h, brush, "erase", [cell(1, 1)]);
    expect(erased.blocks[4]).toEqual({ metatileId: LAND });
    expect(Object.keys(erased.blocks[4]!)).toEqual(["metatileId"]);
  });
});

describe("applyTerrain purity", () => {
  it("returns a fresh array and fresh blocks and never mutates its input", () => {
    const { w, h, ids } = parseGrid(`
1 1 1
1 1 1
1 1 1`);
    const input = gbcBlocks(ids);
    for (const b of input) Object.freeze(b);
    Object.freeze(input);
    const { blocks } = applyTerrain(input, w, h, coreBrush("gbc"), "paint", [cell(1, 1)]);
    expect(blocks).not.toBe(input);
    expect(blocks[0]).not.toBe(input[0]);
    expect(idsOf(input)).toEqual(Array(9).fill(LAND));
  });

  it("repeating the same stroke changes nothing the second time", () => {
    const { w, h, ids } = parseGrid(`
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1
1 1 1 1 1`);
    const first = applyTerrain(gbcBlocks(ids), w, h, coreBrush("gbc"), "paint", rect(1, 1, 3, 3));
    const second = applyTerrain(first.blocks, w, h, coreBrush("gbc"), "paint", rect(1, 1, 3, 3));
    expect(second.blocks).toEqual(first.blocks);
    expect(second.changed).toEqual([]);
  });
});

describe("applyTerrain review round (Opus spec and quality reviews of 14B-2)", () => {
  it("an erase target that is not terrain triggers no repair of a wrong-shaped terrain cell beside it", () => {
    // (1,1) is a stray centre block (wrong shape); erasing the land cell (2,1) next to it must not touch it.
    const r = run({
      before: `
1 1 1 1
1 10 1 1
1 1 1 1`,
      mode: "erase",
      targets: [cell(2, 1)],
    });
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1
1 10 1 1
1 1 1 1`),
    );
    expect(r.changed).toEqual([]);
  });

  it("the erase block is never terrain, even when it is listed as an extra member", () => {
    const brush = coreBrush("gbc", [LAND]);
    const painted = run({ before: "1 1 1\n1 1 1\n1 1 1", mode: "paint", targets: [cell(1, 1)], brush });
    expect(idsOf(painted.blocks)).toEqual([1, 1, 1, 1, 17, 1, 1, 1, 1]); // land neighbours are not terrain
    const erased = applyTerrain(painted.blocks, 3, 3, brush, "erase", [cell(1, 1)]);
    expect(idsOf(erased.blocks)).toEqual(Array(9).fill(LAND));
  });

  it("erasing an extra-member cell repairs the ring around it: three edges change shape, the rest keep theirs", () => {
    const r = run({
      before: `
1 1 1 1 1
1 18 11 15 1
1 14 60 12 1
1 17 13 16 1
1 1 1 1 1`,
      mode: "erase",
      targets: [cell(2, 2)],
      brush: coreBrush("gbc", [EXTRA]),
    });
    // (3,2) now has terrain only N and S (mask 17 -> 31 -> 14); (2,3) has only E and W (mask 68 -> 124 -> 11).
    expect(picture(r.blocks, r.w)).toBe(
      pic(`
1 1 1 1 1
1 18 11 15 1
1 14 1 14 1
1 17 11 16 1
1 1 1 1 1`),
    );
    expect(r.changed).toEqual([cell(2, 2), cell(3, 2), cell(2, 3)]);
  });

  it("GBA: an erase cell without collision or elevation keeps the block's own", () => {
    const brush = coreBrush("gba");
    brush.erase = { metatileId: LAND } as typeof brush.erase;
    const input = gbaBlocks([1, 1, 1, 1, 10, 1, 1, 1, 1]);
    input[4] = { metatileId: 10, collision: 3, elevation: 5 };
    const { blocks } = applyTerrain(input, 3, 3, brush, "erase", [cell(1, 1)]);
    expect(blocks[4]).toEqual({ metatileId: LAND, collision: 3, elevation: 5 });
  });

  it("targets that are not whole numbers are skipped, not rounded onto a neighbouring cell", () => {
    const r = run({
      before: `
1 1 1 1
1 1 1 1
1 1 1 1`,
      mode: "paint",
      targets: [{ x: 0, y: 0.5 }, { x: 1.5, y: 0 }, { x: Number.NaN, y: 1 }],
    });
    expect(idsOf(r.blocks)).toEqual(Array(12).fill(LAND));
    expect(r.changed).toEqual([]);
    expect(Object.keys(r.blocks)).toHaveLength(12);
  });

  it("a target past the end of a short blocks array is skipped (no holey output)", () => {
    const input = gbcBlocks([1, 1, 1, 1]); // a 3x3 grid with only four blocks
    const { blocks, changed } = applyTerrain(input, 3, 3, coreBrush("gbc"), "paint", [cell(2, 2)]);
    expect(blocks).toHaveLength(4);
    expect(changed).toEqual([]);
  });

  it("a role key that is not canonical decimal text (0x10, spaced) is ignored, so it cannot become a role", () => {
    const brush = coreBrush("gbc");
    brush.roles["0x10"] = { metatileId: 12 };
    brush.roles[" 255"] = { metatileId: 13 };
    const r = run({ before: "1 1 1\n1 1 1\n1 1 1", mode: "paint", targets: [cell(1, 1)], brush });
    // With only the 13 real roles mapped the isolated cell is 17. Were "0x10" read as mask 16 it would win at distance 4.
    expect(idsOf(r.blocks)[4]).toBe(17);
  });
});
