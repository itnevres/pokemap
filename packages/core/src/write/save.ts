import { existsSync, readFileSync } from "node:fs";
import { writeFilesAtomically, type AtomicEntry, type AtomicIo } from "./atomic.js";
import type { Project } from "../project.js";
import { applyEncounterEdits, type EncounterEdits } from "../edit/encounters.js";
import type { Block, Layout } from "../model/types.js";
import type { MapData } from "../load/maps.js";
import { guardLayoutSave, guardMapSave, type Refusal } from "./guards.js";
import { planBlockdataWrite, planBorderWrite } from "./binary.js";
import { editJson, insertArrayElement, removeArrayElement, type JsonEdit, type JsonPath } from "./jsonEdit.js";
import type { NameCheck } from "../addEvent/types.js";
import { GBA_TRAINER_FILES } from "../addEvent/trainerFiles.js";
import type { TilesetFileEdit } from "../blockEdit/types.js";
import {
  assertPreparedTilesetEdits, checkTilesetBaselines, gbaTilesetEffects, prepareTilesetEdits,
  tilesetBaselineRefusals, tilesetSaveChanges,
} from "../blockEdit/save.js";

/** N7: a staged name that a trainer-file edit introduced (constant or party array) is refused `NAME_TAKEN`; script and text labels stay `LABEL_TAKEN`. */
export function nameRefusalCode(name: string, edits: readonly ScriptReplace[], trainerFiles: readonly string[]): "NAME_TAKEN" | "LABEL_TAKEN" {
  const word = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  const isTrainerEdit = (e: ScriptReplace) => { const path = e.path.replace(/\\/g, "/"); return trainerFiles.some(f => path === f || path.endsWith(`/${f}`)); };
  return edits.some(e => isTrainerEdit(e) && word.test(e.after) && !word.test(e.before)) ? "NAME_TAKEN" : "LABEL_TAKEN";
}

/** Shared name-check logic used by both planSave and commitSave. */
function checkNewNames(
  session: EditSession,
  checkNames: NameCheck,
  mapName: string
): Refusal[] {
  const refusals: Refusal[] = [];
  if (!session.newNames) return refusals;
  for (const name of session.newNames) {
    const result = checkNames(name);
    if (result.taken) {
      const where = result.where ?? `data/maps/${mapName}/map.json`;
      refusals.push({
        code: nameRefusalCode(name, session.scriptReplaces ?? [], GBA_TRAINER_FILES),
        subject: where,
        path: where,
        name,
        message: `${mapName}: ${name} is already defined in ${where}`,
        fix: "Pick another name and add the event again.",
      });
    }
  }
  return refusals;
}

/** What a staged add created besides its own JSON element (Plan H B4): dropped with it when the add is deleted before saving.
 *  `slots` are header renames (`#define from` became `#define to`) held in `scriptReplaces`. */
export interface OwnedScripts { appends: ScriptAppend[]; newNames: string[]; slots: { path: string; from: string; to: string }[]; }
export interface InsertOp { path: JsonPath; index: number; value: unknown; owns?: OwnedScripts; }
export interface RemoveOp { path: JsonPath; index: number; }
/** A plain-text append targeting a NON-json decomp file -- currently only
 *  `scripts.inc` (Task 17's wild-sign write path). Deliberately NOT a
 *  JsonEdit/InsertOp: a `.inc` script file has no JSON structure for
 *  jsonEdit.ts's splice machinery to operate on, and an append is already
 *  exact and lossless with no re-serialisation risk (I2 concerns JSON
 *  documents specifically; a plain-text append changes nothing it doesn't
 *  touch by construction). */
export interface ScriptAppend { path: string; text: string; }
export interface ScriptReplace { path: string; before: string; after: string; }

/** The single append separator rule, shared by commit and sign previews. */
export function applyScriptAppend(text: string, append: ScriptAppend): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const sep = text.endsWith(eol + eol) ? "" : text.endsWith(eol) ? eol : eol + eol;
  return text + sep + append.text;
}

