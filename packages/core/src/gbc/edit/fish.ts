/**
 * Staging layer for `data/wild/fish.asm` edits (Plan 3 row 3f, E12/E14/E18).
 * Validates the request, patches the held/disk text through
 * `../write/fishPatch.ts`, then dry-parses the result with the project's
 * reader and compares it against an independently built expected structure,
 * so a patch that does not read back exactly as intended is refused as
 * `GENERATED_UNREADABLE` and nothing is staged.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { closestMatches } from "../../header/options.js";
import { evalPercent, parseFishGroups } from "../load/encounters.js";
import type { GbcFishGroup, GbcFishRodRecord } from "../model/types.js";
import type { GbcEditSession } from "../write/save.js";
import {
  fishSharedLists,
  patchFishGroupChance,
  patchFishList,
  patchTimeGroup,
  thresholdOverflows,
  WildPatchError,
  type FishRowPatch,
  type RodKind,
} from "../write/fishPatch.js";
import { WildEditError, type WildErrorCode } from "./wild.js";

export { WildEditError, type WildErrorCode };
export type { RodKind };

export interface FishContext {
  /** Every species identifier the project recognizes. */
  speciesList: readonly string[];
  /** `FISHGROUP_*` names in enum order, `FISHGROUP_NONE` excluded. */
  groupNames: readonly string[];
}

export const FISH_FILE = "data/wild/fish.asm";

export interface FishRodEdit {
  probabilities?: number[];
  slots?: { index: number; species?: string; level?: number }[];
}

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;
type FishTimeEdit = { day?: { species?: string; level?: number }; nite?: { species?: string; level?: number } };

function generated(detail: string): never {
  throw new WildEditError("GENERATED_UNREADABLE", `${FISH_FILE}: ${detail}`);
}

function rodKey(rod: RodKind): "oldRod" | "goodRod" | "superRod" {
  return rod === "old" ? "oldRod" : rod === "good" ? "goodRod" : "superRod";
}

/** Cumulative sums: per-row probabilities become the row thresholds the source stores. */
export function probabilitiesToThresholds(probabilities: number[]): number[] {
  let total = 0;
  return probabilities.map((probability) => (total += probability));
}

/** Neighbouring-threshold differences: the source's cumulative thresholds become per-row probabilities. */
export function thresholdsToProbabilities(thresholds: number[]): number[] {
  return thresholds.map((threshold, index) => (index === 0 ? threshold : threshold - thresholds[index - 1]!));
}

/** The source's raw threshold with only its leading integer replaced, matching the patcher's own spelling preservation. */
function thresholdRaw(raw: string, threshold: number): string {
  return raw.replace(/^\d+/, (digits) => (Number(digits) === threshold ? digits : String(threshold)));
}

function checkLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1 || level > 100) {
    throw new WildEditError("BAD_LEVEL_RANGE", `Level must be an integer from 1 to 100: ${level}`);
  }
}

function checkSpecies(species: string, current: string | undefined, ctx: FishContext): void {
  if (species === current) return;
  if (!ctx.speciesList.includes(species)) {
    throw new WildEditError("UNKNOWN_SPECIES", `Unknown species: ${species}`, closestMatches(species, ctx.speciesList, 5));
  }
}

function checkRate(percent: number): void {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new WildEditError("BAD_RATE", `Rate must be an integer from 0 to 100: ${percent}`);
  }
}

interface State {
  current: string;
  before: string;
  parsed: ReturnType<typeof parseFishGroups>;
}

/** The file's current text (the staged replacement when one is held, else disk) and the text before the first staged edit. */
function heldText(root: string, session: Session): { current: string; before: string } {
  const held = session.constEdits?.find((entry) => entry.path === FISH_FILE);
  const current = held?.after ?? readFileSync(join(root, FISH_FILE), "utf8");
  return { current, before: held?.before ?? current };
}

function readState(root: string, session: Session, ctx: FishContext): State {
  const { current, before } = heldText(root, session);
  let parsed: ReturnType<typeof parseFishGroups>;
  try {
    parsed = parseFishGroups(current, [...ctx.groupNames], FISH_FILE);
  } catch (error) {
    return generated(error instanceof Error ? error.message : String(error));
  }
  return { current, before, parsed };
}

