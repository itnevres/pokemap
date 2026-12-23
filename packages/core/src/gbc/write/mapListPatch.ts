/**
 * Pure patchers that add one map to Crystal's shared map lists. Text in, text
 * out: only whole lines are inserted, every other byte stays. `attributes.asm`
 * has its own patcher (`addMapAttributes`). Order inside a group is positional
 * in `map_constants.asm` and `maps.asm`; a shape not recognised is refused.
 */
import { codeLines, stripComment, type CodeLine } from "../load/asm.js";
import { insertLineAfter } from "./asmSplice.js";

export type MapListPatchCode = "UNKNOWN_GROUP" | "MAP_EXISTS" | "MAP_NOT_FOUND" | "UNRECOGNISED_SHAPE";

/** Refusal while patching a shared map list; the message names the file and the map. */
export class MapListPatchError extends Error {
  readonly code: MapListPatchCode;
  constructor(code: MapListPatchCode, message: string) {
    super(message);
    this.name = "MapListPatchError";
    this.code = code;
  }
}

const FILES = {
  constants: "constants/map_constants.asm",
  maps: "data/maps/maps.asm",
  blocks: "data/maps/blocks.asm",
  scripts: "data/maps/scripts.asm",
  attributes: "data/maps/attributes.asm",
} as const;

export interface NewMapConstant {
  constName: string;
  width: number;
  height: number;
}

