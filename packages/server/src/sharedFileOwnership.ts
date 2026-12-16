import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BlockEditRefusal, type BlockEditCode } from "@pokemap/core/blockEdit/types";
import type { EditSession } from "@pokemap/core/write/save";
import type { GbcEditSession } from "@pokemap/core/gbc/write/save";
import { GBC_MAPS_ASM } from "@pokemap/core/gbc/edit/header";

/**
 * One owner per shared project file (Plan 3 row 3c). A file several maps can
 * edit as a whole -- GBA `wild_encounters.json`, a GBC `data/wild/*.asm`, a
 * constants header -- is staged in the first map's session, and a second map
 * must wait rather than stage an edit whose baseline is about to go stale.
 * `blockEditOwnership.ts` covers tileset files; this covers the rest.
 */

/** The GBA wild file, relative to the project root. Its staged edits live in `EditSession.encounterEdits`. */
export const GBA_WILD_ENCOUNTERS_PATH = "src/data/wild_encounters.json";

export interface SharedFileEntry {
  session: EditSession | GbcEditSession;
}

/**
 * True when `session` holds a staged edit to `path` (relative to `root`; both
 * sides are resolved before comparing). GBA: a `scriptReplaces` entry for it,
 * or staged `encounterEdits` (at least one edit or insert) when `path` is the
 * wild file. GBC: a `constEdits` entry for it, whole-file replacements being
 * how every `data/wild/*.asm` edit is staged.
 */
export function holdsSharedFile(session: EditSession | GbcEditSession, root: string, path: string): boolean {
  const target = resolve(root, path);
  if ("eventsText" in session) return (session.constEdits ?? []).some(edit => resolve(root, edit.path) === target);
  if ((session.scriptReplaces ?? []).some(edit => resolve(root, edit.path) === target)) return true;
  const staged = session.encounterEdits;
  return staged !== undefined && staged.edits.length + staged.inserts.length > 0 && resolve(root, GBA_WILD_ENCOUNTERS_PATH) === target;
}

/** The alphabetically first OTHER map whose session holds `path`, or undefined. */
export function sharedFileOwner(entries: Iterable<[string, SharedFileEntry]>, root: string, mapName: string, path: string): string | undefined {
  return [...entries]
    .filter(([name, entry]) => name !== mapName && holdsSharedFile(entry.session, root, path))
    .map(([name]) => name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
}

/**
 * Throws `BlockEditRefusal(code, "<path>: <owner> has unsaved edits to this
 * file; save or discard them there first")` when another open session holds a
 * staged edit to `path`. The caller's own session is never refused; with no
 * other session open nothing is.
 */
export function requireSharedFileOwnership(entries: Iterable<[string, SharedFileEntry]>, root: string, mapName: string, path: string, code: BlockEditCode = "NOT_OWNER"): void {
  const owner = sharedFileOwner(entries, root, mapName, path);
  if (owner !== undefined) throw new BlockEditRefusal(code, `${path}: ${owner} has unsaved edits to this file; save or discard them there first`);
}

/** The file's text, or null when it cannot be read. */
function readOrNull(path: string): string | null {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

/**
 * Refuses (`FILE_CHANGED`) a GBC session state whose staged `data/maps/maps.asm`
 * `before` (Plan 3 row 2c, the shared header file) is no longer what is on
 * disk -- the header mirror of `checkWildBaselines`, so an undo or redo never
 * brings back a header staging against a stale baseline. Nothing staged there
 * (or a GBA session): no check.
 */
export function checkMapsAsmBaseline(session: EditSession | GbcEditSession, root: string): void {
  if (!("eventsText" in session)) return;
  for (const edit of session.constEdits ?? []) {
    if (edit.path !== GBC_MAPS_ASM) continue;
    if (readOrNull(resolve(root, edit.path)) !== edit.before) throw new BlockEditRefusal("FILE_CHANGED", `${edit.path}: changed on disk since the header edit was staged`);
  }
}

/**
 * Refuses (`FILE_CHANGED`) a session state whose staged wild baseline is no
 * longer what is on disk -- the undo/redo mirror of `checkTilesetBaselines`.
 * An undo or redo can restore a wild staging whose baseline another map has
 * since saved past; allowing it would let the restored session commit against
 * the old text and either lose the other map's write or be refused later at
 * save time. Nothing staged wild: no check.
 *
 * GBA: the staged `encounterEdits.originalJson` against `wild_encounters.json`.
 * GBC: every staged `data/wild/` whole-file replacement's `before` against the
 * file, the same comparison `guardGbcSave` makes.
 */
export function checkWildBaselines(session: EditSession | GbcEditSession, root: string): void {
  if ("eventsText" in session) {
    for (const edit of session.constEdits ?? []) {
      if (!edit.path.startsWith("data/wild/")) continue;
      if (readOrNull(resolve(root, edit.path)) !== edit.before) throw new BlockEditRefusal("FILE_CHANGED", `${edit.path}: changed on disk since the wild edit was staged`);
    }
    return;
  }
  if (!holdsSharedFile(session, root, GBA_WILD_ENCOUNTERS_PATH)) return;
  const baseline = session.encounterEdits?.originalJson;
  if (baseline === undefined || readOrNull(resolve(root, GBA_WILD_ENCOUNTERS_PATH)) !== baseline) {
    throw new BlockEditRefusal("FILE_CHANGED", `${GBA_WILD_ENCOUNTERS_PATH}: changed on disk since the wild edit was staged`);
  }
}
