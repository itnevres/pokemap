import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { Project } from "../project.js";
import type { EditSession } from "../write/save.js";
import { editJson, insertObjectKey, type JsonEdit, type JsonPath } from "../write/jsonEdit.js";
import { parseEncounters, type Encounters, type Method } from "../load/encounters.js";
import { closestMatches } from "../header/options.js";

export type EncounterErrorCode = "UNKNOWN_SPECIES" | "BAD_LEVEL_RANGE" | "BAD_RATE" | "VARIANT_NOT_FOUND" | "SLOT_NOT_FOUND" | "METHOD_EXISTS" | "METHOD_NOT_ADDABLE" | "GENERATED_UNREADABLE" | "FILE_CHANGED";
export class EncounterEditError extends Error {
  constructor(readonly code: EncounterErrorCode, message: string, readonly closest: string[] = []) {
    super(message);
    this.name = "EncounterEditError";
  }
}
export interface ObjectKeyInsert { path: JsonPath; key: string; value: unknown; }
export interface EncounterEdits { originalJson: string; edits: JsonEdit[]; inserts: ObjectKeyInsert[]; }
export type EncounterField = "species" | "min_level" | "max_level";

interface RawMon { min_level: number; max_level: number; species: string; }
interface RawTable { encounter_rate: number; mons: RawMon[]; }
type RawEntry = { base_label: string } & Partial<Record<Method, RawTable>>;
interface RawGroup { fields?: { type: Method; encounter_rates: number[] }[]; encounters?: RawEntry[]; }
interface RawEncounters { wild_encounter_groups: RawGroup[]; }

export function applyEncounterEdits(e: EncounterEdits): string {
  let text = e.originalJson;
  for (const insert of e.inserts) text = insertObjectKey(text, insert.path, insert.key, insert.value);
  return editJson(text, e.edits);
}

const samePath = (a: JsonPath, b: JsonPath): boolean => a.length === b.length && a.every((part, i) => part === b[i]);

/** JS tree assignment is deliberately independent of the text span machinery. */
function assign(tree: unknown, path: JsonPath, value: unknown): void {
  let parent = tree as Record<string | number, unknown>;
  for (const part of path.slice(0, -1)) parent = parent[part] as Record<string | number, unknown>;
  parent[path[path.length - 1]!] = structuredClone(value);
}

function expectedTree(e: EncounterEdits): RawEncounters {
  const tree = structuredClone(JSON.parse(e.originalJson)) as RawEncounters;
  for (const insert of e.inserts) assign(tree, [...insert.path, insert.key], insert.value);
  for (const edit of e.edits) assign(tree, edit.path, edit.value);
  return tree;
}

function candidate(proj: Project, session: EditSession): EncounterEdits {
  if (session.encounterEdits) return structuredClone(session.encounterEdits);
  try {
    return { originalJson: readFileSync(proj.paths.wildEncountersJson, "utf8"), edits: [], inserts: [] };
  } catch {
    throw new EncounterEditError("FILE_CHANGED", "wild_encounters.json cannot be read. Reopen the map.");
  }
}

function resolve(e: EncounterEdits, baseLabel: string) {
  const raw = JSON.parse(e.originalJson) as RawEncounters;
  const matches: { group: RawGroup; entry: RawEntry; path: JsonPath }[] = [];
  raw.wild_encounter_groups.forEach((group, g) => {
    (group.encounters ?? []).forEach((entry, i) => {
      if (entry.base_label === baseLabel) matches.push({ group, entry, path: ["wild_encounter_groups", g, "encounters", i] });
    });
  });
  if (matches.length !== 1) throw new EncounterEditError("VARIANT_NOT_FOUND", matches.length === 0
    ? `No encounter variant named ${baseLabel}.` : `Encounter variant ${baseLabel} is ambiguous.`);
  return matches[0]!;
}

function validateSpecies(value: unknown, list: readonly string[]): asserts value is string {
  if (typeof value !== "string" || !list.includes(value)) {
    throw new EncounterEditError("UNKNOWN_SPECIES", `Unknown species ${String(value)}.`, closestMatches(String(value), list, 5));
  }
}

function validateLevel(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100) {
    throw new EncounterEditError("BAD_LEVEL_RANGE", "Encounter levels must be integers from 1 to 100.");
  }
}

function validateRate(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 255) throw new EncounterEditError("BAD_RATE", "Encounter rate must be an integer from 0 to 255.");
}

function publish(session: EditSession, e: EncounterEdits, expected: RawEncounters): void {
  try {
    const text = applyEncounterEdits(e);
    if (!isDeepStrictEqual(JSON.parse(text), expected)) throw new Error("generated tree differs from intended edits");
    const reader = parseEncounters(text);
    const entries = [...reader.groups.values()].flatMap((group) => group.entries);
    const touched = [
      ...e.edits.map((edit) => ({ path: edit.path, method: edit.path[4] as Method })),
      ...e.inserts.map((insert) => ({ path: insert.path, method: insert.key as Method })),
    ];
    for (const { path, method } of touched) {
      const entry = expected.wild_encounter_groups[path[1] as number]!.encounters![path[3] as number]!;
      const actual = entries.find((entryRead) => entryRead.baseLabel === entry.base_label)?.methods[method];
      const table = actual && {
        encounter_rate: actual.encounterRate,
        mons: actual.mons.map((mon) => ({ species: mon.species, min_level: mon.minLevel, max_level: mon.maxLevel })),
      };
      const intended = entry[method] && {
        encounter_rate: entry[method].encounter_rate,
        mons: entry[method].mons.map((mon) => ({ species: mon.species, min_level: mon.min_level, max_level: mon.max_level })),
      };
      if (!isDeepStrictEqual(table, intended)) {
        throw new Error(`reader differs from intended ${entry.base_label}.${method}`);
      }
    }
  } catch (error) {
    throw new EncounterEditError("GENERATED_UNREADABLE", `Generated encounters failed validation: ${String(error)}`);
  }
  session.encounterEdits = e;
  session.isDirty = true;
}

