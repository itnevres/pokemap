/**
 * Lossless patchers for pokecrystal's headbutt/rock-smash data:
 * `data/wild/treemons.asm` (`TreeMons` pointer table + `db % , SPECIES, level`
 * common/rare lists) and `data/wild/treemon_maps.asm` (`treemon_map MAP,
 * TREEMON_SET_*` rows split between `TreeMonMaps` and `RockMonMaps`).
 *
 * Same contract as `./wildPatch.ts` (Plan 3 E18): pure functions of file text
 * plus a request, replace only the named token/digits, keep comments, tabs,
 * spacing, labels, line endings and the terminator state, and return the input
 * string itself for a no-op request. Anything the patcher cannot prove it
 * understands is refused as `WILD_UNSUPPORTED`, naming the label and the
 * 1-based line.
 */
import { codeLines, labelTail, scanCalls, stripComment, type AsmArg, type AsmCall, type CodeLine, type LabelTail } from "../load/asm.js";
import { WildPatchError } from "./wildPatch.js";

export { WildPatchError };

export type TreemonList = "common" | "rare";

export interface TreemonRowPatch {
  index: number;
  percent?: number;
  species?: string;
  level?: number;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LABEL_LINE = /^(\.?[A-Za-z_][A-Za-z0-9_]*)::?[ \t]*(?:;.*)?$/;

function refuse(subject: string, message: string): never {
  throw new WildPatchError("WILD_UNSUPPORTED", `${subject}: ${message}`);
}

function unsupported(subject: string, lineIndex: number, message: string): never {
  throw new WildPatchError("WILD_UNSUPPORTED", `${subject}: line ${lineIndex + 1}: ${message}`);
}

function notFound(subject: string, message: string): never {
  throw new WildPatchError("BLOCK_NOT_FOUND", `${subject}: ${message}`);
}

/** One `Label:`/`Label::` line, with its absolute byte span. */
interface Mark {
  name: string;
  lineIndex: number;
  start: number;
  end: number;
}

function marksOf(lines: CodeLine[]): Mark[] {
  const marks: Mark[] = [];
  for (const line of lines) {
    const match = LABEL_LINE.exec(line.text);
    if (match) marks.push({ name: match[1]!, lineIndex: line.lineIndex, start: line.start, end: line.end });
  }
  return marks;
}

/** A run of stacked labels plus the body line range they share (`bodyStartLine` inclusive, `bodyEndLine` exclusive). */
interface LabelGroup {
  marks: Mark[];
  bodyStartLine: number;
  bodyEndLine: number;
}

/**
 * Groups consecutive labels that are directly stacked (`LabelA:` then
 * `LabelB:` with only whitespace between), exactly as `labelSections` in
 * `../load/encounters.ts` does, so `TreeMonSet_City`/`TreeMonSet_Canyon`
 * resolve to the one shared list.
 */
function groupsOf(text: string, marks: Mark[]): LabelGroup[] {
  const groups: LabelGroup[] = [];
  let i = 0;
  while (i < marks.length) {
    let j = i;
    while (j + 1 < marks.length && text.slice(marks[j]!.end, marks[j + 1]!.start).trim() === "") j++;
    groups.push({
      marks: marks.slice(i, j + 1),
      bodyStartLine: marks[j]!.lineIndex + 1,
      bodyEndLine: j + 1 < marks.length ? marks[j + 1]!.lineIndex : Number.MAX_SAFE_INTEGER,
    });
    i = j + 1;
  }
  return groups;
}

/**
 * The `dw` labels of the `TreeMons` pointer table, in table order -- the same
 * rule `parseTreemonSets` uses: stop at the first non-`dw` line after the
 * table starts (`assert_table_length`), which excludes the post-assert
 * `dw TreeMonSet_City ; unused` duplicate.
 */
function treeMonsTail(text: string): LabelTail {
  try {
    return labelTail(text, "TreeMons");
  } catch {
    return notFound("TreeMons", "pointer table label not found");
  }
}

export function treemonSetLabels(text: string): string[] {
  const tail = treeMonsTail(text);
  const labels: string[] = [];
  let started = false;
  for (const rawLine of tail.text.split(/\r\n|\n/)) {
    const stripped = stripComment(rawLine).trim();
    if (stripped === "") continue;
    const dw = /^dw\s+(\S+)/.exec(stripped);
    if (dw) {
      labels.push(dw[1]!);
      started = true;
      continue;
    }
    if (started) break;
  }
  return labels;
}

interface SetSection {
  label: string;
  mark: Mark;
  body: CodeLine[];
}

/** Resolves one `TreeMons` set index to its label, unique label line, and body lines. */
function locateSet(text: string, setIndex: number): SetSection {
  const labels = treemonSetLabels(text);
  if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex >= labels.length) {
    refuse(`set ${setIndex}`, `set index is out of range 0..${labels.length - 1}`);
  }
  const label = labels[setIndex]!;
  const lines = codeLines(text);
  const marks = marksOf(lines);
  const found = marks.filter((mark) => mark.name === label);
  if (found.length === 0) notFound(label, "set label not found");
  if (found.length > 1) unsupported(label, found[1]!.lineIndex, "set label defined more than once");
  const group = groupsOf(text, marks).find((candidate) => candidate.marks.includes(found[0]!))!;
  const body = lines.filter((line) => line.lineIndex >= group.bodyStartLine && line.lineIndex < group.bodyEndLine);
  return { label, mark: found[0]!, body };
}

