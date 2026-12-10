import { codeLines, stripComment } from "../gbc/load/asm.js";
import { checkPositions, readGbcClassBlocks, readGbcGroups, type GbcPartyKind } from "./gbcTrainers.js";
import { GBC_CLASS_MAX, GBC_TRAINER_NAME_MAX } from "./trainerIds.js";

const CONSTANTS_PATH = "constants/trainer_constants.asm";
const PARTIES_PATH = "data/trainers/parties.asm";
const POINTERS_PATH = "data/trainers/party_pointers.asm";

export interface AddGbcTrainerMember {
  level: number;
  species: string;
  item?: string;
  moves?: readonly string[];
}

export interface AddGbcTrainerRequest {
  /** The source trainer as `CLASS,NAME` (the id form `gbcOptions.ts` builds). */
  from: string;
  /** The new trainer's const, appended to the source's class. */
  constant: string;
  /** The trainer name shown in game (`db "NAME@"`). */
  name: string;
  party: AddGbcTrainerMember[];
}

export interface AddGbcTrainerEdit {
  path: string;
  before: string;
  after: string;
}

export type AddGbcTrainerCode = "NAME_TAKEN" | "SOURCE_UNSUPPORTED" | "INCONSISTENT_CLASS" | "BAD_PARTY" | "BAD_NAME";

export type AddGbcTrainerResult =
  | { ok: true; edits: AddGbcTrainerEdit[]; newId: string }
  | { ok: false; code: AddGbcTrainerCode; message: string };

