# Digest 19-6: Add Event builders and routes, for a `newTrainer` option

Repo (read-only): `C:\Programming Projects\PokeMap\.claude\worktrees\angry-allen-7a5afb`
All paths below are relative to that root. Line numbers are from the files as read.

Not read in depth (so claims about them are inferred, not verified): `packages/core/src/write/save.ts` (planSave/commitSave/planFingerprint), `packages/server/src/sessionStore.ts`, `packages/server/src/gbcEditSessions.ts` (only lines 11-54 seen), `packages/core/src/edit/commands.ts`, `packages/core/src/addEvent/entryPoints.ts`, `gbaCopy.ts` / `gbcCopy.ts` bodies, `gbcOptions.ts` lines 1-46, `gbaTrainers.ts` / `gbcTrainers.ts` readers.

Tool note: one Bash call was blocked by an auto-mode hook that rewrote its input (`rtk grep`); the lookups were done with Grep/Read instead.

---

## 1. `packages/core/src/addEvent/types.ts` (whole file, 40 lines)

```ts
export type EventKind = "object" | "warp" | "coord" | "bg";
export type ObjectType = "npc" | "itemball" | "trainer";
export type TrainerRef = { id: string; label: string };
export type GbaBehaviors = Record<string, number>;
export interface EventOptions {
  family: "gba" | "gbc";
  sprites: string[]; movements: string[]; flags: string[]; vars: string[];
  items: string[]; trainers: TrainerRef[]; bgTypes: string[]; facings: string[];
  secretBases: string[]; palettes: string[]; maps: string[];
  objectCap: number; freeFlagSlots: number; freeVarSlots: number;
}
export interface MapEventOptions {
  entryPoints: string[]; localScripts: string[]; localTexts: string[]; scenes: string[];
  warps: { n: number; x: number; y: number }[];
  stagedFlags?: string[]; stagedVars?: string[];
  tileInfo?: { x: number; y: number; warpCapable: boolean }; returnsTo?: boolean;
}
export interface CopyPreview { label: string; body: string; texts: Record<string, string> }
export interface TextPreview { label: string; text: string }
/** Whole-file replacements; accumulate one entry per path, retaining the original before. */
export type FileReplace = { path: string; before: string; after: string };
export type ScriptChoice = { mode: "existing"; label: string }
  | { mode: "copy"; from: string; label: string; body: string; texts: Record<string, string> }
  | { mode: "new"; label: string; text: string };
export type TextChoice = { mode: "copy"; from: string; text: string } | { mode: "new"; text: string };
export type NameChoice = { mode: "existing"; name: string } | { mode: "new"; name: string };
export interface AddEventForm {
  kind: EventKind; x: number; y: number; objectType?: ObjectType;
  fields: Record<string, string>; script?: ScriptChoice;
  texts?: Record<"seen" | "beaten" | "after", TextChoice>; flag?: NameChoice; varName?: NameChoice;
}
export type RefusalCode = "NAME_INVALID" | "LABEL_TAKEN" | "OBJECT_CAP" | "NO_SCENES"
  | "NO_FLAG_SLOT" | "NO_VAR_SLOT" | "NO_SCRIPTS_INC" | "COPY_UNBOUNDED"
  | "COPY_FALLTHROUGH" | "COPY_FOREIGN_LOCAL" | "COPY_NOT_SCRIPT" | "BAD_OPTION";
export class AddEventRefusal extends Error {
  constructor(public code: RefusalCode, message: string, public path?: string) {
    super(message); this.name = "AddEventRefusal";
  }
}
export type NameCheck = (name: string) => { taken: boolean; where?: string };
```

Notes: `FileReplace` (line 21) is the GBC `constEdits` element type. The GBA side uses `ScriptReplace` from `core/write/save` (`{path, before, after}` shape, used in `GbaAddCtx.scriptReplaces`). `AddEventRefusal` is thrown; the trainer adders below do NOT use it.

---

## 2. Exported builders, candidate shape, and how extra edits flow

### 2a. Builder signatures (exact)

GBA, `packages/core/src/addEvent/gbaBuild.ts`
- L17-19: `export type GbaAddCtx = { options: EventOptions; mapOptions: MapEventOptions; root: string; mapName: string; tileElevation: number; freeFlags: string[]; freeVars: string[]; scriptReplaces: ScriptReplace[]; check: NameCheck; charmap: Charmap; stagedTexts?: string[] };`
- L26: `export function defaultGbaLabels(mapName: string, kind: EventKind, check: NameCheck): { script: string; text: string }`
- L34-39:
```ts
export function buildGbaAddEvent(map: MapData, scriptsInc: string | null, form: AddEventForm, ctx: GbaAddCtx): {
  value: Record<string, unknown>; scriptAppends: ScriptAppend[]; scriptReplaces: ScriptReplace[]; newNames: string[];
  slots: { path: string; from: string; to: string }[];
  created: { kind: EventKind; index: number };
}
```