/** The arguments of one `map` line, in macro order. */
export interface NewMapHeader {
  name: string;
  tileset: string;
  environment: string;
  landmark: string;
  music: string;
  phoneFlag: string;
  palette: string;
  fishGroup: string;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertIdent(what: string, value: string): void {
  if (!IDENT.test(value)) throw new RangeError(`${what} must be an asm identifier, got ${JSON.stringify(value)}`);
}

function refuse(code: MapListPatchCode, file: string, map: string, why: string): never {
  throw new MapListPatchError(code, `${file}: map "${map}": ${why}`);
}

/** Code lines with comments removed and surrounding blanks trimmed. */
const bare = (l: CodeLine): string => stripComment(l.text).trim();

/** Inserts `newLines` after `anchor`; last first, so each lands directly under the anchor. */
function insertLines(text: string, anchor: CodeLine, newLines: string[], file: string, map: string): string {
  // An entry added inside `IF ... ENDC` would vanish when the condition is false.
  let depth = 0;
  for (const line of codeLines(text)) {
    if (line.end > anchor.end) break;
    if (/^IF\b/i.test(bare(line))) depth++;
    else if (/^ENDC\b/i.test(bare(line))) depth--;
  }
  if (depth !== 0) refuse("UNRECOGNISED_SHAPE", file, map, "the insertion point is inside an IF block");
  return newLines.reduceRight((out, line) => insertLineAfter(out, anchor.end, line), text);
}

const indentOf = (line: string): string => /^\s*/.exec(line)![0];

/**
 * Keeps `value` ending in the column the sibling's value ended in (`shift` is
 * how far the text before it moved). A gap holding tabs is copied as it is.
 */
function align(gap: string, sibling: string, value: string, shift = 0): string {
  if (!/^ *$/.test(gap)) return gap + value;
  const width = gap.length + sibling.length - value.length - shift;
  return " ".repeat(Math.max(width, gap ? 1 : 0)) + value;
}

const MAP_CONST_LINE = /^(\s*map_const\s+)([A-Za-z_]\w*),([ \t]*)(\w+),([ \t]*)(\w+)(?:([ \t]*;)([ \t]*)(\d+))?([ \t]*)$/;

/** Appends `map_const NAME, w, h [; n]` after the last `map_const` of the 1-based `group`. */
export function addMapConstant(text: string, group: number, entry: NewMapConstant): string {
  const { constName, width, height } = entry;
  assertIdent("map const", constName);
  for (const n of [width, height]) {
    if (!Number.isInteger(n) || n < 1 || n > 0xff) throw new RangeError(`map size must be an integer 1..255, got ${n}`);
  }
  const file = FILES.constants;
  const lines = codeLines(text);
  if (lines.some((l) => new RegExp(`^map_const\\s+${constName}\\s*,`).test(bare(l)))) {
    refuse("MAP_EXISTS", file, constName, "already has a map_const line");
  }
  const starts = lines.flatMap((l, i) => (/^newgroup\b/.test(bare(l)) ? [i] : []));
  if (starts.some((i) => bare(lines[i]!) === "newgroup")) refuse("UNRECOGNISED_SHAPE", file, constName, "newgroup with no name");
  const start = starts[group - 1];
  if (start === undefined) refuse("UNKNOWN_GROUP", file, constName, `there is no map group ${group}`);

  const siblings: CodeLine[] = [];
  let closed = false;
  for (const line of lines.slice(start + 1)) {
    const code = bare(line);
    if (code === "endgroup") {
      closed = true;
      break;
    }
    if (code === "") continue;
    if (!/^map_const\b/.test(code)) refuse("UNRECOGNISED_SHAPE", file, constName, `unexpected line in group ${group}: "${code}"`);
    siblings.push(line);
  }
  const sibling = siblings[siblings.length - 1];
  if (!closed || !sibling) refuse("UNRECOGNISED_SHAPE", file, constName, `group ${group} has no map_const lines closed by endgroup`);

  // `map_id` emits the map number as one byte.
  if (siblings.length >= 0xff) refuse("UNRECOGNISED_SHAPE", file, constName, `group ${group} is full (255 maps)`);

  const parsed = siblings.map((l, i) => {
    const m = MAP_CONST_LINE.exec(l.text);
    if (!m) refuse("UNRECOGNISED_SHAPE", file, constName, `unexpected map_const line "${l.text.trim()}"`);
    if (m[9] !== undefined && Number(m[9]) !== i + 1) {
      refuse("UNRECOGNISED_SHAPE", file, constName, `id comment ${m[9]} is not the position ${i + 1} in group ${group}`);
    }
    return m;
  });
  const [, head, name, gapW, w, gapH, h, semi, gapId, id, tail] = parsed[parsed.length - 1]!;
  const comment = id === undefined ? "" : semi! + align(gapId!, id, String(siblings.length + 1));
  const line =
    `${head}${constName},${align(gapW!, w!, String(width), constName.length - name!.length)},` +
    `${align(gapH!, h!, String(height))}${comment}${tail}`;
  return insertLines(text, sibling, [line], file, constName);
}

/** Appends a `map` line after the last `map` line of the 1-based `group` (the order of `MapGroupPointers`). */
export function addMapHeader(text: string, group: number, header: NewMapHeader): string {
  const { name, tileset, environment, landmark, music, phoneFlag, palette, fishGroup } = header;
  const args = [name, tileset, environment, landmark, music, phoneFlag, palette, fishGroup];
  assertIdent("map name", name);
  // The others may be expressions (`MUSIC_A | MUSIC_B`), so only line structure is guarded.
  for (const a of args) {
    if (a === "" || a.trim() !== a || /[,;\r\n]/.test(a)) {
      throw new RangeError(`map header argument must be one trimmed value, got ${JSON.stringify(a)}`);
    }
  }
  const file = FILES.maps;
  const lines = codeLines(text);
  if (lines.some((l) => new RegExp(`^map\\s+${name}\\s*,`).test(bare(l)))) {
    refuse("MAP_EXISTS", file, name, "already has a map line");
  }

  const table = lines.findIndex((l) => bare(l) === "MapGroupPointers::");
  if (table === -1) refuse("UNRECOGNISED_SHAPE", file, name, "no MapGroupPointers table");
  const labels: string[] = [];
  for (const line of lines.slice(table + 1)) {
    const code = bare(line);
    if (/^\w+::?$/.test(code)) break;
    const dw = /^dw\s+(\w+)$/.exec(code);
    if (dw) labels.push(dw[1]!);
    else if (code !== "" && !/^(table_width|assert_table_length)\b/.test(code)) {
      refuse("UNRECOGNISED_SHAPE", file, name, `unexpected line in MapGroupPointers: "${code}"`);
    }
  }
  if (labels.length === 0) refuse("UNRECOGNISED_SHAPE", file, name, "MapGroupPointers has no dw lines");
  if (new Set(labels).size !== labels.length) refuse("UNRECOGNISED_SHAPE", file, name, "MapGroupPointers repeats a label");
  const label = labels[group - 1];
  if (label === undefined) refuse("UNKNOWN_GROUP", file, name, `there is no map group ${group}`);
  const start = lines.findIndex((l) => bare(l) === `${label}:`);
  if (start === -1) refuse("UNRECOGNISED_SHAPE", file, name, `no "${label}:" label`);

  let sibling: CodeLine | undefined;
  let count = 0;
  for (const line of lines.slice(start + 1)) {
    const code = bare(line);
    if (/^MapGroup_\w+::?$|^(SECTION|ENDSECTION)\b/.test(code)) break;
    if (/^map\s/.test(code)) {
      const given = code.slice(3).split(",").map((a) => a.trim());
      if (given.length !== args.length || given.includes("")) refuse("UNRECOGNISED_SHAPE", file, name, `unexpected map line "${code}"`);
      sibling = line;
      count++;
    } else if (code !== "" && !/^(table_width|assert_table_length)\b/.test(code)) {
      refuse("UNRECOGNISED_SHAPE", file, name, `unexpected line under ${label}: "${code}"`);
    }
  }
  if (!sibling) refuse("UNRECOGNISED_SHAPE", file, name, `${label} has no map lines`);
  if (count >= 0xff) refuse("UNRECOGNISED_SHAPE", file, name, `group ${group} is full (255 maps)`);
  return insertLines(text, sibling, [`${indentOf(sibling.text)}map ${args.join(", ")}`], file, name);
}

const blocksLabel = (name: string): RegExp => new RegExp(`^${name}_Blocks::?$`);
const scriptInclude = (name: string): string => `INCLUDE "maps/${name}.asm"`;
const isScriptInclude = (code: string, name: string): boolean => new RegExp(`^INCLUDE\\s+"maps/${name}\\.asm"$`).test(code);

/**
 * The map after which a new entry goes in `blocks.asm`, `scripts.asm` or
 * `attributes.asm`: the group's last map when the file has an entry for it,
 * otherwise null (the end of the file).
 */
export function pickAnchorMap(
  text: string,
  file: "blocks" | "scripts" | "attributes",
  lastGroupMap: string,
): string | null {
  assertIdent("map name", lastGroupMap);
  const has = {
    blocks: (code: string) => blocksLabel(lastGroupMap).test(code),
    scripts: (code: string) => isScriptInclude(code, lastGroupMap),
    attributes: (code: string) => new RegExp(`^map_attributes\\s+${lastGroupMap}\\s*,`).test(code),
  }[file];
  return codeLines(text).some((l) => has(bare(l))) ? lastGroupMap : null;
}

// For a null anchor, "end of the file" is after the last entry: pret closes its
// last SECTION with ENDSECTION, and data appended below that leaves the section.

/** Adds `<Name>_Blocks:` and its `INCBIN` after `afterMapName`'s entry, or after the last INCBIN for null. */
export function addMapBlocks(text: string, afterMapName: string | null, name: string): string {
  assertIdent("map name", name);
  const file = FILES.blocks;
  const lines = codeLines(text);
  // The label may share its line with the data (`X_Blocks: INCBIN ...`).
  if (lines.some((l) => new RegExp(`^${name}_Blocks:`).test(bare(l)))) refuse("MAP_EXISTS", file, name, `already has a ${name}_Blocks label`);
  const isIncbin = (l: CodeLine): boolean => /^INCBIN\s+"[^"]*"$/.test(bare(l));

