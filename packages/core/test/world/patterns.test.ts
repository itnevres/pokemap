import { describe, it, expect } from "vitest";
import {
  isPatternLibraryFile,
  isPatternCompatible,
  type SavedPattern,
  type PatternLibraryFile,
} from "../../src/world/patterns.js";
import { PATTERN_LIBRARY_PATH } from "../../src/config/paths.js";

const SPLIT = { version: "emerald", tiles: 512, metatiles: 512, pals: 6 };

const gba = (over: Record<string, unknown> = {}): SavedPattern =>
  ({
    id: "p1",
    name: "House",
    width: 2,
    height: 2,
    family: "gba",
    tilesetFiles: ["data/tilesets/primary/general", "data/tilesets/secondary/petalburg"],
    split: SPLIT,
    cells: [
      [{ metatileId: 1, collision: 0, elevation: 3 }, { metatileId: 2, collision: 1, elevation: 3 }],
      [{ metatileId: 1023, collision: 3, elevation: 15 }, { metatileId: 0, collision: 0, elevation: 0 }],
    ],
    createdAt: 1700000000000,
    ...over,
  }) as SavedPattern;

const gbc = (over: Record<string, unknown> = {}): SavedPattern =>
  ({
    id: "p2",
    name: "Tree",
    width: 3,
    height: 1,
    family: "gbc",
    tilesetFiles: ["gfx/tilesets/johto"],
    cells: [[{ metatileId: 4 }, { metatileId: 5 }, { metatileId: 255 }]],
    createdAt: 1700000000001,
    ...over,
  }) as SavedPattern;

const lib = (patterns: unknown[], version: unknown = 1) => ({ version, patterns });

describe("PATTERN_LIBRARY_PATH", () => {
  it("is the tracked project-root path, not .pokemap", () => {
    expect(PATTERN_LIBRARY_PATH).toBe("pokemap/patterns.json");
  });
});

