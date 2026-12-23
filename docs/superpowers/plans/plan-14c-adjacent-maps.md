# Plan 14C: Create and connect adjacent maps

Select an existing map edge, choose dimensions/tileset and a blank fill or a copy of a map in this project, slide a ghost preview to set the offset, then create the map and validated reciprocal game connections, all-or-nothing, in both families. Editor-only world placement is distinct from game connectivity. The destination-map planner is built here so Plan 17 can reuse it (no connection, a copy source); there is no dependency on town-map editing or the minimap. Phase two: a new map created as a warp destination with its return warp (trap 8), and dragging an existing connection's offset.

## Status

In progress. Left: 14C-6 to 14C-14. Finished task text: [archive/plan-14c-tasks-0-to-5.md](archive/plan-14c-tasks-0-to-5.md). Spec: [2026-12-08-pokemap-plan-14c-adjacent-maps-design.md](../specs/2026-12-08-pokemap-plan-14c-adjacent-maps-design.md) (measurements, rulings C1-C22, verification; the user confirmed all six defaults on 2026-12-08).

## Depends on

- Plan 14B in the execution order (D17). 14C-8 changes `WorldSurface.tsx` and its adapters.
- Risk: high (multi-file subject-source writes, atomic writes, save ownership, canvas core). Verify writes on scratch projects.

## Binding decisions

- D17, D22, D23, D24c, D25, D29, D33 (text in [decisions.md](decisions.md)).

## Requirements

GBA:

- **Existing code to reuse:** connection maths and validation in `core/src/edit/connections.ts`; the GBA planner `planNewMap` and its `NewMapForm` and `NewMapPlan` types in `core/src/edit/newMap.ts`.
- **Editing an existing connection** (phase two) uses the same machinery: dragging a map in the world view updates the offset live and shows it as a number; the save changes the forward and, when present, the reciprocal connection `offset` in `map.json` and nothing else. Removing a connection is not built.
- **`layout_version`:** on engines that have it, the user chooses it explicitly; it is never defaulted, because a wrong choice produces `open-bugs.md` #41.

GBC:

- **Existing code to reuse:** connection maths in `core/src/gbc/edit/connections.ts` (one connection per direction); `addGbcConnection` and `addMapAttributes` in `core/src/gbc/write/attributesPatch.ts`.
- **New map:** the seven files of trap 4, positional order kept; the neighbour's `map_attributes` direction set and `connection` lines edited lossless; header fields copied from the neighbour and editable.

## Traps and pitfalls