/**
 * The open map's current, possibly-edited state, plus enough of its
 * ORIGINAL state to guard against (guardMapSave needs the map/blocks
 * BEFORE this session's edits, not just after) and to splice against
 * (`originalMapJson` is the raw text `editJson`/`insertArrayElement`/
 * `removeArrayElement` all operate on -- I2 forbids ever re-serialising the
 * whole document, so the raw source text is not optional scaffolding, it
 * is the only thing that can be written back).
 *
 * Lives server-side (see this plan's own architecture note) -- the browser
 * never holds one of these directly, it only ever sees the JSON-safe
 * projection the server sends back after each edit op.
 */
export interface EditSession {
  encounterEdits?: EncounterEdits;
  tilesetEdits?: TilesetFileEdit[];
  mapName: string;
  layout: Layout;
  /** Current, possibly-edited interior blocks (parseBlocks's own full
   *  array, trailing block included -- see binary.ts's own doc comment for
   *  why this must never be reconstructed from width*height). */
  blocks: Block[];
  border: Block[];
  /** Current, possibly-edited map data -- object_events/warp_events/etc.
   *  reflect insertOps/removeOps already applied, so guardMapSave can read
   *  real "next" event positions off it directly. */
  map: MapData;
  /** The ORIGINAL blocks this session opened with -- guardMapSave's own
   *  warp-tile-moved check needs a prev/next pair, and `blocks` above is
   *  already "next" by the time a save is being planned.
   *
   *  **MUST be a deep, independent copy -- never the same array/object
   *  reference as `blocks`.** Aliasing them (e.g. `originalBlocks: blocks`
   *  instead of `originalBlocks: blocks.map((b) => ({ ...b }))`) silently
   *  defeats guardMapSave's warp-tile-moved check with no runtime error:
   *  `before`/`after` would always be the identical object, so `before.
   *  metatileId !== after.metatileId` can never be true no matter what the
   *  player actually painted. Task 8's editSessions.ts (the real
   *  server-side construction site) already deep-copies correctly; any
   *  other constructor -- including the CLI's own equivalent in Task 18 --
   *  must do the same. */
  originalBlocks: Block[];
  /** The ORIGINAL map data this session opened with, for the identical
   *  prev/next reason.
   *
   *  **MUST be a deep, independent copy -- never the same object reference
   *  as `map`.** The same aliasing hazard as `originalBlocks` above applies
   *  here: a shared reference makes `prevMap`/`nextMap` the same object in
   *  guardMapSave, so a warp that silently unpaired from its tile could
   *  never be detected. */
  originalMap: MapData;
  /** Raw, unparsed map.json text, captured at session-open time -- the
   *  splice target for every jsonEdits/insertOps/removeOps entry below.
   *
   *  **MUST be the literal source text read from disk when the session was
   *  opened -- never regenerated later (e.g. via `JSON.stringify(map)`,
   *  which would violate I2) and never reassigned to track `map`'s
   *  edits.** `applyJsonOps` always starts from this exact string; if it
   *  drifted out of sync with `originalMap`/`originalBlocks` (the other two
   *  "as opened" snapshots), the splice and the guard checks would be
   *  reasoning about two different starting points with no error to catch
   *  it. */
  originalMapJson: string;
  /** Scalar field replacements, applied via editJson. */
  jsonEdits: JsonEdit[];
  /** Array insertions, applied via insertArrayElement, in the order given,
   *  BEFORE jsonEdits and removeOps. Every staged index (jsonEdits paths,
   *  removeOps, insertOps) addresses the ORIGINAL file text: an add always
   *  appends, so its `index` is the original array length plus the number
   *  of earlier adds to the same array (`appendIndex` in edit/events.ts). */
  insertOps: InsertOp[];
  /** Original-file indices, one op per removed element (`eventSlot` in
   *  edit/events.ts translates the UI's current index to this one). */
  removeOps: RemoveOp[];
  /** Optional (Task 4 predates Task 17's wild-sign feature; every EARLIER
   *  task's own EditSession fixtures construct one without this field, so
   *  it defaults to empty rather than becoming a required breaking change
   *  to every fixture already written into this plan) -- pending plain-text
   *  appends, currently only ever populated by Task 17's sign write path. */
  scriptAppends?: ScriptAppend[];
  scriptReplaces?: ScriptReplace[];
  /** Names (labels, constants, defines) created by this session. Checked
   *  at plan and commit time via the caller-supplied NameCheck. */
  newNames?: string[];
  isDirty: boolean;
}

