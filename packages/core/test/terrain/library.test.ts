import { describe, it, expect } from "vitest";
import { isTerrainLibraryFile, validateBrush, isBrushCompatible, type TerrainLibraryFile } from "../../src/terrain/library.js";
import { isPatternCompatible, type SavedPattern } from "../../src/world/patterns.js";
import { TERRAIN_LIBRARY_PATH } from "../../src/config/paths.js";
import type { TerrainBrush } from "../../src/terrain/model.js";

// Plan 14B-3 (spec T10, T11, T18, Verification 6): the brush library file shape guard, per-brush validation, and the
// tileset tie. The guard decides whether a FILE is usable (a bad file is refused whole, left untouched);
// `validateBrush` decides whether one BRUSH is usable (a broken brush is listed disabled with its reasons, D25).

const SPLIT = { primary: 512, secondary: 512 };
const GBA_FILES = ["data/tilesets/primary/general", "data/tilesets/secondary/petalburg"];
const GBC_FILES = ["gfx/tilesets/johto.png"];

const gbaBrush = (over: Record<string, unknown> = {}): TerrainBrush =>
  ({
    id: "b1",
    name: "Sea",
    family: "gba",
    tilesetFiles: GBA_FILES,
    split: SPLIT,
    roles: {
      "255": { metatileId: 10, collision: 1, elevation: 1 },
      "124": { metatileId: 11, collision: 0, elevation: 3 },
      "7": { metatileId: 17, collision: 3, elevation: 15 },
    },
    extraMembers: [60],
    erase: { metatileId: 1, collision: 0, elevation: 0 },
    createdAt: 1_700_000_000_000,
    ...over,
  }) as TerrainBrush;

const gbcBrush = (over: Record<string, unknown> = {}): TerrainBrush =>
  ({
    id: "b2",
    name: "Pond",
    family: "gbc",
    tilesetFiles: GBC_FILES,
    roles: { "255": { metatileId: 53 }, "124": { metatileId: 49 } },
    extraMembers: [],
    erase: { metatileId: 1 },
    createdAt: 1_700_000_000_001,
    ...over,
  }) as TerrainBrush;

const lib = (...brushes: unknown[]) => ({ version: 1, brushes });

describe("TERRAIN_LIBRARY_PATH", () => {
  it("is pokemap/terrain-brushes.json, next to the pattern library, not under .pokemap/", () => {
    expect(TERRAIN_LIBRARY_PATH).toBe("pokemap/terrain-brushes.json");
  });
});

describe("isTerrainLibraryFile accepts", () => {
  it("an empty library, a GBA brush and a GBC brush", () => {
    expect(isTerrainLibraryFile(lib())).toBe(true);
    expect(isTerrainLibraryFile(lib(gbaBrush()))).toBe(true);
    expect(isTerrainLibraryFile(lib(gbcBrush()))).toBe(true);
    expect(isTerrainLibraryFile(lib(gbaBrush(), gbcBrush()))).toBe(true);
  });

  it("every canonical role key, the range limits and a non-empty extraMembers list", () => {
    const roles: Record<string, unknown> = {};
    for (const mask of [0, 1, 4, 5, 7, 16, 17, 20, 21, 23, 28, 29, 31, 64, 65, 68, 69, 71, 80, 81, 84, 85, 87, 92, 93, 95, 112, 113, 116, 117, 119, 124, 125, 127, 193, 197, 199, 209, 213, 215, 221, 223, 241, 245, 247, 253, 255])
      roles[String(mask)] = { metatileId: 1023, collision: 3, elevation: 15 };
    expect(isTerrainLibraryFile(lib(gbaBrush({ roles, extraMembers: [0, 1023] })))).toBe(true);
    expect(isTerrainLibraryFile(lib(gbcBrush({ roles: { "255": { metatileId: 255 }, "0": { metatileId: 0 } }, extraMembers: [0, 255] })))).toBe(true);
  });
});