GBC, `packages/core/src/addEvent/gbcBuild.ts`
- L16-18: `export type GbcAddCtx = { options: EventOptions; mapOptions: MapEventOptions; mapConsts: Set<string>; eventFlagsDisk: string; constEdits: FileReplace[]; check: NameCheck; charmap: Charmap; destinationWarpCount?: (mapConst: string) => number };`
- L21: `export function defaultGbcLabel(mapName: string, kind: EventKind, check: NameCheck): string`
- L30-34:
```ts
export function buildGbcAddEvent(text: string, mapName: string, form: AddEventForm, ctx: GbcAddCtx): {
  text: string; events: GbcMapEvents; constEdits: FileReplace[]; newNames: string[]; created: { kind: EventKind; index: number };
  owned: Omit<OwnedGbcAdd, "newNames"> | null;
} 
```

Both builders are pure: they never mutate ctx, session, or text.

### 2b. Candidate and result shape

Route side, `packages/server/src/addEventRoutes.ts` (`create`, GBA L282-319; GBC L358-383). The route clones the session (`structuredClone(entry.session)`, L283 / L359), restores `candidate.tilesetEdits` from the session (L285 / L361), validates the form, builds, then:
- GBA: `candidate.map = added.map` (L300); `insertOps` gets the new op plus `owns` (L302); `scriptAppends` is concatenated (L303); `scriptReplaces = built.scriptReplaces` (L304, replace-not-append); `newNames` concatenated (L304). Then the candidate JSON is re-parsed (L307-315), names are rechecked (L316), `hooks.verifyCandidate?.(candidate)` runs (L316), and only then `entry.stack.push(entry.session, snapshotCommand(...))` (L317).
- GBC: `candidate.eventsText = built.text` and `candidate.events = parseMapEvents(...)` (L374); `candidate.constEdits = built.constEdits` (L375, replace-not-append); `newNames` concatenated (L375); `ownedAdds` appended when the add owns blocks/consts/names (L376-378); the same recheck and verifier hook (L379), then the stack push (L380).
- Return value GBA: `{ map, isDirty, canUndo, canRedo, created }` (L318). GBC: `{ blocks, events, isDirty, canUndo, canRedo, created }` (L381-382).

### 2c. How extra file edits flow, GBA (script and header edits)

- Script bodies: the builder emits `scriptAppends: [{ path: paths.mapScriptsInc(mapName), text }]` (gbaBuild.ts L268). The route appends them (addEventRoutes.ts L303).
- Header slot renames (FLAG/VAR `_UNUSED_` define renamed): inside `slot()` (gbaBuild.ts L115-136). The current header text comes from `headerText(rel)` (L50-54), which returns an existing `scriptReplaces` entry's `after` if one exists, otherwise the disk file. The rename is written as `edit.after = after` if an entry exists (L132-133), else `scriptReplaces.push({ path: abs(rel), before: current, after })`. So scriptReplaces accumulates one entry per path, and the list returned by the builder is the full replacement list (L304 replaces the session's list).
- Slot record: `slots.push({ path: abs(rel), from: free!, to: proposed })` (L134). The route stores it as `owns.slots` (addEventRoutes.ts L301).
- Preview: there is no separate preview of scriptReplaces in the route. The candidate is what the user sees via the session (`sendSession`, `session` GET). Plan/diff is computed later by core's `planSave` through `signPlan` (see section 4).
- Commit: the session's `scriptReplaces` (and `scriptAppends`, `insertOps`, `jsonEdits`) are consumed by core's plan/commit. Core `write/save.ts` was not read.

### 2d. How extra file edits flow, GBC

- Blocks (scripts, object `trainer` blocks, bg conditional blocks): emitted into a `blocks` array (gbcBuild.ts L65), then inserted after the `${mapName}_MapEvents:` anchor via `replaceLines` (L231-236). They are part of `text`, so they go into `candidate.eventsText` (L374). No separate script-append list exists in GBC.
- Event flag constants: `flag()` (gbcBuild.ts L86-104) computes the free gap via `gbcEventGap(current, file)` and inserts `\tconst ${name}` into `constants/event_flags.asm` with `insertLineAfter` (L101). It stores the result in `constEdits` (L102: `edit.after = after` or `constEdits.push({ path: file, before, after })`).
- Owned record for delete: `owned` (gbcBuild.ts L237-238) holds `blocks` and `consts: [{ path: "constants/event_flags.asm", name }]`. The route stores it as `candidate.ownedAdds` (addEventRoutes.ts L376-378).

### 2e. Where the trainer id string is set on the object, and which form field

- GBA, `packages/core/src/addEvent/gbaBuild.ts` L247-261:
  - L252: `const trainer = option(f.trainer, ctx.options.trainers.map(t => t.id), "trainer");` (form field: `form.fields.trainer`; allowed set = `options.trainers[].id`, i.e. `TRAINER_*` constants from `include/constants/opponents.h`).
  - L253: `sight = String(number(f.sightRange, "3", "sight range", 0, 255));`
  - L254: texts required: `if (!form.texts) fail("BAD_OPTION", ...)`.
  - L257: `emit(target, \`\ttrainerbattle_single ${trainer}, ${seen}, ${beaten}\n\tmsgbox ${after}, MSGBOX_AUTOCLOSE\n\tend\`, true);`
  - L264: `trainer_type: kind === "trainer" ? "TRAINER_TYPE_NORMAL" : "TRAINER_TYPE_NONE"`, `trainer_sight_or_berry_tree_id: sight`.
  - Trainer texts are `TRAINER_TEXTS = ["Intro", "Defeated", "PostBattle"]` (L22), claimed as `${textLabelOf(target)}${s}` (L255).
