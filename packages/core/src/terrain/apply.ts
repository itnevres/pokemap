// Plan 14B-2. Pure terrain strokes: paint or erase a brush over targets, then repair the
// neighbours whose shape the stroke changed (T5), reading out-of-map neighbours as terrain (T8).
import { CANONICAL_MASKS, E, N, NE, NW, S, SE, SW, W } from "./mask.js";
import { resolveRole } from "./resolve.js";
import type { RoleCell, TerrainBrush } from "./model.js";

export interface TerrainResult<B> { blocks: B[]; changed: Array<{ x: number; y: number }> }

// [dx, dy, mask bit] for N, NE, E, SE, S, SW, W, NW.
const OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, -1, N], [1, -1, NE], [1, 0, E], [1, 1, SE],
  [0, 1, S], [-1, 1, SW], [-1, 0, W], [-1, -1, NW],
];

/** Every own key equal (shallow) -- the "block differs" test behind `changed`. */
function sameBlock(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  const aa = a as Record<string, unknown>;
  const bb = b as Record<string, unknown>;
  return keys.length === Object.keys(b).length && keys.every((k) => aa[k] === bb[k]);
}

/**
 * Paint or erase `brush` over `targets` and repair the neighbours whose shape changed. Pure: returns a fresh array of
 * fresh blocks and the cells that differ (row-major); the input is never touched. Targets that are not whole numbers
 * inside the grid (and inside `blocks`) are skipped.
 */
export function applyTerrain<B extends { metatileId: number }>(
  blocks: B[], gridWidth: number, gridHeight: number,
  brush: TerrainBrush, mode: "paint" | "erase", targets: Array<{ x: number; y: number }>,
): TerrainResult<B> {
  const { family, erase } = brush;
  const w = gridWidth;
  const h = gridHeight;
  const out = blocks.map((b) => ({ ...b }));
  const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const idAt = (i: number) => blocks[i]?.metatileId;

  // T2 membership, by metatileId only; the erase id itself is never terrain.
  const roleIds = new Set<number>();
  const roleByMask = new Map<number, RoleCell>();
  for (const [key, cell] of Object.entries(brush.roles)) {
    roleByMask.set(Number(key), cell);
    if (cell.metatileId !== erase.metatileId) roleIds.add(cell.metatileId);
  }
  const extras = new Set(brush.extraMembers.filter((id) => id !== erase.metatileId && !roleIds.has(id)));
  // Role keys are canonical decimal text ("255"); anything else ("0x10", " 255") is ignored.
  const mapped = [...roleByMask.keys()].filter((m) => CANONICAL_MASKS.includes(m) && String(m) in brush.roles);
  const isTerrain = (i: number) => {
    const id = idAt(i);
    return id !== undefined && (roleIds.has(id) || extras.has(id));
  };
  const isTerrainAfter = (i: number) => (mode === "paint" ? seedSet.has(i) || isTerrain(i) : !seedSet.has(i) && isTerrain(i));

  // Mask of one cell: a bit per neighbour that is terrain after the stroke (or outside the map, T8); `resolveRole` canonicalises.
  const roleCellFor = (x: number, y: number): RoleCell => {
    let raw = 0;
    for (const [dx, dy, bit] of OFFSETS) {
      if (!inBounds(x + dx, y + dy) || isTerrainAfter((y + dy) * w + x + dx)) raw |= bit;
    }
    return roleByMask.get(resolveRole(raw, mapped))!;
  };

  // Valid targets: whole numbers in bounds and inside `blocks`, de-duplicated.
  const seen = new Set<number>();
  const valid: number[] = [];
  for (const t of targets) {
    if (!Number.isInteger(t.x) || !Number.isInteger(t.y) || !inBounds(t.x, t.y)) continue;
    const i = t.y * w + t.x;
    if (i < blocks.length && !seen.has(i)) {
      seen.add(i);
      valid.push(i);
    }
  }

  // Seeds: paint writes every target; erase (T4) only the targets that are terrain. No seed, nothing to repair.
  const seeds = mode === "paint" ? valid : valid.filter(isTerrain);
  const seedSet = new Set(seeds);
  if (seeds.length === 0) return { blocks: out, changed: [] };

  // Affected: the seeds plus their in-bounds 8-neighbourhoods -- this is what keeps repair local.
  const affected = new Set<number>(seeds);
  for (const i of seeds) {
    const x = i % w;
    const y = Math.floor(i / w);
    for (const [dx, dy] of OFFSETS) {
      if (inBounds(x + dx, y + dy)) affected.add((y + dy) * w + x + dx);
    }
  }

  // A role/erase cell over a block: GBC takes metatileId only, even if the (hand-edited) cell
  // carries collision/elevation; GBA also takes those two, but only when present as numbers.
  const write = (i: number, cell: RoleCell): void => {
    const next = { ...out[i]!, metatileId: cell.metatileId } as B;
    if (family === "gba") {
      const target = next as B & { collision?: number; elevation?: number };
      if ("collision" in cell && typeof cell.collision === "number") target.collision = cell.collision;
      if ("elevation" in cell && typeof cell.elevation === "number") target.elevation = cell.elevation;
    }
    out[i] = next;
  };

  for (const i of affected) {
    const x = i % w;
    const y = Math.floor(i / w);
    const id = idAt(i);
    if (seedSet.has(i)) write(i, mode === "paint" ? roleCellFor(x, y) : erase);
    else if (id !== undefined && roleIds.has(id)) write(i, roleCellFor(x, y)); // T5: repairs rewrite role blocks only
  }

  // Only affected cells can differ, so scan just those, in row-major order.
  const changed = [...affected]
    .sort((a, b) => a - b)
    .filter((i) => !sameBlock(blocks[i], out[i]))
    .map((i) => ({ x: i % w, y: Math.floor(i / w) }));
  return { blocks: out, changed };
}
