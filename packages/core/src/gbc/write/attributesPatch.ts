import { scanCalls, type AsmCall } from "../load/asm.js";
import { GBC_DIRECTIONS, type GbcDirection } from "../edit/connections.js";

export type AttributesPatchCode = "NEIGHBOUR_UNSUPPORTED" | "EDGE_TAKEN" | "MAP_NOT_FOUND" | "MAP_EXISTS";

/** Refusal while patching `data/maps/attributes.asm`; the message names the map involved. */
export class AttributesPatchError extends Error {
  readonly code: AttributesPatchCode;
  constructor(code: AttributesPatchCode, message: string) {
    super(message);
    this.name = "AttributesPatchError";
    this.code = code;
  }
}

export interface NewConnection {
  direction: GbcDirection;
  targetName: string;
  targetConst: string;
  offset: number;
}

export interface NewAttributesEntry {
  name: string;
  constName: string;
  border: number;
  connections: NewConnection[];
}

export interface AttributesBlock {
  name: string;
  text: string;
}

interface BlockInfo {
  name: string;
  /** Absolute start of the block's raw text (its `map_attributes` line). */
  start: number;
  /** The block's `map_attributes` line, with each argument's exact byte span. */
  ma: AsmCall;
  /** The block's `connection` lines, in source order (macro bodies never reach `scanCalls`). */
  conns: AsmCall[];
}

/**
 * Every `map_attributes` block, delimited the way the loader reads the file:
 * a block starts at the first `map_attributes` line (outside `MACRO ...
 * ENDM` bodies) and runs to just before the next one, trailing blank lines
 * and comments included. Raw spans, so head + blocks rebuild the input.
 */
function analyze(text: string): BlockInfo[] {
  const mas = scanCalls(text, "map_attributes");
  const conns = scanCalls(text, "connection");
  return mas.map((ma, i) => {
    const end = i + 1 < mas.length ? mas[i + 1]!.lineStart : text.length;
    return {
      name: ma.args[0]?.text ?? "",
      start: ma.lineStart,
      ma,
      conns: conns.filter((c) => c.lineStart >= ma.lineStart && c.lineStart < end),
    };
  });
}

/**
 * Splits `data/maps/attributes.asm` text into the part before the first
 * block (the macro definitions live there) and one entry per block.
 * `head + blocks.map(b => b.text).join("")` is the input byte for byte,
 * whatever the line endings.
 */
export function sliceAttributes(text: string): { head: string; blocks: AttributesBlock[] } {
  const blocks = analyze(text);
  return {
    head: text.slice(0, blocks[0]?.start ?? text.length),
    blocks: blocks.map((b, i) => ({
      name: b.name,
      text: text.slice(b.start, i + 1 < blocks.length ? blocks[i + 1]!.start : text.length),
    })),
  };
}

/** The `flags` argument: `0` for none, else unique NORTH/SOUTH/WEST/EAST words (case-sensitive). Null when unsupported. */
const FLAG_OF_WORD = new Map<string, GbcDirection>([
  ["NORTH", "north"],
  ["SOUTH", "south"],
  ["WEST", "west"],
  ["EAST", "east"],
]);

function parseFlagWords(flagsText: string): Set<GbcDirection> | null {
  if (flagsText.trim() === "0") return new Set();
  const out = new Set<GbcDirection>();
  for (const raw of flagsText.split("|")) {
    const d = FLAG_OF_WORD.get(raw.trim());
    if (!d || out.has(d)) return null;
    out.add(d);
  }
  return out;
}

/**
 * Rule-2 recognition of a block's shape: `map_attributes` with 4 arguments
 * (the subject's form; a trailing comment is fine -- comments never reach the
 * args) or 3 (vanilla pret, no flags), flags that parse, 4-argument
 * `connection` lines whose direction words name a GBC direction
 * (case-insensitively -- see the loop below), and, when there are flags, the
 * connection set equal to the flags set. Null when recognised, else the reason for a
 * NEIGHBOUR_UNSUPPORTED message.
 */