describe("isPatternLibraryFile", () => {
  it("accepts an empty, a GBA and a GBC library", () => {
    expect(isPatternLibraryFile(lib([]))).toBe(true);
    expect(isPatternLibraryFile(lib([gba()]))).toBe(true);
    expect(isPatternLibraryFile(lib([gbc()]))).toBe(true);
    expect(isPatternLibraryFile(lib([gba(), gbc()]))).toBe(true);
  });

  it("survives a JSON round trip", () => {
    const file: PatternLibraryFile = { version: 1, patterns: [gba(), gbc()] };
    expect(isPatternLibraryFile(JSON.parse(JSON.stringify(file)))).toBe(true);
  });

  it.each([
    ["null", null],
    ["a string", "x"],
    ["an array", []],
    ["a missing version", { patterns: [] }],
    ["version 0", lib([], 0)],
    ["version 2", lib([], 2)],
    ["version as a string", lib([], "1")],
    ["patterns not an array", { version: 1, patterns: {} }],
    ["patterns missing", { version: 1 }],
    ["a null pattern", lib([null])],
  ])("rejects %s", (_n, data) => {
    expect(isPatternLibraryFile(data)).toBe(false);
  });

  it.each([
    ["a non-string name", gba({ name: 5 })],
    ["a missing name", gba({ name: undefined })],
    ["a non-string id", gba({ id: 7 })],
    ["a bad family", gba({ family: "nds" })],
    ["a non-array tilesetFiles", gba({ tilesetFiles: "a" })],
    ["a non-string tileset file", gba({ tilesetFiles: ["a", 3] })],
    ["a non-finite createdAt", gba({ createdAt: "now" })],
    ["a zero width", gba({ width: 0 })],
    ["a fractional height", gba({ height: 1.5 })],
    ["a negative width", gba({ width: -2 })],
    ["a GBA pattern without split", gba({ split: undefined })],
    ["a GBC pattern with split", gbc({ split: SPLIT })],
  ])("rejects %s", (_n, p) => {
    expect(isPatternLibraryFile(lib([p]))).toBe(false);
  });

  it.each([
    ["an empty name", gba({ name: "" })],
    ["a whitespace-only name", gba({ name: "   " })],
    ["a name with leading space", gba({ name: " House" })],
    ["a name with trailing space", gba({ name: "House " })],
    ["a name with a trailing newline", gba({ name: "House\n" })],
    ["a name of 65 characters", gba({ name: "x".repeat(65) })],
  ])("rejects %s (names are trimmed, 1-64 characters: the create/rename rule)", (_n, p) => {
    expect(isPatternLibraryFile(lib([p]))).toBe(false);
  });

  it("accepts names of 1 and 64 characters and names that differ only by case", () => {
    expect(isPatternLibraryFile(lib([gba({ name: "x" })]))).toBe(true);
    expect(isPatternLibraryFile(lib([gba({ name: "x".repeat(64) })]))).toBe(true);
    expect(isPatternLibraryFile(lib([gba({ id: "a", name: "House" }), gba({ id: "b", name: "house" })]))).toBe(true);
  });

  it("counts the name length in UTF-16 units like the route: 32 emoji pass, 33 fail; Unicode-whitespace padding fails", () => {
    expect(isPatternLibraryFile(lib([gba({ name: "\u{1F600}".repeat(32) })]))).toBe(true);
    expect(isPatternLibraryFile(lib([gba({ name: "\u{1F600}".repeat(33) })]))).toBe(false);
    expect(isPatternLibraryFile(lib([gba({ name: "\u00a0House" })]))).toBe(false);
    expect(isPatternLibraryFile(lib([gba({ name: "House\u2003" })]))).toBe(false);
  });

  it("rejects a library with two patterns of the same id", () => {
    expect(isPatternLibraryFile(lib([gba({ id: "same", name: "House" }), gbc({ id: "same", name: "Tree" })]))).toBe(false);
  });

  it("rejects a library with two patterns of the same name (case-sensitive, like create/rename)", () => {
    expect(isPatternLibraryFile(lib([gba({ id: "a", name: "House" }), gbc({ id: "b", name: "House" })]))).toBe(false);
  });

  it("rejects cells whose rows do not match height and width", () => {
    const g = gba();
    const r0 = g.cells[0]!;
    const c00 = r0[0]!;
    expect(isPatternLibraryFile(lib([gba({ cells: [g.cells[0]] })]))).toBe(false); // one row short
    expect(isPatternLibraryFile(lib([gba({ cells: [...g.cells, g.cells[0]] })]))).toBe(false); // one row long
    expect(isPatternLibraryFile(lib([gba({ cells: [[c00], g.cells[1]] })]))).toBe(false); // short row
    expect(isPatternLibraryFile(lib([gba({ cells: [[...r0, c00], g.cells[1]] })]))).toBe(false); // long row
    expect(isPatternLibraryFile(lib([gba({ cells: "nope" })]))).toBe(false);
    expect(isPatternLibraryFile(lib([gba({ cells: [null, null] })]))).toBe(false);
    expect(isPatternLibraryFile(lib([gba({ cells: [[null, null], [null, null]] })]))).toBe(false);
  });

  it("rejects out-of-range or non-integer GBA cell fields and accepts the range ends", () => {
    const withCell = (cell: unknown) => gba({ cells: [[cell, { metatileId: 0, collision: 0, elevation: 0 }], [{ metatileId: 0, collision: 0, elevation: 0 }, { metatileId: 0, collision: 0, elevation: 0 }]] });
    const ok = (c: unknown) => isPatternLibraryFile(lib([withCell(c)]));
    expect(ok({ metatileId: 1023, collision: 3, elevation: 15 })).toBe(true);
    expect(ok({ metatileId: 0, collision: 0, elevation: 0 })).toBe(true);
    expect(ok({ metatileId: 1024, collision: 0, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: -1, collision: 0, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: 1, collision: 4, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: 1, collision: -1, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: 1, collision: 0, elevation: 16 })).toBe(false);
    expect(ok({ metatileId: 1, collision: 0, elevation: -1 })).toBe(false);
    expect(ok({ metatileId: 1.5, collision: 0, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: "1", collision: 0, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: NaN, collision: 0, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: 1, collision: 0 })).toBe(false); // elevation missing
    expect(ok({ metatileId: 1, elevation: 0 })).toBe(false); // collision missing
  });

  it("rejects a GBC cell that has collision or elevation, or a bad id", () => {
    const withCell = (cell: unknown) => gbc({ width: 1, cells: [[cell]] });
    const ok = (c: unknown) => isPatternLibraryFile(lib([withCell(c)]));
    expect(ok({ metatileId: 255 })).toBe(true);
    expect(ok({ metatileId: 0 })).toBe(true);
    expect(ok({ metatileId: 1, collision: 0 })).toBe(false);
    expect(ok({ metatileId: 1, elevation: 0 })).toBe(false);
    expect(ok({ metatileId: 256 })).toBe(false);
    expect(ok({ metatileId: -1 })).toBe(false);
    expect(ok({ metatileId: 1.5 })).toBe(false);
    expect(ok({})).toBe(false);
  });
});

