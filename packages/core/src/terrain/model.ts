// Types only; the browser bundles everything terrain/*, so no runtime code here.

/** One block choice for a GBA (pokeemerald-family) brush role. */
export interface GbaRoleCell {
  metatileId: number;
  collision: number;
  elevation: number;
}

/** One block choice for a GBC (pokecrystal) brush role. */
export interface GbcRoleCell {
  metatileId: number;
}

export type RoleCell = GbaRoleCell | GbcRoleCell;

/** A named terrain painting tool: one block per canonical mask shape. */
export interface TerrainBrush {
  id: string;
  name: string;
  family: "gba" | "gbc";
  /** Canonical relative paths. */
  tilesetFiles: string[];
  /** GBA only. */
  split?: unknown;
  /** Key = canonical mask as decimal text; "255" is required. */
  roles: Record<string, RoleCell>;
  /** Blocks that count as terrain but are never written. */
  extraMembers: number[];
  erase: RoleCell;
  createdAt: number;
}