function unsupportedReason(block: BlockInfo): string | null {
  const argc = block.ma.args.length;
  if (argc !== 3 && argc !== 4) {
    return "map_attributes line must have 3 (Name, CONST, border) or 4 (Name, CONST, border, flags) arguments";
  }
  // Vanilla pret takes 3: its `connection` macro builds the direction set, so
  // there is no flags text to keep in step. The subject's 4-argument form is
  // checked against its connection lines below.
  let flags: Set<GbcDirection> | null = null;
  if (argc === 4) {
    const flagsText = block.ma.args[3]!.text;
    flags = parseFlagWords(flagsText);
    if (!flags) return `unsupported connection flags "${flagsText.trim()}"`;
  }
  const dirs = new Set<GbcDirection>();
  for (const c of block.conns) {
    if (c.args.length !== 4) return "connection line must have exactly 4 arguments";
    // Case-insensitive like the loader (`dir.trim().toLowerCase()`): the corpus
    // is read through parseMapAttributes, so a block is only patchable if this
    // sees the same directions it does.
    const d = c.args[0]!.text.toLowerCase();
    if (!(GBC_DIRECTIONS as readonly string[]).includes(d)) return `unsupported connection direction "${c.args[0]!.text}"`;
    dirs.add(d as GbcDirection);
  }
  if (flags && (dirs.size !== flags.size || [...dirs].some((d) => !flags.has(d)))) {
    return "connection lines do not match the map_attributes flags";
  }
  return null;
}

/** The terminator at `at`, or null for a final line with no terminator. */
function terminatorAt(text: string, at: number): string | null {
  if (text[at] === "\r" && text[at + 1] === "\n") return "\r\n";
  if (text[at] === "\n") return "\n";
  return null;
}

/**
 * Splices `newLines` into `text` directly after `anchor`'s line. Each new
 * line takes `eol`; an anchor that is the file's last line with no terminator
 * is terminated with `eol` instead and the LAST new line stays unterminated,
 * so a file that never ended with a newline still doesn't.
 */
function insertAfter(text: string, anchor: AsmCall, newLines: string[], eol: string): string {
  const term = terminatorAt(text, anchor.lineEnd);
  if (term) {
    const at = anchor.lineEnd + term.length;
    return text.slice(0, at) + newLines.map((l) => l + eol).join("") + text.slice(at);
  }
  // `lineEnd` can sit before a lone trailing `\r` (the loader trims it); keep it.
  return text.slice(0, anchor.lineEnd) + eol + newLines.join(eol) + text.slice(anchor.lineEnd);
}

/** A block's indent and line ending both come from its `map_attributes` line, so edits match the block, not the caller. */
function lineStyle(text: string, ma: AsmCall): { indent: string; eol: string } {
  return {
    indent: /^\s*/.exec(text.slice(ma.lineStart, ma.lineEnd))![0],
    eol: terminatorAt(text, ma.lineEnd) ?? "\n",
  };
}

/** An asm symbol: the only text safe to splice into a generated line (no commas, `;`, spaces or newlines). */
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertIdent(what: string, value: string): void {
  if (!IDENT.test(value)) throw new RangeError(`${what} must be an asm identifier, got ${JSON.stringify(value)}`);
}

function assertNewConnection(c: NewConnection): void {
  if (!(GBC_DIRECTIONS as readonly string[]).includes(c.direction)) {
    throw new RangeError(`connection direction must be north, south, west or east, got ${JSON.stringify(c.direction)}`);
  }
  assertIdent("connection target name", c.targetName);
  assertIdent("connection target const", c.targetConst);
  if (!Number.isSafeInteger(c.offset)) throw new RangeError(`connection offset must be a safe integer, got ${c.offset}`);
}

/**
 * Adds one `connection` line to a map's block: the flags argument becomes the
 * union in canonical order (the rest of the line untouched) and the new line
 * lands where connection lines stay in north, south, west, east order --
 * before the first later-direction line, else after the last one, else right
 * after the `map_attributes` line. Everything outside the block's flags text
 * and the one inserted line is byte-identical.
 */