/**
 * Other set indexes whose data is the same list as `setIndex` (stacked labels,
 * or two `dw` entries naming the same label), ascending. Separate labels with
 * byte-identical but independent lists are NOT shared.
 */
export function treemonSharedSets(text: string, setIndex: number): number[] {
  const labels = treemonSetLabels(text);
  if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex >= labels.length) return [];
  const marks = marksOf(codeLines(text));
  const groups = groupsOf(text, marks);
  const groupOf = (name: string): LabelGroup | undefined => groups.find((group) => group.marks.some((mark) => mark.name === name));
  const target = groupOf(labels[setIndex]!);
  if (!target) return [];
  const shared: number[] = [];
  for (let index = 0; index < labels.length; index++) {
    if (index !== setIndex && groupOf(labels[index]!) === target) shared.push(index);
  }
  return shared;
}

/** One record's three argument spans (absolute in the file text). */
interface RecordArgs {
  percent: AsmArg;
  species: AsmArg;
  level: AsmArg;
}

function scanDb(line: CodeLine, label: string): AsmCall[] {
  try {
    return scanCalls(line.text, "db");
  } catch {
    return unsupported(label, line.lineIndex, "invalid db argument list");
  }
}

/** The `db` arguments of one line, absolute in the file text, or `null` for a non-`db` line. */
function dbArguments(line: CodeLine, label: string): AsmArg[] | null {
  const calls = scanDb(line, label);
  const call = calls[0];
  if (!call) return null;
  return call.args.map((arg) => ({ ...arg, start: arg.start + line.start, end: arg.end + line.start }));
}

/**
 * Reads one `db`-record list from `body` starting at `from`, through its
 * `db -1` terminator. Blank and comment-only lines are skipped untouched;
 * anything else that is not an exact 3-argument record or the exact `db -1`
 * terminator is refused.
 */
function parseList(label: string, body: CodeLine[], from: number, which: TreemonList, anchor: number): { records: RecordArgs[]; next: number } {
  const records: RecordArgs[] = [];
  for (let i = from; i < body.length; i++) {
    const line = body[i]!;
    if (stripComment(line.text).trim() === "") continue;
    const args = dbArguments(line, label);
    if (!args) unsupported(label, line.lineIndex, `expected a "db" line in the ${which} list`);
    if (args.length === 1 && args[0]!.text === "-1") return { records, next: i + 1 };
    if (args.length !== 3) {
      unsupported(label, line.lineIndex, `expected db <percent>, <SPECIES>, <level>, found ${args.length} argument(s)`);
    }
    const [percent, species, level] = args as [AsmArg, AsmArg, AsmArg];
    if (!/^\d+$/.test(percent.text) || !IDENT.test(species.text) || !/^\d+$/.test(level.text)) {
      unsupported(label, line.lineIndex, "expected db <decimal percent>, <SPECIES>, <decimal level>");
    }
    records.push({ percent, species, level });
  }
  unsupported(label, anchor, `the ${which} list has no "db -1" terminator`);
}

interface SetLists {
  common: RecordArgs[];
  rare: RecordArgs[] | null;
}

/** Parses a set's common list plus its optional rare list, refusing leftover data. */
function parseSetLists(label: string, body: CodeLine[], anchor: number): SetLists {
  const first = parseList(label, body, 0, "common", anchor);
  const hasRare = body.slice(first.next).some((line) => stripComment(line.text).trim() !== "");
  if (!hasRare) return { common: first.records, rare: null };
  const second = parseList(label, body, first.next, "rare", anchor);
  const leftover = body.slice(second.next).find((line) => stripComment(line.text).trim() !== "");
  if (leftover) unsupported(label, leftover.lineIndex, "unexpected data after the rare list");
  return { common: first.records, rare: second.records };
}

