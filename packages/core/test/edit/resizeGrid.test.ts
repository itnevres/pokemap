import { describe, expect, it } from "vitest";
import type { Anchor } from "../../src/edit/layoutChange.js";
import { borderCellAt, resizeCells, resizeShift, shiftOffset } from "../../src/edit/resizeGrid.js";

/** Grids are written by hand, rows split by "/". */
const rows = (grid: string): string[] => grid.split("/");
const sizeOf = (grid: string) => ({ width: rows(grid)[0]!.length, height: rows(grid).length });

function resize(before: string, width: number, height: number, anchor: Anchor, border = "."): string {
  const from = sizeOf(before);
  const to = { width, height };
  const cells = resizeCells([...before.replaceAll("/", "")], from, to, resizeShift(from, to, anchor),
    (x, y) => borderCellAt([...border.replaceAll("/", "")], sizeOf(border), x, y));
  expect(cells).toHaveLength(width * height);
  return Array.from({ length: height }, (_, y) => cells.slice(y * width, (y + 1) * width).join("")).join("/");
}

const ANCHORS: Anchor[] = (["top", "middle", "bottom"] as const).flatMap((row) =>
  (["left", "centre", "right"] as const).map((col) => ({ col, row })));

const CASES: { name: string; before: string; size: number; after: string[] }[] = [
  {
    name: "grow by 3 (odd)", before: "ab/cd", size: 5, after: [
      "ab.../cd.../...../...../.....", ".ab../.cd../...../...../.....", "...ab/...cd/...../...../.....",
      "...../ab.../cd.../...../.....", "...../.ab../.cd../...../.....", "...../...ab/...cd/...../.....",
      "...../...../...../ab.../cd...", "...../...../...../.ab../.cd..", "...../...../...../...ab/...cd",
    ],
  },
  {
    name: "grow by 2 (even)", before: "ab/cd", size: 4, after: [
      "ab../cd../..../....", ".ab./.cd./..../....", "..ab/..cd/..../....",
      "..../ab../cd../....", "..../.ab./.cd./....", "..../..ab/..cd/....",
      "..../..../ab../cd..", "..../..../.ab./.cd.", "..../..../..ab/..cd",
    ],
  },
  {
    name: "shrink by 3 (odd)", before: "abcde/fghij/klmno/pqrst/uvwxy", size: 2,
    after: ["ab/fg", "bc/gh", "de/ij", "fg/kl", "gh/lm", "ij/no", "pq/uv", "qr/vw", "st/xy"],
  },
  {
    name: "shrink by 2 (even)", before: "abcd/efgh/ijkl/mnop", size: 2,
    after: ["ab/ef", "bc/fg", "cd/gh", "ef/ij", "fg/jk", "gh/kl", "ij/mn", "jk/no", "kl/op"],
  },
];

describe("resizeCells with the 9 anchors", () => {
  for (const c of CASES) {
    it.each(ANCHORS.map((anchor, i) => ({ at: `${anchor.row} ${anchor.col}`, anchor, after: c.after[i]! })))(
      `${c.name}, $at`, ({ anchor, after }) => {
        expect(resize(c.before, c.size, c.size, anchor)).toBe(after);
      });
  }

  it("grows one side and shrinks the other", () => {
    expect(resize("abc/def/ghi", 5, 2, { col: "centre", row: "bottom" })).toBe(".def./.ghi.");
  });

  it("returns every cell when a centred odd growth is undone", () => {
    const centre: Anchor = { col: "centre", row: "middle" };
    const grown = resize("abc/def", 6, 5, centre);
    expect(grown).toBe("....../.abc../.def../....../......");
    expect(resize(grown, 3, 2, centre)).toBe("abc/def");
  });
});

describe("resizeShift", () => {
  it("rounds a centred change towards zero", () => {
    const centre: Anchor = { col: "centre", row: "middle" };
    expect(resizeShift({ width: 10, height: 13 }, { width: 13, height: 10 }, centre)).toEqual({ dx: 1, dy: -1 });
  });

  it("never returns -0", () => {
    const shift = resizeShift({ width: 5, height: 5 }, { width: 4, height: 4 }, { col: "centre", row: "middle" });
    expect(Object.is(shift.dx, 0)).toBe(true);
    expect(Object.is(shift.dy, 0)).toBe(true);
  });
});

describe("the border pattern counts from the new map's corner", () => {
  it.each([
    { border: "12/34", before: "a", col: "left", width: 3, after: "a21/343/121" },     // dx 0
    { border: "12/34", before: "a", col: "centre", width: 3, after: "1a1/343/121" },   // dx 1
    { border: "12/34", before: "a", col: "right", width: 3, after: "12a/343/121" },    // dx 2
    { border: "123/456", before: "ab", col: "left", width: 4, after: "ab31/4564/1231" },
    { border: "123/456", before: "ab", col: "centre", width: 4, after: "1ab1/4564/1231" },
    { border: "123/456", before: "ab", col: "right", width: 4, after: "12ab/4564/1231" },
  ] as const)("border $border, content at the $col", ({ border, before, col, width, after }) => {
    expect(resize(before, width, 3, { col, row: "top" }, border)).toBe(after);
  });

  it("keeps the phase when the content also moves down", () => {
    expect(resize("ab", 4, 3, { col: "centre", row: "middle" }, "123/456")).toBe("1231/4ab4/1231");
  });
});

describe("shiftOffset", () => {
  const moved = { dx: 2, dy: 5 };
  const still = { dx: 0, dy: 0 };
  it.each([
    ["up", 12, 8], ["down", 12, 8], ["north", 12, 8], ["south", 12, 8],
    ["left", 15, 5], ["right", 15, 5], ["west", 15, 5], ["east", 15, 5],
    ["dive", 10, 10], ["emerge", 10, 10],
  ])("%s: own link, link back, and both ends", (direction, own, back) => {
    expect(shiftOffset(direction, 10, moved, still)).toBe(own);
    expect(shiftOffset(direction, 10, still, moved)).toBe(back);
    expect(shiftOffset(direction, 10, moved, moved)).toBe(10);
  });
});