export interface PendingChange {
  path: string;
  kind: "json" | "binary" | "text";
  summary: string;
}

export interface SavePlan {
  tilesetEffects: { path: string; maps: string[] }[];
  session: EditSession;
  changes: PendingChange[];
  /** Refusals as of `planSave`'s own snapshot of `session` -- **informational
   *  / display-only** (diff.ts renders these for the player to read before
   *  confirming). This is NOT the save gate: `session` is live/mutable, and
   *  a `SavePlan` can be held across an intervening edit, so this field can
   *  go stale. The actual gate is `commitSave`'s own fresh re-validation
   *  against `plan.session`'s CURRENT state at commit time -- never rely on
   *  this field alone to prevent a write. */
  refusals: Refusal[];
}

/** The exact guard calls both `planSave` and `commitSave` make -- shared so
 *  `commitSave`'s own fresh re-check (closing the stale-refusal race
 *  described on `SavePlan.refusals`) can never drift out of sync with what
 *  `planSave` computed moments earlier. */
function collectRefusals(proj: Project, session: EditSession): Refusal[] {
  return [
    ...((): Refusal[] => {
      const e = session.encounterEdits;
      if (!e || e.edits.length + e.inserts.length === 0) return [];
      const path = proj.paths.wildEncountersJson;
      try {
        if (readFileSync(path, "utf8") === e.originalJson) return [];
      } catch { /* Unreadable encounter sources must also refuse. */ }
      return [{ code: "encounters-changed-on-disk", subject: path, path,
        message: `${path} changed on disk or cannot be read.`, fix: "Reopen the map before saving." }];
    })(),
    ...guardLayoutSave(proj, session.layout, session.blocks, session.border),
    ...guardMapSave(proj, session.layout, session.originalMap, session.map, session.originalBlocks, session.blocks),
    ...(session.scriptReplaces ?? []).flatMap((replace): Refusal[] => {
      try {
        if (readFileSync(replace.path).equals(Buffer.from(replace.before, "utf8"))) return [];
      } catch { /* Missing or unreadable source must also refuse before any write. */ }
      return [{ code: "script-changed-on-disk", subject: replace.path,
        message: `${replace.path} changed on disk or cannot be read.`, fix: "Reopen the map before saving." }];
    }),
    // One replace per path (ruling R-e): a second entry would silently overwrite the first at commit.
    ...(session.scriptReplaces ?? []).filter((replace, i, all) => all.findIndex((r) => r.path === replace.path) !== i)
      .map((replace): Refusal => ({ code: "script-replace-duplicate", subject: replace.path,
        message: `${replace.path} has more than one staged replacement.`, fix: "Reopen the map before saving." })),
  ];
}

/**
 * Computes what a save WOULD do, without writing. Safe to call on every
 * keystroke (I6's "no autosave" half is enforced by never being the thing
 * that writes; `commitSave` is the only writer, and it is always an
 * explicit, separate call).
 */
