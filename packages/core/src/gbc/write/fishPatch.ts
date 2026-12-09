/**
 * Lossless patchers for `data/wild/fish.asm` (Plan 3 row 3f, E14/E18).
 * Every function is a pure function of the file text plus a request: it
 * locates argument spans with `scanCalls` and replaces only the named
 * numbers/identifiers, so comments, tabs, alignment padding, labels, line
 * endings and the file's terminator state are preserved byte for byte. A
 * no-op request returns the input text itself.
 */
import { codeLines, scanCalls, stripComment, type AsmArg, type CodeLine } from "../load/asm.js";
import { WildPatchError } from "./wildPatch.js";

/** The refusal type every `patch*` here throws; re-exported so callers of this module need one import. */
export { WildPatchError };

export type RodKind = "old" | "good" | "super";

export interface FishRowPatch {
  index: number;
  threshold?: number;
  species?: string;
  level?: number;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const THRESHOLD = /^\d+\s*percent(?:\s*[+-]\s*\d+)?$/;
const LABEL_LINE = /^\.?[A-Za-z_][A-Za-z0-9_]*:{1,2}$/;
const ROD_INDEX: Record<RodKind, number> = { old: 1, good: 2, super: 3 };

function unsupported(where: string, message: string): never {
  throw new WildPatchError("WILD_UNSUPPORTED", `${where}: ${message}`);
}

function notFound(label: string): never {
  throw new WildPatchError("BLOCK_NOT_FOUND", `no unique "${label}:" label found`);
}

function uniqueLabel(lines: CodeLine[], name: string): CodeLine {
  const matches = lines.filter((line) => {
    const code = stripComment(line.text).trim();
    return code === `${name}:` || code === `${name}::`;
  });
  if (matches.length !== 1) notFound(name);
  return matches[0]!;
}

function argumentsOf(line: CodeLine, where: string): AsmArg[] {
  try {
    const call = scanCalls(line.text, "db")[0];
    if (call) return call.args.map((arg) => ({ ...arg, start: arg.start + line.start, end: arg.end + line.start }));
  } catch {
    unsupported(where, `line ${line.lineIndex + 1}: invalid db argument list`);
  }
  return unsupported(where, `line ${line.lineIndex + 1}: expected a db line`);
}

function fishGroupCalls(text: string, groupLabel: CodeLine): ReturnType<typeof scanCalls> {
  return scanCalls(text, "fishgroup").filter((call) => call.lineIndex > groupLabel.lineIndex);
}

function numeric(value: number, where: string): string {
  if (!Number.isInteger(value) || value < 0) unsupported(where, "replacement must be a non-negative integer");
  return BigInt(value).toString();
}

interface Replacement {
  start: number;
  end: number;
  value: string;
}

/** Replaces only the leading integer digits of an argument, keeping any `percent`, `+ k`/`- k`, spacing and padding after them. */
function setLeadingDigits(replacements: Map<number, Replacement>, arg: AsmArg, value: number, where: string): void {
  const rendered = numeric(value, where);
  const digits = /^\d+/.exec(arg.text)?.[0];
  if (!digits) unsupported(where, `expected leading digits in "${arg.text}"`);
  replacements.set(arg.start, {
    start: arg.start,
    end: arg.start + digits.length,
    value: Number(digits) === value ? digits : rendered,
  });
}

function setToken(replacements: Map<number, Replacement>, arg: AsmArg, value: string): void {
  replacements.set(arg.start, { start: arg.start, end: arg.end, value });
}

function setNumericToken(replacements: Map<number, Replacement>, arg: AsmArg, value: number, where: string): void {
  const rendered = numeric(value, where);
  replacements.set(arg.start, {
    start: arg.start,
    end: arg.end,
    value: Number(arg.text) === value ? arg.text : rendered,
  });
}

function apply(text: string, replacements: Map<number, Replacement>): string {
  let result = text;
  for (const replacement of [...replacements.values()].sort((a, b) => b.start - a.start)) {
    if (text.slice(replacement.start, replacement.end) === replacement.value) continue;
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  return result;
}

interface RodRow {
  args: AsmArg[];
  kind: "species" | "timeGroup";
  lineIndex: number;
}

/**
 * Reads a rod list body starting after its `.Name:` label: `db` rows until
 * the next label, a blank line, or EOF. Comment-only lines are skipped and
 * never touched; any other non-`db` line refuses.
 */
function readRodRows(lines: CodeLine[], labelLine: CodeLine, label: string): RodRow[] {
  const rows: RodRow[] = [];
  // Real fish.asm stacks labels (`.A_Old:` directly above `.B_Old:` above the rows):
  // the body starts after the LAST label of a run separated only by blank/comment lines.
  let last = lines.indexOf(labelLine);
  for (let k = last + 1; k < lines.length; k++) {
    const code = stripComment(lines[k]!.text).trim();
    if (code === "") continue;
    if (!LABEL_LINE.test(code)) break;
    last = k;
  }
  for (let i = last + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.text.trim() === "") break;
    const code = stripComment(line.text).trim();
    if (code === "") continue;
    if (LABEL_LINE.test(code)) break;
    const args = argumentsOf(line, label);
    if (!THRESHOLD.test(args[0]?.text ?? "")) {
      unsupported(label, `line ${line.lineIndex + 1}: expected "<N> percent[ +/- k]" as the first argument`);
    }
    if (args.length === 2 && /^time_group\s+\d+$/.test(args[1]!.text)) {
      rows.push({ args, kind: "timeGroup", lineIndex: line.lineIndex });
    } else if (args.length === 3 && IDENT.test(args[1]!.text) && /^\d+$/.test(args[2]!.text)) {
      rows.push({ args, kind: "species", lineIndex: line.lineIndex });
    } else {
      unsupported(label, `line ${line.lineIndex + 1}: expected db <threshold>, <SPECIES>, <level> or db <threshold>, time_group <n>`);
    }
  }
  if (rows.length === 0) unsupported(label, "rod list has no db rows");
  return rows;
}

export function patchFishList(text: string, groupIndex: number, rod: RodKind, rows: FishRowPatch[]): string {
  const lines = codeLines(text);
  const groupLabel = uniqueLabel(lines, "FishGroups");
  const calls = fishGroupCalls(text, groupLabel);
  const call = calls[groupIndex];
  if (!call || !Number.isInteger(groupIndex) || groupIndex < 0) {
    unsupported("FishGroups", `fishgroup index ${groupIndex} is out of range (${calls.length} group(s))`);
  }
  if (call.args.length !== 4) unsupported("FishGroups", `line ${call.lineIndex + 1}: "fishgroup" has ${call.args.length} argument(s), expected 4`);
  const label = call.args[ROD_INDEX[rod]]!.text;
  if (!/^\.[A-Za-z_][A-Za-z0-9_]*$/.test(label)) {
    unsupported("FishGroups", `line ${call.lineIndex + 1}: rod argument "${label}" is not a local label`);
  }
  const list = readRodRows(lines, uniqueLabel(lines, label), label);

  const replacements = new Map<number, Replacement>();
  for (const edit of rows) {
    if (!Number.isInteger(edit.index) || edit.index < 0 || edit.index >= list.length) {
      unsupported(label, `row index ${edit.index} is out of range (0..${list.length - 1})`);
    }
    const row = list[edit.index]!;
    const where = `${label}: line ${row.lineIndex + 1}`;
    if (edit.threshold !== undefined) setLeadingDigits(replacements, row.args[0]!, edit.threshold, where);
    if (edit.species !== undefined) {
      if (row.kind !== "species") unsupported(where, "species is only valid on a species row");
      if (!IDENT.test(edit.species)) unsupported(where, "replacement species must be an identifier");
      setToken(replacements, row.args[1]!, edit.species);
    }
    if (edit.level !== undefined) {
      if (row.kind !== "species") unsupported(where, "level is only valid on a species row");
      setNumericToken(replacements, row.args[2]!, edit.level, where);
    }
  }
  return apply(text, replacements);
}

interface TimeRow {
  args: AsmArg[];
  lineIndex: number;
}

function readTimeRows(lines: CodeLine[], label: CodeLine): TimeRow[] {
  const rows: TimeRow[] = [];
  for (let i = lines.indexOf(label) + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.text.trim() === "") continue;
    const code = stripComment(line.text).trim();
    if (code === "") continue;
    if (LABEL_LINE.test(code)) break;
    rows.push({ args: argumentsOf(line, "TimeFishGroups"), lineIndex: line.lineIndex });
  }
  return rows;
}