  let anchor: CodeLine | undefined;
  if (afterMapName === null) {
    anchor = lines.filter((l) => /^INCBIN\b/.test(bare(l))).pop();
    if (!anchor) refuse("UNRECOGNISED_SHAPE", file, name, "no INCBIN line to append after");
  } else {
    assertIdent("map name", afterMapName);
    const at = lines.findIndex((l) => blocksLabel(afterMapName).test(bare(l)));
    if (at === -1) refuse("MAP_NOT_FOUND", file, afterMapName, `no ${afterMapName}_Blocks label`);
    // Stacked labels share one INCBIN.
    anchor = lines.slice(at + 1).find((l) => !/^(\w+::?)?$/.test(bare(l)));
    if (!anchor || !isIncbin(anchor)) refuse("UNRECOGNISED_SHAPE", file, afterMapName, "the label is not followed by an INCBIN");
  }
  // Whatever follows must start something new: more data here belongs to the anchor's entry.
  const next = lines.slice(lines.indexOf(anchor) + 1).find((l) => bare(l) !== "");
  if (next && !/^(\w+_Blocks::?$|SECTION\b|ENDSECTION\b)/.test(bare(next))) {
    refuse("UNRECOGNISED_SHAPE", file, afterMapName ?? name, `the entry continues with "${bare(next)}"`);
  }
  return insertLines(text, anchor, ["", `${name}_Blocks:`, `${indentOf(anchor.text)}INCBIN "maps/${name}.blk"`], file, name);
}

/** Adds the map's script `INCLUDE` after `afterMapName`'s, or after the last map INCLUDE for null. */
export function addMapScript(text: string, afterMapName: string | null, name: string): string {
  assertIdent("map name", name);
  const file = FILES.scripts;
  const lines = codeLines(text);
  if (lines.some((l) => isScriptInclude(bare(l), name))) refuse("MAP_EXISTS", file, name, "already included");

  let anchor: CodeLine | undefined;
  if (afterMapName === null) {
    anchor = lines.filter((l) => /^INCLUDE\s+"maps\/[^"]*"$/.test(bare(l))).pop();
    if (!anchor) refuse("UNRECOGNISED_SHAPE", file, name, "no map INCLUDE line to append after");
  } else {
    assertIdent("map name", afterMapName);
    anchor = lines.find((l) => isScriptInclude(bare(l), afterMapName));
    if (!anchor) refuse("MAP_NOT_FOUND", file, afterMapName, "no INCLUDE line");
  }
  return insertLines(text, anchor, [`${indentOf(anchor.text)}${scriptInclude(name)}`], file, name);
}