const IDENT = /^[A-Z][A-Z0-9_]*$/;
// 1 to 10 characters (TRAINER_NAME_LENGTH); no quote, `@` or `;`, which would end the string or the line.
const DISPLAY_NAME = /^[A-Z0-9][A-Z0-9 .'-]{0,9}$/;

const refuse = (code: AddGbcTrainerCode, message: string): AddGbcTrainerResult => ({ ok: false, code, message });

/** `\r\n` when the text has any, else `\n` (detected per file). */
const eolOf = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

/** The party-member problem for this kind, or undefined when the member fits. */
function memberProblem(member: AddGbcTrainerMember | undefined, kind: GbcPartyKind, index: number): string | undefined {
  const where = `Party member ${index + 1}`;
  if (typeof member !== "object" || member === null) return `${where}: missing`;
  if (typeof member.level !== "number" || !Number.isInteger(member.level) || member.level < 1 || member.level > 100) {
    return `${where}: level must be a whole number from 1 to 100`;
  }
  if (typeof member.species !== "string" || !IDENT.test(member.species)) return `${where}: species is not a valid constant name`;
  const wantsItem = kind === "ITEM" || kind === "ITEM_MOVES";
  const wantsMoves = kind === "MOVES" || kind === "ITEM_MOVES";
  if (wantsItem) {
    if (typeof member.item !== "string" || !IDENT.test(member.item)) return `${where}: a ${kind} trainer needs an item constant`;
  } else if (member.item !== undefined) {
    return `${where}: a ${kind} trainer has no item field`;
  }
  if (wantsMoves) {
    // Index the four slots: `every` would skip the holes of a sparse array.
    const moves = member.moves;
    if (!Array.isArray(moves) || moves.length !== 4 || ![0, 1, 2, 3].every((i) => typeof moves[i] === "string" && IDENT.test(moves[i]!))) {
      return `${where}: a ${kind} trainer needs exactly 4 move constants (NO_MOVE allowed)`;
    }
  } else if (member.moves !== undefined) {
    return `${where}: a ${kind} trainer has no moves field`;
  }
  return undefined;
}

/**
 * The entries of the pointer table in order (PerfPlus `dba X`, pret `dw X`). An entry that is not a plain label still
 * counts, so it cannot shift the later ones. Any other code line than the table's own (label, `table_width`,
 * `assert_table_length`) may move entry positions (`REPT`, `IF`, a macro), so it is reported instead of guessed at.
 */
export function groupPointers(text: string): { entries: string[]; unknown?: string } {
  const entries: string[] = [];
  let unknown: string | undefined;
  for (const line of codeLines(text)) {
    const code = stripComment(line.text).trim();
    if (code === "") continue;
    const entry = /^(?:dba|dw)\s+(.+)$/.exec(code);
    if (entry) entries.push(entry[1]!.trim());
    else if (!/^(?:\w+::?|table_width\b.*|assert_table_length\b.*)$/.test(code)) unknown ??= code;
  }
  return unknown === undefined ? { entries } : { entries, unknown };
}

/** Every name a new trainer const must not reuse: `const X` / `DEF X` in `constants/*.asm` (as `gbcOptions.ts` reads them) and class names. */
function takenNames(files: Readonly<Record<string, string>>, classNames: string[]): Set<string> {
  const names = new Set(classNames);
  for (const [path, text] of Object.entries(files)) {
    if (!/^constants\/.*\.asm$/.test(path)) continue;
    for (const line of codeLines(text)) {
      const match = /^\s*(?:const\s+|DEF\s+)([A-Za-z_]\w*)\b/.exec(stripComment(line.text));
      if (match) names.add(match[1]!);
    }
  }
  return names;
}

/**
 * Adds a trainer to the class of an existing one: a `const` after the class's last const and a party after its
 * group's last trainer (spec N2). A pure function of the file text; the caller writes the edits. The kind of the
 * source is kept (N4) and its `TRAINERTYPE_*` text is copied verbatim. Everything outside the two insertions is
 * byte-identical.
 */
export function addGbcTrainer(files: Readonly<Record<string, string>>, request: AddGbcTrainerRequest): AddGbcTrainerResult {
  const constantsText = files[CONSTANTS_PATH];
  const partiesText = files[PARTIES_PATH];
  if (constantsText === undefined) return refuse("SOURCE_UNSUPPORTED", `Missing file ${CONSTANTS_PATH}: it lists the trainer classes and their constants, so no trainer can be added without it`);
  if (partiesText === undefined) return refuse("SOURCE_UNSUPPORTED", `Missing file ${PARTIES_PATH}: it holds the trainer parties, so no trainer can be added without it`);
  const pointersText = files[POINTERS_PATH];
  if (pointersText === undefined) return refuse("SOURCE_UNSUPPORTED", `Missing file ${POINTERS_PATH}: it is the only proof that trainer classes and party groups are in the same order, so no trainer can be added without it`);

  const parts = typeof request.from === "string" ? request.from.split(",") : [];
  const [className, sourceConst] = parts;
  const blocks = readGbcClassBlocks(constantsText);
  const classes = blocks.filter((block) => block.className !== "TRAINER_NONE");
  if (classes.filter((b) => b.className === className).length > 1) {
    return refuse("INCONSISTENT_CLASS", `Class ${className} is defined more than once`);
  }
  const classIndex = classes.findIndex((block) => block.className === className);
  const block = classes[classIndex];
  const sourceIndex = block?.consts.findIndex((c) => c.name === sourceConst) ?? -1;
  if (parts.length !== 2 || block === undefined || sourceIndex < 0) {
    return refuse("SOURCE_UNSUPPORTED", `Source trainer ${request.from} is not a trainer constant of a class`);
  }

  const groups = readGbcGroups(partiesText);
  const check = checkPositions(blocks, groups)[classIndex]!;
  const group = groups[classIndex];
  if (!check.ok || group === undefined) {
    return refuse("INCONSISTENT_CLASS", `Class ${block.className} cannot take a new trainer: ${check.reason ?? "no party group"}`);
  }
  // Pairing is by order, so the pointer table must confirm it (a reordered group would pass the counts).
  const { entries, unknown } = groupPointers(pointersText);
  if (unknown !== undefined) {
    return refuse("INCONSISTENT_CLASS", `${POINTERS_PATH} has a line this tool does not read (${unknown}), so the class order cannot be confirmed`);
  }
  if (entries.length !== groups.length || entries[classIndex] !== group.label) {
    return refuse("INCONSISTENT_CLASS", `Class ${block.className} expects ${group.label} at its place in ${POINTERS_PATH} (${entries.length} entries, ${groups.length} groups)`);
  }
  const source = group.trainers[sourceIndex]!;
  if (source.kind === null) {
    return refuse("SOURCE_UNSUPPORTED", `Source trainer ${request.from} cannot be copied: ${source.unsupported ?? "unsupported party"}`);
  }

  if (typeof request.constant !== "string" || !/^[A-Z0-9_]+$/.test(request.constant)
    || request.constant.length > GBC_TRAINER_NAME_MAX || block.className.length > GBC_CLASS_MAX) {
    return refuse("BAD_NAME", `The trainer constant must be 1..${GBC_TRAINER_NAME_MAX} upper case letters, digits and underscores, and its class at most ${GBC_CLASS_MAX} characters`);
  }
  if (typeof request.name !== "string" || !DISPLAY_NAME.test(request.name)) {
    return refuse("BAD_NAME", "The trainer name must be 1 to 10 upper case letters, digits, spaces or . ' -");
  }

  const party = request.party;
  if (!Array.isArray(party) || party.length < 1 || party.length > 6) {
    return refuse("BAD_PARTY", "A party has 1 to 6 members");
  }
  for (const [index, member] of party.entries()) {
    const problem = memberProblem(member, source.kind, index);
    if (problem) return refuse("BAD_PARTY", problem);
  }

  if (takenNames(files, blocks.map((b) => b.className)).has(request.constant)) {
    return refuse("NAME_TAKEN", `${request.constant} is already defined`);
  }

  const constEol = eolOf(constantsText);
  const partyEol = eolOf(partiesText);
  const constantLine = `${constEol}\tconst ${request.constant}`;
  const memberLines = party.map((member) =>
    `\tdb ${[member.level, member.species, ...(member.item !== undefined ? [member.item] : []), ...(member.moves ?? [])].join(", ")}`);
  const partyText = [
    "",
    "",
    `\t; ${block.className} (${group.trainers.length + 1})`,
    `\tdb "${request.name}@", ${source.typeText}`,
    ...memberLines,
    "\tdb -1 ; end",
  ].join(partyEol);

  const splice = (text: string, at: number, insert: string): string => text.slice(0, at) + insert + text.slice(at);
  return {
    ok: true,
    newId: `${block.className},${request.constant}`,
    edits: [
      { path: CONSTANTS_PATH, before: constantsText, after: splice(constantsText, block.lastEnd, constantLine) },
      { path: PARTIES_PATH, before: partiesText, after: splice(partiesText, group.lastEnd, partyText) },
    ],
  };
}
