/**
 * Staging for the two shared GBC wild tables edited by row/token rather than
 * by map: the roaming-monster map graph (`roammon_maps.asm`) and the
 * bug-contest table (`bug_contest_mons.asm`). Same mechanics as
 * `./wild.ts`'s `stage`: the current text is the held replacement's `after`
 * (else the raw disk utf8, never normalised), the held `before` is kept, an
 * edit that restores the original text removes the entry, and `isDirty` is
 * only set while an edit remains. Validation runs before any patch, and the
 * patched text is dry-parsed and compared against an independently built
 * expected structure (`GENERATED_UNREADABLE` on any mismatch), so nothing is
 * staged unless the project's own reader sees exactly the requested change.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { closestMatches } from "../../header/options.js";
import { parseContestMons, parseRoamMaps } from "../load/encounters.js";
import type { GbcContestMon, GbcRoamMapEntry } from "../model/types.js";
import type { GbcEditSession } from "../write/save.js";
import { patchContestRow, patchRoamMap } from "../write/miscWildPatch.js";
import { WildPatchError } from "../write/wildPatch.js";
import { WildEditError } from "./wild.js";

export const ROAM_FILE = "data/wild/roammon_maps.asm";
export const CONTEST_FILE = "data/wild/bug_contest_mons.asm";

type Session = Pick<GbcEditSession, "constEdits" | "isDirty">;

function generated(file: string, detail: string): never {
  throw new WildEditError("GENERATED_UNREADABLE", `${file}: ${detail}`);
}

/** The text an edit applies to and the original it must be reverted to: the held replacement's sides when a file is already staged, else the raw disk text (byte-for-byte, never normalised). */
function heldText(root: string, session: Session, file: string): { current: string; before: string } {
  const held = session.constEdits?.find((entry) => entry.path === file);
  const current = held?.after ?? readFileSync(join(root, file), "utf8");
  const before = held?.before ?? current;
  return { current, before };
}

/** Stores the file's one whole-file replacement, or drops it when the new text equals the original or (`reverted`) parses back to exactly the original table. */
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

function parseRoamRows(text: string): GbcRoamMapEntry[] {
  try {
    return parseRoamMaps(text, ROAM_FILE);
  } catch (error) {
    return generated(ROAM_FILE, error instanceof Error ? error.message : String(error));
  }
}

function parseContestRows(text: string): GbcContestMon[] {
  try {
    return parseContestMons(text, CONTEST_FILE);
  } catch (error) {
    return generated(CONTEST_FILE, error instanceof Error ? error.message : String(error));
  }
}

/**
 * Replaces one jump target of the roam row starting at `ref.startMap`.
 * `mapId` must be a real map constant (`UNKNOWN_MAP` + closest otherwise) and
 * must differ from the row's own start map (`BAD_ROAM_TARGET`). Both refusals
 * happen before patching, so they stage nothing.
 */
