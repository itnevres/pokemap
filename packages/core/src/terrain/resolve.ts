import { canonicalMask } from "./mask.js";

const ORTHO = 1 | 4 | 16 | 64;

/** 4 per differing orthogonal bit, 1 per differing diagonal bit. */
export function roleDistance(a: number, b: number): number {
  const diff = (a ^ b) & 0xff;
  let d = 0;
  for (let bit = 1; bit <= 128; bit <<= 1) {
    if (diff & bit) d += (bit & ORTHO) !== 0 ? 4 : 1;
  }
  return d;
}

/** Nearest mapped role for any mask: least distance, ties to the lowest mask. Total for any non-empty `mapped`. */
export function resolveRole(mask: number, mapped: Iterable<number>): number {
  const target = canonicalMask(mask);
  let best: number | undefined;
  let bestDistance = Infinity;
  for (const candidate of mapped) {
    const d = roleDistance(target, candidate);
    if (best === undefined || d < bestDistance || (d === bestDistance && candidate < best)) {
      best = candidate;
      bestDistance = d;
    }
  }
  if (best === undefined) throw new RangeError("resolveRole: mapped set is empty");
  return best;
}