1. **Most GBA `.inc` files are build output.** `header.inc`, `events.inc` and `connections.inc` are ignored by `data/maps/.gitignore:5-7`; only `map.json` and `scripts.inc` are tracked. Writing the others breaks invariant I3. The GBA create set is `data/maps/<Name>/map.json` and `scripts.inc`, the `map_groups.json` and `layouts.json` entries, the layout's `map.bin` and `border.bin`, and the `.include "data/maps/<Name>/scripts.inc"` in `data/event_scripts.s` (PetalburgCity's is line 107). The generated `header.inc` references `<Name>_MapScripts`, so the include line is required for the build to link.
2. **Generated headers are tracked in the subject.** `include/constants/map_groups.h` and `layouts.h` are made by the build (`map_data_rules.mk:33,38`) and are in git. PokeMap does not write them, so a new `MAP_*` name is absent from them until a build; name-collision checks read `map_groups.json` and the layouts, not the headers.
3. **New folders go through the atomic writer.** `writeFilesAtomically` (`core/src/write/atomic.ts`) creates missing parent folders inside the root and removes the ones it created when a write fails. Do not create a map folder any other way, or a failure leaves it behind.
4. **GBC needs seven files and two of them are positional.** NewBarkTown appears in `maps/NewBarkTown.asm`, its `.blk`, `constants/map_constants.asm`, `data/maps/maps.asm`, `attributes.asm`, `blocks.asm` and `scripts.asm`. The order inside a group in `map_constants.asm` and `maps.asm` must match, and `map_const` carries a trailing id comment (`; 4`). `attributes.asm` has its patcher (`core/src/gbc/write/attributesPatch.ts`). Nothing adds an entry to `map_constants.asm`, `maps.asm`, `blocks.asm` or `scripts.asm` yet; `core/src/gbc/write/mapsPatch.ts` only edits header values of an existing `map` line.
5. **A GBC connection is two edits per map.** `map_attributes NewBarkTown, NEW_BARK_TOWN, $05, WEST | EAST` carries the direction set, and each direction has a `connection west, Route29, ROUTE_29, 0` line (`data/maps/attributes.asm:100-102`), ordered north, south, west, east. A reciprocal connection edits the neighbour's set and adds its line.
6. **Both projects read the map list once, at open.** After a create, the handler calls the hub's `reload()` hook (`HubHooks` in `server/src/hub.ts`), which rebuilds the project and closes every session. It throws `HubReloadError` while any map is dirty, so creation checks `dirtyMaps()` before it writes.
7. **There is no session to stage into.** Sessions are keyed by a map that exists (`server/src/editSessions.ts:39`). Creation is a project-level plan and commit with its own fingerprint, like the map save (`GET plan` returns `fingerprint`, `POST commit` takes it), and it edits the neighbour's `map.json`, which an open session of that map may own.
8. **The two-map return warp is built here** (phase two; `specs/2026-11-02-pokemap-plan-14-1-add-event-design.md`, ruling A7). The Add Event dialog only warns today (`ui/src/shared/AddEventDialog.tsx:15-52`).
9. **Existing conflicts are real data.** The GBA subject has 19 connection conflicts and Crystal has 2 (RESUME). "Validated reciprocal connections" validates the new pair; it does not refuse a project that already has conflicts. The 374-connection round trip must use the forward formula, not `buildWorld` placements, because conflicted targets are placed by another route.
10. **`connections` can be the bare number `0`** (1,024 of 1,209 GBA maps); a neighbour edit replaces it with a list (`core/src/load/maps.ts:98-106`).
11. **Porymap strips `layout_version` on save** (LESSONS, Editing Sessions). The new-layout requirement is why it is chosen, never defaulted.
12. **The build check runs in WSL** (D29; RESUME, Environments). "The game still builds" is an acceptance check this plan runs itself, on a scratch copy: `make` for GBC, `make modern` for the GBA subject.
13. **Byte-exact fixtures need `-text`** in `.gitattributes` (LESSONS, Delegation: "Golden fixtures need `-text`"), and every write test runs on a scratch copy (LESSONS, Testing: "Test roots are scratch copies").

## Global constraints

