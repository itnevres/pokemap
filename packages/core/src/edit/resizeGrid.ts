import type { Size } from "./connectionMaths.js";
import type { Anchor } from "./layoutChange.js";

/**
 * The anchor, fill and offset rules of a map resize, shared by both families.
 * Pure, and every size and position is in blocks.
 */

/** Where the old cell (0,0) lands in the new map. */
export interface Shift { dx: number; dy: number }

const COLS: readonly unknown[] = ["left", "centre", "right"] satisfies Anchor["col"][];
const ROWS: readonly unknown[] = ["top", "middle", "bottom"] satisfies Anchor["row"][];

/** Whether a value from outside is one of the nine anchors. Check it before `resizeShift`, which has no shift for any other. */
export function isAnchor(value: unknown): value is Anchor {
  const anchor = value as Partial<Anchor> | null | undefined;
  return COLS.includes(anchor?.col) && ROWS.includes(anchor?.row);
}

/**
 * A centred change rounds towards zero, so growing and then shrinking by the
 * same odd amount returns every cell to its place. `|| 0` turns -0 into 0.
 */
const centred = (change: number): number => Math.trunc(change / 2) || 0;

export function resizeShift(from: Size, to: Size, anchor: Anchor): Shift {
  const wide = to.width - from.width;
  const high = to.height - from.height;
  return {
    dx: { left: 0, centre: centred(wide), right: wide }[anchor.col],
    dy: { top: 0, middle: centred(high), bottom: high }[anchor.row],
  };
}

export function isInside(size: Size, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < size.width && y < size.height;
}

/** The new grid, row by row: the old cell where there is one, `fill(x, y)` (new coordinates) elsewhere. */
export function resizeCells<T>(cells: readonly T[], from: Size, to: Size, shift: Shift, fill: (x: number, y: number) => T): T[] {
  const out: T[] = [];
  for (let y = 0; y < to.height; y++) {
    for (let x = 0; x < to.width; x++) {
      const oldX = x - shift.dx;
      const oldY = y - shift.dy;
      out.push(isInside(from, oldX, oldY) ? cells[oldY * from.width + oldX]! : fill(x, y));
    }
  }
  return out;
}

/** The border cell the game draws at (x, y), counted from the map's own (0,0). Needs a border of at least 1x1. */
export function borderCellAt<T>(border: readonly T[], size: Size, x: number, y: number): T {
  return border[(y % size.height) * size.width + (x % size.width)]!;
}

/**
 * The offset of a connection from map A to map B after their contents moved.
 * Pass a zero shift for a map that is not resized. `dive` and `emerge` links
 * have no place on the grid, so their offset stays.
 */
export function shiftOffset(direction: string, offset: number, a: Shift, b: Shift): number {
  switch (direction) {
    case "up": case "down": case "north": case "south": return offset + a.dx - b.dx;
    case "left": case "right": case "west": case "east": return offset + a.dy - b.dy;
    default: return offset;
  }
}
