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

/**
 * True when `<value> percent[ +/- k]` (the source's spelling of `raw`, with its
 * leading integer replaced by `value`) would leave the byte range 0..255. The
 * real operator is `N percent` = floor(N*255/100), so `100 percent + 1` is 256:
 * RGBDS truncates it to 0, the opposite of the request.
 */
export function thresholdOverflows(raw: string, value: number): boolean {
  const m = /^\d+\s*percent(?:\s*([+-])\s*(\d+))?$/.exec(raw.trim());
  if (!m) return false;
  const delta = m[1] ? (m[1] === "+" ? 1 : -1) * Number(m[2]) : 0;
  const resolved = Math.floor((value * 255) / 100) + delta;
  return resolved > 255 || resolved < 0;
}

/** Replaces only the leading integer digits of an argument, keeping any `percent`, `+ k`/`- k`, spacing and padding after them. */
function setLeadingDigits(replacements: Map<number, Replacement>, arg: AsmArg, value: number, where: string): void {
  const rendered = numeric(value, where);
  if (thresholdOverflows(arg.text, value)) {
    unsupported(where, `"${value}" does not fit "${arg.text}" in a byte (it would resolve outside 0..255)`);
  }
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

/** The reader's label regex (`labelSections` in `load/encounters.ts`): a label at column 0, optional trailing comment. */
const READER_LABEL = /^(\.?[A-Za-z_][A-Za-z0-9_]*)::?[ \t]*(?:;.*)?$/gm;

interface LabelRun {
  names: string[];
  bodyStartLine: number;
  /** Exclusive; `Infinity` for the last run in the file. */
  bodyEndLine: number;
}

/**
 * Label runs exactly as the reader groups them: two labels share one body only
 * when nothing but whitespace lies between them (a comment line between them
 * ends the run), and a body runs to the next label of any kind.
 */
function labelRuns(text: string): LabelRun[] {
  const marks: { name: string; start: number; end: number; lineIndex: number }[] = [];
  const re = new RegExp(READER_LABEL.source, READER_LABEL.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    marks.push({ name: m[1]!, start: m.index, end: m.index + m[0].length, lineIndex: text.slice(0, m.index).split("\n").length - 1 });
  }
  const runs: LabelRun[] = [];
  let i = 0;
  while (i < marks.length) {
    let j = i;
    while (j + 1 < marks.length && text.slice(marks[j]!.end, marks[j + 1]!.start).trim() === "") j++;
    runs.push({
      names: marks.slice(i, j + 1).map((mark) => mark.name),
      bodyStartLine: marks[j]!.lineIndex + 1,
      bodyEndLine: j + 1 < marks.length ? marks[j + 1]!.lineIndex : Number.POSITIVE_INFINITY,
    });
    i = j + 1;
  }
  return runs;
}

/** The run holding `label`; refuses unless the label is defined exactly once. */
function runOf(runs: LabelRun[], label: string): LabelRun {
  const matches = runs.filter((run) => run.names.includes(label));
  if (matches.length !== 1 || matches[0]!.names.filter((name) => name === label).length !== 1) notFound(label);
  return matches[0]!;
}

/**
 * Reads a rod list body (the reader's rule, see `labelRuns`): every `db` row
 * between the run's last label and the next label. Blank and comment-only
 * lines are skipped and never touched; any other non-`db` line refuses.
 */
function readRodRows(lines: CodeLine[], run: LabelRun, label: string): RodRow[] {
  const rows: RodRow[] = [];
  for (const line of lines) {
    if (line.lineIndex < run.bodyStartLine || line.lineIndex >= run.bodyEndLine) continue;
    const code = stripComment(line.text).trim();
    if (code === "") continue;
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

/** The local label a `fishgroup` call names for `rod`, or a refusal. */
function rodLabelOf(call: ReturnType<typeof scanCalls>[number], rod: RodKind): string {
  if (call.args.length !== 4) unsupported("FishGroups", `line ${call.lineIndex + 1}: "fishgroup" has ${call.args.length} argument(s), expected 4`);
  const label = call.args[ROD_INDEX[rod]]!.text;
  if (!/^\.[A-Za-z_][A-Za-z0-9_]*$/.test(label)) {
    unsupported("FishGroups", `line ${call.lineIndex + 1}: rod argument "${label}" is not a local label`);
  }
  return label;
}

/**
 * Every OTHER (group, rod) whose list is the same bytes as `groupIndex`'s `rod`
 * list: stacked labels (the reader's rule) or two `fishgroup` arguments naming
 * one label, in group then rod order. Byte-identical but separate lists are
 * NOT shared. Editing the list once changes all of them.
 */
export function fishSharedLists(text: string, groupIndex: number, rod: RodKind): { groupIndex: number; rod: RodKind }[] {
  const lines = codeLines(text);
  const calls = fishGroupCalls(text, uniqueLabel(lines, "FishGroups"));
  const call = calls[groupIndex];
  if (!call || !Number.isInteger(groupIndex) || groupIndex < 0) {
    unsupported("FishGroups", `fishgroup index ${groupIndex} is out of range (${calls.length} group(s))`);
  }
  const runs = labelRuns(text);
  const target = runOf(runs, rodLabelOf(call, rod));
  const shared: { groupIndex: number; rod: RodKind }[] = [];
  for (const [index, other] of calls.entries()) {
    if (other.args.length !== 4) continue;
    for (const kind of ["old", "good", "super"] as const) {
      if (index === groupIndex && kind === rod) continue;
      if (target.names.includes(other.args[ROD_INDEX[kind]]!.text)) shared.push({ groupIndex: index, rod: kind });
    }
  }
  return shared;
}

export function patchFishList(text: string, groupIndex: number, rod: RodKind, rows: FishRowPatch[]): string {
  const lines = codeLines(text);
  const groupLabel = uniqueLabel(lines, "FishGroups");
  const calls = fishGroupCalls(text, groupLabel);
  const call = calls[groupIndex];
  if (!call || !Number.isInteger(groupIndex) || groupIndex < 0) {
    unsupported("FishGroups", `fishgroup index ${groupIndex} is out of range (${calls.length} group(s))`);
  }
  const label = rodLabelOf(call, rod);
  const list = readRodRows(lines, runOf(labelRuns(text), label), label);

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
    const args = argumentsOf(line, "TimeFishGroups");
    // Every row is validated, as the reader does for the whole table.
    if (
      args.length !== 4 ||
      !IDENT.test(args[0]!.text) ||
      !/^\d+$/.test(args[1]!.text) ||
      !IDENT.test(args[2]!.text) ||
      !/^\d+$/.test(args[3]!.text)
    ) {
      unsupported("TimeFishGroups", `line ${line.lineIndex + 1}: expected db <SPECIES>, <level>, <SPECIES>, <level>`);
    }
    rows.push({ args, lineIndex: line.lineIndex });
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