export function addGbcConnection(text: string, neighbourName: string, conn: NewConnection): string {
  assertNewConnection(conn);
  const block = analyze(text).find((b) => b.name === neighbourName);
  if (!block) {
    throw new AttributesPatchError("MAP_NOT_FOUND", `map "${neighbourName}": no map_attributes block in data/maps/attributes.asm`);
  }
  const unsupported = unsupportedReason(block);
  if (unsupported) throw new AttributesPatchError("NEIGHBOUR_UNSUPPORTED", `map "${neighbourName}": ${unsupported}`);
  // Case-insensitive for the same reason as `unsupportedReason`: the loader
  // lowercases, so a direction is taken whatever case the source wrote.
  if (block.conns.some((c) => c.args[0]!.text.toLowerCase() === conn.direction)) {
    throw new AttributesPatchError("EDGE_TAKEN", `map "${neighbourName}": already has a ${conn.direction} connection`);
  }

  const { indent, eol } = lineStyle(text, block.ma);
  const newLine = `${indent}connection ${conn.direction}, ${conn.targetName}, ${conn.targetConst}, ${conn.offset}`;

  const rank = (d: string): number => (GBC_DIRECTIONS as readonly string[]).indexOf(d);
  const later = block.conns.find((c) => rank(c.args[0]!.text.toLowerCase()) > rank(conn.direction));
  // Insert before the flags splice: every insertion offset is past the flags
  // argument's span, so the original arg spans stay valid in the edited text.
  let out = later
    ? text.slice(0, later.lineStart) + newLine + eol + text.slice(later.lineStart)
    : insertAfter(text, block.conns[block.conns.length - 1] ?? block.ma, [newLine], eol);

  const flagsArg = block.ma.args[3];
  if (!flagsArg) return out; // 3-argument (pret) block: the connection line is the whole edit
  const flags = parseFlagWords(flagsArg.text)!; // shape check passed
  const union = GBC_DIRECTIONS.filter((d) => d === conn.direction || flags.has(d))
    .map((d) => d.toUpperCase())
    .join(" | ");
  out = out.slice(0, flagsArg.start) + union + out.slice(flagsArg.end);
  return out;
}

/**
 * Inserts one whole block (a blank separator, the `map_attributes` line, then
 * its `connection` lines in canonical direction order) directly after the
 * anchor block's last connection line -- or its `map_attributes` line when it
 * has none -- before the blank lines/comments that followed it. The new
 * `map_attributes` line copies the anchor's arity (4 arguments with a flags
 * set, or vanilla pret's 3). The anchor must be a recognised shape
 * (`NEIGHBOUR_UNSUPPORTED` otherwise); blocks elsewhere in the file are never
 * validated.
 */
export function addMapAttributes(text: string, afterMapName: string | null, entry: NewAttributesEntry): string {
  assertIdent("map name", entry.name);
  assertIdent("map const", entry.constName);
  if (!Number.isInteger(entry.border) || entry.border < 0 || entry.border > 0xff) {
    throw new RangeError(`border block must be an integer 0..255, got ${entry.border}`);
  }
  for (const c of entry.connections) assertNewConnection(c);
  const blocks = analyze(text);
  const anchor = afterMapName === null ? blocks[blocks.length - 1] : blocks.find((b) => b.name === afterMapName);
  if (!anchor) {
    throw new AttributesPatchError(
      "MAP_NOT_FOUND",
      afterMapName === null
        ? `map "${entry.name}": cannot insert after the last block -- data/maps/attributes.asm has no map_attributes block`
        : `map "${afterMapName}": no map_attributes block in data/maps/attributes.asm`,
    );
  }
  const unsupported = unsupportedReason(anchor);
  if (unsupported) throw new AttributesPatchError("NEIGHBOUR_UNSUPPORTED", `map "${anchor.name}": ${unsupported}`);
  if (blocks.some((b) => b.name === entry.name)) {
    throw new AttributesPatchError("MAP_EXISTS", `map "${entry.name}": already has a map_attributes block`);
  }
  // Connections resolve by const, so a repeated const would silently re-point every link to it.
  if (blocks.some((b) => b.ma.args[1]?.text === entry.constName)) {
    throw new AttributesPatchError("MAP_EXISTS", `map "${entry.name}": const ${entry.constName} is already used by a map_attributes block`);
  }
  const dirs = new Set<GbcDirection>();
  for (const c of entry.connections) {
    if (dirs.has(c.direction)) {
      throw new AttributesPatchError("EDGE_TAKEN", `map "${entry.name}": duplicate ${c.direction} connection`);
    }
    dirs.add(c.direction);
  }

  const { indent, eol } = lineStyle(text, anchor.ma);
  // One metatile id, so two hex digits is the whole value space.
  const hex = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
  const flags = dirs.size === 0 ? "0" : GBC_DIRECTIONS.filter((d) => dirs.has(d)).map((d) => d.toUpperCase()).join(" | ");
  const connLines = GBC_DIRECTIONS.flatMap((d) =>
    entry.connections
      .filter((c) => c.direction === d)
      .map((c) => `${indent}connection ${c.direction}, ${c.targetName}, ${c.targetConst}, ${c.offset}`),
  );
  const flagsPart = anchor.ma.args.length === 4 ? `, ${flags}` : "";
  const newLines = ["", `${indent}map_attributes ${entry.name}, ${entry.constName}, $${hex(entry.border)}${flagsPart}`, ...connLines];
  return insertAfter(text, anchor.conns[anchor.conns.length - 1] ?? anchor.ma, newLines, eol);
}