function stage(e: EncounterEdits, entryPath: JsonPath, method: Method, tail: JsonPath, value: unknown, original: unknown): void {
  const pending = e.inserts.find((insert) => insert.key === method && samePath(insert.path, entryPath));
  if (pending) {
    assign(pending.value, tail, value);
    return;
  }
  const path = [...entryPath, method, ...tail];
  // Keep a staged edit where it is: reordering `edits` would make a no-op re-set look like a
  // change to the snapshot diff and push a spurious undo step.
  const index = e.edits.findIndex((edit) => samePath(edit.path, path));
  if (isDeepStrictEqual(value, original)) {
    if (index !== -1) e.edits.splice(index, 1);
  } else if (index !== -1) {
    e.edits[index] = { path, value };
  } else {
    e.edits.push({ path, value });
  }
}

function currentTable(e: EncounterEdits, path: JsonPath, entry: RawEntry, method: Method): RawTable {
  const pending = e.inserts.find((insert) => insert.key === method && samePath(insert.path, path));
  const table = pending ? pending.value as RawTable : entry[method];
  if (!table) throw new EncounterEditError("VARIANT_NOT_FOUND", `Encounter method ${method} is absent.`);
  return table;
}

export function setEncounterSlot(
  proj: Project, session: EditSession,
  args: { baseLabel: string; method: Method; slot: number; field: EncounterField; value: string | number },
  speciesList: readonly string[],
): void {
  const e = candidate(proj, session);
  const { entry, path } = resolve(e, args.baseLabel);
  const table = currentTable(e, path, entry, args.method);
  if (!Number.isInteger(args.slot) || args.slot < 0 || args.slot >= table.mons.length) {
    throw new EncounterEditError("SLOT_NOT_FOUND", `Encounter slot ${args.slot} is absent.`);
  }
  const expected = expectedTree(e);
  const monPath = [...path, args.method, "mons", args.slot];
  let current: unknown = expected;
  for (const part of monPath) current = (current as Record<string | number, unknown>)[part];
  const mon = current as RawMon;
  if (args.field === "species") {
    if (args.value !== mon.species) validateSpecies(args.value, speciesList);
  } else {
    validateLevel(args.value);
    const min = args.field === "min_level" ? args.value : mon.min_level;
    const max = args.field === "max_level" ? args.value : mon.max_level;
    if (min > max) throw new EncounterEditError("BAD_LEVEL_RANGE", "Minimum encounter level exceeds maximum.");
  }
  assign(expected, [...monPath, args.field], args.value);
  stage(e, path, args.method, ["mons", args.slot, args.field], args.value, entry[args.method]?.mons[args.slot]?.[args.field]);
  publish(session, e, expected);
}

export function setEncounterRate(
  proj: Project, session: EditSession,
  args: { baseLabel: string; method: Method; value: number },
  _speciesList?: readonly string[],
): void {
  const e = candidate(proj, session);
  const { entry, path } = resolve(e, args.baseLabel);
  currentTable(e, path, entry, args.method);
  validateRate(args.value);
  const expected = expectedTree(e);
  assign(expected, [...path, args.method, "encounter_rate"], args.value);
  stage(e, path, args.method, ["encounter_rate"], args.value, entry[args.method]?.encounter_rate);
  publish(session, e, expected);
}

export function addEncounterMethod(
  proj: Project, session: EditSession,
  args: { baseLabel: string; method: Method; rate: number; species: string; level: number },
  speciesList: readonly string[],
): void {
  const e = candidate(proj, session);
  const { entry, group, path } = resolve(e, args.baseLabel);
  if (Object.hasOwn(entry, args.method) || e.inserts.some((insert) => insert.key === args.method && samePath(insert.path, path))) {
    throw new EncounterEditError("METHOD_EXISTS", `Encounter method ${args.method} already exists.`);
  }
  const field = group.fields?.find((field) => field.type === args.method);
  if (!field) throw new EncounterEditError("METHOD_NOT_ADDABLE", `Group does not declare ${args.method}.`);
  validateSpecies(args.species, speciesList);
  validateLevel(args.level);
  validateRate(args.rate);
  const value: RawTable = {
    encounter_rate: args.rate,
    mons: Array.from({ length: field.encounter_rates.length }, () => ({ min_level: args.level, max_level: args.level, species: args.species })),
  };
  const expected = expectedTree(e);
  assign(expected, [...path, args.method], value);
  e.inserts.push({ path, key: args.method, value });
  publish(session, e, expected);
}

export function stagedEncounters(session: EditSession): Encounters | undefined {
  const e = session.encounterEdits;
  return e && (e.edits.length > 0 || e.inserts.length > 0) ? parseEncounters(applyEncounterEdits(e)) : undefined;
}

export function discardEncounterEdits(session: EditSession): void {
  session.encounterEdits = undefined;
}
