import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  N,
  NE,
  E,
  SE,
  S,
  SW,
  W,
  NW,
  canonicalMask,
  CANONICAL_MASKS,
  CORE_ROLE_MASKS,
  roleLabel,
} from "../../src/terrain/mask.js";

// Plan 14B-1. The shape oracle is derived twice (spec Verification 1):
//   A = the literals below, from the spec's "Shape arithmetic";
//   B = fixtures/shapes.txt, ASCII pictures written by a separate author without reading A or the implementation.
// This file parses B with its own helper, which shares no code with src/terrain/mask.ts.

// Derivation A: 16 + 16 + 8 + 2 + 4 + 1 = 47 canonical masks.
const A: number[] = [
  0, 1, 4, 5, 7, 16, 17, 20, 21, 23, 28, 29, 31, 64, 65, 68, 69, 71, 80, 81, 84, 85, 87, 92, 93, 95, 112, 113, 116, 117, 119,
  124, 125, 127, 193, 197, 199, 209, 213, 215, 221, 223, 241, 245, 247, 253, 255,
];
// The 13 core shapes in listing order: centre, four edges (N E S W), four outer corners (NE SE SW NW), four inner corners.
const CORE_A = [255, 124, 241, 199, 31, 112, 193, 7, 28, 253, 247, 223, 127];

const HERE = dirname(fileURLToPath(import.meta.url));

/** Independent picture parser: rows are `NW N NE / W # E / SW S SE`. Bit values written out, not imported. */
function parsePicture(rows: string[]): number {
  const bit: Record<string, number> = { "0,0": 128, "0,1": 1, "0,2": 2, "1,2": 4, "2,2": 8, "2,1": 16, "2,0": 32, "1,0": 64 };
  let mask = 0;
  for (const [pos, value] of Object.entries(bit)) {
    const [r, c] = pos.split(",").map(Number) as [number, number];
    if (rows[r]![c] === "#") mask += value;
  }
  return mask;
}

function derivationB(): number[] {
  const text = readFileSync(resolve(HERE, "fixtures/shapes.txt"), "utf8").replace(/\r/g, "").trim();
  return text.split(/\n\s*\n/).map((block) => {
    const rows = block.split("\n");
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatch(/^[#.]{3}$/);
    expect(rows[1]![1]).toBe("#"); // the cell itself is always terrain
    return parsePicture(rows);
  });
}

/** Independent reference: keep an orthogonal bit always, keep a diagonal only when both adjacent orthogonals are set. */
function referenceCanonical(raw: number): number {
  const has = (b: number) => (raw & b) !== 0;
  let m = raw & (1 | 4 | 16 | 64);
  if (has(2) && has(1) && has(4)) m |= 2;
  if (has(8) && has(4) && has(16)) m |= 8;
  if (has(32) && has(16) && has(64)) m |= 32;
  if (has(128) && has(64) && has(1)) m |= 128;
  return m;
}

describe("mask bit constants", () => {
  it("N NE E SE S SW W NW are 1 2 4 8 16 32 64 128", () => {
    expect([N, NE, E, SE, S, SW, W, NW]).toEqual([1, 2, 4, 8, 16, 32, 64, 128]);
  });
});

describe("shape oracle: derivation A equals derivation B", () => {
  it("A has exactly 47 distinct masks", () => {
    expect(new Set(A).size).toBe(47);
  });

  it("B (the ASCII pictures) has 47 distinct shapes", () => {
    const b = derivationB();
    expect(b).toHaveLength(47);
    expect(new Set(b).size).toBe(47);
  });

  it("A and B are the same set", () => {
    expect([...derivationB()].sort((x, y) => x - y)).toEqual([...A].sort((x, y) => x - y));
  });

  it("CANONICAL_MASKS is that set, ascending", () => {
    expect([...CANONICAL_MASKS]).toEqual([...A].sort((x, y) => x - y));
  });

  it("CORE_ROLE_MASKS is the 13 core shapes in listing order", () => {
    expect([...CORE_ROLE_MASKS]).toEqual(CORE_A);
  });
});

describe("canonicalMask", () => {
  it("equals the independent reference for all 256 raw masks, and always lands in the 47", () => {
    const set = new Set(A);
    for (let raw = 0; raw < 256; raw++) {
      expect(canonicalMask(raw), `raw ${raw}`).toBe(referenceCanonical(raw));
      expect(set.has(canonicalMask(raw)), `raw ${raw}`).toBe(true);
    }
  });

  it("produces exactly 47 distinct values over 0..255", () => {
    const seen = new Set<number>();
    for (let raw = 0; raw < 256; raw++) seen.add(canonicalMask(raw));
    expect(seen.size).toBe(47);
  });

  it("is idempotent and keeps canonical masks unchanged", () => {
    for (const mask of A) expect(canonicalMask(mask)).toBe(mask);
    for (let raw = 0; raw < 256; raw++) expect(canonicalMask(canonicalMask(raw))).toBe(canonicalMask(raw));
  });

  it("clears a diagonal whose side is missing (hand cases)", () => {
    expect(canonicalMask(N | NE)).toBe(N); // NE needs E
    expect(canonicalMask(N | E | NE)).toBe(N | E | NE);
    expect(canonicalMask(N | E | S | W | SE)).toBe(N | E | S | W | SE);
    expect(canonicalMask(E | SE)).toBe(E); // SE needs S
    expect(canonicalMask(S | W | NW)).toBe(S | W); // NW needs N and W
    expect(canonicalMask(255)).toBe(255);
    expect(canonicalMask(NE | SE | SW | NW)).toBe(0);
  });
});

describe("roleLabel", () => {
  it("names the 13 core shapes", () => {
    expect(CORE_A.map(roleLabel)).toEqual([
      "centre",
      "edge-N",
      "edge-E",
      "edge-S",
      "edge-W",
      "outer-NE",
      "outer-SE",
      "outer-SW",
      "outer-NW",
      "inner-NE",
      "inner-SE",
      "inner-SW",
      "inner-NW",
    ]);
  });

  it("labels the other shapes by the missing sides, orthogonals N E S W then relevant diagonals NE SE SW NW", () => {
    expect(roleLabel(0)).toBe("open-N-E-S-W");
    expect(roleLabel(17)).toBe("open-E-W");
    expect(roleLabel(68)).toBe("open-N-S");
    expect(roleLabel(21)).toBe("open-W-NE-SE");
    expect(roleLabel(5)).toBe("open-S-W-NE");
    expect(roleLabel(85)).toBe("open-NE-SE-SW-NW");
  });

  it("is unique across the 47 shapes", () => {
    expect(new Set(A.map(roleLabel)).size).toBe(47);
  });
});
