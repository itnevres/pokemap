import { escapeRegExp } from "../gbc/load/asm.js";

/**
 * E11 (Plan 3 brief 3d-B, user ruling Q5(a) 2026-12-08): signs that END OFF-TABLE.
 *
 * A sign the refresh does not rewrite (free, unmarked, or hand-edited) whose text names a
 * species the map's wild table on DISK holds but the STAGED table dropped would go stale on
 * save: the preview lists it so the user can fix the sign before committing. Pure matching
 * only lives here; the server decides what `before`/`after` are (species DISPLAY names).
 */
export interface OffTableSign { scriptLabel: string; species: string[] }

/**
 * Signs (from `signs`) whose text names any display name present in `before` and absent from
 * `after`, as a whole word, case-insensitively, after collapsing whitespace/newlines to single
 * spaces. Signs without a hit are skipped; a species per sign is listed at most once, in
 * alphabetical order (deterministic regardless of `before`'s iteration order).
 */
export function offTableSigns(
  signs: readonly { scriptLabel: string; text: string }[],
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): OffTableSign[] {
  const gone = [...before].filter((name) => !after.has(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (gone.length === 0) return [];
  // Names can contain `.`, `'`, `-`, `♀`... so escape them for literal use, and do NOT rely on
  // `\b` word edges: they are ASCII-aware and mis-split around non-ASCII (`\b` never ends a
  // word after `♀`, so `\bNIDORAN\b` cannot match "NIDORAN♀" in running text). The unicode
  // letter/number classes with the `u` flag give true word edges instead. No `g` flag: a
  // stateful `lastIndex` would leak between `.test` calls on different signs.
  const matchers = gone.map((name) => ({
    name,
    pattern: new RegExp(String.raw`(^|[^\p{L}\p{N}])${escapeRegExp(name)}($|[^\p{L}\p{N}])`, "iu"),
  }));
  const out: OffTableSign[] = [];
  for (const sign of signs) {
    const text = sign.text.replace(/\s+/gu, " ");
    const species = matchers.flatMap((m) => (m.pattern.test(text) ? [m.name] : []));
    if (species.length) out.push({ scriptLabel: sign.scriptLabel, species });
  }
  return out;
}
