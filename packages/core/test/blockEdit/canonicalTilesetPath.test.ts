import { describe, it, expect } from "vitest";
import { posix } from "node:path";
import { canonicalTilesetPath } from "../../src/blockEdit/canonicalTilesetPath.js";

const oracle = (p: string) => posix.normalize(p.replace(/\\/g, "/"));

describe("canonicalTilesetPath (pure, no node:path; Plan 14A 14A-6)", () => {
  const corpus = [
    "", ".", "..", "/", "//", "a", "a/", "a//b", "a/./b", "a/../b", "a/b/..", "a/b/../..", "a/b/../../..", "../a", "../../a/b", "./a",
    "/a/b", "/a/../b", "/../a", "/..", "/a/b/", "a/b/./", "a\\b", "a\\b\\..\\c", "data\\tilesets\\primary\\general\\metatiles.bin",
    "data/tilesets/primary/general/metatiles.bin", "data//tilesets/./primary/../primary/general/metatiles.bin", "gfx/tilesets/johto/../johto/metatiles.bin",
    "a/../../b", "./", "./.", "a/.", "a/..", "/.", "///a///b///", "a/b/c/../../../d", "...", "a/.../b", "a/..b/c", ".hidden/x",
  ];
  it.each(corpus)("equals posix.normalize for %j", (input) => {
    expect(canonicalTilesetPath(input)).toBe(oracle(input));
  });

  it("is idempotent over the corpus", () => {
    for (const input of corpus) expect(canonicalTilesetPath(canonicalTilesetPath(input))).toBe(canonicalTilesetPath(input));
  });

  it("agrees with posix.normalize on a few thousand random path-like strings", () => {
    let seed = 12345;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
    const parts = ["a", "b", "..", ".", "", "c.d", "\\", "/", "x y"];
    for (let i = 0; i < 4000; i++) {
      const n = 1 + (next() % 7);
      let input = "";
      for (let k = 0; k < n; k++) input += parts[next() % parts.length] + (next() % 3 === 0 ? "/" : next() % 5 === 0 ? "\\" : "");
      expect(canonicalTilesetPath(input), JSON.stringify(input)).toBe(oracle(input));
    }
  });
});