describe("isTerrainLibraryFile rejects", () => {
  const bad: Array<[string, unknown]> = [
    ["null", null],
    ["an array", []],
    ["the wrong version", { version: 2, brushes: [] }],
    ["a missing version", { brushes: [] }],
    ["brushes that are not an array", { version: 1, brushes: {} }],
    ["a brush that is not an object", lib("x")],
    ["a missing id", lib({ ...gbaBrush(), id: undefined })],
    ["a non-string id", lib(gbaBrush({ id: 7 }))],
    ["an empty name", lib(gbaBrush({ name: "" }))],
    ["an untrimmed name", lib(gbaBrush({ name: " Sea " }))],
    ["a name over 64 characters", lib(gbaBrush({ name: "x".repeat(65) }))],
    ["a family that is neither gba nor gbc", lib(gbaBrush({ family: "gb" }))],
    ["tilesetFiles that are not strings", lib(gbaBrush({ tilesetFiles: [1, 2] }))],
    ["a non-finite createdAt", lib(gbaBrush({ createdAt: Infinity }))],
    ["a GBA brush without a split", lib(gbaBrush({ split: undefined }))],
    ["a GBA brush with a null split", lib(gbaBrush({ split: null }))],
    ["a GBC brush with a split", lib(gbcBrush({ split: SPLIT }))],
    ["roles that are an array", lib(gbaBrush({ roles: [] }))],
    ["roles without the centre 255", lib(gbaBrush({ roles: { "124": { metatileId: 11, collision: 0, elevation: 0 } } }))],
    ["a role key that is not canonical (3: a diagonal with no side)", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 0 }, "3": { metatileId: 11, collision: 0, elevation: 0 } } }))],
    ["a role key above 255", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 0 }, "256": { metatileId: 11, collision: 0, elevation: 0 } } }))],
    ["a role key written with a leading zero", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 0 }, "07": { metatileId: 11, collision: 0, elevation: 0 } } }))],
    ["a role key that is not a number", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 0 }, centre: { metatileId: 11, collision: 0, elevation: 0 } } }))],
    ["a GBA collision of 4", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 4, elevation: 0 } } }))],
    ["a GBA collision of -1", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: -1, elevation: 0 } } }))],
    ["a GBA elevation of 16", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 16 } } }))],
    ["a fractional collision", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0.5, elevation: 0 } } }))],
    ["a GBA metatileId of 1024", lib(gbaBrush({ roles: { "255": { metatileId: 1024, collision: 0, elevation: 0 } } }))],
    ["a GBA role cell missing elevation", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0 } } }))],
    ["a GBA role cell with an extra key", lib(gbaBrush({ roles: { "255": { metatileId: 10, collision: 0, elevation: 0, note: "x" } } }))],
    ["a GBC role cell with collision (a GBC role chooses a block only)", lib(gbcBrush({ roles: { "255": { metatileId: 53, collision: 0 } } }))],
    ["a GBC metatileId of 256", lib(gbcBrush({ roles: { "255": { metatileId: 256 } } }))],
    ["a negative metatileId", lib(gbcBrush({ roles: { "255": { metatileId: -1 } } }))],
    ["an erase cell with a bad collision", lib(gbaBrush({ erase: { metatileId: 1, collision: 9, elevation: 0 } }))],
    ["a GBC erase cell with elevation", lib(gbcBrush({ erase: { metatileId: 1, elevation: 0 } }))],
    ["a missing erase cell", lib(gbaBrush({ erase: undefined }))],
    ["extraMembers that is not an array", lib(gbaBrush({ extraMembers: 60 }))],
    ["an extraMembers entry that is not an integer", lib(gbaBrush({ extraMembers: [1.5] }))],
    ["an extraMembers entry out of range", lib(gbcBrush({ extraMembers: [256] }))],
    ["two brushes with the same id", lib(gbaBrush(), gbcBrush({ id: "b1" }))],
    ["two brushes with the same name", lib(gbaBrush(), gbcBrush({ name: "Sea" }))],
  ];
  it.each(bad)("%s", (_label, data) => {
    expect(isTerrainLibraryFile(data)).toBe(false);
  });

  it("never throws, even on a hostile value", () => {
    const hostile = { version: 1, get brushes(): unknown { throw new Error("boom"); } };
    expect(isTerrainLibraryFile(hostile)).toBe(false);
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 50_000; i++) { const next: Record<string, unknown> = {}; cursor.next = next; cursor = next; }
    expect(isTerrainLibraryFile(lib(gbaBrush({ split: deep })))).toBe(false);
  });

  it("names are compared case-sensitively (Sea and sea are two brushes)", () => {
    expect(isTerrainLibraryFile(lib(gbaBrush(), gbcBrush({ name: "sea" })))).toBe(true);
  });
});

