import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { closestMatches } from "../../header/options.js";
import { parseGrassFile, parseWaterFile } from "../load/encounters.js";
import type { GbcPercentValue, GbcWildSlot } from "../model/types.js";
import type { GbcEditSession } from "../write/save.js";
import { patchGrassBlock, patchWaterBlock, WildPatchError, type TimeOfDay } from "../write/wildPatch.js";

export type WildErrorCode = "UNKNOWN_SPECIES" | "BAD_LEVEL_RANGE" | "BAD_RATE" | "WILD_UNSUPPORTED" | "BLOCK_NOT_FOUND" | "GENERATED_UNREADABLE" | "UNKNOWN_SET" | "UNKNOWN_MAP" | "BAD_ROAM_TARGET";

export class WildEditError extends Error {
  constructor(readonly code: WildErrorCode, message: string, readonly closest: string[] = []) {
    super(message);
    this.name = "WildEditError";
  }
}

export interface WildTableRef {
  file: string;
  mapId: string;
  kind: "grass" | "water";
  swarm?: boolean;
}

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;
type SlotEdit = { time?: TimeOfDay; slot: number; level?: number; species?: string };
type RateEdit = { time?: TimeOfDay; percent: number };

function grassTime(table: WildTableRef, time: TimeOfDay | undefined): TimeOfDay {
  if (time !== "morn" && time !== "day" && time !== "nite") {
    throw new WildEditError("WILD_UNSUPPORTED", `${table.mapId}: grass edits require a time of day`);
  }
  return time;
}

function generated(table: WildTableRef, detail: string): never {
  throw new WildEditError("GENERATED_UNREADABLE", `${table.file}: ${table.mapId}: ${detail}`);
}

function changeSlot(slot: GbcWildSlot | undefined, edit: SlotEdit, speciesList: readonly string[], table: WildTableRef): void {
  if (!slot) generated(table, "requested slot is absent from the parsed table");
  if (edit.species !== undefined && edit.species !== slot.species) {
    if (!speciesList.includes(edit.species)) {
      throw new WildEditError("UNKNOWN_SPECIES", `Unknown species: ${edit.species}`, closestMatches(edit.species, speciesList, 5));
    }
    slot.species = edit.species;
  }
  if (edit.level !== undefined) slot.level = edit.level;
}

function percentValue(percent: number): GbcPercentValue {
  return { raw: `${percent} percent`, resolved: Math.floor(percent * 255 / 100) };
}

// Rate token spacing is preserved by the patcher; compare its parsed spelling
// canonically (digits only) for every rate, as the patcher keeps source spacing.
function canonicalRate(rate: GbcPercentValue): void {
  const match = /^(\d+)\s+percent$/.exec(rate.raw);
  if (match) rate.raw = `${Number(match[1]!)} percent`;
}

function stage(root: string, session: Session, table: WildTableRef, edit: SlotEdit | RateEdit, speciesList: readonly string[]): void {
  const time = table.kind === "grass" ? grassTime(table, edit.time) : undefined;
  const held = session.constEdits?.find((entry) => entry.path === table.file);
  const current = held?.after ?? readFileSync(join(root, table.file), "utf8");
  const before = held?.before ?? current;
  // Defer unknown species to changeSlot, which can distinguish a requested
  // change from an existing species absent from the caller's option list.
  const patchEdit = !("percent" in edit) && edit.species !== undefined && !speciesList.includes(edit.species)
    ? { ...edit, species: undefined }
    : edit;
  let after: string;
  try {
    if (table.kind === "grass") {
      after = "percent" in patchEdit
        ? patchGrassBlock(current, table.mapId, { rates: { [time!]: patchEdit.percent } }, { swarm: table.swarm })
        : patchGrassBlock(current, table.mapId, { slots: [{ ...patchEdit, time: time! }] }, { swarm: table.swarm });
    } else {
      after = "percent" in patchEdit
        ? patchWaterBlock(current, table.mapId, { rate: patchEdit.percent })
        : patchWaterBlock(current, table.mapId, { slots: [patchEdit] });
    }
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  let reverted = false;
  try {
    if (table.kind === "grass") {
      const expected = parseGrassFile(current, table.file, { swarm: table.swarm });
      const actual = parseGrassFile(after, table.file, { swarm: table.swarm });
      const entry = expected.entries.find((value) => value.mapConst === table.mapId);
      const actualEntry = actual.entries.find((value) => value.mapConst === table.mapId);
      if (!entry || !actualEntry) generated(table, "requested block is absent from the parsed table");
      if ("percent" in edit) {
        entry.rates[time!] = percentValue(edit.percent);
        canonicalRate(actualEntry.rates[time!]);
      } else {
        changeSlot(entry.slots[time!][edit.slot], edit, speciesList, table);
      }
      if (!isDeepStrictEqual(actual, expected)) generated(table, "patched parse differs from the requested change");
      const original = parseGrassFile(before, table.file, { swarm: table.swarm });
      // Rates retain their source spelling; compare numeric meaning on revert.
      for (const parsed of [original, actual]) {
        for (const value of parsed.entries) {
          for (const rate of Object.values(value.rates)) canonicalRate(rate);
        }
      }
      reverted = isDeepStrictEqual(actual, original);
    } else {
      const expected = parseWaterFile(current, table.file, { swarm: table.swarm });
      const actual = parseWaterFile(after, table.file, { swarm: table.swarm });
      const entry = expected.entries.find((value) => value.mapConst === table.mapId);
      const actualEntry = actual.entries.find((value) => value.mapConst === table.mapId);
      if (!entry || !actualEntry) generated(table, "requested block is absent from the parsed table");
      if ("percent" in edit) {
        entry.rate = percentValue(edit.percent);
        canonicalRate(actualEntry.rate);
      } else {
        changeSlot(entry.slots[edit.slot], edit, speciesList, table);
      }
      if (!isDeepStrictEqual(actual, expected)) generated(table, "patched parse differs from the requested change");
      const original = parseWaterFile(before, table.file, { swarm: table.swarm });
      for (const parsed of [original, actual]) {
        for (const value of parsed.entries) canonicalRate(value.rate);
      }
      reverted = isDeepStrictEqual(actual, original);
    }
  } catch (error) {
    if (error instanceof WildEditError) throw error;
    generated(table, error instanceof Error ? error.message : String(error));
  }

  const edits = session.constEdits ?? [];
  const index = edits.findIndex((entry) => entry.path === table.file);
  if (after === before || reverted) {
    if (index !== -1) session.constEdits = edits.filter((_, entryIndex) => entryIndex !== index);
    return;
  }
  const replacement = { path: table.file, before, after };
  session.constEdits = index === -1
    ? [...edits, replacement]
    : edits.map((entry, entryIndex) => entryIndex === index ? replacement : entry);
  session.isDirty = true;
}

export function stageWildSlot(root: string, session: Session, table: WildTableRef, edit: SlotEdit, speciesList: readonly string[]): void {
  if (edit.level !== undefined && (!Number.isInteger(edit.level) || edit.level < 1 || edit.level > 100)) {
    throw new WildEditError("BAD_LEVEL_RANGE", `Level must be an integer from 1 to 100: ${edit.level}`);
  }
  stage(root, session, table, edit, speciesList);
}

export function stageWildRate(root: string, session: Session, table: WildTableRef, edit: RateEdit): void {
  if (!Number.isInteger(edit.percent) || edit.percent < 0 || edit.percent > 100) {
    throw new WildEditError("BAD_RATE", `Rate must be an integer from 0 to 100: ${edit.percent}`);
  }
  stage(root, session, table, edit, []);
}
