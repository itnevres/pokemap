import { BlockEditRefusal } from "../blockEdit/types.js";
import { parseJascPal } from "../load/pal.js";
import type { RGB } from "../model/types.js";

/**
 * `source` (a JASC-PAL file) with these colours. Returns `source` itself when
 * none differs; otherwise only the changed colours' lines differ. Components are
 * written as given (no 5-bit rounding). Pure.
 */
export function encodeJascPal(source: string, colours: RGB[]): string {
  const refuse = (message: string, cause?: unknown): never => {
    throw new BlockEditRefusal("BAD_VALUE", `JASC-PAL: ${message}`, { cause });
  };
  let current: RGB[];
  try {
    current = parseJascPal(source);
  } catch (e) {
    return refuse((e as Error).message, e);
  }
  if (colours.length !== current.length) refuse(`expected ${current.length} colours, got ${colours.length}`);

  // The capture group keeps each line ending: text at even slots, endings at odd ones.
  const parts = source.split(/(\r?\n)/);
  let changed = false;
  colours.forEach(({ r, g, b }, i) => {
    if ([r, g, b].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      refuse(`colour ${i} must have whole components from 0 to 255, got ${r} ${g} ${b}`);
    }
    const old = current[i]!;
    if (r === old.r && g === old.g && b === old.b) return;
    parts[(3 + i) * 2] = `${r} ${g} ${b}`;
    changed = true;
  });
  return changed ? parts.join("") : source;
}