describe("validateBrush (T18: a broken brush is listed disabled with its reasons)", () => {
  it("a good brush has no reasons", () => {
    expect(validateBrush(gbaBrush())).toEqual([]);
    expect(validateBrush(gbcBrush())).toEqual([]);
    expect(validateBrush(gbaBrush(), { blockCount: 1024 })).toEqual([]);
  });

  it("a brush without the centre role", () => {
    const brush = gbcBrush({ roles: { "124": { metatileId: 49 } } });
    expect(validateBrush(brush)).toEqual(["no centre role (255)"]);
  });

  it("an unknown or non-canonical role key", () => {
    const brush = gbcBrush({ roles: { "255": { metatileId: 53 }, "3": { metatileId: 49 }, x: { metatileId: 50 } } });
    expect(validateBrush(brush)).toEqual(["unknown role key 3", "unknown role key x"]);
  });

  it("an erase block that is also a role block, so erase would never erase", () => {
    const brush = gbcBrush({ erase: { metatileId: 49 } });
    expect(validateBrush(brush)).toEqual(["the erase block is also a terrain block, so erase would never erase"]);
  });

  it("an erase block that is also an extra member", () => {
    const brush = gbaBrush({ extraMembers: [1] });
    expect(validateBrush(brush)).toEqual(["the erase block is also a terrain block, so erase would never erase"]);
  });

  it("a block id past the tileset's saved count: roles, extra members and the erase cell, each id once, ascending", () => {
    const brush = gbaBrush({
      roles: { "255": { metatileId: 700, collision: 0, elevation: 0 }, "124": { metatileId: 700, collision: 0, elevation: 0 }, "7": { metatileId: 5, collision: 0, elevation: 0 } },
      extraMembers: [650],
      erase: { metatileId: 900, collision: 0, elevation: 0 },
    });
    expect(validateBrush(brush, { blockCount: 600 })).toEqual([
      "block 650 is past the tileset's 600 saved blocks",
      "block 700 is past the tileset's 600 saved blocks",
      "block 900 is past the tileset's 600 saved blocks",
    ]);
    // no blockCount: nothing to compare against
    expect(validateBrush(brush)).toEqual([]);
    // a block id equal to the count is past the end (ids are 0-based)
    expect(validateBrush(gbcBrush(), { blockCount: 53 })).toEqual(["block 53 is past the tileset's 53 saved blocks"]);
  });

  it("a block id in the gap between a short primary tileset and the split", () => {
    const brush = gbaBrush({ extraMembers: [300, 511, 512], erase: { metatileId: 299, collision: 0, elevation: 0 } });
    // ids 0-299 exist in the primary, 300-511 exist nowhere, 512 is the secondary's first block
    expect(validateBrush(brush, { blockCount: 600, primary: { count: 300, split: 512 } })).toEqual([
      "block 300 is past the primary tileset's 300 saved blocks",
      "block 511 is past the primary tileset's 300 saved blocks",
    ]);
  });

  it("several problems are all reported, in the order centre, keys, erase, blocks", () => {
    const brush = gbcBrush({ roles: { "124": { metatileId: 49 }, "9": { metatileId: 77 } }, erase: { metatileId: 49 } });
    expect(validateBrush(brush, { blockCount: 60 })).toEqual([
      "no centre role (255)",
      "unknown role key 9",
      "the erase block is also a terrain block, so erase would never erase",
      "block 77 is past the tileset's 60 saved blocks",
    ]);
  });
});

