// Terrain neighbour bits. A bit is set when that neighbour cell is terrain.
export const N = 1;
export const NE = 2;
export const E = 4;
export const SE = 8;
export const S = 16;
export const SW = 32;
export const W = 64;
export const NW = 128;

const ORTHO = N | E | S | W;

const NEIGHBOURS: Array<[number, string, number]> = [
  // [bit, name, sides required for a diagonal to be kept (0 for orthogonal)]
  [N, "N", 0],
  [NE, "NE", N | E],
  [E, "E", 0],
  [SE, "SE", E | S],
  [S, "S", 0],
  [SW, "SW", S | W],
  [W, "W", 0],
  [NW, "NW", W | N],
];

/** Keep every orthogonal bit; keep a diagonal only when both its adjacent orthogonals are set. Result is one of the 47. */
export function canonicalMask(raw: number): number {
  const has = (bit: number) => (raw & bit) !== 0;
  let m = raw & ORTHO;
  for (const [bit, , sides] of NEIGHBOURS) {
    if (sides !== 0 && has(bit) && (m & sides) === sides) m |= bit;
  }
  return m;
}

/** The 47 canonical masks, ascending. */
export const CANONICAL_MASKS: readonly number[] = (() => {
  const seen = new Set<number>();
  for (let raw = 0; raw < 256; raw++) seen.add(canonicalMask(raw));
  return [...seen].sort((a, b) => a - b);
})();

// The 13 core roles: centre; edge N,E,S,W; outer corner NE,SE,SW,NW; inner corner NE,SE,SW,NW.
export const CORE_ROLE_MASKS: readonly number[] = [255, 124, 241, 199, 31, 112, 193, 7, 28, 253, 247, 223, 127];

const CORE_LABELS = [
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
];

/** Human-readable shape name, unique across the 47 canonical masks. */
export function roleLabel(mask: number): string {
  const m = canonicalMask(mask);
  const coreIndex = CORE_ROLE_MASKS.indexOf(m);
  if (coreIndex >= 0) return CORE_LABELS[coreIndex]!;

  // Missing sides: orthogonals in N,E,S,W order, then missing diagonals whose adjacent orthogonals are set.
  const missing: string[] = [];
  for (const diagonals of [false, true]) {
    for (const [bit, name, sides] of NEIGHBOURS) {
      if ((sides !== 0) !== diagonals) continue;
      if (m & bit) continue;
      if (diagonals && (m & sides) !== sides) continue;
      missing.push(name);
    }
  }
  return `open-${missing.join("-")}`;
}