export function planSave(
  proj: Project,
  session: EditSession,
  opts?: { checkNames?: NameCheck }
): SavePlan {
  const refusals = collectRefusals(proj, session);

  // Fresh name checks at plan time
  if (opts?.checkNames) {
    refusals.push(...checkNewNames(session, opts.checkNames, session.mapName));
  }

  const changes: PendingChange[] = [];

  const blockPlan = planBlockdataWrite(proj.paths.root, session.layout, session.blocks, proj.profile);
  if (blockPlan) {
    changes.push({
      path: blockPlan.path, kind: "binary",
      summary: `${session.layout.blockdataFilepath} -- ${pluralize(blockPlan.changedBlocks.length, "block")} changed`,
    });
  }

  const borderPlan = planBorderWrite(proj.paths.root, session.layout, session.border, proj.profile);
  if (borderPlan) {
    changes.push({
      path: borderPlan.path, kind: "binary",
      summary: `${session.layout.borderFilepath} -- ${pluralize(borderPlan.changedBlocks.length, "block")} changed`,
    });
  }

  const jsonText = applyJsonOps(session);
  if (jsonText !== session.originalMapJson) {
    const opCount = session.jsonEdits.length + session.insertOps.length + session.removeOps.length;
    changes.push({
      path: proj.paths.mapJson(session.mapName), kind: "json",
      summary: `${session.mapName}.json -- ${pluralize(opCount, "field edit")}`,
    });
  }

  const encounters = session.encounterEdits;
  if (encounters && applyEncounterEdits(encounters) !== encounters.originalJson) {
    changes.push({ path: proj.paths.wildEncountersJson, kind: "json",
      summary: `wild_encounters.json -- ${pluralize(encounters.edits.length + encounters.inserts.length, "encounter edit")}` });
  }

  for (const path of new Set((session.scriptReplaces ?? []).map((replace) => replace.path))) {
    const basename = path.split(/[\\/]/).pop() ?? path;
    const summary = basename === "scripts.inc"
      ? "Update sign text in scripts.inc"
      : `${basename} -- constants edited`;
    changes.push({ path, kind: "text", summary });
  }

  // Every entry here was placed by an explicit, already-guarded write (e.g.
  // Task 17's addWildSign, checked by guardSignWrite BEFORE it ever reaches
  // a session) -- unlike jsonText above, there is no "compare against
  // original" step, because scriptAppends never exist unless the player
  // explicitly added one.
  for (const append of session.scriptAppends ?? []) {
    changes.push({
      path: append.path, kind: "text",
      summary: `${append.path} -- append ${pluralize(lineCount(append.text), "line")}`,
    });
  }

  const tilesetEffects = gbaTilesetEffects(proj, session.tilesetEdits ?? []);
  changes.push(...tilesetSaveChanges(proj.paths.root, tilesetEffects));
  refusals.push(...tilesetBaselineRefusals(proj.paths.root, session.tilesetEdits ?? []));
  return { session, changes, refusals, tilesetEffects };
}

/** `${n} ${word}` / `${n} ${word}s` -- the one pluralisation rule every
 *  change summary above shares. */
