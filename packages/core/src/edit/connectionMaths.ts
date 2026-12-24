/** Pure connection maths, with no world or project imports so the UI can bundle it. */
import type { ConnectionDirection } from "../load/maps.js";

export type PlanarDirection = "up" | "down" | "left" | "right";
export interface Rect { x: number; y: number; width: number; height: number }
export interface Size { width: number; height: number }

/**
 * dive/emerge are vertical links, not placements on the map grid. Every
 * function here takes a direction from the same union as the decomp data, so
 * refusing them in one shared place is the only way they cannot leak into a
 * coordinate calculation that would look plausible and be wrong.
 */
export class NonPlanarDirectionError extends Error {
  readonly code = "NON_PLANAR_DIRECTION" as const;
  constructor(direction: ConnectionDirection) {
    super(`"${direction}" is a vertical link, not a planar direction; use up, down, left or right`);
    this.name = "NonPlanarDirectionError";
  }
}

export function isPlanar(direction: ConnectionDirection): direction is PlanarDirection {
  return direction === "up" || direction === "down" || direction === "left" || direction === "right";
}

export function assertPlanar(direction: ConnectionDirection): asserts direction is PlanarDirection {
  if (!isPlanar(direction)) throw new NonPlanarDirectionError(direction);
}

/** Same placement rule as `buildWorld`: the offset runs along the shared edge. */
export function placeFromConnection(
  here: Rect,
  size: Size,
  direction: ConnectionDirection,
  offset: number,
): { x: number; y: number } {
  assertPlanar(direction);
  switch (direction) {
    case "left": return { x: here.x - size.width, y: here.y + offset };
    case "right": return { x: here.x + here.width, y: here.y + offset };
    case "up": return { x: here.x + offset, y: here.y - size.height };
    case "down": return { x: here.x + offset, y: here.y + here.height };
  }
}

/** Inverse of `placeFromConnection`; null when the neighbour is not flush. */
export function offsetBetween(
  here: Rect,
  size: Size,
  direction: ConnectionDirection,
  toX: number,
  toY: number,
): number | null {
  assertPlanar(direction);
  if (!Number.isInteger(toX) || !Number.isInteger(toY)) return null;
  // `x - y` is -0 for x = -0, y = 0, so normalise: a stored offset must be +0.
  const norm = (n: number): number => (n === 0 ? 0 : n);
  switch (direction) {
    case "left": return toX === here.x - size.width ? norm(toY - here.y) : null;
    case "right": return toX === here.x + here.width ? norm(toY - here.y) : null;
    case "up": return toY === here.y - size.height ? norm(toX - here.x) : null;
    case "down": return toY === here.y + here.height ? norm(toX - here.x) : null;
  }
}

/** Half-open range a rectangle occupies along the edge it shares in `direction`. */
export function edgeSpan(rect: Rect, direction: ConnectionDirection): { start: number; end: number } {
  assertPlanar(direction);
  return direction === "left" || direction === "right"
    ? { start: rect.y, end: rect.y + rect.height }
    : { start: rect.x, end: rect.x + rect.width };
}
