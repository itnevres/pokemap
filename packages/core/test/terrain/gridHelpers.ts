import type { TerrainBrush, RoleCell } from "../../src/terrain/model.js";

// Shared by apply.test.ts and applyProperties.test.ts (Plan 14B-2). Block ids are small integers so that grids can be
// drawn by hand as text. Not a test file itself.

export const LAND = 1;
/** A block of some other brush: never terrain for this brush, never written. */
export const OTHER = 99;
/** An "also counts as terrain" block (extraMembers): terrain for its neighbours, never rewritten by a repair. */
export const EXTRA = 60;

/** Core water brush: canonical mask -> block id. Land (1) is the erase cell. */
export const CORE_IDS: Record<number, number> = {
  255: 10, // centre
  124: 11, // edge-N
  241: 12, // edge-E
  199: 13, // edge-S
  31: 14, // edge-W
  112: 15, // outer-NE
  193: 16, // outer-SE
  7: 17, // outer-SW
  28: 18, // outer-NW
  253: 19, // inner-NE
  247: 20, // inner-SE
  223: 21, // inner-SW
  127: 22, // inner-NW
};

/** One-wide path brush: end caps, straights, corners, T junctions, cross, isolated. */
export const PATH_IDS: Record<number, number> = {
  0: 30,
  1: 31,
  4: 32,
  16: 33,
  64: 34,
  17: 35,
  68: 36,
  5: 37,
  20: 38,
  80: 39,
  65: 40,
  21: 41,
  84: 42,
  81: 43,
  69: 44,
  85: 45,
  255: 46,
};

/** GBA role cell for a block id; collision and elevation are arbitrary but fixed and different per block. */
export const gbaCell = (id: number): RoleCell => ({ metatileId: id, collision: id % 4, elevation: (id * 3) % 16 });

export interface GbaBlock { metatileId: number; collision: number; elevation: number }
export interface GbcBlock { metatileId: number }

function makeBrush(family: "gba" | "gbc", ids: Record<number, number>, extra: number[], erase: RoleCell, cell: (id: number) => RoleCell): TerrainBrush {
  const roles: Record<string, RoleCell> = {};
  for (const [mask, id] of Object.entries(ids)) roles[mask] = cell(id);
  return { id: "t", name: "t", family, tilesetFiles: ["data/tilesets/primary/general"], roles, extraMembers: extra, erase, createdAt: 0 };
}

export function coreBrush(family: "gba" | "gbc" = "gbc", extra: number[] = []): TerrainBrush {
  return family === "gba"
    ? makeBrush("gba", CORE_IDS, extra, { metatileId: LAND, collision: 2, elevation: 7 }, gbaCell)
    : makeBrush("gbc", CORE_IDS, extra, { metatileId: LAND }, (id) => ({ metatileId: id }));
}

export function pathBrush(): TerrainBrush {
  return makeBrush("gbc", PATH_IDS, [], { metatileId: LAND }, (id) => ({ metatileId: id }));
}

/** "1 2 3\n4 5 6" -> { w: 3, h: 2, ids: [1,2,3,4,5,6] } */
export function parseGrid(text: string): { w: number; h: number; ids: number[] } {
  const rows = text
    .trim()
    .split("\n")
    .map((row) => row.trim().split(/\s+/).map(Number));
  const w = rows[0]!.length;
  for (const row of rows) if (row.length !== w) throw new Error("ragged grid");
  return { w, h: rows.length, ids: rows.flat() };
}

export const gbcBlocks = (ids: number[]): GbcBlock[] => ids.map((metatileId) => ({ metatileId }));

/** GBA blocks: role blocks carry their `gbaCell` collision and elevation, every other block 0 and 0. */
export function gbaBlocks(ids: number[]): GbaBlock[] {
  const roleIds = new Set(Object.values(CORE_IDS));
  return ids.map((id) => (roleIds.has(id) ? (gbaCell(id) as GbaBlock) : { metatileId: id, collision: 0, elevation: 0 }));
}

export const idsOf = (blocks: Array<{ metatileId: number }>): number[] => blocks.map((b) => b.metatileId);

/** Drawn the same way a test writes its expectation, so a failure diff reads as a picture. */
export function picture(blocks: Array<{ metatileId: number }>, w: number): string {
  const rows: string[] = [];
  for (let i = 0; i < blocks.length; i += w) rows.push(blocks.slice(i, i + w).map((b) => String(b.metatileId).padStart(2, " ")).join(" "));
  return "\n" + rows.join("\n") + "\n";
}

export const pic = (text: string): string => {
  const { w, ids } = parseGrid(text);
  return picture(gbcBlocks(ids), w);
};

export const cell = (x: number, y: number) => ({ x, y });

/** Row-major rectangle of target cells, inclusive. */
export function rect(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
}
