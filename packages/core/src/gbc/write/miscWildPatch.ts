/**
 * Lossless patchers for the two shared GBC wild tables that are not
 * grass/water blocks: the roaming-monster map graph
 * (`data/wild/roammon_maps.asm`) and the bug-contest table
 * (`data/wild/bug_contest_mons.asm`). Same contract as `./wildPatch.ts`
 * (E18): a pure function of file text plus a request, replacing only the
 * exact byte span of the named argument, never regenerating a line. A no-op
 * request returns the input string itself, and every unsupported shape is
 * refused with `WildPatchError` naming the table and 1-based line.
 */
import { codeLines, scanCalls, stripComment, type AsmArg, type AsmCall } from "../load/asm.js";
import { labelSections } from "../load/encounters.js";
import { WildPatchError } from "./wildPatch.js";

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface Replacement {
  start: number;
  end: number;
  value: string;
}

function unsupported(context: string, lineIndex: number, message: string): never {
  throw new WildPatchError("WILD_UNSUPPORTED", `${context}: line ${lineIndex + 1}: ${message}`);
}

/**
 * `scanCalls`, but a line whose argument list cannot be split (a blank
 * argument such as `roam_map A, , B`) is refused as `WILD_UNSUPPORTED` naming
 * the table and line instead of escaping as a plain `Error`.
 */