interface Replacement {
  start: number;
  end: number;
  value: string;
}

function numeric(value: number, label: string, lineIndex: number): string {
  if (!Number.isInteger(value) || value < 0) unsupported(label, lineIndex, "replacement must be a non-negative integer");
  return BigInt(value).toString();
}

function setNumeric(replacements: Map<number, Replacement>, arg: AsmArg, value: number, label: string, lineIndex: number): void {
  const rendered = numeric(value, label, lineIndex);
  const digits = /^\d+/.exec(arg.text)![0];
  // Preserve the original spelling (including leading zeroes) for equal values.
  replacements.set(arg.start, { start: arg.start, end: arg.start + digits.length, value: Number(digits) === value ? digits : rendered });
}

function apply(text: string, replacements: Map<number, Replacement>): string {
  let result = text;
  for (const replacement of [...replacements.values()].sort((a, b) => b.start - a.start)) {
    if (text.slice(replacement.start, replacement.end) === replacement.value) continue;
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  return result;
}

/**
 * Edits rows of one common/rare list of one `TreeMons` set. `index` is 0-based
 * among that list's records (the terminator is not a row); only the requested
 * digits/tokens of that line change. Duplicate indexes: last wins per field.
 */
export function patchTreemonList(text: string, setIndex: number, list: TreemonList, rows: TreemonRowPatch[]): string {
  const { label, mark, body } = locateSet(text, setIndex);
  const lists = parseSetLists(label, body, mark.lineIndex);
  const records = list === "common" ? lists.common : lists.rare;
  if (!records) unsupported(label, mark.lineIndex, `set has no ${list} list`);

  const replacements = new Map<number, Replacement>();
  for (const row of rows) {
    if (!Number.isInteger(row.index) || row.index < 0 || row.index >= records.length) {
      unsupported(label, mark.lineIndex, `row index ${row.index} is out of range 0..${records.length - 1}`);
    }
    const record = records[row.index]!;
    if (row.percent !== undefined) setNumeric(replacements, record.percent, row.percent, label, mark.lineIndex);
    if (row.species !== undefined) {
      if (!IDENT.test(row.species)) unsupported(label, mark.lineIndex, `species "${row.species}" is not an identifier`);
      replacements.set(record.species.start, { ...record.species, value: row.species });
    }
    if (row.level !== undefined) setNumeric(replacements, record.level, row.level, label, mark.lineIndex);
  }
  return apply(text, replacements);
}

/**
 * Replaces the second argument of the one `treemon_map` row for `mapId` in the
 * selected table. `TreeMonMaps` and `RockMonMaps` are split at the
 * `RockMonMaps:` label exactly as `parseTreemonMaps` splits them; a map const
 * matches by equality (never prefix), and a duplicate row in the same table is
 * refused rather than guessed.
 */
export function patchTreemonMap(text: string, table: "tree" | "rock", mapId: string, setConst: string): string {
  const rockLabel = /^RockMonMaps:/m.exec(text);
  if (table === "rock" && !rockLabel) notFound(mapId, "RockMonMaps table not found");
  const splitOffset = rockLabel ? rockLabel.index : text.length;

  let calls: AsmCall[];
  try {
    calls = scanCalls(text, "treemon_map");
  } catch {
    calls = refuse(mapId, "invalid treemon_map argument list");
  }
  const matches = calls
    .filter((call) => (table === "tree" ? call.lineStart < splitOffset : call.lineStart >= splitOffset))
    .filter((call) => call.args[0]?.text === mapId);
  if (matches.length === 0) notFound(mapId, `treemon_map row not found in the ${table} table`);
  if (matches.length > 1) unsupported(mapId, matches[0]!.lineIndex, "duplicate treemon_map rows for this map in one table");

  const call = matches[0]!;
  if (call.args.length !== 2) unsupported(mapId, call.lineIndex, `expected 2 arguments, found ${call.args.length}`);
  if (!IDENT.test(setConst)) unsupported(mapId, call.lineIndex, `set "${setConst}" is not an identifier`);
  const arg = call.args[1]!;
  const replacements = new Map<number, Replacement>();
  replacements.set(arg.start, { ...arg, value: setConst });
  return apply(text, replacements);
}