- **Implementers and reviewers are routed by the `delegate` skill.** High tasks get the full Superpowers workflow with separate spec and quality reviews; Medium tasks get short acceptance criteria and one combined review.
- **Every build task runs in this order:** write the listed tests and see them fail for the right reason; implement; see them pass; run the listed mutations, each of which must fail a named test, and record them in the ledger; run `gate`; commit.
- Every write to a subject goes through `writeFilesAtomically` (D23c). One route module for both families, guarded path and body decoding (D23a, D23b). Tests write only to temp or scratch project roots, never a subject repo (D29, D33).
- Generated text is canonical per file shape and existing text is never reformatted; the only changed bytes are the intended insertions.
- **Verify with the `gate` skill.** It holds the test flags, the machine-wide test lock and what CI covers. Only one test run may use that lock at a time, so implementer briefs say "Do not run vitest, npm test, typecheck or builds; the orchestrator verifies."
- Each reader or patcher task extends the corpus test over the GBA subject, PerfPlus and pret, read-only (D22).

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-14c/`). The session hands off (`prepare-next-session`) after 14C-6 and after 14C-9.

| Task | What | Tier |
|---|---|---|
| 14C-6 | GBC new-map planner and shared-file patchers | High (subject writes, parsing) |
| 14C-7 | Create routes: plan and commit with fingerprint, one module for both families | High (hub I/O, save ownership) |
| 14C-8 | Edge pick and ghost preview on the world surface | High (canvas core) |
| 14C-9 | Create dialog, shared, with family field specs | Medium |
| 14C-10 | Build check in WSL and live acceptance, both families | - |
| 14C-11 | Final review of phase one | - |
| 14C-12 | Planner extension for a warp destination with return warp | High (subject writes) |
| 14C-13 | Add Event warp dialog "New map" destination | Medium |
| 14C-14 | Drag an existing connection's offset and save it | High (numeric oracle, subject writes) |

Phase two (14C-12 to 14C-14) starts after phase one is merged.

### Task 14C-6: GBC new-map planner and shared-file patchers

**Files:**
- Create: `packages/core/src/gbc/edit/newMap.ts`, `packages/core/src/gbc/write/mapListPatch.ts`, tests under `packages/core/test/gbc/` (unit, golden, corpus)
- Modify: `.gitattributes`

**Interfaces:**
- Consumes: `writeFilesAtomically`'s folder creation, `attributesPatch.ts` and the GBC connection maths.
- Produces: `planNewGbcMap(project, form)` with the same form and result shape as `planNewMap` (`core/src/edit/newMap.ts`), its dry parse before return included; `mapListPatch` exports pure functions for `map_constants.asm` (append `map_const` after the group's last, id comment last + 1, spacing copied), `maps.asm` (after the group's last `map` line), `blocks.asm`, `scripts.asm` and `attributes.asm` placement (after the group's last entry, else end of file). Refusals: `NAME_TAKEN` (against every `const`/`DEF` name in `constants/` and every label), `SIZE_LIMIT` (255; padded area against `wOverworldMapBlocks`), `NEIGHBOUR_UNSUPPORTED`, `EDGE_TAKEN`, `GENERATED_UNREADABLE`.

**Tests** (`packages/core/test/gbc`):
- Hand-derived `after` texts for each shared file, in a middle group and in the last group.
- The positional invariant: the new constant's index equals its position in the group, and the `maps.asm` line order matches.
- Golden `.asm` vs `FuchsiaPokecenter2FBeta.asm`; `.blk` length; every refusal writes nothing.
- Corpus test on a scratch copy of PerfPlus: plan and apply in each direction, reload with the GBC reader; the world places the new map at the ghost position, the 2 existing conflicts are unchanged, pre-existing bytes are identical.

**Mutations:** put the `map_const` in another group or after `endgroup`; `maps.asm` line in a different order from the constants; wrong id comment; skip the neighbour set update; skip the `.blk`.

Hand off after this task (`prepare-next-session`).

### Task 14C-7: Create routes

**Files:**
- Create: `packages/server/src/mapCreateRoutes.ts`, `packages/server/test/mapCreateRoutes.test.ts`
- Modify: `packages/server/src/index.ts`, `packages/server/src/gbcRoutes.ts` (mount only)

**Interfaces:**
- Consumes: the hub's `HubHooks` (`dirtyMaps`, `reload`), both planners, `planFingerprint`, `writeFilesAtomically`.
- Produces: `POST /api/map-create/plan` returns `{ files: [{ path, status, bytes, diff? }], warnings, refusals, fingerprint }`; `POST /api/map-create/commit` with `{ form, fingerprint }` re-plans, refuses `409 DIRTY_MAPS` (listing every dirty map) and `409 PLAN_CHANGED`, writes one `writeFilesAtomically` call, reloads the handler, then responds `{ ok, files }`. Both route families use the guarded decoder and the shared JSON helper.

**Tests** (`packages/server/test/mapCreateRoutes.test.ts`), both families, on scratch copies:
- Plan lists new and modified files; commit writes them all and the map list contains the new map.
- `DIRTY_MAPS` names a dirty map and writes nothing; a shared file changed between plan and commit gives `PLAN_CHANGED`.
- An injected failure on the last entry leaves no file, no folder and no one-sided connection.
- A malformed body and an encoded traversal path give 400; no git call.

**Mutations:** ignore the fingerprint at commit; drop the dirty check; write the neighbour file in a separate call; respond before the reload.

### Task 14C-8: Edge pick and ghost preview

**Files:**
- Modify: `packages/ui/src/canvas/WorldSurface.tsx`, `canvas/worldSurfaceAdapter.ts`, `packages/ui/src/gba/worldSurface.tsx`, `packages/ui/src/gbc/worldSurface.tsx`
- Test: `packages/ui/test/canvas/` (new files)

**Interfaces:**
- Consumes: both families' connection maths through the adapter (the UI computes the offset locally, the server re-validates).
- Produces: adapter slots `edgeHandles(map)` and `ghost` (side, offset, size, valid); edge pick by pointer and by keyboard (focusable handles); a ghost drawn along the picked edge in whole blocks that snaps, reports its offset, and turns invalid on `NO_EDGE_OVERLAP`.

**Tests** (`packages/ui/test/canvas`; existing world tests pass unedited):
- Handles appear for the selected map on all four sides; picking one sets the side.
- Dragging the ghost reports the integer offset equal to the inverse maths; an invalid span shows the invalid state.
- The keyboard picks an edge and arrow keys move the ghost one block.

**Mutations:** ghost snaps to pixels, not blocks; sign flip of the reported offset; handles shown for an unselected map.

### Task 14C-9: Create dialog

**Files:**
- Create: `packages/ui/src/shared/CreateMapDialog.tsx`, `packages/ui/src/gba/createMapFields.ts`, `packages/ui/src/gbc/createMapFields.ts`
- Modify: `packages/ui/src/shell/adapter.ts` (`createMap` capability and field spec), the world bar entry

**Interfaces:**
- Consumes: 14C-7 routes, 14C-8 ghost.
- Produces: a dialog with Side, Offset, Name and derived constants, Size, Tileset(s), Contents (Blank + fill, or Copy from a map), header fields copied from the neighbour and editable, GBA `layout_version` (required, no default), Review files (the plan list with warnings and refusals), Create map. Inline errors; Create stays disabled until valid. After success the project state reloads. No new global shortcut; the world-bar button works from the keyboard.

**Tests** (`packages/ui/test/shared`):
- The dialog renders each family's fields from its spec; `layout_version` has no default and blocks Create.
- Offset input and ghost stay in sync; Review shows the file list; refusals show their reason; success triggers the reload.

**Live check** of the dialog in the real app, both families, result recorded.

Hand off after this task (`prepare-next-session`).

### Task 14C-10: Build check and live acceptance

- [ ] Scratch clone of each subject (never the subject). Create a map off an edge in each family through the app's save. Run the `build-check` skill: GBA `make modern`, GBC `make`; assert `<Name>_MapScripts` (and the layout, GBA; `<Name>_Blocks`, GBC) reached the build. A baseline that already fails is recorded as pre-existing.
- [ ] Headless Playwright on both families: pick an edge, slide the ghost, create, see the map in the tree and at the ghost position in the world, open and paint it, check the neighbour's connection, trigger `DIRTY_MAPS` and `NAME_TAKEN`. Save the report under `docs/superpowers/task-reports/pokemap-plan-14c/`.

### Task 14C-11: Final review of phase one

- [ ] Final review of phase one, reviewer chosen as the `delegate` skill says. Fix the findings and rerun `gate`.

### Task 14C-12: Warp-destination planner extension (phase two)

**Files:**
- Modify: `packages/core/src/edit/newMap.ts`, `packages/core/src/gbc/edit/newMap.ts`, `packages/core/src/addEvent/gbaBuild.ts`, `gbcBuild.ts` (reuse only), tests

**Interfaces:**
- Produces: `form.returnWarp?: { sourceMap, x, y }` and `form.sourceWarp?` so the plan also carries the new map's return warp (to the source warp tile) and the source map's warp event, built by the existing Add Event builder against the on-disk source map, in the same file set and one commit. Refusal when the source map is dirty.

- [ ] Failing tests, both families: the plan contains both warps; hand-derived expected event arrays or event lines; all-or-nothing under an injected failure; the post-state loads and the two warps resolve to each other; mutations: return warp omitted; source warp written to the wrong coordinates; commit split into two writes.

### Task 14C-13: Add Event warp dialog "New map" (phase two)

**Files:**
- Modify: `packages/ui/src/shared/AddEventDialog.tsx`, `gba/addEventFields.ts`, `gbc/addEventFields.ts`; reuse `CreateMapDialog.tsx`

- [ ] Failing tests: the warp destination offers Use existing and New map; New map opens the create form with no edge fields and an indoor header preset from the source map; success stages nothing extra (the plan already carries both warps) and reloads.

### Task 14C-14: Drag an existing connection's offset (phase two)

**Files:**
- Modify: `packages/core/src/edit/connections.ts`, `packages/core/src/gbc/edit/connections.ts`, `packages/server/src/mapCreateRoutes.ts` (`kind: "moveConnection"`), `packages/ui/src/canvas/WorldSurface.tsx`, tests

**Interfaces:**
- Produces: a plan that changes the forward connection's `offset` and the reciprocal's `-offset` (GBA `map.json`, GBC `attributes.asm` lines) and nothing else; a one-way connection edits one file and keeps its warning; the dirty rule applies.

- [ ] Failing tests: both families, drag shows the number live, the save diff is the offset values only, reload places the maps at the dragged position; mutations: reciprocal not updated; both edited with the same sign; an unrelated key reformatted.

## Acceptance

- Save and reload preserve the new map and its connections in both families.
- A failure leaves no partially created map, no directory and no one-sided connection.
- The round trip over every real planar connection in the GBA subject (374) returns the original offsets (`packages/core/test/edit/connections.corpus.test.ts`).
- The game still builds on a scratch copy (trap 12; D29).
- Live acceptance on scratch clones in both families (Task 14C-10).
