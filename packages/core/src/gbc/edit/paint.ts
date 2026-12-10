import type { Block } from "../model/types.js";
import { floodFill as genericFloodFill, paintCells as genericPaintCells } from "../../edit/paint.js";
export { readBlock, shiftGrid } from "../../edit/paint.js";

/** Row-major cells[y * width + x]; same shape GBA's Stamp uses for metatileId, without collision/elevation. */
export interface GbcStamp { width: number; height: number; cells: { metatileId: number }[]; }

/** The only key a GBC block has. Passing it to the generic implementation
 *  makes every output block exactly `{ metatileId }`, dropping foreign
 *  fields (e.g. a stray `collision`) on painted and untouched blocks alike. */
const KEYS = ["metatileId"] as const;

/**
 * GBC paint: a thin delegation to the generic `paintCells`, narrowed to the
 * single `metatileId` key. Tiling, clipping and the "fresh array, fresh
 * blocks, input never mutated" guarantees all live in the generic function;
 * see its own doc comment for the full rules.
 */
export function paintCells(
  blocks: Block[], gridWidth: number, gridHeight: number,
  targets: { x: number; y: number }[], stamp: GbcStamp, originX: number, originY: number,
): Block[] {
  return genericPaintCells(blocks, gridWidth, gridHeight, targets, stamp, originX, originY, KEYS);
}

/**
 * GBC bucket fill: a thin delegation to the generic `floodFill`, narrowing
 * to `metatileId`. The number call shape stays as before -- it becomes the
 * `{ metatileId }` replacement the generic function merges. Every filled and
 * unfilled block is exactly `{ metatileId }`.
 */
export function floodFill(blocks: Block[], gridWidth: number, gridHeight: number,
  x: number, y: number, metatileId: number): Block[] {
  return genericFloodFill(blocks, gridWidth, gridHeight, x, y, { metatileId }, KEYS);
}
