import { readGbaOpponents, readGbaParties, readGbaTrainerRows } from "./gbaTrainers.js";
import type { Span } from "./gbaTrainers.js";
import { GBA_TRAINER_SUFFIX_MAX } from "./trainerIds.js";

export interface GbaTextFile { path: string; text: string }
export interface AddGbaTrainerFiles {
  opponents: GbaTextFile;
  trainers: GbaTextFile;
  parties: GbaTextFile;
  trainersParty?: string;
}
export interface AddGbaMember {
  species: string; lvl: number; iv: number;
  heldItem?: string | null;
  moves?: string[] | null;
}
export interface AddGbaTrainerRequest {
  from: string;
  constant: string;
  name: string;
  party: AddGbaMember[];
}
export type GbaRefusalCode =
  "NO_TRAINER_SLOT" | "NAME_TAKEN" | "SOURCE_UNSUPPORTED" | "BAD_PARTY" | "UNSUPPORTED_LAYOUT" | "BAD_NAME";
export type AddGbaTrainerResult =
  | { ok: true; edits: { path: string; before: string; after: string }[]; newId: number; define: string; partyName: string }
  | { ok: false; code: GbaRefusalCode; message: string };

function refuse(code: GbaRefusalCode, message: string): AddGbaTrainerResult {
  return { ok: false, code, message };
}

function terminator(text: string): string { return text.includes("\r\n") ? "\r\n" : "\n"; }
function lineStart(text: string, offset: number): number { return text.lastIndexOf("\n", offset - 1) + 1; }

interface Replacement extends Span { text: string }

/** Descending offsets keep every splice relative to the original input. */
function splice(text: string, replacements: Replacement[]): string {
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, r.start) + r.text + text.slice(r.end);
  }
  return text;
}

function token(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && !/[\r\n]/.test(value) && pattern.test(value);
}

/** The reader gives the opening bracket; skip only trivia before its identifier. */
function designatorStart(text: string, open: number): number {
  let i = open + 1;
  while (i < text.length) {
    if (/\s/.test(text[i] ?? "")) { i++; continue; }
    if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return text.length;
      i = end + 2;
      continue;
    }
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i + 2);
      if (end === -1) return text.length;
      i = end + 1;
      continue;
    }
    break;
  }
  return i;
}

/** Re-read the candidate text before exposing any successful edits to the caller. */
export function checkGbaPostconditions(
  before: AddGbaTrainerFiles,
  after: AddGbaTrainerFiles,
  derived: { constant: string; partyName: string },
): string | undefined {
  const oldOpponents = readGbaOpponents(before.opponents.text);
  const opponents = readGbaOpponents(after.opponents.text);
  const count = oldOpponents.trainersCount;
  const max = oldOpponents.maxTrainersCount;
  if (count === null || max === null) return "original trainer counts are missing";
  if (opponents.trainers.find((trainer) => trainer.name === derived.constant)?.id !== count.value) {
    return "new trainer define must equal the old TRAINERS_COUNT";
  }
  if (opponents.trainersCount?.value !== count.value + 1) return "TRAINERS_COUNT must increment by one";
  if (opponents.maxTrainersCount?.value !== max.value) return "MAX_TRAINERS_COUNT must remain unchanged";
  const row = readGbaTrainerRows(after.trainers.text).rows.find((trainer) => trainer.constant === derived.constant);
  if (row?.fields?.partyArg !== derived.partyName) return "new trainer row must reference the new party";
  if (!readGbaParties(after.parties.text).parties.some((party) => party.name === derived.partyName)) {
    return "new party array is missing";
  }
  return undefined;
}

