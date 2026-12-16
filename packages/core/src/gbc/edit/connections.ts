import {
  edgeSpan,
  offsetBetween,
  placeFromConnection,
  reciprocal,
  type PlanarDirection,
  type Rect,
  type Refusal,
  type Size,
  type Warning,
} from "../../edit/connections.js";
import type { GbcProject } from "../project.js";
import { buildGbcWorld } from "../world/connections.js";

/** The four directions the GBC `connection` macro accepts (no vertical links in this format). */
export type GbcDirection = "north" | "south" | "west" | "east";

/** Canonical order -- the order `attributes.asm` blocks and this module's outputs list directions in. */
export const GBC_DIRECTIONS: readonly GbcDirection[] = ["north", "south", "west", "east"];

/**
 * A north/south offset shifts the target along x and a west/east one along y
 * (the engine rule `buildGbcWorld` encodes) -- which is exactly the GBA
 * up/down/left/right placement rule renamed, so the GBA maths is reused
 * verbatim behind these four renames rather than reimplemented and drifted.
 */
const PLANAR_OF: Record<GbcDirection, PlanarDirection> = { north: "up", south: "down", west: "left", east: "right" };
const GBC_OF_PLANAR: Record<PlanarDirection, GbcDirection> = { up: "north", down: "south", left: "west", right: "east" };

function isGbcDirection(d: string): d is GbcDirection {
  return (GBC_DIRECTIONS as readonly string[]).includes(d);
}

/** north->up south->down west->left east->right; anything else refuses, naming the bad value. */
export function toPlanar(d: GbcDirection): PlanarDirection {
  if (!isGbcDirection(d)) throw new RangeError(`"${d}" is not a GBC direction; use north, south, west or east`);
  return PLANAR_OF[d];
}

export function gbcPlaceFromConnection(here: Rect, size: Size, direction: GbcDirection, offset: number): { x: number; y: number } {
  return placeFromConnection(here, size, toPlanar(direction), offset);
}

/** Inverse of `gbcPlaceFromConnection`; null when the target is not flush on that side (or fractional). */
export function gbcOffsetBetween(here: Rect, size: Size, direction: GbcDirection, toX: number, toY: number): number | null {
  return offsetBetween(here, size, toPlanar(direction), toX, toY);
}

/** Opposite direction, offset negated; a zero offset stays +0 -- a stored offset is never -0. */
export function gbcReciprocal(direction: GbcDirection, offset: number): { direction: GbcDirection; offset: number } {
  const back = reciprocal(toPlanar(direction), offset);
  return { direction: GBC_OF_PLANAR[back.direction], offset: back.offset };
}

/** Half-open range a rectangle occupies along the edge it shares in `direction`. */
export function gbcEdgeSpan(rect: Rect, direction: GbcDirection): { start: number; end: number } {
  return edgeSpan(rect, toPlanar(direction));
}

/**
 * GBC refusals. `EDGE_OVERLAP` (a partially claimed edge) cannot happen: a
 * GBC edge is claimed whole -- `attributes.asm` allows at most one
 * `connection` line per direction, which is what `EDGE_TAKEN` reports.
 */
export type GbcRefusal = Refusal | "EDGE_TAKEN";

/** Positive area only: maps that merely touch at an edge are flush, not overlapping. */
const areasOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * GBC twin of the GBA `checkNewConnection` (`../../edit/connections.ts`),
 * differing only where the formats do: the neighbour is a whole `GbcMap`
 * (no separate layout lookup), an existing connection refuses the whole edge
 * (`EDGE_TAKEN`), and one-way detection resolves targets by `targetConst`.
 * Same whole-blocks guard as there: a fractional/NaN offset or an empty size
 * would sail through the span maths and bless a connection the game cannot
 * represent.
 */
export function checkNewGbcConnection(
  proj: GbcProject,
  neighbour: string,
  direction: GbcDirection,
  offset: number,
  size: Size,
): { refusals: GbcRefusal[]; warnings: Warning[] } {
  toPlanar(direction);
  if (!Number.isInteger(offset)) throw new RangeError(`connection offset must be an integer, got ${offset}`);
  if (!Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 1 || size.height < 1) {
    throw new RangeError(`new map size must be whole blocks of at least 1x1, got ${size.width}x${size.height}`);
  }

  const nMap = proj.map(neighbour);
  const nRect: Rect = { x: 0, y: 0, width: nMap.width, height: nMap.height };
  const placed = gbcPlaceFromConnection(nRect, size, direction, offset);
  const newRect: Rect = { x: placed.x, y: placed.y, width: size.width, height: size.height };

  // The two refusal checks are independent: a taken edge can still have room
  // for the new map's blocks, and vice versa.
  const refusals: GbcRefusal[] = [];
  const newSpan = gbcEdgeSpan(newRect, direction);
  const nSpan = gbcEdgeSpan(nRect, direction);
  if (!(newSpan.start < nSpan.end && nSpan.start < newSpan.end)) refusals.push("NO_EDGE_OVERLAP");
  if (nMap.connections.some((c) => c.direction === direction)) refusals.push("EDGE_TAKEN");

  const warnings: Warning[] = [];

  // Only maps in the neighbour's own component mean anything here: the
  // shelf-pack scatters the others arbitrarily, so an overlap with them is an
  // artefact. `layOutComponents` translates components rigidly, so comparing
  // the new rect (offset by the neighbour's placed position) against each
  // placement sees the same overlaps the BFS frames had.
  const world = buildGbcWorld(proj);
  const at = world.placements.get(neighbour)!;
  const worldNew: Rect = { x: at.x + newRect.x, y: at.y + newRect.y, width: size.width, height: size.height };
  for (const p of world.placements.values()) {
    if (p.component !== at.component || p.map === neighbour) continue;
    if (areasOverlap(worldNew, p)) {
      warnings.push("PLACEMENT_OVERLAP");
      break;
    }
  }

  // A new link on a map that already has a one-way outgoing link inherits the
  // same problem, so the warning follows the map rather than the new edge.
  const nameByConst = new Map(proj.maps.map((m) => [m.constName, m.name]));
  for (const c of nMap.connections) {
    const targetName = nameByConst.get(c.targetConst);
    // `buildGbcWorld` above already throws for a dangling const anywhere in the project, so this only narrows the type.
    if (!targetName) continue;
    const back = gbcReciprocal(c.direction, c.offset);
    const reciprocated = proj
      .map(targetName)
      .connections.some((b) => b.direction === back.direction && b.targetConst === nMap.constName && b.offset === back.offset);
    if (!reciprocated) {
      warnings.push("ONE_WAY");
      break;
    }
  }

  return { refusals, warnings };
}