export function stageRoamMap(
  root: string,
  session: Session,
  ref: { startMap: string; jumpIndex: number },
  mapId: string,
  ctx: { mapConsts: readonly string[] },
): void {
  if (!ctx.mapConsts.includes(mapId)) {
    throw new WildEditError("UNKNOWN_MAP", `Unknown map: ${mapId}`, closestMatches(mapId, ctx.mapConsts, 5));
  }
  if (mapId === ref.startMap) {
    throw new WildEditError("BAD_ROAM_TARGET", `Roam target must differ from its start map: ${mapId}`);
  }

  const { current, before } = heldText(root, session, ROAM_FILE);
  let after: string;
  try {
    after = patchRoamMap(current, ref.startMap, ref.jumpIndex, mapId);
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  let reverted: boolean;
  try {
    const expected = parseRoamRows(current);
    const actual = parseRoamRows(after);
    const row = expected.find((entry) => entry.startMap === ref.startMap);
    const actualRow = actual.find((entry) => entry.startMap === ref.startMap);
    if (!row || !actualRow) generated(ROAM_FILE, "requested roam row is absent from the parsed table");
    row.jumps[ref.jumpIndex] = mapId;
    if (!isDeepStrictEqual(actual, expected)) generated(ROAM_FILE, "patched parse differs from the requested change");
    reverted = isDeepStrictEqual(actual, parseRoamRows(before));
  } catch (error) {
    if (error instanceof WildEditError) throw error;
    generated(ROAM_FILE, error instanceof Error ? error.message : String(error));
  }

  commit(session, ROAM_FILE, before, after, reverted);
}

/**
 * Edits the bug-contest table. `percents`, when supplied, replaces every
 * non-catch-all row's chance: it must have one entry per such row, every entry
 * a non-negative integer, and sum exactly 100 (`BAD_RATE`). `rows` edits
 * species and/or levels by row index; a changed species must be a real species
 * (`UNKNOWN_SPECIES` + closest; an unchanged one is not re-validated), every
 * level must be an integer 1..100, and the merged row must keep
 * `minLevel <= maxLevel` (`BAD_LEVEL_RANGE`). The last row's `-1` marker is
 * never editable.
 */
export function stageContest(
  root: string,
  session: Session,
  edit: { percents?: number[]; rows?: { index: number; species?: string; minLevel?: number; maxLevel?: number }[] },
  ctx: { speciesList: readonly string[] },
): void {
  const { current, before } = heldText(root, session, CONTEST_FILE);
  const rows = parseContestRows(current);

  const percents = edit.percents;
  if (percents !== undefined) {
    if (percents.length !== rows.length - 1) {
      throw new WildEditError("BAD_RATE", `Contest percents need ${rows.length - 1} entries (every row except the catch-all), got ${percents.length}`);
    }
    if (percents.some((percent) => !Number.isInteger(percent) || percent < 0)) {
      throw new WildEditError("BAD_RATE", "Contest percents must be non-negative integers");
    }
    const sum = percents.reduce((total, percent) => total + percent, 0);
    if (sum !== 100) throw new WildEditError("BAD_RATE", `Contest percents must sum to 100, got ${sum}`);
  }

  // Per-index merged view: each edit is validated against the row as earlier
  // edits to the same index leave it, not against the on-disk row.
  const merged = new Map<number, { species: string; minLevel: number; maxLevel: number }>();
  for (const rowEdit of edit.rows ?? []) {
    const diskRow = rows[rowEdit.index];
    // An out-of-range index is the patcher's refusal (WILD_UNSUPPORTED).
    if (!diskRow) continue;
    const currentRow = merged.get(rowEdit.index) ?? { species: diskRow.species, minLevel: diskRow.minLevel, maxLevel: diskRow.maxLevel };
    if (rowEdit.species !== undefined && rowEdit.species !== currentRow.species && !ctx.speciesList.includes(rowEdit.species)) {
      throw new WildEditError("UNKNOWN_SPECIES", `Unknown species: ${rowEdit.species}`, closestMatches(rowEdit.species, ctx.speciesList, 5));
    }
    for (const level of [rowEdit.minLevel, rowEdit.maxLevel]) {
      if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > 100)) {
        throw new WildEditError("BAD_LEVEL_RANGE", `Level must be an integer from 1 to 100: ${level}`);
      }
    }
    const minLevel = rowEdit.minLevel ?? currentRow.minLevel;
    const maxLevel = rowEdit.maxLevel ?? currentRow.maxLevel;
    if (minLevel > maxLevel) {
      throw new WildEditError("BAD_LEVEL_RANGE", `Minimum level ${minLevel} must not exceed maximum level ${maxLevel}`);
    }
    merged.set(rowEdit.index, { species: rowEdit.species ?? currentRow.species, minLevel, maxLevel });
  }

  let after = current;
  try {
    if (percents !== undefined) {
      for (let index = 0; index < percents.length; index++) after = patchContestRow(after, index, { percent: percents[index]! });
    }
    for (const rowEdit of edit.rows ?? []) {
      after = patchContestRow(after, rowEdit.index, { species: rowEdit.species, minLevel: rowEdit.minLevel, maxLevel: rowEdit.maxLevel });
    }
  } catch (error) {
    if (error instanceof WildPatchError) throw new WildEditError(error.code, error.message);
    throw error;
  }

  let reverted: boolean;
  try {
    const expected = parseContestRows(current);
    const actual = parseContestRows(after);
    if (percents !== undefined) {
      for (let index = 0; index < percents.length; index++) {
        const row = expected[index];
        if (!row) generated(CONTEST_FILE, "requested contest row is absent from the parsed table");
        row.percent = percents[index]!;
      }
    }
    for (const rowEdit of edit.rows ?? []) {
      const row = expected[rowEdit.index];
      if (!row) generated(CONTEST_FILE, "requested contest row is absent from the parsed table");
      if (rowEdit.species !== undefined) row.species = rowEdit.species;
      if (rowEdit.minLevel !== undefined) row.minLevel = rowEdit.minLevel;
      if (rowEdit.maxLevel !== undefined) row.maxLevel = rowEdit.maxLevel;
    }
    if (!isDeepStrictEqual(actual, expected)) generated(CONTEST_FILE, "patched parse differs from the requested change");
    reverted = isDeepStrictEqual(actual, parseContestRows(before));
  } catch (error) {
    if (error instanceof WildEditError) throw error;
    generated(CONTEST_FILE, error instanceof Error ? error.message : String(error));
  }

  commit(session, CONTEST_FILE, before, after, reverted);
}
