import { NUM_WATER_SLOTS } from "../load/encounters.js";
import { codeLines, scanCalls, stripComment, type AsmArg, type CodeLine } from "../load/asm.js";

export class WildPatchError extends Error {
  constructor(readonly code: "WILD_UNSUPPORTED" | "BLOCK_NOT_FOUND", message: string) {
    super(message);
    this.name = "WildPatchError";
  }
}

export type TimeOfDay = "morn" | "day" | "nite";

export interface SlotPatch {
  slot: number;
  level?: number;
  species?: string;
}

const TIMES: readonly TimeOfDay[] = ["morn", "day", "nite"];
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER = /^(def_grass_wildmons|def_water_wildmons|map_id)(?:\s+|$)/;

function unsupported(mapId: string, line: CodeLine, message: string): never {
  throw new WildPatchError("WILD_UNSUPPORTED", `${mapId}: line ${line.lineIndex + 1}: ${message}`);
}

function argumentsOf(line: CodeLine, mapId: string): AsmArg[] {
  try {
    const call = scanCalls(line.text, "db")[0];
    if (call) return call.args.map((arg) => ({ ...arg, start: arg.start + line.start, end: arg.end + line.start }));
  } catch {
    unsupported(mapId, line, "invalid db argument list");
  }
  return unsupported(mapId, line, "expected a db line");
}

function locateBlock(text: string, mapId: string, kind: "grass" | "water", swarm: boolean) {
  const lines = codeLines(text);
  const headers = kind === "water" ? ["def_water_wildmons", "map_id"] : swarm ? ["map_id"] : ["def_grass_wildmons", "map_id"];
  const matches = lines.filter((line) => {
    const code = stripComment(line.text).trim();
    const header = HEADER.exec(code);
    if (header === null || !headers.includes(header[1]!)) return false;
    const args = code.slice(header[0].length).split(",").map((arg) => arg.trim());
    if (args.length !== 1 || args[0] === "") {
      unsupported(args.find((arg) => arg !== "") ?? code, line, "expected exactly one non-empty header argument");
    }
    return args[0] === mapId;
  });
  if (matches.length === 0) throw new WildPatchError("BLOCK_NOT_FOUND", `${mapId}: wild block not found`);
  const header = matches[0]!;
  if (matches.length !== 1) unsupported(mapId, header, "duplicate wild block headers");

  const body: CodeLine[] = [];
  for (let i = lines.indexOf(header) + 1; i < lines.length; i++) {
    const line = lines[i]!;
    const code = stripComment(line.text).trim();
    if (code === "") continue;
    if (HEADER.test(code) || new RegExp(`^end_${kind}_wildmons(?:\\s|$)`).test(code) || /^db\s+-1\s*$/.test(code)) break;
    body.push(line);
  }
  const rateLine = body[0];
  if (!rateLine) unsupported(mapId, header, "missing rates line");
  const rates = argumentsOf(rateLine, mapId);
  if (rates.length !== (kind === "grass" ? 3 : 1) || rates.some((arg) => !/^\d+\s+percent$/.test(arg.text))) {
    unsupported(mapId, rateLine, "expected literal N percent rate arguments");
  }
  const slotLines = body.slice(1);
  const slotCount = kind === "grass" ? 21 : NUM_WATER_SLOTS;
  if (slotLines.length !== slotCount) {
    unsupported(mapId, slotLines[slotCount] ?? slotLines[slotLines.length - 1] ?? rateLine, `expected exactly ${slotCount} slot lines, found ${slotLines.length}`);
  }
  const slots = slotLines.map((line) => {
    const args = argumentsOf(line, mapId);
    if (args.length !== 2 || !/^\d+$/.test(args[0]!.text) || !IDENT.test(args[1]!.text)) {
      unsupported(mapId, line, "expected db <decimal level>, <SPECIES>");
    }
    return args;
  });
  return { header, rates, slots };
}

interface Replacement { start: number; end: number; value: string }

function numeric(value: number, mapId: string, header: CodeLine): string {
  if (!Number.isInteger(value) || value < 0) unsupported(mapId, header, "replacement must be a non-negative integer");
  return BigInt(value).toString();
}

function apply(text: string, replacements: Map<number, Replacement>): string {
  let result = text;
  for (const replacement of [...replacements.values()].sort((a, b) => b.start - a.start)) {
    if (text.slice(replacement.start, replacement.end) === replacement.value) continue;
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  return result;
}

function setNumeric(replacements: Map<number, Replacement>, arg: AsmArg, value: number, mapId: string, header: CodeLine): void {
  const rendered = numeric(value, mapId, header);
  const digits = /^\d+/.exec(arg.text)![0];
  // Preserve the original spelling (including leading zeroes) for equal values.
  replacements.set(arg.start, { start: arg.start, end: arg.start + digits.length, value: Number(digits) === value ? digits : rendered });
}

function setSlot(replacements: Map<number, Replacement>, args: AsmArg[], edit: SlotPatch, mapId: string, header: CodeLine): void {
  if (edit.level !== undefined) setNumeric(replacements, args[0]!, edit.level, mapId, header);
  if (edit.species !== undefined) {
    if (!IDENT.test(edit.species)) unsupported(mapId, header, "replacement species must be an identifier");
    replacements.set(args[1]!.start, { ...args[1]!, value: edit.species });
  }
}

export function patchGrassBlock(
  text: string,
  mapId: string,
  req: { rates?: Partial<Record<TimeOfDay, number>>; slots?: (SlotPatch & { time: TimeOfDay })[] },
  options: { swarm?: boolean } = {},
): string {
  const block = locateBlock(text, mapId, "grass", options.swarm ?? false);
  const replacements = new Map<number, Replacement>();
  for (const [index, time] of TIMES.entries()) {
    const rate = req.rates?.[time];
    if (rate !== undefined) setNumeric(replacements, block.rates[index]!, rate, mapId, block.header);
  }
  for (const edit of req.slots ?? []) {
    const timeIndex = TIMES.indexOf(edit.time);
    if (timeIndex < 0 || !Number.isInteger(edit.slot) || edit.slot < 0 || edit.slot >= 7) {
      unsupported(mapId, block.header, "grass slot must be 0..6 within morn, day, or nite");
    }
    setSlot(replacements, block.slots[timeIndex * 7 + edit.slot]!, edit, mapId, block.header);
  }
  return apply(text, replacements);
}

export function patchWaterBlock(text: string, mapId: string, req: { rate?: number; slots?: SlotPatch[] }): string {
  const block = locateBlock(text, mapId, "water", false);
  const replacements = new Map<number, Replacement>();
  if (req.rate !== undefined) setNumeric(replacements, block.rates[0]!, req.rate, mapId, block.header);
  for (const edit of req.slots ?? []) {
    if (!Number.isInteger(edit.slot) || edit.slot < 0 || edit.slot >= block.slots.length) {
      unsupported(mapId, block.header, `water slot must be 0..${block.slots.length - 1}`);
    }
    setSlot(replacements, block.slots[edit.slot]!, edit, mapId, block.header);
  }
  return apply(text, replacements);
}