function pluralize(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Number of lines in an appended text block, counting a trailing newline
 *  (the normal case -- every real append ends with one) as ending the last
 *  line rather than starting an extra empty one. `"a\n".split("\n")` is
 *  `["a", ""]`, which would report a genuine 1-line append as 2 lines; this
 *  strips exactly one trailing `\n` first so the count matches what a
 *  player actually reads in the diff preview before an irreversible
 *  write. */
function lineCount(text: string): number {
  const stripped = text.endsWith("\n") ? text.slice(0, -1) : text;
  return stripped.length === 0 ? 0 : stripped.split("\n").length;
}

/** Computes complete final bytes without writing, in the commit's stable file order. */
export function prepareSave(proj: Project, session: EditSession, _opts?: { checkNames?: NameCheck }): AtomicEntry[] {
  const entries: AtomicEntry[] = [];
  const add = (path: string, after: Buffer): void => {
    entries.push({ path, before: existsSync(path) ? readFileSync(path) : null, after });
  };
  const blockPlan = planBlockdataWrite(proj.paths.root, session.layout, session.blocks, proj.profile);
  if (blockPlan) add(blockPlan.path, blockPlan.bytes);
  const borderPlan = planBorderWrite(proj.paths.root, session.layout, session.border, proj.profile);
  if (borderPlan) add(borderPlan.path, borderPlan.bytes);
  const jsonText = applyJsonOps(session);
  if (jsonText !== session.originalMapJson) add(proj.paths.mapJson(session.mapName), Buffer.from(jsonText, "utf8"));

  if (session.encounterEdits) {
    const text = applyEncounterEdits(session.encounterEdits);
    if (text !== session.encounterEdits.originalJson) add(proj.paths.wildEncountersJson, Buffer.from(text, "utf8"));
  }

  const scripts = new Map<string, AtomicEntry>();
  for (const replace of session.scriptReplaces ?? []) {
    const entry = { path: replace.path, before: readFileSync(replace.path), after: Buffer.from(replace.after, "utf8") };
    scripts.set(replace.path, entry);
  }
  for (const append of session.scriptAppends ?? []) {
    let entry = scripts.get(append.path);
    if (!entry) {
      const before = readFileSync(append.path);
      entry = { path: append.path, before, after: before };
      scripts.set(append.path, entry);
    }
    entry.after = Buffer.from(applyScriptAppend(entry.after.toString("utf8"), append), "utf8");
  }
  entries.push(...scripts.values());
  entries.push(...prepareTilesetEdits(proj.paths.root, session.tilesetEdits ?? []));
  return entries;
}

/**
 * Commits through the shared all-or-nothing writer, after a FRESH refusal
 * check against the live session (never trusting the plan's snapshot).
 * Stages and checks every target before swapping; handled failures restore
 * swapped targets and remove owned temps best effort, reporting any failures.
 * A crash mid-swap or another program writing between check and rename is
 * outside this guarantee. Does not mutate the session.
 */
export function commitSave(
  proj: Project,
  plan: SavePlan,
  prepared?: AtomicEntry[],
  io?: AtomicIo,
  opts?: { checkNames?: NameCheck }
): void {
  const { session } = plan;
  const refusals = collectRefusals(proj, session);

  // Fresh name checks at commit time (never reuse plan.refusals)
  if (opts?.checkNames) {
    refusals.push(...checkNewNames(session, opts.checkNames, session.mapName));
  }

  if (refusals.length > 0) {
    throw new Error(`save refused: ${session.mapName}: ${refusals.map((r) => `${r.code} (${r.subject})`).join(", ")}`);
  }
  const entries = prepared ?? prepareSave(proj, session);
  assertPreparedTilesetEdits(proj.paths.root, session.mapName, session.tilesetEdits ?? [], entries);
  checkTilesetBaselines(proj.paths.root, session.tilesetEdits ?? []);
  writeFilesAtomically(entries, proj.paths.root, io);
}

/** insertOps first, then jsonEdits (scalar replace), then removeOps. insertOps
 *  are applied in the order given and only ever APPEND (see
 *  EditSession.insertOps's own doc comment on index semantics), so an insert
 *  never shifts an existing element's index and a jsonEdit aimed at a
 *  pre-existing index is unaffected by running after it; a jsonEdit aimed at
 *  an element added in the same session (add, then move) needs the insert
 *  applied first or its index is not present yet (Plan H Task B, D30).
 *  removeOps last, highest index first within each distinct array path, so
 *  removing several elements from the same array in one commit does not
 *  invalidate a later removal's own index. */
function applyJsonOps(session: EditSession): string {
  let text = session.originalMapJson;
  for (const op of session.insertOps) text = insertArrayElement(text, op.path, op.index, op.value);
  if (session.jsonEdits.length > 0) text = editJson(text, session.jsonEdits);
  const removesByPath = new Map<string, number[]>();
  for (const op of session.removeOps) {
    const key = JSON.stringify(op.path);
    removesByPath.set(key, [...(removesByPath.get(key) ?? []), op.index]);
  }
  for (const [key, indices] of removesByPath) {
    const path = JSON.parse(key) as JsonPath;
    for (const index of [...indices].sort((a, b) => b - a)) text = removeArrayElement(text, path, index);
  }
  return text;
}
