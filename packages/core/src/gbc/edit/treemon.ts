/**
 * Staging for `data/wild/treemons.asm` and `data/wild/treemon_maps.asm`
 * (headbutt/rock-smash) edits. Same mechanics as `./wild.ts`: read the held
 * replacement when one exists (never re-read a file already staged), keep the
 * original `before`, remove the entry when the patch is a no-op or a revert,
 * and leave the session untouched on every refusal.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { closestMatches } from "../../header/options.js";
import { parseTreemonMaps, parseTreemonSets } from "../load/encounters.js";
import type { GbcTreemonRecord, GbcTreemonSet } from "../model/types.js";
import type { GbcEditSession } from "../write/save.js";
import { patchTreemonList, patchTreemonMap, treemonSharedSets, WildPatchError, type TreemonList, type TreemonRowPatch } from "../write/treemonPatch.js";
import { WildEditError } from "./wild.js";

export const TREEMON_FILE = "data/wild/treemons.asm";
export const TREEMON_MAPS_FILE = "data/wild/treemon_maps.asm";

export interface TreemonContext {
  speciesList: readonly string[];
  /** `TREEMON_SET_*` names in enum order. */
  setNames: readonly string[];
}

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;

interface HeldText {
  current: string;
  before: string;
}

function heldText(root: string, session: Session, file: string): HeldText {
  const entry = session.constEdits?.find((candidate) => candidate.path === file);
  if (entry) return { current: entry.after, before: entry.before };
  const current = readFileSync(join(root, file), "utf8");
  return { current, before: current };
}

function generated(file: string, detail: string): never {
  throw new WildEditError("GENERATED_UNREADABLE", `${file}: ${detail}`);
}

function parseSets(text: string, ctx: TreemonContext, file = TREEMON_FILE): GbcTreemonSet[] {
  try {
    return parseTreemonSets(text, [...ctx.setNames], file);
  } catch (error) {
    generated(file, error instanceof Error ? error.message : String(error));
  }
}

function parseMaps(text: string, file = TREEMON_MAPS_FILE): ReturnType<typeof parseTreemonMaps> {
  try {
    return parseTreemonMaps(text, file);
  } catch (error) {
    generated(file, error instanceof Error ? error.message : String(error));
  }
}

/** Runs a patcher, rethrowing its refusal as the staging error type with the same code. */
function patchOrThrow<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }
}

/** Writes one whole-file replacement (or drops a reverted/no-op one) into the session. */
function commit(session: Session, file: string, before: string, after: string, reverted: boolean): void {
  const edits = session.constEdits ?? [];
  const index = edits.findIndex((entry) => entry.path === file);
  if (after === before || reverted) {
    if (index !== -1) session.constEdits = edits.filter((_, entryIndex) => entryIndex !== index);
    return;
  }
  const replacement = { path: file, before, after };
  session.constEdits = index === -1
    ? [...edits, replacement]
    : edits.map((entry, entryIndex) => entryIndex === index ? replacement : entry);
  session.isDirty = true;
}

function applyToRecord(record: GbcTreemonRecord, patch: TreemonRowPatch): void {
  if (patch.percent !== undefined) record.percent = patch.percent;
  if (patch.species !== undefined) record.species = patch.species;
  if (patch.level !== undefined) record.level = patch.level;
}

/**
 * Edits one common/rare list of one set. `percents`, when given, must be the
 * whole list (same row count, non-negative integers, summing to exactly 100);
 * `rows` edits individual rows. A shared list shows the change in every set
 * index that points at it.
 */
