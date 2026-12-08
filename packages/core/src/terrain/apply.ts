// Plan 14B-2. Pure terrain strokes: paint or erase a brush over targets, then repair the
// neighbours whose shape the stroke changed (T5), reading out-of-map neighbours as terrain (T8).
import { CANONICAL_MASKS, canonicalMask, E, N, NE, NW, S, SE, SW, W } from "./mask.js";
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
  const mapped = [...roleByMask.keys()].filter((m) => CANONICAL_MASKS.includes(m));
  const isTerrain = (i: number) => {
    const id = idAt(i);
    return id !== undefined && (roleIds.has(id) || extras.has(id));
  };

  // Mask of one cell against `terrain`: a bit per terrain (or out-of-map, T8) neighbour, then canonicalMask.
  const roleCellFor = (x: number, y: number, terrain: Set<number>): RoleCell => {
    let raw = 0;
    for (const [dx, dy, bit] of OFFSETS) {
      if (!inBounds(x + dx, y + dy) || terrain.has((y + dy) * w + x + dx)) raw |= bit;
    }
    return roleByMask.get(resolveRole(canonicalMask(raw), mapped))!;
  };

  // Valid targets: in bounds, de-duplicated.
  const seen = new Set<number>();
  const valid: number[] = [];
  for (const t of targets) {
    if (!inBounds(t.x, t.y)) continue;
    const i = t.y * w + t.x;
    if (!seen.has(i)) {
      seen.add(i);
      valid.push(i);
    }
  }

  // The post-stroke terrain set, fixed up front: pre-stroke member terrain plus P (paint) or minus E (erase).
  const terrain = new Set<number>();
  for (let i = 0; i < w * h; i++) if (isTerrain(i)) terrain.add(i);
  let seeds: number[];
  if (mode === "paint") {
    for (const i of valid) terrain.add(i);
    seeds = valid;
  } else {
    seeds = valid.filter((i) => terrain.has(i)); // T4: only terrain targets erase
    if (seeds.length === 0) return { blocks: out, changed: [] };
    for (const i of seeds) terrain.delete(i);
  }

  // Affected: the seeds plus their in-bounds 8-neighbourhoods -- this is what keeps repair local.
  const seedSet = new Set(seeds);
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
    if (seedSet.has(i)) write(i, mode === "paint" ? roleCellFor(x, y, terrain) : erase);
    else if (roleIds.has(idAt(i)!)) write(i, roleCellFor(x, y, terrain)); // T5: repairs rewrite role blocks only
  }

  const changed: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!sameBlock(blocks[i], out[i])) changed.push({ x, y });
    }
  }
  return { blocks: out, changed };
}