- GBC, `packages/core/src/addEvent/gbcBuild.ts` L203-212:
  - L206: `const trainer = ctx.options.trainers.find(t => t.id === f.trainer);`
  - L207: `if (!trainer || !/^[A-Za-z_]\w*,[A-Za-z_]\w*$/.test(trainer.id)) fail("BAD_OPTION", \`invalid trainer ${f.trainer}\`);`
  - L208: texts required.
  - L212: `emit(target, \`\ttrainer ${trainer!.id.split(",").join(", ")}, ${event}, ${seen}, ${beaten}, 0, ${after}\`);`
  - Form field: `form.fields.trainer`, id format `CLASS,CONST`.

Key point for `newTrainer`: both builders take the trainer only as an existing id from `ctx.options.trainers`. Nothing in the builder adds a trainer. The new id must be in `options.trainers` (through an overlay, which does not exist; see section 4) or the builder refuses with BAD_OPTION.

---

## 3. Trainer adders (pure functions, not wired into the server)

No server route or builder calls `addGbaTrainer` or `addGbcTrainer` (grep of `packages/` found them only in `core/src/index.ts`, the two trainer source files, the core trainer tests, and the server's `addEventRoutes.ts` name match `createGbaAddEventRoutes`).

### 3a. `packages/core/src/trainers/addGbaTrainer.ts`

Input types (L4-23, verbatim):
```ts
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
  partyName?: string;
}
```
Result and codes (L23-27, verbatim):
```ts
export type GbaRefusalCode =
  "NO_TRAINER_SLOT" | "NAME_TAKEN" | "SOURCE_UNSUPPORTED" | "BAD_PARTY" | "UNSUPPORTED_LAYOUT" | "BAD_NAME";
export type AddGbaTrainerResult =
  | { ok: true; edits: { path: string; before: string; after: string }[]; newId: number; define: string; partyName: string }
  | { ok: false; code: GbaRefusalCode; message: string };
```
Signature (L72): `export function addGbaTrainer(files: AddGbaTrainerFiles, request: AddGbaTrainerRequest): AddGbaTrainerResult`

- File keys: the caller supplies `path` and `text` for `opponents`, `trainers`, `parties`. The function uses `files.opponents.path`, `files.trainers.path`, `files.parties.path` only as the `path` on the returned edits (L218-220). It does not read disk. `trainersParty` set at all → `UNSUPPORTED_LAYOUT` (L73-75).
- Errors are RETURNED as `{ok:false, code, message}` via `refuse()` (L29-31). They are not thrown. `AddEventRefusal` is not used.
- Edits: the three files are returned as whole `before`/`after` texts (L217-221). `newId` is `count.value` (the old TRAINERS_COUNT, a number), and `define` is the new constant name (`request.constant`). Note the GBA `newId` is numeric, not the `TRAINER_*` string the builder needs; the builder's trainer id is `define`.
- It bumps `TRAINERS_COUNT` by 1 and adds `#define <CONST> <old count>` to opponents.h (L185-190). It never edits `MAX_TRAINERS_COUNT` (refused with NO_TRAINER_SLOT, L109-111).
- Party name default: `sParty_<Pascal>` from the constant, with `_2`, `_3` suffix on collision (L125-135).

### 3b. `packages/core/src/trainers/addGbcTrainer.ts`

Input types (L8-23, verbatim):
```ts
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
```
Result and codes (L31-35, verbatim):
```ts
export type AddGbcTrainerCode = "NAME_TAKEN" | "SOURCE_UNSUPPORTED" | "INCONSISTENT_CLASS" | "BAD_PARTY" | "BAD_NAME";
export type AddGbcTrainerResult =
  | { ok: true; edits: AddGbcTrainerEdit[]; newId: string }
  | { ok: false; code: AddGbcTrainerCode; message: string };
```
Signature (L110): `export function addGbcTrainer(files: Readonly<Record<string, string>>, request: AddGbcTrainerRequest): AddGbcTrainerResult`

- File keys (L4-6): `constants/trainer_constants.asm` (required, CONSTANTS_PATH), `data/trainers/parties.asm` (required, PARTIES_PATH), `data/trainers/party_pointers.asm` (required, POINTERS_PATH). A missing key returns `SOURCE_UNSUPPORTED` (L113-116). Keys are the relative paths and are also the `path` on the returned edits.
- Errors returned, not thrown (`refuse`, L41).
- Edits: exactly two, `constants/trainer_constants.asm` (const line inserted after the class's last const at `block.lastEnd`, L190) and `data/trainers/parties.asm` (party block appended after the group's `lastEnd`, L191). Each carries full `before`/`after` text.
- `newId` is the string `${block.className},${request.constant}` (L188), which is exactly the `TrainerRef.id` form. This is the value the GBC builder's `find(t => t.id === f.trainer)` needs.
- The new trainer's `typeText` is copied from the source (`source.typeText`, L180), so the kind is kept.
- Refuses with `INCONSISTENT_CLASS` when the class/party-group order cannot be confirmed through `party_pointers.asm` (L138-145).
- Duplicate-name check against all `constants/*.asm` `const`/`DEF` names and class names (L167-169).

### 3c. Writing the trainer edits into the Add Event flow

The builders have no channel for `constants/trainer_constants.asm` or `data/trainers/parties.asm`:
- GBA: `scriptReplaces` only receives header edits from `slot()`, and only for `include/constants/flags.h` and `vars.h` (the `HEADERS` map, gbaBuild.ts L41). An `opponents.h` / `trainers.h` / `parties.h` edit has no path in `GbaAddCtx`.
- GBC: `constEdits` is `FileReplace[]`, and the builder only touches `constants/event_flags.asm` (gbcBuild.ts L94-102). A trainer edit for `trainer_constants.asm` and `parties.asm` would need to be carried as additional `FileReplace` entries in the same list, and the GBC route's ownership guard only checks event_flags (`requireStagedHeaderOwnership`, addEventRoutes.ts L195-203).

---

## 4. `packages/server/src/addEventRoutes.ts` (385 lines)

### 4a. Exports and what they return

- L35: `export type AddEventHooks = { verifyCandidate?: (candidate: EditSession | GbcEditSession) => void };`
- L41: `export function nameCheckFor(store: Store, family: "gba" | "gbc", mapName: string, symbolIndex: SymbolIndex): NameCheck`
- L99: `export function eventFailure(family: "gba" | "gbc", map: string, error: unknown)` → `{ error: "<map>: <path>: <msg>", code }`; `code` is `error.code` for an `AddEventRefusal`, else `"BAD_OPTION"`.
- L242: `export function createGbaAddEventRoutes(project: Project, store: GbaStore, hooks: AddEventHooks = {}, symbols = createSymbolIndexCache(project.paths.root, "gba"))`
  - Returns `{ invalidate, check, freshCheck, checkHeaderOwnership(name, candidate: EditSession), handleOptions(url, send), create(name, value) }` (L278-320).
- L323: `export function createGbcAddEventRoutes(proj: GbcProject, store: GbcStore, hooks: AddEventHooks = {}, symbols = createSymbolIndexCache(proj.root, "gbc"))`
  - Same shape, `checkHeaderOwnership(name, candidate: GbcEditSession)`, `create`, etc. (L354-384).

### 4b. Route table (all under `/api/edit/:name/...` unless noted)

Route wiring is NOT in `addEventRoutes.ts`. It is in the edit-route modules, which call `addEvents.*`:

GBA, `packages/server/src/gbaEditRoutes.ts` (regex dispatch per route; method checked on each):
- `POST /event/create`: L61-72. Calls `addEvents.create(name, JSON.parse(text))`. Success: `send(200, { ...body, ...overlayStamp() })`. Error: `eventFailure("gba", name, error)` as 400.
- `POST /paint/begin` (L81), `POST /paint/apply` (L100), `POST /paint/end` (L196): not part of add-event.
- `GET /session` (L213).
- `POST /undo` (L222-230): if `!editSessions.has(name)` returns an empty "nothing open" 200; otherwise `entry.stack.undo(entry.session)`.
- `POST /redo` (L232-249): `entry.stack.redo(entry.session, candidate => { addEvents.checkHeaderOwnership(name, candidate); ...tileset ownership...; checkTilesetBaselines(...) })`. Catch: `BlockEditRefusal` → 409 `{error, code}`; other → `eventFailure("gba", name, error)` as 400.
- `POST /discard` (L258-271): `editSessions.close(name); addEvents.invalidate();` then 200 "nothing open" body. Idempotent. 404 if the map name is unknown.
- `GET /plan` (L277-284): `signPlan(name).body` as 200. On error, 200 with `{ changes: [], ...signFailure(...), signNotices: [], fingerprint: null }`.
- `POST /commit` (L286-~331): body must be an object with a `fingerprint` string (else 400 `PLAN_FINGERPRINT_MISSING`, L298-302). Then `fresh = signPlan(name)` (L304); `plan.refusals.length > 0` → 400 `body` (L307); `prepareError` → 500 (L308); `body.fingerprint !== fingerprint` → 409 with `notice.code = "PLAN_CHANGED"` (L309-312). Otherwise `commitSave(project, plan, prepared, undefined, { checkNames: fresh.checkNames })` (L315), then `editSessions.close(name)` on success only (L317). `finally`: `syncOverlay(); symbols.invalidate(); addEvents.invalidate(); project.forgetMap(name); ctx.allMapsCache = undefined;` (L320-329).
- Event move/add/delete and sign/indicator routes exist (L352, L396, L424, L463-627) and are not add-event creation.

GBC, `packages/server/src/gbcEditRoutes.ts`:
- Dispatch (L510-518): `if (!url.pathname.startsWith("/api/edit/")) return false;` then `m = /^\/api\/edit\/([^/]+)\/(.+)$/`, then `routes[\`${req.method} ${m[2]}\`]`. Unknown → 404.
- Route table `routes` (L280): `"POST event/create"` (L281-284, `addEvents.create(name, body)`, 400 on error via `eventFailure("gbc", ...)`), `"POST undo"` (L402-407), `"POST redo"` (L408-422, `checkHeaderOwnership` at L412, same error mapping as GBA), `"GET session"` (L423), `"POST discard"` (L424: `store.close(name); addEvents.invalidate();`), `"GET plan"` (L484), `"POST commit"` (L459; PLAN_CHANGED notice at L470), `"POST event/move"` (L425), `"POST event/add"` (L431), `"GET indicator/at"` (L285).
- GBC `signPlan(name)` (L259-277): `refreshGbcLinkedSigns`, then `checkNames = addEvents.freshCheck(name)` (L261), `planGbcSave(...)`, `prepareGbcSave(...)`, and `fingerprint: planFingerprint(prepared)` (L274-275).

Options route (both families): `GET /api/event-options` and `/api/event-options/:map`, `/api/event-options/:map/copy?label=`, `/api/event-options/:map/text?label=` (see 4e). Method is NOT checked by `optionsHandler`.
- GBA caller: `packages/server/src/gbaReadRoutes.ts:39` (`if (addEvents.handleOptions(url, send)) return;`).
- GBC caller: `packages/server/src/gbcEditRoutes.ts:496`.

### 4c. Preview, commit, undo, discard, stage flow (GBA and GBC are the same shape)

1. Stage: `POST /api/edit/:name/event/create` → `addEvents.create(name, form)` mutates the session through `entry.stack.push(entry.session, snapshotCommand(...))` (GBA L317; GBC L380). It is one undo step.
2. Preview: `GET /api/edit/:name/plan` → `signPlan(name)` → core plan + `prepared` + `fingerprint`. Returns the diff. (Core plan internals not read.)
3. Commit: `POST /api/edit/:name/commit` with `{ fingerprint }`. Fresh re-plan; compare fingerprints; `commitSave(...)` with `checkNames: fresh.checkNames`. Session closed on success only.
4. Undo / redo: `POST .../undo`, `POST .../redo`. Redo re-runs the header-ownership callback before reapplying.
5. Discard: `POST .../discard` closes the map's session entry and invalidates the options cache.

### 4d. `requireHeaderOwnership` and `requireStagedHeaderOwnership`

Verbatim, `addEventRoutes.ts` L80-90:
```ts
function requireHeaderOwnership(store: Store, mapName: string, path: string, code: "NO_FLAG_SLOT" | "NO_VAR_SLOT") {
  const target = resolve(store.root, path);
  for (const [other, entry] of store.entries()) {
    if (other === mapName) continue;
    const s = entry.session;
    const edits = "eventsText" in s ? s.constEdits ?? [] : s.scriptReplaces ?? [];
    if (edits.some(edit => resolve(store.root, edit.path) === target)) {
      throw new AddEventRefusal(code, `${other} has an unsaved new constant in this file; save or undo it there first`, path);
    }
  }
}
```

Verbatim, L195-203:
```ts
function requireStagedHeaderOwnership(store: Store, mapName: string, candidate: EditSession | GbcEditSession) {
  const headers: [string, "NO_FLAG_SLOT" | "NO_VAR_SLOT"][] = "eventsText" in candidate
    ? [["constants/event_flags.asm", "NO_FLAG_SLOT"]]
    : [["include/constants/flags.h", "NO_FLAG_SLOT"], ["include/constants/vars.h", "NO_VAR_SLOT"]];
  const edits = "eventsText" in candidate ? candidate.constEdits ?? [] : candidate.scriptReplaces ?? [];
  for (const [path, code] of headers) if (edits.some(edit => resolve(store.root, edit.path) === resolve(store.root, path))) {
    requireHeaderOwnership(store, mapName, path, code);
  }
}
```

What they guard:
- They protect ONLY the flag/var header files, and only for files that another open session has already edited (its `constEdits` for GBC, `scriptReplaces` for GBA). The owner is the first other session that touches the file. A second map must wait.
- Create-time (not staged candidate) checks:
  - GBA `create` L287-290: `include/constants/flags.h` with `NO_FLAG_SLOT` when `flag.mode === "new"` and (kind `object`, or kind `bg` with `fields.bgType === "hidden_item"`); `include/constants/vars.h` with `NO_VAR_SLOT` when `varName.mode === "new"` and kind `coord`.
  - GBC `create` L363-365: `constants/event_flags.asm` with `NO_FLAG_SLOT` when `flag.mode === "new"` and (kind `object`, or kind `bg` with bgType in `BGEVENT_ITEM`, `BGEVENT_IFSET`, `BGEVENT_IFNOTSET`). No vars check in GBC.
- Redo-time checks: `checkHeaderOwnership` (L280 GBA, L356 GBC) calls `requireStagedHeaderOwnership` (see redo callbacks above).
- NOT guarded today: `trainer_constants.asm`, `parties.asm`, `opponents.h`, `trainers.h` (no ownership or slot logic at all).

### 4e. Stale plan detection

- Plan fingerprint (GBA `signPlan` in gbaEditRoutes; GBC L274-275): `plan.refusals.length > 0 || prepareError ? null : planFingerprint(prepared)`. Any change to the bytes that would be written changes the fingerprint.
- Commit: the route recomputes `signPlan(name)` and compares `body.fingerprint` to the client's `fingerprint`; mismatch → 409 `PLAN_CHANGED` (GBA L309-312; GBC L470). Missing fingerprint → 400 `PLAN_FINGERPRINT_MISSING` (GBA L298-302).
- Second check at write: `commitSave(..., { checkNames: fresh.checkNames })` (L315). The name check runs on the fresh index (the GBC `signPlan` uses `freshCheck`, L261; the GBA `signPlan` body was not read, so its use of fresh vs cached index is unverified). Test "commit rebuilds symbols after plan and refuses an unrelated-file collision without writes" (addEventRoutes.test.ts L310-319) shows a 400 `LABEL_TAKEN` with no file changes.

### 4f. Staged candidates per session

- `createEditSessionStore(project)` (`packages/server/src/editSessions.ts` L65-67) → `createSessionStore(project.paths.root, mapName => openGbaEntry(project, mapName))`. GBC equivalent: `createGbcEditSessionStore(proj)` (`gbcEditSessions.ts` L54).
- The store is a per-process `Map<mapName, SessionEntry>` (editSessions.ts L23-25 doc; `sessionStore.ts` not read).
- GBA `SessionEntry` (editSessions.ts L13-21, verbatim fields): `session: EditSession; signBaselines: Map<string, string>; stack: EditCommandStack; strokeStartBlocks: EditSession["blocks"] | null;`
- GBC: `GbcSessionEntry` at `gbcEditSessions.ts` L11 (not read in full).
- One entry per map. So "staged" means one candidate per open map, and one undo stack per map.

### 4g. Options payload and index build and cache

- `optionsCache(root, family, store)` (addEventRoutes.ts L134-149), verbatim core:
```ts
function optionsCache(root: string, family: "gba" | "gbc", store: Store) {
  let cached: EventOptions | undefined;
  let entryPoints: EntryPointIndex | undefined;
  const slots: Partial<Record<"FLAG" | "VAR", string[]>> = {};
  return {
    invalidate: () => { cached = undefined; entryPoints = undefined; delete slots.FLAG; delete slots.VAR; },
    entryPoints: () => entryPoints ??= buildEntryPointIndex(family, root),
    slots: (kind: "FLAG" | "VAR") => slots[kind] ??= freeGbaSlots(root, kind),
    get: (mapName?: string): EventOptions => {
      cached ??= family === "gba" ? loadGbaEventOptions(root) : loadGbcEventOptions(root);
      const names = new Set(ownNewNames(store, mapName));
      return { ...cached, flags: [...new Set([...cached.flags, ...[...names].filter(n => n.startsWith(family === "gba" ? "FLAG_" : "EVENT_"))])],
        vars: [...new Set([...cached.vars, ...[...names].filter(n => n.startsWith("VAR_"))])] };
    },
  };
}
```
- Global `EventOptions` is loaded once from disk (`loadGbaEventOptions(root)` gbaOptions.ts L100-135, `loadGbcEventOptions(root)` gbcOptions.ts L7) and cached until `invalidate()`.
- Trainers in the GBA global options: `include/constants/opponents.h` via `cDefines`, filtered `TRAINER_` prefix and `optionName`, id = label = constant name (gbaOptions.ts L129-130).
- Trainers in the GBC global options: from `constants/trainer_constants.asm` (`gbcOptions.ts` L16-24): `id = \`${trainerClass},${t[1]}\``, label = same.
- Overlay of staged names (exists today, own map only): `optionsCache.get(mapName)` adds the map's own session `newNames` to `flags` (prefix `FLAG_` for GBA, `EVENT_` for GBC) and `vars` (prefix `VAR_`). Also `mapOptions` adds `stagedFlags` / `stagedVars` from the own session (GBA L254-256; GBC L332-334). Other sessions' names are NOT in options.
- Other sessions' names are reserved, not listed: `nameCheckFor` (L41-76) checks other sessions' `newNames` and their staged text (`eventsText` / `constEdits` for GBC; `scriptAppends` / `scriptReplaces` for GBA) via `definedNames`.
- Trainers: NO overlay. A trainer staged in one session would not appear in `options.trainers` for any map until a commit plus `invalidate()`.
- `invalidate` (L279 GBA, L355 GBC) = `cache.invalidate(); symbols.invalidate();`. Callers: discard (GBA L264; GBC L424), commit `finally` (GBA L321), `index.ts:451`, GBC `invalidateOptions: addEvents.invalidate` (`gbcEditRoutes.ts` L558).
- `handleOptions` (`optionsHandler`, L213-234): regex `/^\/api\/event-options(?:\/([^/]+)(?:\/(copy|text))?)?$/`. No map → project options (`projectOptions()`, i.e. `cache.get`). Unknown map → 404. `copy`/`text` use `label` query param and `stagedText(name)`. Errors: `brokenPathBody` → 409, else `eventFailure` → 400. Map options: `mapOptions(name, query)` (GBA L250-275 with `x`,`y` tile query and `dest` query; GBC L327-351).

### 4h. Key function bodies (short)

`create` GBA L282-319 and GBC L358-383 are long; the essential lines are in sections 2b and 4c. Summary: `structuredClone(session)`, `formOf` validation (L104-127), header-ownership guard, `build*AddEvent`, apply to candidate, re-parse, `checkCandidateNames` (L205-210), `hooks.verifyCandidate?.(candidate)`, then `stack.push`.

`checkCandidateNames` (L205-210):
```ts
function checkCandidateNames(candidate: EditSession | GbcEditSession, check: NameCheck) {
  for (const name of candidate.newNames ?? []) {
    const hit = check(name);
    if (hit.taken) throw new AddEventRefusal("LABEL_TAKEN", `${name} is already defined in ${hit.where}`, hit.where);
  }
}
```

---

## 5. How GBC differs

- Same module: `packages/server/src/addEventRoutes.ts`. GBC is `createGbcAddEventRoutes` (L323), not a separate `gbcAddEventRoutes` file. The route file for GBC is `packages/server/src/gbcEditRoutes.ts`.
- GBC state is `eventsText` (the whole `maps/<Map>.asm`) plus `constEdits` (not `scriptAppends` / `scriptReplaces`). Blocks go into the text, not a separate append list.
- GBC file read/write for events: the read is `stagedText(name)` = `store.open(name).session.eventsText` or `read(\`${root}/maps/${name}.asm\`)` (addEventRoutes.ts L326). The write is at commit, via core (`commitSave` path inside `planGbcSave`/`prepareGbcSave`), not in this module. The only GBC disk reads in the builder path are `read(\`${root}/constants/event_flags.asm\`)` (L372) and `read(\`${root}/constants/charmap.asm\`)` (L373).
- GBC `destinationWarpCount` reads other maps' staged or disk text (L366-371).
- GBC vars: no var slot logic (the `VAR_` options exist, but no `NO_VAR_SLOT` guard).
- GBC `ownedAdds` (addEventRoutes L376-378) is the GBC-only delete record; GBA uses `owns` on `insertOps`.
- GBC trainer form: `fields.trainer` id is `CLASS,CONST`; the emitted line is `trainer CLASS, CONST, event, seen, beaten, 0, after` (gbcBuild.ts L212), and an object's `flag` is required for itemball and trainer (L199).

---

## 6. Test infrastructure

### 6a. Server, GBA: `packages/server/test/addEventRoutes.test.ts`

- Imports (L1-18): `createGbaAddEventRoutes` from `../src/addEventRoutes.js`; `createProjectHandler` from `../src/index.js`; `* as sessions` from `../src/editSessions.js`; `SUBJECT_ROOT, hasProject` from `@pokemap/core/test/helpers/corpus.js`; `copyGbaAddEventProject, removeGbaTemp` from `@pokemap/core/test/helpers/gbaTempProject.js`; spies on `@pokemap/core/addEvent/gbaOptions`, `@pokemap/core/defects/symbols`, `@pokemap/core/addEvent/entryPoints`, `@pokemap/core/addEvent/sources`.
- Gated: `describe.skipIf(!hasProject(SUBJECT_ROOT))` (L20). Skipped when the corpus is absent.
- Scratch project: `copyGbaAddEventProject()` (core helper, `packages/core/test/helpers/gbaTempProject.ts` L12) in `beforeAll`; `removeGbaTemp(dir)` (L23) cleans up.
- Server: `start(hooks)` (L57-60) = `createServer(createProjectHandler(root, hooks).handle)` on `127.0.0.1:0`.
- Store capture: `vi.spyOn(sessions, "createEditSessionStore").mockImplementation(proj => { store = factory(proj); return store; })` (L101).
- Helpers: `req(path, body)` (L45-48) wraps `fetch`; `edit(route, body?, name = map)` (L49) → `/api/edit/<name>/<route>`; `npc(label)` (L50-51), `ball(name)` (L52-53), `create(form)` (L54-56) expects 200; `state()` (L44) = `structuredClone(sessions.snapshotOf(store.open(map).session))`.
- Disk-tests set `diskTests` (L25-37): test titles listed there.
- Verifier hook: `verifyCandidate` (L24, L101-102) forwards to `hooks.verifyCandidate` so a test can inspect or throw on the candidate.

### 6b. Server, GBC: `packages/server/test/gbcAddEventRoutes.test.ts`

- Imports (L1-18): `createGbcAddEventRoutes` from `../src/addEventRoutes.js`; `createGbcProjectHandler` from `../src/gbcRoutes.js`; `* as sessions` from `../src/gbcEditSessions.js`; `copyGbcSubjectToTemp, removeTemp, hasGbcProject, GBC_SUBJECT_ROOT` from `@pokemap/core/test/gbc/helpers/corpus.js`; `openGbcProject` from `@pokemap/core/gbc/project`.
- Gated: `describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))` (L19).
- Scratch: `copyGbcSubjectToTemp()` in `beforeAll` (L59); `removeTemp(dir)` (`packages/core/test/gbc/helpers/corpus.ts` L42).
- Helpers (L42-58): same shape as GBA. `npc` uses `SPRITE_YOUNGSTER` and `Route29PokemapObject1`; `ball` uses `POTION`.
- Store spy: `vi.spyOn(sessions, "createGbcEditSessionStore")` (L73).
- `verifyCandidate` hook: L23, L73-74, L254-258.

### 6c. Test names (server, add-event)

`addEventRoutes.test.ts` (GBA), selected titles, in file order:
- L128 "map options and create share one lazy entry-point index until discard"
- L149 "save rebuilds the entry-point index and exposes a newly saved reference"
- L175 "external map references refresh immediately and discard still invalidates the index"
- L198 "external definition removal rename and addition refresh options and create without invalidation"
- L241 "create caches project scans and invalidation reloads them"
- L262 "NPC create undo redo restores all metadata and undo-create reuses default 1"
- L270 "two new flags accumulate exact header replacements and undo frees only the second slot"
- L280 "two flags commit the exact accumulated bytes while preserving all other header lines"
- L294 "post-staging verifier sees complete candidate and failure preserves bytes and history"
- L310 "commit rebuilds symbols after plan and refuses an unrelated-file collision without writes"
- L320 "unsaved flag options belong only to the owning map and disappear after undo"
- L328 "other dirty sessions reserve names including staged text without newNames metadata"
- L336 "other sessions reserve new constants from staged replacement text without name metadata"
- L351 "a new flag header has one owner until undo while existing flags remain usable"
- L370 "new vars obey independent header ownership and release on undo"
- L385 "saving the header owner lets another map allocate a new flag"
- L395 "map options and text previews read staged labels and one-way destination reports no return"
- L408 "copy preview refuses an itemball data label"; L413 "plan rebuilds symbols and refuses a definition added after create"
- L422 "discard refreshes project options free slots and symbols after a disk header edit"
- L442 "text preview round-trips GBA fragments with line and paragraph controls"
- L453 "discard after create leaves all files byte-identical"
- L460, L481 (pending delete then create/sign-put), L543-561 (per-kind "unsaved Existing options belong only to their own session" and "redo checks header ownership without consuming history"), L607-642 (B4 delete tests)

`gbcAddEventRoutes.test.ts` (GBC), same names at L100-... through L535, plus GBC-specific:
- L242 two flags commit; L252 verifier; L268 commit collision; L278 unsaved flag options; L286, L294 reservation; L309 header ownership; L340 map options and text previews; L353 copy preview; L358 plan; L367 discard; L393 discard byte-identical; L400 unsaved Existing flags; L414 redo checks header ownership; L427 "warp create refuses an index beyond the staged destination warp count"; L451-535 B4 delete tests.

### 6d. Injected failures and ownership checks

- "Write failure" injection: there is no disk-write injection in the add-event tests. The closest is `hooks.verifyCandidate` throwing (`addEventRoutes.test.ts` L294-309; `gbcAddEventRoutes.test.ts` L252-266). It asserts 400, `state()` unchanged, and `[canUndo, canRedo, isDirty]` unchanged. This is the candidate-level failure path (addEventRoutes.ts L316 / L379).
- Save-path injection (other test files): `vi.spyOn(saves, "prepareSave"/"prepareGbcSave"/"commitSave").mockImplementation(() => { throw new Error("injected ... failure"); })` in `saveFingerprint.test.ts` L93, L198 and `gbcSaveFingerprint.test.ts` L113.
- Ownership refusals: header slot ownership is tested with `NO_FLAG_SLOT` / `NO_VAR_SLOT` (see 6c). `NOT_OWNER` (block/tileset ownership) is NOT in add-event tests; it is in `packages/server/test/blockEditOwnership.test.ts`, using `expectRefusal(() => requireTilesetOwnership(...), "NOT_OWNER")` (L271, L316, L438-445, L477-487, etc.). Redo refusal test asserts `redo.body.code === "NOT_OWNER"` (L487).
- Commit-time name collision: `LABEL_TAKEN` via an unrelated `data/unrelated.inc` file (addEventRoutes.test.ts L310-319).

### 6e. Core tests: `packages/core/test/addEvent/`

Files: `entryPointIndex.test.ts`, `gbaBuild.test.ts`, `gbaCopy.test.ts`, `gbaOptions.test.ts`, `gbcBuild.test.ts`, `gbcCopy.test.ts`, `gbcOptions.test.ts`, `names.test.ts`.
- Helpers: `itWithCorpus` and `../helpers/corpus.js`; `copyGbaAddEventProject, removeGbaTemp` from `../helpers/gbaTempProject.js`; `subjectSnapshot` from `../helpers/subjectSnapshot.js`; GBC uses `copyGbcSubjectToTemp, removeTemp` from `../gbc/helpers/corpus.js`.
- Builder tests import `buildGbaAddEvent, defaultGbaLabels, type GbaAddCtx` (gbaBuild.test.ts L8) and `buildGbcAddEvent, defaultGbcLabel` (gbcBuild.test.ts L6); they use `AddEventRefusal` from `../../src/addEvent/types.js`.

Trainer adder tests (core): `packages/core/test/trainers/addGbaTrainer.test.ts`, `addGbcTrainer.test.ts`, `addGbcTrainer.corpus.test.ts` (not read).

---

## Gaps relevant to a `newTrainer` option (facts only)

1. Builders accept only existing ids from `ctx.options.trainers` (gbaBuild.ts L252; gbcBuild.ts L206-207). No path adds a trainer.
2. `addGbaTrainer` / `addGbcTrainer` are not called by any server route or builder (see section 3).
3. Trainer options have no staged overlay (section 4g). `optionsCache.get` overlays only flags and vars.
4. `nameCheckFor` does not check `TRAINER_*` / class names from staged trainer edits, because trainer edits are not in `scriptReplaces` or `constEdits` today.
5. GBA `addGbaTrainer` returns `newId: number` and `define: string`; the builder needs `define`. GBC returns `newId: string` already in the `CLASS,CONST` form.
6. The file key for GBC trainers is the relative path string. GBA trainer file paths are caller-supplied objects (`{path, text}`).
7. Ownership guards (`requireHeaderOwnership`) cover only flags/vars headers and event_flags.asm, not the trainer files (section 4d).
8. The GBA `TRAINERS_COUNT` edit touches `opponents.h`, which is also where `loadGbaEventOptions` reads trainers from (gbaOptions.ts L129), so a commit + `invalidate()` is needed for the option list to refresh.
