import { describe, it, expect } from "vitest";
import { CANONICAL_MASKS } from "../../src/terrain/mask.js";
import { resolveRole, roleDistance } from "../../src/terrain/resolve.js";

// Plan 14B-1, spec T3 and Verification 2. Distance = 4 per differing orthogonal bit (N=1 E=4 S=16 W=64)
// + 1 per differing diagonal bit (NE=2 SE=8 SW=32 NW=128); ties go to the lowest mapped mask.
// Every expectation below was computed by hand (the distances are written beside each case), not by the code under test.

const CORE = [255, 124, 241, 199, 31, 112, 193, 7, 28, 253, 247, 223, 127];

describe("roleDistance (hand computed)", () => {
  it("is 0 for the same shape and symmetric", () => {
    expect(roleDistance(85, 85)).toBe(0);
    expect(roleDistance(17, 31)).toBe(roleDistance(31, 17));
  });
  it("17 (N,S) to 31 (N,NE,E,SE,S): E differs (4) + NE and SE (2) = 6", () => {
    expect(roleDistance(17, 31)).toBe(6);
  });
  it("17 to 241 (N,S,SW,W,NW): W differs (4) + SW and NW (2) = 6", () => {
    expect(roleDistance(17, 241)).toBe(6);
  });
  it("17 to 255: E and W (8) + four diagonals (4) = 12", () => {
    expect(roleDistance(17, 255)).toBe(12);
  });
  it("0 to 255: four sides (16) + four diagonals (4) = 20", () => {
    expect(roleDistance(0, 255)).toBe(20);
  });
  it("0 to 7 (N,NE,E): two sides (8) + NE (1) = 9", () => {
    expect(roleDistance(0, 7)).toBe(9);
  });
  it("21 (N,E,S) to 31: NE and SE only = 2", () => {
    expect(roleDistance(21, 31)).toBe(2);
  });
  it("85 (N,E,S,W) to 127 (all but NW): NE, SE, SW = 3", () => {
    expect(roleDistance(85, 127)).toBe(3);
  });
});

describe("resolveRole with the 13 core roles mapped (spec Verification 2)", () => {
  const cases: Array<[number, number, string]> = [
    [17, 31, "north-south straight: 31 and 241 tie at 6, the lower mask wins"],
    [68, 124, "east-west straight: 124 and 199 tie at 6, the lower mask wins"],
    [21, 31, "three sides, no diagonals: 31 at distance 2"],
    [5, 7, "corner with no diagonal: 7 at distance 1"],
    [69, 199, "three sides N,E,W with no diagonals: 199 at distance 2"],
    [85, 127, "four sides, no diagonals: 127, 223, 247 and 253 tie at 3, the lowest wins"],
    [0, 7, "isolated: the four outer corners tie at 9, the lowest wins"],
  ];
  for (const [mask, expected, why] of cases) {
    it(`shape ${mask} resolves to ${expected} (${why})`, () => {
      expect(resolveRole(mask, CORE)).toBe(expected);
    });
  }

  it("a mapped shape resolves to itself", () => {
    for (const mask of CORE) expect(resolveRole(mask, CORE)).toBe(mask);
  });
});

describe("resolveRole is total", () => {
  it("with only 255 mapped every one of the 47 shapes resolves to 255", () => {
    for (const mask of CANONICAL_MASKS) expect(resolveRole(mask, [255])).toBe(255);
  });

  it("with only 255 mapped 17 sits at distance 12 and 0 at distance 20", () => {
    expect(roleDistance(17, 255)).toBe(12);
    expect(roleDistance(0, 255)).toBe(20);
  });

  it("returns a mapped shape for every shape and every deterministic subset, and a mapped shape maps to itself", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const mapped = new Set<number>([255]);
      let x = seed * 2654435761;
      for (const mask of CANONICAL_MASKS) {
        x = (x * 1103515245 + 12345) % 2147483648;
        if (x % 3 === 0) mapped.add(mask);
      }
      for (const mask of CANONICAL_MASKS) {
        const got = resolveRole(mask, mapped);
        expect(mapped.has(got), `seed ${seed} mask ${mask}`).toBe(true);
        if (mapped.has(mask)) expect(got).toBe(mask);
        // nothing mapped is closer, and on a tie the lowest wins
        for (const other of mapped) {
          const d = roleDistance(mask, other);
          const best = roleDistance(mask, got);
          expect(d >= best, `seed ${seed} mask ${mask}`).toBe(true);
          if (d === best) expect(other >= got, `seed ${seed} mask ${mask}`).toBe(true);
        }
      }
    }
  });

  it("does not depend on the order of the mapped list", () => {
    const reversed = [...CORE].reverse();
    for (const mask of CANONICAL_MASKS) expect(resolveRole(mask, reversed)).toBe(resolveRole(mask, CORE));
  });

  it("refuses an empty mapped set", () => {
    expect(() => resolveRole(17, [])).toThrow();
  });
});