export function stageTreemonList(
  root: string,
  session: Session,
  ref: { setIndex: number; list: TreemonList },
  edit: { percents?: number[]; rows?: { index: number; species?: string; level?: number }[] },
  ctx: TreemonContext,
): void {
  const { current, before } = heldText(root, session, TREEMON_FILE);
  const sets = parseSets(current, ctx);
  const set = sets[ref.setIndex];
  if (!set) {
    throw new WildEditError("WILD_UNSUPPORTED", `${TREEMON_FILE}: set index ${ref.setIndex} is out of range`);
  }
  const records = ref.list === "common" ? set.common : set.rare;
  if (!records) {
    throw new WildEditError("WILD_UNSUPPORTED", `${TREEMON_FILE}: ${set.constName} has no ${ref.list} list`);
  }

  if (edit.percents !== undefined) {
    const percents = edit.percents;
    const valid = percents.length === records.length
      && percents.every((percent) => Number.isInteger(percent) && percent >= 0)
      && percents.reduce((sum, percent) => sum + percent, 0) === 100;
    if (!valid) {
      throw new WildEditError("BAD_RATE", `${TREEMON_FILE}: ${set.constName} ${ref.list}: percentages must be ${records.length} non-negative integers summing to 100`);
    }
  }

  const patches: TreemonRowPatch[] = [];
  for (const row of edit.rows ?? []) {
    if (!Number.isInteger(row.index) || row.index < 0 || row.index >= records.length) {
      throw new WildEditError("WILD_UNSUPPORTED", `${TREEMON_FILE}: row index ${row.index} is out of range 0..${records.length - 1}`);
    }
    const record = records[row.index]!;
    if (row.species !== undefined && row.species !== record.species && !ctx.speciesList.includes(row.species)) {
      throw new WildEditError("UNKNOWN_SPECIES", `Unknown species: ${row.species}`, closestMatches(row.species, ctx.speciesList, 5));
    }
    if (row.level !== undefined && (!Number.isInteger(row.level) || row.level < 1 || row.level > 100)) {
      throw new WildEditError("BAD_LEVEL_RANGE", `Level must be an integer from 1 to 100: ${row.level}`);
    }
    patches.push({ index: row.index, species: row.species, level: row.level });
  }
  // `-0` passes `Number.isInteger` but is not deep-equal to the parsed `0`.
  for (const [index, percent] of (edit.percents ?? []).entries()) patches.push({ index, percent: percent === 0 ? 0 : percent });

  const after = patchOrThrow(() => patchTreemonList(current, ref.setIndex, ref.list, patches));
  const actual = parseSets(after, ctx);

  const expected = parseSets(current, ctx);
  for (const index of [ref.setIndex, ...treemonSharedSets(current, ref.setIndex)]) {
    const target = expected[index];
    if (!target) continue;
    const listRecords = ref.list === "common" ? target.common : target.rare;
    if (!listRecords) continue;
    for (const patch of patches) {
      const record = listRecords[patch.index];
      if (record) applyToRecord(record, patch);
    }
  }
  if (!isDeepStrictEqual(actual, expected)) {
    generated(TREEMON_FILE, "patched parse differs from the requested change");
  }

  const original = parseSets(before, ctx);
  commit(session, TREEMON_FILE, before, after, isDeepStrictEqual(actual, original));
}

/** Points one `treemon_map` row (tree or rock table) at another `TREEMON_SET_*` constant. */
export function stageTreemonMap(
  root: string,
  session: Session,
  ref: { table: "tree" | "rock"; mapId: string },
  setConst: string,
  ctx: TreemonContext,
): void {
  if (!ctx.setNames.includes(setConst)) {
    throw new WildEditError("UNKNOWN_SET", `Unknown treemon set: ${setConst}`, closestMatches(setConst, ctx.setNames, 5));
  }
  const { current, before } = heldText(root, session, TREEMON_MAPS_FILE);

  const after = patchOrThrow(() => patchTreemonMap(current, ref.table, ref.mapId, setConst));
  const actual = parseMaps(after);

  const expected = parseMaps(current);
  const key = ref.table === "tree" ? "treemonMaps" : "rockMonMaps";
  const expectedEntry = expected[key].find((entry) => entry.mapConst === ref.mapId);
  const actualEntry = actual[key].find((entry) => entry.mapConst === ref.mapId);
  if (!expectedEntry || !actualEntry) generated(TREEMON_MAPS_FILE, `${ref.mapId}: requested row is absent from the parsed table`);
  expectedEntry.setConst = setConst;
  if (!isDeepStrictEqual(actual, expected)) {
    generated(TREEMON_MAPS_FILE, "patched parse differs from the requested change");
  }

  const original = parseMaps(before);
  commit(session, TREEMON_MAPS_FILE, before, after, isDeepStrictEqual(actual, original));
}

/** `treemonSharedSets` over the file's current text (staged replacement when one is held, else disk). */
export function treemonSharing(root: string, session: Session, setIndex: number): number[] {
  return treemonSharedSets(heldText(root, session, TREEMON_FILE).current, setIndex);
}