function commit(session: Session, before: string, after: string): void {
  const edits = session.constEdits ?? [];
  const index = edits.findIndex((entry) => entry.path === FISH_FILE);
  if (after === before) {
    if (index !== -1) session.constEdits = edits.filter((_, entryIndex) => entryIndex !== index);
    return;
  }
  const replacement = { path: FISH_FILE, before, after };
  session.constEdits = index === -1
    ? [...edits, replacement]
    : edits.map((entry, entryIndex) => (entryIndex === index ? replacement : entry));
  session.isDirty = true;
}

/**
 * The OTHER (group, rod) lists that are the same list as `ref` (stacked
 * labels): editing `ref` changes them too, so a caller can tell the user. Empty
 * for an unshared list. Same contract as `treemonSharing` (row 3g).
 */
export function fishSharing(
  root: string,
  session: Session,
  ref: { groupIndex: number; rod: RodKind },
): { groupIndex: number; rod: RodKind }[] {
  try {
    return fishSharedLists(heldText(root, session).current, ref.groupIndex, ref.rod);
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }
}

/**
 * Edits one rod list. A list shared by stacked labels (`.A_Old:` directly above
 * `.B_Old:`) shows the change in every group that reads it; see `fishSharing`.
 */
export function stageFishRod(
  root: string,
  session: Session,
  ref: { groupIndex: number; rod: RodKind },
  edit: FishRodEdit,
  ctx: FishContext,
): void {
  const { current, before, parsed } = readState(root, session, ctx);
  const group = parsed.fishGroups[ref.groupIndex];
  if (!group) throw new WildEditError("WILD_UNSUPPORTED", `${FISH_FILE}: fishgroup index ${ref.groupIndex} is out of range`);
  const list: GbcFishRodRecord[] = group[rodKey(ref.rod)];

  for (const slot of edit.slots ?? []) {
    if (slot.level !== undefined) checkLevel(slot.level);
    const record = list[slot.index];
    if (slot.species !== undefined && record?.kind === "species") checkSpecies(slot.species, record.species, ctx);
  }

  const patches: FishRowPatch[] = [];
  if (edit.probabilities !== undefined) {
    if (
      edit.probabilities.length !== list.length ||
      edit.probabilities.some((value) => !Number.isInteger(value) || value < 0) ||
      edit.probabilities.reduce((sum, value) => sum + value, 0) !== 100
    ) {
      throw new WildEditError("BAD_RATE", `Probabilities must be ${list.length} non-negative integers summing to 100`);
    }
    // The last row must be exactly `100 percent`: it is never rewritten, so anything else would silently leave the list's real shares off.
    const last = list[list.length - 1]!;
    if (!/^100\s*percent$/.test(last.chance.raw)) {
      throw new WildEditError("WILD_UNSUPPORTED", `${FISH_FILE}: the last row of the ${rodKey(ref.rod)} list is "${last.chance.raw}", not "100 percent"`);
    }
    const thresholds = probabilitiesToThresholds(edit.probabilities);
    for (let index = 0; index < thresholds.length - 1; index++) {
      const raw = list[index]!.chance.raw;
      if (thresholdOverflows(raw, thresholds[index]!)) {
        throw new WildEditError("BAD_RATE", `${FISH_FILE}: a cumulative threshold of ${thresholds[index]} does not fit "${raw}" in a byte (row ${index})`);
      }
      patches.push({ index, threshold: thresholds[index]! });
    }
  }
  for (const slot of edit.slots ?? []) {
    patches.push({ index: slot.index, species: slot.species, level: slot.level });
  }

  let after: string;
  let sharing: { groupIndex: number; rod: RodKind }[];
  try {
    after = patchFishList(current, ref.groupIndex, ref.rod, patches);
    sharing = fishSharedLists(current, ref.groupIndex, ref.rod);
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  // Independently build the structure the patched text must parse to: the
  // edit lands in this list and in every list stacked on the same bytes.
  const edited = [ref, ...sharing].flatMap((target) => {
    const found = parsed.fishGroups[target.groupIndex]?.[rodKey(target.rod)];
    return found ? [found] : [];
  });
  for (const records of edited) {
    if (edit.probabilities !== undefined) {
      const thresholds = probabilitiesToThresholds(edit.probabilities);
      for (let index = 0; index < thresholds.length - 1; index++) {
        const record = records[index]!;
        record.chance = evalPercent(thresholdRaw(record.chance.raw, thresholds[index]!));
      }
    }
    for (const slot of edit.slots ?? []) {
      const record = records[slot.index];
      if (!record) generated(`row ${slot.index} is absent from the parsed rod list`);
      // The patcher already refused species/level on a time_group row.
      if (record.kind !== "species") continue;
      if (slot.species !== undefined) record.species = slot.species;
      if (slot.level !== undefined) record.level = slot.level;
    }
  }

  let actual: ReturnType<typeof parseFishGroups>;
  try {
    actual = parseFishGroups(after, [...ctx.groupNames], FISH_FILE);
  } catch (error) {
    return generated(error instanceof Error ? error.message : String(error));
  }
  if (!isDeepStrictEqual(actual, parsed)) generated("patched rod list differs from the requested change");
  commit(session, before, after);
}

export function stageFishTimeGroup(root: string, session: Session, index: number, edit: FishTimeEdit, ctx: FishContext): void {
  const { current, before, parsed } = readState(root, session, ctx);
  const row = parsed.timeFishGroups[index];
  if (edit.day?.species !== undefined) checkSpecies(edit.day.species, row?.day.species, ctx);
  if (edit.nite?.species !== undefined) checkSpecies(edit.nite.species, row?.nite.species, ctx);
  if (edit.day?.level !== undefined) checkLevel(edit.day.level);
  if (edit.nite?.level !== undefined) checkLevel(edit.nite.level);

  let after: string;
  try {
    after = patchTimeGroup(current, index, { day: edit.day, nite: edit.nite });
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  const expected = parsed.timeFishGroups[index];
  if (!expected) generated(`TimeFishGroups row ${index} is absent from the parsed table`);
  if (edit.day?.species !== undefined) expected.day.species = edit.day.species;
  if (edit.day?.level !== undefined) expected.day.level = edit.day.level;
  if (edit.nite?.species !== undefined) expected.nite.species = edit.nite.species;
  if (edit.nite?.level !== undefined) expected.nite.level = edit.nite.level;

  let actual: ReturnType<typeof parseFishGroups>;
  try {
    actual = parseFishGroups(after, [...ctx.groupNames], FISH_FILE);
  } catch (error) {
    return generated(error instanceof Error ? error.message : String(error));
  }
  if (!isDeepStrictEqual(actual, parsed)) generated("patched time groups differ from the requested change");
  commit(session, before, after);
}

export function stageFishGroupChance(root: string, session: Session, groupIndex: number, percent: number, ctx: FishContext): void {
  checkRate(percent);
  const { current, before, parsed } = readState(root, session, ctx);
  const group: GbcFishGroup | undefined = parsed.fishGroups[groupIndex];
  if (!group) throw new WildEditError("WILD_UNSUPPORTED", `${FISH_FILE}: fishgroup index ${groupIndex} is out of range`);
  if (thresholdOverflows(group.biteChance.raw, percent)) {
    throw new WildEditError("BAD_RATE", `${FISH_FILE}: ${percent} does not fit "${group.biteChance.raw}" in a byte (it would resolve outside 0..255)`);
  }

  let after: string;
  try {
    after = patchFishGroupChance(current, groupIndex, percent);
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  group.biteChance = evalPercent(thresholdRaw(group.biteChance.raw, percent));

  let actual: ReturnType<typeof parseFishGroups>;
  try {
    actual = parseFishGroups(after, [...ctx.groupNames], FISH_FILE);
  } catch (error) {
    return generated(error instanceof Error ? error.message : String(error));
  }
  if (!isDeepStrictEqual(actual, parsed)) generated("patched fish group chance differs from the requested change");
  commit(session, before, after);
}
