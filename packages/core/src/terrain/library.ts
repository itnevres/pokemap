import { CANONICAL_MASKS } from "./mask.js";
import type { TerrainBrush } from "./model.js";
import { isTilesetTieCompatible, type PatternCompatibility, isObject, isIntegerIn, isJsonValue, hasExactlyKeys } from "../world/patterns.js";

export interface TerrainLibraryFile {
  version: 1;
  brushes: TerrainBrush[];
}

/** The metatile id range a block id must fall in, per family. */
function metatileIdMax(family: "gba" | "gbc"): number {
  return family === "gba" ? 1023 : 255;
}

function isRoleCell(cell: unknown, family: "gba" | "gbc"): boolean {
  if (!isObject(cell)) return false;
  if (family === "gba") {
    if (!hasExactlyKeys(cell, ["metatileId", "collision", "elevation"])) return false;
    return isIntegerIn(cell.metatileId, 0, 1023)
      && isIntegerIn(cell.collision, 0, 3)
      && isIntegerIn(cell.elevation, 0, 15);
  }
  if (!hasExactlyKeys(cell, ["metatileId"])) return false;
  return isIntegerIn(cell.metatileId, 0, 255);
}

const CANONICAL_SET = new Set(CANONICAL_MASKS);

function isCanonicalRoleKey(key: string): boolean {
  const m = Number(key);
  return Number.isInteger(m)
    && CANONICAL_SET.has(m)
    && String(m) === key;
}

function isTerrainBrush(brush: unknown): brush is TerrainBrush {
  if (!isObject(brush)) return false;
  if (typeof brush.id !== "string" || brush.id.length === 0) return false;
  if (typeof brush.name !== "string"
    || brush.name !== brush.name.trim()
    || brush.name.length < 1 || brush.name.length > 64) return false;
  if (brush.family !== "gba" && brush.family !== "gbc") return false;
  if (!Array.isArray(brush.tilesetFiles)
    || !brush.tilesetFiles.every((file: unknown) => typeof file === "string")) return false;
  if (typeof brush.createdAt !== "number" || !Number.isFinite(brush.createdAt)) return false;
  if (brush.family === "gba") {
    if (brush.split === undefined || brush.split === null || !isJsonValue(brush.split)) return false;
  } else if (brush.split !== undefined) {
    return false;
  }

  const roles = brush.roles;
  if (!isObject(roles)) return false;
  const roleKeys = Object.keys(roles);
  if (!roleKeys.includes("255")) return false;
  for (const key of roleKeys) {
    if (!isCanonicalRoleKey(key)) return false;
    if (!isRoleCell(roles[key], brush.family)) return false;
  }

  if (!Array.isArray(brush.extraMembers)) return false;
  const memberMax = metatileIdMax(brush.family);
  for (const member of brush.extraMembers) {
    if (!isIntegerIn(member, 0, memberMax)) return false;
  }

  return isRoleCell(brush.erase, brush.family);
}

export function isTerrainLibraryFile(data: unknown): data is TerrainLibraryFile {
  try {
    if (!isObject(data)) return false;
    if (data.version !== 1) return false;
    if (!Array.isArray(data.brushes)) return false;
    const brushes = data.brushes as TerrainBrush[];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    for (const brush of brushes) {
      if (!isTerrainBrush(brush)) return false;
      if (seenIds.has(brush.id)) return false;
      seenIds.add(brush.id);
      if (seenNames.has(brush.name)) return false;
      seenNames.add(brush.name);
    }
    return true;
  } catch {
    return false;
  }
}

/** The blocks the open map's tilesets hold; a brush that names any other block is broken (T18). */
export interface BrushBlockCounts {
  /** One past the last block id: the GBC tileset's count, or the GBA split plus the secondary's count. */
  blockCount?: number;
  /** GBA: a primary tileset may hold fewer blocks than the split, so the ids from `count` up to `split` do not exist. */
  primary?: { count: number; split: number };
}

export function validateBrush(brush: TerrainBrush, ctx: BrushBlockCounts = {}): string[] {
  const reasons: string[] = [];

  if (!Object.hasOwn(brush.roles, "255")) {
    reasons.push("no centre role (255)");
  }

  for (const key of Object.keys(brush.roles)) {
    if (!isCanonicalRoleKey(key)) {
      reasons.push(`unknown role key ${key}`);
    }
  }

  const terrainIds = new Set<number>();
  for (const cell of Object.values(brush.roles)) terrainIds.add(cell.metatileId);
  for (const member of brush.extraMembers) terrainIds.add(member);
  if (terrainIds.has(brush.erase.metatileId)) {
    reasons.push("the erase block is also a terrain block, so erase would never erase");
  }

  const { blockCount, primary } = ctx;
  for (const id of [...new Set([...terrainIds, brush.erase.metatileId])].sort((a, b) => a - b)) {
    if (primary && id >= primary.count && id < primary.split) {
      reasons.push(`block ${id} is past the primary tileset's ${primary.count} saved blocks`);
    } else if (blockCount !== undefined && id >= blockCount) {
      reasons.push(`block ${id} is past the tileset's ${blockCount} saved blocks`);
    }
  }

  return reasons;
}

export function isBrushCompatible(brush: TerrainBrush, openTilesetFiles: string[], openSplit: unknown): PatternCompatibility {
  return isTilesetTieCompatible(brush, openTilesetFiles, openSplit, "brush");
}