export function addGbaTrainer(files: AddGbaTrainerFiles, request: AddGbaTrainerRequest): AddGbaTrainerResult {
  if (files?.trainersParty !== undefined) {
    return refuse("UNSUPPORTED_LAYOUT", "trainers.party layouts are unsupported");
  }
  if (typeof files?.opponents?.text !== "string" || typeof files?.trainers?.text !== "string"
    || typeof files?.parties?.text !== "string" || typeof files.opponents.path !== "string"
    || typeof files.trainers.path !== "string" || typeof files.parties.path !== "string") {
    return refuse("UNSUPPORTED_LAYOUT", "Expected opponents, trainers and parties file text and string paths");
  }
  const opponents = readGbaOpponents(files.opponents.text);
  const count = opponents.trainersCount;
  const max = opponents.maxTrainersCount;
  if (count === null || max === null) {
    return refuse("UNSUPPORTED_LAYOUT", "TRAINERS_COUNT and MAX_TRAINERS_COUNT must be plain decimal defines");
  }
  if (!Number.isSafeInteger(count.value + 1) || !Number.isSafeInteger(max.value)) {
    return refuse("UNSUPPORTED_LAYOUT", "TRAINERS_COUNT + 1 and MAX_TRAINERS_COUNT must be safe integers");
  }
  if (!/^[ \t]*$/.test(files.opponents.text.slice(lineStart(files.opponents.text, count.span.start), count.span.start))) {
    return refuse("UNSUPPORTED_LAYOUT", "TRAINERS_COUNT must start its own line (a comment end or code precedes it)");
  }
  const trainers = readGbaTrainerRows(files.trainers.text);
  if (trainers.arrayCloseOffset === null) {
    return refuse("UNSUPPORTED_LAYOUT", "gTrainers has no recognised closing brace");
  }
  if (opponents.trainers.some((d) => d.id >= count.value)) {
    return refuse("UNSUPPORTED_LAYOUT", "An existing trainer id is at or above TRAINERS_COUNT");
  }
  const trainerText = files.trainers.text;
  const insertAt = lineStart(trainerText, trainers.arrayCloseOffset);
  const lastRow = trainers.rows.at(-1);
  if (!lastRow || lastRow.span.end > insertAt
    || !/^\s*$/.test(trainerText.slice(lastRow.span.end, insertAt))
    || !trainerText.slice(0, insertAt).trimEnd().endsWith(",")
    || !/^\s*$/.test(trainerText.slice(insertAt, trainers.arrayCloseOffset))) {
    return refuse("UNSUPPORTED_LAYOUT", "The last gTrainers row must end with a comma, followed only by whitespace and a closing }; on its own line");
  }
  if (count.value + 1 > max.value) {
    return refuse("NO_TRAINER_SLOT", `all spare trainer ids are used (TRAINERS_COUNT is ${count.value}, MAX_TRAINERS_COUNT is ${max.value}); raising MAX_TRAINERS_COUNT shifts every system and region flag, so do it by hand`);
  }
  if (!token(request?.constant, /^TRAINER_[A-Z0-9_]+$/)
    || request.constant.length - "TRAINER_".length > GBA_TRAINER_SUFFIX_MAX
    || typeof request?.name !== "string" || request.name.length < 1 || request.name.length > 10
    || /["\\\r\na-z$]/.test(request.name)) {
    return refuse("BAD_NAME", `Expected a TRAINER_ constant with 1..${GBA_TRAINER_SUFFIX_MAX} suffix characters and a safe upper case display name of 1..10 characters`);
  }
  const parties = readGbaParties(files.parties.text).parties;
  if (opponents.trainers.some((d) => d.name === request.constant)
    || opponents.opaque.some((d) => d.name === request.constant)
    || ["TRAINERS_COUNT", "MAX_TRAINERS_COUNT"].includes(request.constant)
    || trainers.rows.some((row) => row.constant === request.constant)) {
    return refuse("NAME_TAKEN", `Trainer constant ${request.constant} is already used`);
  }
  const partyNames = new Set([
    ...parties.map((party) => party.name),
    ...(files.parties.text.match(/[A-Za-z_]\w*/g) ?? []),
  ]);
  const base = "sParty_" + request.constant.slice("TRAINER_".length).split("_")
    .map((word) => (word[0] ?? "").toUpperCase() + word.slice(1).toLowerCase()).join("");
  let partyName = base;
  let suffix = 2;
  while (partyNames.has(partyName)) partyName = `${base}_${suffix++}`;
  if (typeof request.from !== "string") {
    return refuse("SOURCE_UNSUPPORTED", "Source trainer must be a row designator string");
  }
  const source = trainers.rows.find((row) => row.constant === request.from);
  if (!source || source.fields === null || source.opaque !== null) {
    return refuse("SOURCE_UNSUPPORTED", `Source trainer ${request.from} is missing or opaque`);
  }
  const rowStart = lineStart(trainerText, source.span.start);
  const constantStart = designatorStart(trainerText, source.span.start);
  if (!/^[ \t]*$/.test(trainerText.slice(rowStart, source.span.start))) {
    return refuse("SOURCE_UNSUPPORTED", "Source designator must be preceded only by spaces or tabs on its line");
  }
  const fields = source.fields;
  const sourceParty = parties.find((party) => party.name === fields.partyArg);
  if (!sourceParty || sourceParty.opaque !== null || sourceParty.kind === null) {
    return refuse("SOURCE_UNSUPPORTED", `Source party ${fields.partyArg} is missing, opaque or has an unsupported kind`);
  }
  if (fields.partyMacro !== sourceParty.kind) {
    return refuse("SOURCE_UNSUPPORTED", `Source row uses ${fields.partyMacro} but party ${fields.partyArg} is a ${sourceParty.kind} array`);
  }
  const hasItem = sourceParty.kind === "ITEM_DEFAULT_MOVES" || sourceParty.kind === "ITEM_CUSTOM_MOVES";
  const hasMoves = sourceParty.kind === "NO_ITEM_CUSTOM_MOVES" || sourceParty.kind === "ITEM_CUSTOM_MOVES";
  if (!Array.isArray(request.party) || request.party.length < 1 || request.party.length > 6) {
    return refuse("BAD_PARTY", "A party must have 1..6 members");
  }
  for (const member of request.party) {
    if (!member || !Number.isInteger(member.lvl) || member.lvl < 1 || member.lvl > 100
      || !Number.isInteger(member.iv) || member.iv < 0 || member.iv > 255
      || !token(member.species, /^[A-Z][A-Z0-9_]*$/)
      || (hasItem ? !token(member.heldItem, /^[A-Z][A-Z0-9_]*$/) : member.heldItem != null)
      || (hasMoves
        ? !Array.isArray(member.moves) || member.moves.length !== 4
          || !Array.from(member.moves).every((move) => token(move, /^[A-Z][A-Z0-9_]*$/))
        : member.moves != null)) {
      return refuse("BAD_PARTY", "Party members must have valid levels, IVs and identifiers, with items and moves matching the source kind");
    }
  }

  const oppText = files.opponents.text;
  const countLine = lineStart(oppText, count.span.start);
  const preceding = opponents.trainers.filter((d) => d.span.start < count.span.start).at(-1);
  let valueColumn = preceding
    ? preceding.valueSpan.start - lineStart(oppText, preceding.span.start)
    : count.valueSpan.start - countLine;
  // Opaque aliases have no value span in the reader, but still set alignment.
  for (const line of oppText.slice(0, countLine).split("\n").reverse()) {
    const match = /^[ \t]*#define[ \t]+TRAINER_\w+[ \t]+(?=\S)/.exec(line);
    if (match) {
      valueColumn = match[0].length;
      break;
    }
  }
  const define = `#define ${request.constant}`;
  const newDefine = define + " ".repeat(Math.max(1, valueColumn - define.length)) + count.value + terminator(oppText);
  const oppAfter = splice(oppText, [
    { ...count.valueSpan, text: String(count.value + 1) },
    { start: countLine, end: countLine, text: newDefine },
  ]);

  const relative = (span: Span, text: string): Replacement => ({
    start: span.start - rowStart, end: span.end - rowStart, text,
  });
  const newRow = splice(trainerText.slice(rowStart, source.span.end), [
    relative({ start: constantStart, end: constantStart + source.constant.length }, request.constant),
    relative(fields.trainerNameSpan, request.name),
    relative(fields.partyArgSpan, partyName),
  ]);
  const trainerAfter = splice(trainerText, [
    { start: insertAt, end: insertAt, text: newRow + terminator(trainerText) },
  ]);

  const lines = [`static const struct ${sourceParty.structName} ${partyName}[] = {`];
  for (const member of request.party) {
    lines.push("    {", `        .iv = ${member.iv},`, `        .lvl = ${member.lvl},`, `        .species = ${member.species},`);
    if (hasItem) lines.push(`        .heldItem = ${member.heldItem},`);
    if (hasMoves) lines.push(`        .moves = {${member.moves?.join(", ")}},`);
    lines.push("    },");
  }
  lines.push("};");
  const partyText = files.parties.text;
  const eol = terminator(partyText);
  const partyAfter = partyText + (partyText.endsWith(eol) ? "" : eol) + eol + lines.join(eol) + eol;
  const postcondition = checkGbaPostconditions(files, {
    opponents: { path: files.opponents.path, text: oppAfter },
    trainers: { path: files.trainers.path, text: trainerAfter },
    parties: { path: files.parties.path, text: partyAfter },
  }, { constant: request.constant, partyName });
  if (postcondition !== undefined) return refuse("UNSUPPORTED_LAYOUT", `Postcondition failed: ${postcondition}`);
  return {
    ok: true,
    edits: [
      { path: files.opponents.path, before: oppText, after: oppAfter },
      { path: files.trainers.path, before: trainerText, after: trainerAfter },
      { path: files.parties.path, before: partyText, after: partyAfter },
    ],
    newId: count.value,
    define: request.constant,
    partyName,
  };
}