function scanCallsSafe(text: string, macro: string, context: string): AsmCall[] {
  try {
    return scanCalls(text, macro);
  } catch (error) {
    for (const line of codeLines(text)) {
      try {
        scanCalls(line.text, macro);
      } catch (lineError) {
        unsupported(context, line.lineIndex, `invalid ${macro} argument list: ${lineError instanceof Error ? lineError.message : String(lineError)}`);
      }
    }
    unsupported(context, 0, `invalid ${macro} argument list: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Applies non-overlapping span replacements, rightmost first so earlier offsets stay valid; returns the same string when nothing changes. */
function apply(text: string, replacements: Replacement[]): string {
  let result = text;
  for (const replacement of [...replacements].sort((a, b) => b.start - a.start)) {
    if (text.slice(replacement.start, replacement.end) === replacement.value) continue;
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  return result;
}

/** Adds a decimal replacement only when the requested value differs, preserving the source's own spelling (including leading zeroes) for equal values. */
function setNumeric(replacements: Replacement[], arg: AsmArg, value: number): void {
  if (Number(arg.text) === value) return;
  replacements.push({ start: arg.start, end: arg.end, value: BigInt(value).toString() });
}

/**
 * Replaces one jump target of the `roam_map START, JUMP...` row whose first
 * argument equals `startMap`. The start map and the row's jump count never
 * change; only argument `jumpIndex + 1` is rewritten. Rows are matched by
 * exact first-argument equality, never as a prefix (`ROUTE_3` must not match
 * `ROUTE_30`). A missing row is `BLOCK_NOT_FOUND`; a duplicate row, a
 * non-identifier argument, an out-of-range `jumpIndex`, or a non-identifier
 * target is `WILD_UNSUPPORTED`.
 */
export function patchRoamMap(text: string, startMap: string, jumpIndex: number, mapId: string): string {
  const matches = scanCallsSafe(text, "roam_map", "RoamMaps").filter((call) => call.args[0]?.text === startMap);
  if (matches.length === 0) throw new WildPatchError("BLOCK_NOT_FOUND", `${startMap}: roam map row not found`);
  const call = matches[0]!;
  if (matches.length !== 1) unsupported(startMap, call.lineIndex, `duplicate roam_map rows for "${startMap}"`);
  if (call.args.length < 2) unsupported(startMap, call.lineIndex, "expected a start map plus at least one jump");
  if (call.args.some((arg) => !IDENT.test(arg.text))) unsupported(startMap, call.lineIndex, "roam_map arguments must be identifiers");
  if (!Number.isInteger(jumpIndex) || jumpIndex < 0 || jumpIndex >= call.args.length - 1) {
    unsupported(startMap, call.lineIndex, `jump index ${jumpIndex} is out of range 0..${call.args.length - 2}`);
  }
  if (!IDENT.test(mapId)) unsupported(startMap, call.lineIndex, `replacement map "${mapId}" is not an identifier`);
  const target = call.args[jumpIndex + 1]!;
  return apply(text, mapId === target.text ? [] : [{ start: target.start, end: target.end, value: mapId }]);
}

export interface ContestRowPatch {
  percent?: number;
  species?: string;
  minLevel?: number;
  maxLevel?: number;
}

interface ContestRow {
  args: AsmArg[];
  lineIndex: number;
  percent: number;
}

/**
 * Edits one row of `data/wild/bug_contest_mons.asm`. Rows are the `db` lines
 * after the `ContestMons:` label, addressed by 0-based position. Every row
 * must be exactly `db <int>, <SPECIES>, <decimal>, <decimal>`, the last row's
 * percent must be the `-1` catch-all marker and no earlier row may use a
 * negative percent. `percent` is editable only on rows 0..n-2; species and
 * both levels are editable on every row. Only the named token spans are
 * replaced, so alignment padding and comment tails stay byte-identical.
 */
export function patchContestRow(text: string, rowIndex: number, row: ContestRowPatch): string {
  const section = labelSections(text).get("ContestMons");
  if (!section) throw new WildPatchError("BLOCK_NOT_FOUND", `ContestMons: label not found in contest table`);

  // Same bounding rule as the reader (`parseContestMons`): the section is the
  // body of the label run, and every code line in it must be a `db` row.
  const rows: ContestRow[] = [];
  for (const line of codeLines(section.body)) {
    const lineIndex = section.bodyLineIndex + line.lineIndex;
    const stripped = stripComment(line.text).trim();
    if (stripped === "") continue;
    if (!/^db(?:\s|$)/.test(stripped)) unsupported("ContestMons", lineIndex, `expected a "db" row, found "${stripped}"`);
    let call: AsmCall | undefined;
    try {
      call = scanCalls(line.text, "db")[0];
    } catch (error) {
      unsupported("ContestMons", lineIndex, `invalid db argument list: ${error instanceof Error ? error.message : String(error)}`);
    }
    const base = section.bodyOffset + line.start;
    const args = (call?.args ?? []).map((arg) => ({ start: base + arg.start, end: base + arg.end, text: arg.text }));
    if (args.length !== 4) unsupported("ContestMons", lineIndex, `row has ${args.length} argument(s), expected 4 (percent, species, min, max)`);
    if (!/^-?\d+$/.test(args[0]!.text) || !IDENT.test(args[1]!.text) || !/^\d+$/.test(args[2]!.text) || !/^\d+$/.test(args[3]!.text)) {
      unsupported("ContestMons", lineIndex, `expected "db <int>, <SPECIES>, <min>, <max>"`);
    }
    rows.push({ args, lineIndex, percent: Number(args[0]!.text) });
  }

  for (let i = 0; i < rows.length; i++) {
    const isLast = i === rows.length - 1;
    if (isLast) {
      if (rows[i]!.percent !== -1) unsupported("ContestMons", rows[i]!.lineIndex, "the last row's percent must be the -1 catch-all marker");
    } else if (rows[i]!.percent < 0) {
      unsupported("ContestMons", rows[i]!.lineIndex, "only the last row may use a -1 percent");
    }
  }

  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= rows.length) {
    unsupported("ContestMons", section.lineIndex, `row index ${rowIndex} is out of range 0..${rows.length - 1}`);
  }
  const target = rows[rowIndex]!;
  const replacements: Replacement[] = [];

  if (row.percent !== undefined) {
    if (rowIndex === rows.length - 1) unsupported("ContestMons", target.lineIndex, "the catch-all row's -1 percent is not editable");
    if (!Number.isInteger(row.percent) || row.percent < 0) unsupported("ContestMons", target.lineIndex, "replacement percent must be a non-negative integer");
    setNumeric(replacements, target.args[0]!, row.percent);
  }
  if (row.species !== undefined) {
    if (!IDENT.test(row.species)) unsupported("ContestMons", target.lineIndex, `replacement species "${row.species}" is not an identifier`);
    if (row.species !== target.args[1]!.text) replacements.push({ start: target.args[1]!.start, end: target.args[1]!.end, value: row.species });
  }
  if (row.minLevel !== undefined) {
    if (!Number.isInteger(row.minLevel) || row.minLevel < 0) unsupported("ContestMons", target.lineIndex, "replacement level must be a non-negative integer");
    setNumeric(replacements, target.args[2]!, row.minLevel);
  }
  if (row.maxLevel !== undefined) {
    if (!Number.isInteger(row.maxLevel) || row.maxLevel < 0) unsupported("ContestMons", target.lineIndex, "replacement level must be a non-negative integer");
    setNumeric(replacements, target.args[3]!, row.maxLevel);
  }

  return apply(text, replacements);
}