export function patchTimeGroup(
  text: string,
  index: number,
  req: { day?: { species?: string; level?: number }; nite?: { species?: string; level?: number } },
): string {
  const lines = codeLines(text);
  const label = uniqueLabel(lines, "TimeFishGroups");
  const rows = readTimeRows(lines, label);
  const row = rows[index];
  if (!row || !Number.isInteger(index) || index < 0) {
    unsupported("TimeFishGroups", `row index ${index} is out of range (${rows.length} row(s))`);
  }
  if (
    row.args.length !== 4 ||
    !IDENT.test(row.args[0]!.text) ||
    !/^\d+$/.test(row.args[1]!.text) ||
    !IDENT.test(row.args[2]!.text) ||
    !/^\d+$/.test(row.args[3]!.text)
  ) {
    unsupported("TimeFishGroups", `line ${row.lineIndex + 1}: expected db <SPECIES>, <level>, <SPECIES>, <level>`);
  }
  const replacements = new Map<number, Replacement>();
  for (const [side, args] of [["day", [0, 1]], ["nite", [2, 3]]] as const) {
    const edit = req[side];
    if (!edit) continue;
    const where = `TimeFishGroups: line ${row.lineIndex + 1}`;
    if (edit.species !== undefined) {
      if (!IDENT.test(edit.species)) unsupported(where, "replacement species must be an identifier");
      setToken(replacements, row.args[args[0]]!, edit.species);
    }
    if (edit.level !== undefined) setNumericToken(replacements, row.args[args[1]]!, edit.level, where);
  }
  return apply(text, replacements);
}

export function patchFishGroupChance(text: string, groupIndex: number, percent: number): string {
  const lines = codeLines(text);
  const groupLabel = uniqueLabel(lines, "FishGroups");
  const calls = fishGroupCalls(text, groupLabel);
  const call = calls[groupIndex];
  if (!call || !Number.isInteger(groupIndex) || groupIndex < 0) {
    unsupported("FishGroups", `fishgroup index ${groupIndex} is out of range (${calls.length} group(s))`);
  }
  if (call.args.length !== 4) unsupported("FishGroups", `line ${call.lineIndex + 1}: "fishgroup" has ${call.args.length} argument(s), expected 4`);
  if (!THRESHOLD.test(call.args[0]!.text)) {
    unsupported("FishGroups", `line ${call.lineIndex + 1}: expected "<N> percent[ +/- k]" as the first argument`);
  }
  const replacements = new Map<number, Replacement>();
  setLeadingDigits(replacements, call.args[0]!, percent, `FishGroups: line ${call.lineIndex + 1}`);
  return apply(text, replacements);
}
