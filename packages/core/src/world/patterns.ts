import { canonicalTilesetPath } from "../blockEdit/canonicalTilesetPath.js";

export interface PatternCellGba {
  metatileId: number;
  collision: number;
  elevation: number;
}

export interface PatternCellGbc {
  metatileId: number;
}

export type PatternCell = PatternCellGba | PatternCellGbc;

export interface SavedPattern {
  id: string;
  name: string;
  width: number;
  height: number;
  family: "gba" | "gbc";
  /** [primary, secondary] on GBA; GBC lists its tileset file(s) in order. */
  tilesetFiles: string[];
  /** GBA only (value of project.splitFor); absent on GBC. */
  split?: unknown;
  /** cells[y][x] */
  cells: PatternCell[][];
  /** unix ms */
  createdAt: number;
}

export interface PatternLibraryFile {
  version: 1;
  patterns: SavedPattern[];
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** A plain JSON value: null, boolean, finite number, string, array, or object of such. */
export function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "boolean":
    case "string":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      if (Array.isArray(value)) return value.every(isJsonValue);
      return Object.values(value as Record<string, unknown>).every(isJsonValue);
    default:
      return false;
  }
}

export function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function isGbaCell(cell: unknown): boolean {
  if (!isObject(cell)) return false;
  if (!hasExactlyKeys(cell, ["metatileId", "collision", "elevation"])) return false;
  return isIntegerIn(cell.metatileId, 0, 1023)
    && isIntegerIn(cell.collision, 0, 3)
    && isIntegerIn(cell.elevation, 0, 15);
}

function isGbcCell(cell: unknown): boolean {
  if (!isObject(cell)) return false;
  if (!hasExactlyKeys(cell, ["metatileId"])) return false;
  return isIntegerIn(cell.metatileId, 0, 255);
}

function isCells(value: unknown, width: number, height: number, family: "gba" | "gbc"): boolean {
  if (!Array.isArray(value) || value.length !== height) return false;
  const cellOk = family === "gba" ? isGbaCell : isGbcCell;
  return value.every(
    (row) => Array.isArray(row) && row.length === width && row.every(cellOk),
  );
}

function isSavedPattern(value: unknown): value is SavedPattern {
  if (!isObject(value)) return false;
  if (typeof value.id !== "string" || typeof value.name !== "string") return false;
  // The create/rename rule (patternRoutes `checkedName`): a trimmed name of 1..64 characters.
  if (value.name !== value.name.trim() || value.name.length < 1 || value.name.length > 64) return false;
  if (value.family !== "gba" && value.family !== "gbc") return false;
  if (!Array.isArray(value.tilesetFiles)
    || !value.tilesetFiles.every((file: unknown) => typeof file === "string")) return false;
  if (typeof value.createdAt !== "number" || !Number.isFinite(value.createdAt)) return false;
  if (!isIntegerIn(value.width, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (!isIntegerIn(value.height, 1, Number.MAX_SAFE_INTEGER)) return false;
  if (!isCells(value.cells, value.width, value.height, value.family)) return false;

  if (value.family === "gba") {
    if (value.split === undefined || value.split === null || !isJsonValue(value.split)) return false;
  } else if (value.split !== undefined) {
    return false;
  }
  return true;
}

/**
 * Hand-written shape guard for the pattern library (same spirit as
 * sidecar.ts): enough to refuse the shapes a hand-edited or corrupted file
 * can actually contain, never throws, and never a full schema validator.
 */
export function isPatternLibraryFile(data: unknown): data is PatternLibraryFile {
  try {
    if (!isObject(data)) return false;
    if (data.version !== 1) return false;
    if (!Array.isArray(data.patterns)) return false;
    if (!data.patterns.every(isSavedPattern)) return false;
    // Routes address a pattern by id, so a duplicate id makes DELETE/PATCH ambiguous (they hit the first entry); create
    // and rename refuse a duplicate name (case-sensitive). The routes never write either, so a file with one was
    // hand-edited and is as corrupt as a bad shape.
    const patterns = data.patterns as SavedPattern[];
    return new Set(patterns.map((p) => p.id)).size === patterns.length
      && new Set(patterns.map((p) => p.name)).size === patterns.length;
  } catch {
    // A pathologically deep `split` (stack overflow) or a throwing getter: the file is not a valid library.
    return false;
  }
}

function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => jsonEqual(item, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]));
  }
  return false;
}

export type PatternCompatibility =
  | { compatible: true }
  | { compatible: false; reason: string };

/**
 * Whether a saved pattern can be stamped onto the currently open map.
 * Pure: canonicalises copies of the paths and never mutates its inputs.
 */
export function isTilesetTieCompatible(
  tie: { family: "gba" | "gbc"; tilesetFiles: string[]; split?: unknown },
  openTilesetFiles: string[],
  openSplit: unknown,
  noun: string = "pattern",
): PatternCompatibility {
  const wanted = tie.tilesetFiles.map(canonicalTilesetPath);
  const open = openTilesetFiles.map(canonicalTilesetPath);

  if (wanted.length !== open.length) {
    return {
      compatible: false,
      reason: `This ${noun} needs ${wanted.length} tileset file${wanted.length === 1 ? "" : "s"} but the open map has ${open.length}.`,
    };
  }

  for (let i = 0; i < wanted.length; i++) {
    if (wanted[i] === open[i]) continue;
    const label = i === 0 ? "primary tileset" : i === 1 ? "secondary tileset" : `tileset file ${i}`;
    return {
      compatible: false,
      reason: `The ${label} differs: this ${noun} was captured with "${wanted[i]}" but the open map uses "${open[i]}".`,
    };
  }

  if (tie.family === "gba") {
    if (openSplit === undefined || openSplit === null || !jsonEqual(openSplit, tie.split)) {
      return {
        compatible: false,
        reason: `The layout split differs from the one this ${noun} was captured under.`,
      };
    }
  }

  return { compatible: true };
}

export function isPatternCompatible(
  pattern: SavedPattern,
  openTilesetFiles: string[],
  openSplit: unknown,
): PatternCompatibility {
  return isTilesetTieCompatible(pattern, openTilesetFiles, openSplit, "pattern");
}
