import { describe, expect, it } from "vitest";
import { captureRectStamp, clampedRect, clipFootprint, footprintTargets } from "../../src/canvas/cells.js";

describe("clampedRect", () => {
  it("sorts corners, so a right-to-left, bottom-to-top drag equals the forward drag", () => {
    expect(clampedRect({ x: 2, y: 2 }, { x: 4, y: 3 }, 6, 5)).toEqual({ x0: 2, y0: 2, x1: 4, y1: 3 });
    expect(clampedRect({ x: 4, y: 3 }, { x: 2, y: 2 }, 6, 5)).toEqual({ x0: 2, y0: 2, x1: 4, y1: 3 });
    expect(clampedRect({ x: 4, y: 2 }, { x: 2, y: 3 }, 6, 5)).toEqual({ x0: 2, y0: 2, x1: 4, y1: 3 });
  });
  it("a one-cell drag is a one-cell rectangle", () => {
    expect(clampedRect({ x: 3, y: 1 }, { x: 3, y: 1 }, 6, 5)).toEqual({ x0: 3, y0: 1, x1: 3, y1: 1 });
  });
  it("clamps an end outside the map to its nearest edge cell on all four sides", () => {
    expect(clampedRect({ x: 1, y: 1 }, { x: 99, y: -7 }, 6, 5)).toEqual({ x0: 1, y0: 0, x1: 5, y1: 1 });
    expect(clampedRect({ x: 1, y: 1 }, { x: -3, y: 99 }, 6, 5)).toEqual({ x0: 0, y0: 1, x1: 1, y1: 4 });
  });
});

describe("captureRectStamp", () => {
  // 4x3 grid, id = y * 4 + x.
  const blocks = Array.from({ length: 12 }, (_, i) => ({ id: i, extra: i * 10 }));
  it("reads the rectangle row-major through pick, with the rectangle's width and height", () => {
    const stamp = captureRectStamp(blocks, 4, 3, { x0: 1, y0: 1, x1: 3, y1: 2 }, (b) => b.id);
    expect(stamp).toEqual({ width: 3, height: 2, cells: [5, 6, 7, 9, 10, 11] });
  });
  it("pick decides which keys travel (a key pick leaves nothing else)", () => {
    const stamp = captureRectStamp(blocks, 4, 3, { x0: 0, y0: 0, x1: 1, y1: 0 }, (b) => ({ id: b.id }));
    expect(stamp?.cells).toEqual([{ id: 0 }, { id: 1 }]);
    expect(Object.keys(stamp!.cells[0]!)).toEqual(["id"]);
  });
  it("a whole-map rectangle captures every cell", () => {
    expect(captureRectStamp(blocks, 4, 3, { x0: 0, y0: 0, x1: 3, y1: 2 }, (b) => b.id)?.cells).toHaveLength(12);
  });
  it("returns null for a rectangle outside the grid or over a missing block", () => {
    expect(captureRectStamp(blocks, 4, 3, { x0: 3, y0: 2, x1: 4, y1: 2 }, (b) => b.id)).toBeNull();
    expect(captureRectStamp(blocks.slice(0, 6), 4, 3, { x0: 0, y0: 0, x1: 3, y1: 2 }, (b) => b.id)).toBeNull();
  });
});

describe("clipFootprint and footprintTargets", () => {
  const size = { width: 3, height: 2 };
  it("a footprint inside the map is whole", () => {
    expect(clipFootprint({ x: 1, y: 1 }, size, 6, 5)).toEqual({ x: 1, y: 1, w: 3, h: 2 });
    expect(footprintTargets({ x: 1, y: 1 }, size, 6, 5)).toEqual(
      [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2]].map(([x, y]) => ({ x, y })));
  });
  it("clips at the right edge, the bottom edge and the corner, never past them", () => {
    expect(clipFootprint({ x: 4, y: 1 }, size, 6, 5)).toEqual({ x: 4, y: 1, w: 2, h: 2 });
    expect(clipFootprint({ x: 1, y: 4 }, size, 6, 5)).toEqual({ x: 1, y: 4, w: 3, h: 1 });
    expect(clipFootprint({ x: 5, y: 4 }, size, 6, 5)).toEqual({ x: 5, y: 4, w: 1, h: 1 });
    expect(footprintTargets({ x: 5, y: 4 }, size, 6, 5)).toEqual([{ x: 5, y: 4 }]);
    expect(footprintTargets({ x: 4, y: 4 }, size, 6, 5)).toEqual([{ x: 4, y: 4 }, { x: 5, y: 4 }]);
  });
  it("a footprint larger than the map covers the map from the cell and no more", () => {
    expect(clipFootprint({ x: 0, y: 0 }, { width: 99, height: 99 }, 6, 5)).toEqual({ x: 0, y: 0, w: 6, h: 5 });
    expect(footprintTargets({ x: 0, y: 0 }, { width: 99, height: 99 }, 6, 5)).toHaveLength(30);
  });
  it("a cell outside the map has no footprint", () => {
    expect(clipFootprint({ x: -1, y: 0 }, size, 6, 5)).toBeNull();
    expect(clipFootprint({ x: 6, y: 0 }, size, 6, 5)).toBeNull();
    expect(footprintTargets({ x: 0, y: 5 }, size, 6, 5)).toEqual([]);
  });
});