describe("isBrushCompatible (T10: the 14A tie, by canonical tileset file, not by symbol)", () => {
  it("the same files and split are compatible", () => {
    expect(isBrushCompatible(gbaBrush(), GBA_FILES, SPLIT)).toEqual({ compatible: true });
    expect(isBrushCompatible(gbcBrush(), GBC_FILES, undefined)).toEqual({ compatible: true });
  });

  it("path aliases resolve to the same file (backslashes, dot segments)", () => {
    expect(isBrushCompatible(gbaBrush(), ["data\\tilesets\\primary\\general", "data/tilesets/./secondary/petalburg"], SPLIT)).toEqual({ compatible: true });
  });

  it("a different tileset file is incompatible, with a reason that names the tileset", () => {
    const result = isBrushCompatible(gbaBrush(), ["data/tilesets/primary/general", "data/tilesets/secondary/rustboro"], SPLIT);
    expect(result.compatible).toBe(false);
    if (!result.compatible) expect(result.reason).toMatch(/secondary tileset/);
  });

  it("a different number of tileset files is incompatible", () => {
    const result = isBrushCompatible(gbaBrush(), ["data/tilesets/primary/general"], SPLIT);
    expect(result.compatible).toBe(false);
  });

  it("GBA: a different layout split, or no split at all, is incompatible; key order does not matter", () => {
    expect(isBrushCompatible(gbaBrush(), GBA_FILES, { primary: 640, secondary: 384 }).compatible).toBe(false);
    expect(isBrushCompatible(gbaBrush(), GBA_FILES, undefined).compatible).toBe(false);
    expect(isBrushCompatible(gbaBrush(), GBA_FILES, { secondary: 512, primary: 512 })).toEqual({ compatible: true });
  });

  it("GBC ignores the split", () => {
    expect(isBrushCompatible(gbcBrush(), GBC_FILES, SPLIT)).toEqual({ compatible: true });
  });

  it("gives the same answer as the 14A pattern rule for the same tie, worded for a brush (patterns keep their behaviour)", () => {
    const opens: Array<[string[], unknown]> = [
      [GBA_FILES, SPLIT],
      [GBA_FILES, undefined],
      [["data/tilesets/primary/general"], SPLIT],
      [["data/tilesets/primary/general", "data/tilesets/secondary/other"], SPLIT],
      [GBA_FILES, { primary: 1, secondary: 2 }],
    ];
    const brush = gbaBrush();
    for (const [files, split] of opens) {
      const asPattern = { id: "p", name: "p", width: 1, height: 1, family: "gba", tilesetFiles: GBA_FILES, split: SPLIT, cells: [[{ metatileId: 1, collision: 0, elevation: 0 }]], createdAt: 0 } as SavedPattern;
      const fromBrush = isBrushCompatible(brush, files, split);
      const fromPattern = isPatternCompatible(asPattern, files, split);
      expect(fromBrush.compatible).toBe(fromPattern.compatible);
      // Same sentence, but the noun is the brush's own.
      if (!fromBrush.compatible && !fromPattern.compatible) expect(fromBrush.reason).toBe(fromPattern.reason.replace(/pattern/g, "brush"));
    }
  });
});

describe("the file type", () => {
  it("TerrainLibraryFile is { version: 1, brushes }", () => {
    const file: TerrainLibraryFile = { version: 1, brushes: [gbaBrush()] };
    expect(isTerrainLibraryFile(file)).toBe(true);
  });
});
