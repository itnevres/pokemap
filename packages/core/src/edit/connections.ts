import type { Project } from "../project.js";
import type { Connection, ConnectionDirection } from "../load/maps.js";
import { buildWorld } from "../world/connections.js";
import {
  assertPlanar, edgeSpan, isPlanar, offsetBetween, placeFromConnection,
  type PlanarDirection, type Rect, type Size,
} from "./connectionMaths.js";

export {
  NonPlanarDirectionError, edgeSpan, offsetBetween, placeFromConnection,
  type PlanarDirection, type Rect, type Size,
} from "./connectionMaths.js";

export type Refusal = "EDGE_OVERLAP" | "NO_EDGE_OVERLAP";
export type Warning = "PLACEMENT_OVERLAP" | "ONE_WAY";

const OPPOSITE: Record<PlanarDirection, PlanarDirection> = {
  left: "right",
  right: "left",
  up: "down",
  down: "up",
};

/** Reads the offset back from a world placement, where maps are named rather than positioned. */
export function offsetFromPlacement(
  proj: Project,
  from: string,
  to: string,
  direction: ConnectionDirection,
  toX: number,
  toY: number,
): number | null {
  assertPlanar(direction);
  const fromLayout = proj.layoutForMap(from);
  const toLayout = proj.layoutForMap(to);
  return offsetBetween(
    { x: 0, y: 0, width: fromLayout.width, height: fromLayout.height },
    { width: toLayout.width, height: toLayout.height },
    direction,
    toX,
    toY,
  );
}

export function reciprocal(direction: ConnectionDirection, offset: number): { direction: PlanarDirection; offset: number } {
  assertPlanar(direction);
  // Not `-offset`: that yields -0 for a zero offset, which is not the same
  // value as the 0 the connection data stores.
  return { direction: OPPOSITE[direction], offset: offset === 0 ? 0 : -offset };
}

const spansOverlap = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

/** Positive area only: maps that merely touch at an edge are flush, not overlapping. */
const areasOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * What a save panel needs to know about a proposed connection before writing it.
 *
 * Refusals are structural: the neighbour has no blocks on that edge for the new
 * map to share, or the blocks are already spoken for by another connection.
 * Warnings are advisory: the map would sit on top of something in the world
 * view, or the link would only be traversable in one direction.
 */
export function checkNewConnection(
  proj: Project,
  neighbour: string,
  direction: ConnectionDirection,
  offset: number,
  size: Size,
): { refusals: Refusal[]; warnings: Warning[] } {
  assertPlanar(direction);
  // Whole blocks only: a fractional or NaN offset, or an empty or NaN size, would sail through
  // the span maths and produce a clean result for a connection the game cannot represent.
  if (!Number.isInteger(offset)) throw new RangeError(`connection offset must be an integer, got ${offset}`);
  if (!Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 1 || size.height < 1) {
    throw new RangeError(`new map size must be whole blocks of at least 1x1, got ${size.width}x${size.height}`);
  }

  const neighbourLayout = proj.layoutForMap(neighbour);
  const nRect: Rect = { x: 0, y: 0, width: neighbourLayout.width, height: neighbourLayout.height };
  const placed = placeFromConnection(nRect, size, direction, offset);
  const newRect: Rect = { x: placed.x, y: placed.y, width: size.width, height: size.height };

  // Connections name their target by map id. Built once, as in `buildWorld`:
  // resolving per connection would rescan every map of a large tree.
  const idToName = new Map(proj.mapNames().map((n) => [proj.map(n).id, n]));
  const connections = proj.map(neighbour).connections;
  const neighbourId = proj.map(neighbour).id;

  const refusals: Refusal[] = [];
  const newSpan = edgeSpan(newRect, direction);
  if (!spansOverlap(newSpan, edgeSpan(nRect, direction))) refusals.push("NO_EDGE_OVERLAP");

  // An existing connection on the same edge claims the blocks its target spends there.
  for (const c of connections) {
    if (c.direction !== direction) continue;
    const target = idToName.get(c.map);
    if (!target) continue; // a dangling id is not a placement, so it cannot block one
    const targetSize = proj.layoutForMap(target);
    const targetRect = placeFromConnection(
      nRect,
      { width: targetSize.width, height: targetSize.height },
      direction,
      c.offset,
    );
    if (spansOverlap(newSpan, edgeSpan({ ...targetRect, width: targetSize.width, height: targetSize.height }, direction))) {
      refusals.push("EDGE_OVERLAP");
      break;
    }
  }

  const warnings: Warning[] = [];

  // Only maps in the neighbour's own component mean anything here: shelf-packing
  // scatters the others arbitrarily, so an overlap with them is an artefact.
  const world = buildWorld(proj);
  const at = world.placements.get(neighbour)!;
  const worldNew: Rect = { x: at.x + newRect.x, y: at.y + newRect.y, width: size.width, height: size.height };
  for (const p of world.placements.values()) {
    if (p.component !== at.component || p.map === neighbour || !areasOverlap(worldNew, p)) continue;
    warnings.push("PLACEMENT_OVERLAP");
    break;
  }

  // A new link on a map that already has a one-way outgoing link inherits the
  // same problem, so the warning follows the map rather than the new edge.
  for (const c of connections) {
    const target = idToName.get(c.map);
    if (!target || !isPlanar(c.direction)) continue;
    if (!hasReciprocal(proj, c, neighbourId, target)) {
      warnings.push("ONE_WAY");
      break;
    }
  }

  return { refusals, warnings };
}

/** Whether `to` links back to `fromId` with exactly the reverse of `c`. */
function hasReciprocal(proj: Project, c: Connection, neighbourId: string, target: string): boolean {
  const back = reciprocal(c.direction, c.offset);
  return proj.map(target).connections.some(
    (b) => b.map === neighbourId && b.direction === back.direction && b.offset === back.offset,
  );
}