describe("isPatternLibraryFile never throws", () => {
  it("returns false for a null split (it could never match a map)", () => {
    expect(isPatternLibraryFile(lib([gba({ split: null })]))).toBe(false);
  });

  it("returns false for a pathologically deep split instead of overflowing the stack", () => {
    const text = JSON.stringify(lib([gba({ split: 0 })])).replace('"split":0', `"split":${"[".repeat(50000)}${"]".repeat(50000)}`);
    expect(isPatternLibraryFile(JSON.parse(text))).toBe(false);
  });

  it("returns false when a getter throws", () => {
    const split = { get x(): number { throw new Error("boom"); } };
    expect(isPatternLibraryFile(lib([gba({ split })]))).toBe(false);
  });
});

describe("isPatternCompatible", () => {
  const gbaFiles: [string, string] = ["data/tilesets/primary/general", "data/tilesets/secondary/petalburg"];

  it("is compatible for equal file sets and an equal split", () => {
    expect(isPatternCompatible(gba(), gbaFiles, { ...SPLIT })).toEqual({ compatible: true });
  });

  it("treats backslash and forward-slash spellings as equal", () => {
    const open = ["data\\tilesets\\primary\\general", "data/tilesets\\secondary/petalburg"];
    expect(isPatternCompatible(gba(), open, SPLIT)).toEqual({ compatible: true });
    const saved = gba({ tilesetFiles: ["data\\tilesets\\primary\\general", "data/tilesets/secondary/petalburg"] });
    expect(isPatternCompatible(saved, gbaFiles, SPLIT)).toEqual({ compatible: true });
  });

  it("is incompatible with a reason for a different primary", () => {
    const r = isPatternCompatible(gba(), ["data/tilesets/primary/building", gbaFiles[1]], SPLIT);
    expect(r.compatible).toBe(false);
    if (!r.compatible) {
      expect(r.reason).toMatch(/primary/i);
      expect(r.reason).toContain("data/tilesets/primary/building");
    }
  });

  it("is incompatible with a reason for a different secondary", () => {
    const r = isPatternCompatible(gba(), [gbaFiles[0], "data/tilesets/secondary/rustboro"], SPLIT);
    expect(r.compatible).toBe(false);
    if (!r.compatible) {
      expect(r.reason).toMatch(/secondary/i);
      expect(r.reason).toContain("data/tilesets/secondary/rustboro");
    }
  });

  it("is incompatible when the file count differs", () => {
    const r = isPatternCompatible(gba(), [gbaFiles[0]], SPLIT);
    expect(r.compatible).toBe(false);
    if (!r.compatible) expect(r.reason.length).toBeGreaterThan(0);
  });

  it("does not treat a different file order as equal", () => {
    const r = isPatternCompatible(gba(), [gbaFiles[1], gbaFiles[0]], SPLIT);
    expect(r.compatible).toBe(false);
  });

  it("GBA: a different split is incompatible with a reason naming the split", () => {
    for (const other of [
      { ...SPLIT, metatiles: 640 },
      { ...SPLIT, tiles: 640 },
      { ...SPLIT, pals: 7 },
      { ...SPLIT, version: "frlg" },
      undefined,
      null,
    ]) {
      const r = isPatternCompatible(gba(), gbaFiles, other);
      expect(r.compatible).toBe(false);
      if (!r.compatible) expect(r.reason).toMatch(/split/i);
    }
  });

  it("GBA: files mismatch is reported even when the split also differs", () => {
    const r = isPatternCompatible(gba(), ["x/y", gbaFiles[1]], { ...SPLIT, metatiles: 1 });
    expect(r.compatible).toBe(false);
  });

  it("GBC: ignores split and compares files only", () => {
    expect(isPatternCompatible(gbc(), ["gfx/tilesets/johto"], undefined)).toEqual({ compatible: true });
    expect(isPatternCompatible(gbc(), ["gfx\\tilesets\\johto"], SPLIT)).toEqual({ compatible: true });
    const r = isPatternCompatible(gbc(), ["gfx/tilesets/kanto"], SPLIT);
    expect(r.compatible).toBe(false);
  });

  it("does not mutate its inputs", () => {
    const p = gba();
    const before = JSON.stringify(p);
    const open = ["data\\tilesets\\primary\\general", gbaFiles[1]];
    const openBefore = JSON.stringify(open);
    isPatternCompatible(p, open, SPLIT);
    expect(JSON.stringify(p)).toBe(before);
    expect(JSON.stringify(open)).toBe(openBefore);
  });
});
