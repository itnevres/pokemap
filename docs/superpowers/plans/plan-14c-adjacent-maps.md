# Plan 14C: Create and connect adjacent maps

Select an existing map edge, choose dimensions/tileset and a blank fill or a copy of a map in this project, slide a ghost preview to set the offset, then create the map and validated reciprocal game connections, all-or-nothing, in both families. Editor-only world placement is distinct from game connectivity. The destination-map planner is built here so Plan 17 can reuse it (no connection, a copy source); there is no dependency on town-map editing or the minimap. Phase two: a new map created as a warp destination with its return warp (trap 8), and dragging an existing connection's offset.

## Status

Open. Spec written: [2026-12-08-pokemap-plan-14c-adjacent-maps-design.md](../specs/2026-12-08-pokemap-plan-14c-adjacent-maps-design.md) (measurements, rulings C1-C22, verification, six questions with recommended defaults awaiting user confirmation). The step plan is below; execution starts at Task 14C-0 (and 14C-1 to 14C-4 beside it).

## Depends on

- Plans 10, 12 and 14B (D17).
- Risk: high (multi-file subject-source writes, atomic writes, save ownership, canvas core). Verify writes on scratch projects.

## Binding decisions

- D17, D22, D23, D24c, D25, D29, D33 (text in [decisions.md](decisions.md)).

## Requirements

GBA:

- **Connections** (new `core/src/edit/connections.ts`): `offsetFromPlacement(proj, from, to, dir, toX, toY)` is the exact inverse of the world placement maths (`core/src/world/connections.ts` `buildWorld`). Test it as a round trip over every real connection in the subject: place, re-derive, get the original offset back for all 374 planar connections. `dive` and `emerge` are a distinct kind and never get a planar offset. A one-way connection gets a warning, not a fix: the decomp has legitimate one-way cases (6 in the subject).
- **Editing an existing connection** (phase two) uses the same machinery: dragging a map in the world view updates the offset live and shows it as a number; the save changes the forward and, when present, the reciprocal connection `offset` in `map.json` and nothing else. Removing a connection is not built.
- **New map** (new `core/src/edit/newMap.ts`; file set in trap 1): the generated `map.json` carries exactly the key set of the most common key set of the destination group, read from the project's own files, never from a bundled template (the subject has three key sets: 18 keys, 18 plus `shared_scripts_map`, and 16 with `shared_events_map`). The new `scripts.inc` has the form of the project's existing ones, checked by a golden test against `Route48`'s. The map is registered in `map_groups.json`. A name that collides, or that is not a valid C identifier, is refused.
- **New layout:** the `layouts.json` entry is added with `insertArrayElement`, matching the file's indentation, and carries only the keys its siblings carry (a pokeemerald project's new layout does not sprout `border_width`). `map.bin` and `border.bin` are created at the chosen size. On engines that have `layout_version`, the user chooses it explicitly; it is never defaulted, because a wrong choice produces `open-bugs.md` #41. A new layout with no `layout_version` is refused, by name, with the fix.

GBC:

- **Connections** (`core/src/gbc/edit/connections.ts`): the same maths with `north/south/west/east`; one connection per direction.
- **New map:** the seven files of trap 4, positional order kept; the neighbour's `map_attributes` direction set and `connection` lines edited lossless; header fields copied from the neighbour and editable.

## Traps and pitfalls

1. **Most GBA `.inc` files are build output.** `header.inc`, `events.inc` and `connections.inc` are ignored by `data/maps/.gitignore:5-7`; only `map.json` and `scripts.inc` are tracked. Writing the others breaks invariant I3. The GBA create set is `data/maps/<Name>/map.json` and `scripts.inc`, the `map_groups.json` and `layouts.json` entries, the layout's `map.bin` and `border.bin`, and the `.include "data/maps/<Name>/scripts.inc"` in `data/event_scripts.s` (PetalburgCity's is line 107). The generated `header.inc` references `<Name>_MapScripts`, so the include line is required for the build to link.
2. **Generated headers are tracked in the subject.** `include/constants/map_groups.h` and `layouts.h` are made by the build (`map_data_rules.mk:33,38`) and are in git. PokeMap does not write them, so a new `MAP_*` name is absent from them until a build; name-collision checks read `map_groups.json` and the layouts, not the headers.
3. **The atomic writer cannot make a folder.** `writeFilesAtomically` creates a file when `before` is null (`core/src/write/atomic.ts:56`) but has no `mkdir`, and its rollback removes files only. A new map folder needs directory creation with rollback, built and tested before any planner.
4. **GBC needs seven files and two of them are positional.** NewBarkTown appears in `maps/NewBarkTown.asm`, its `.blk`, `constants/map_constants.asm`, `data/maps/maps.asm`, `attributes.asm`, `blocks.asm` and `scripts.asm`. The order inside a group in `map_constants.asm` and `maps.asm` must match, and `map_const` carries a trailing id comment (`; 4`). No writer exists for any of the five shared files: a GBC save writes the `.blk`, the map's `.asm` and text replacements in constants files (`core/src/gbc/write/save.ts:206-218`).
5. **A GBC connection is two edits per map.** `map_attributes NewBarkTown, NEW_BARK_TOWN, $05, WEST | EAST` carries the direction set, and each direction has a `connection west, Route29, ROUTE_29, 0` line (`data/maps/attributes.asm:100-102`), ordered north, south, west, east. A reciprocal connection edits the neighbour's set and adds its line.
6. **Both projects read the map list once.** GBA parses groups and layouts at open (`core/src/project.ts:115,122`); GBC reads four files at open (`core/src/gbc/load/map.ts:254-257`); neither has an invalidation call (`forgetMap` only drops one cached map). After a create, the hub rebuilds the handler, which closes every session (`server/src/hub.ts:313-332`), so creation refuses while any map is dirty.
7. **There is no session to stage into.** Sessions are keyed by a map that exists (`server/src/editSessions.ts:39`). Creation is a project-level plan and commit with its own fingerprint, like the map save (`GET plan` returns `fingerprint`, `POST commit` takes it), and it edits the neighbour's `map.json`, which an open session of that map may own.
8. **The two-map return warp is built here** (phase two; `specs/2026-11-02-pokemap-plan-14-1-add-event-design.md`, ruling A7). The Add Event dialog only warns today (`ui/src/shared/AddEventDialog.tsx:15-52`).
9. **Existing conflicts are real data.** The GBA subject has 19 connection conflicts and Crystal has 2 (RESUME). "Validated reciprocal connections" validates the new pair; it does not refuse a project that already has conflicts. The 374-connection round trip must use the forward formula, not `buildWorld` placements, because conflicted targets are placed by another route.
10. **`connections` can be the bare number `0`** (1,024 of 1,209 GBA maps); a neighbour edit replaces it with a list (`core/src/load/maps.ts:98-106`).
11. **Porymap strips `layout_version` on save** (LESSONS, Editing Sessions). The new-layout requirement is why it is chosen, never defaulted.
12. **The build check runs in WSL** (D29; RESUME, Environments). "The game still builds" is an acceptance check this plan runs itself, on a scratch copy: `make` for GBC, `make modern` for the GBA subject.
13. **Byte-exact fixtures need `-text`** in `.gitattributes` (LESSONS, Delegation: "Golden fixtures need `-text`"), and every write test runs on a scratch copy (LESSONS, Testing: "Test roots are scratch copies").
14. **The `WorldSurface.tsx` hook extraction (row 14C-0) is a canvas-core change.** The warp fetch is `canvas/WorldSurface.tsx:484-608`, the encounter fetch `:313-353`, the lens overlays `:355-367` and `:805-863`. It is High tier, moves no behaviour, and its oracle is the existing `packages/ui/test/canvas/` tests with none edited.

## Global constraints

- High tasks: full Superpowers workflow, separate spec and quality reviews, Opus-tier per `delegate` (GPT Astra, Claude Opus as fallback), mutation checks recorded in the ledger. Implement through `delegate` (offload chain first).
- Every write to a subject goes through `writeFilesAtomically` (D23c). One route module for both families, guarded path and body decoding (D23a, D23b). Tests write only to temp or scratch project roots, never a subject repo (D29, D33).
- Generated text is canonical per file shape and existing text is never reformatted; the only changed bytes are the intended insertions.
- Implementer briefs say "Do not run vitest, npm test, typecheck or builds; the orchestrator verifies." Every `vitest`, typecheck and UI build runs through `python -I C:/Users/Serve/.claude/locks/lockrun.py "<cmd>"`, and every vitest carries `--no-file-parallelism`.
- Each reader or patcher task extends the corpus test over the GBA subject, PerfPlus and pret, read-only (D22).
- Commit messages end with `Co-Authored-By: <model name> <noreply@anthropic.com>`.

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-14c/`). The session hands off (`prepare-next-session`) after 14C-6 and after 14C-9. 14C-0 touches only `WorldSurface.tsx` and may run beside 14C-1 to 14C-4 (different files).

| Task | What | Tier | Process |
|---|---|---|---|
| 14C-0 | Warp fetch, encounter fetch and lens overlays out of `WorldSurface.tsx` as hooks | High (canvas core) | Full workflow, Opus-tier reviews, mutation checks |
| 14C-1 | Folder creation with rollback in the atomic writer | High (subject writes) | As 14C-0 |
| 14C-2 | Handler reload after a structural write, refused while any map is dirty | High (session ownership) | As 14C-0 |
| 14C-3 | GBA connection maths: placement, inverse, validation, round trip over 374 | High (numeric oracle) | As 14C-0 |
| 14C-4 | GBC connection maths and lossless `attributes.asm` patcher | High (parsing, subject writes) | As 14C-0 |
| 14C-5 | GBA new-map planner | High (subject writes) | As 14C-0 |
| 14C-6 | GBC new-map planner and shared-file patchers | High (subject writes, parsing) | As 14C-0 |
| 14C-7 | Create routes: plan and commit with fingerprint, one module for both families | High (hub I/O, save ownership) | As 14C-0 |
| 14C-8 | Edge pick and ghost preview on the world surface | High (canvas core) | As 14C-0 |
| 14C-9 | Create dialog, shared, with family field specs | Medium | Short acceptance criteria, one combined review |
| 14C-10 | Build check in WSL and live acceptance, both families | - | Report |
| 14C-11 | Final review of phase one | - | Per the `delegate` skill |
| 14C-12 | Planner extension for a warp destination with return warp | High (subject writes) | As 14C-0 |
| 14C-13 | Add Event warp dialog "New map" destination | Medium | One combined review |
| 14C-14 | Drag an existing connection's offset and save it | High (numeric oracle, subject writes) | As 14C-0 |

Phase two (14C-12 to 14C-14) starts after phase one is merged and the user has confirmed the spec's question 1.

### Task 14C-0: Hook extraction

**Files:**
- Create: `packages/ui/src/canvas/useWorldWarps.ts`, `useWorldEncounters.ts`, `useLensOverlays.ts`
- Modify: `packages/ui/src/canvas/WorldSurface.tsx`
- Test: existing `packages/ui/test/canvas/` untouched; add pin tests only in new files if a mutation survives.

**Interfaces:**
- Produces: three hooks returning exactly the state and callbacks `WorldSurface` used inline (warp cache and failure alert, encounter cache and border data, lens overlay draw inputs). No prop, adapter or behaviour change.

- [ ] **Step 1:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/canvas"` on the unmodified tree. Record the pass count.
- [ ] **Step 2:** Move the three seams into hooks; `WorldSurface.tsx` calls them.
- [ ] **Step 3:** Re-run step 1. Expect the same count, no test edited (`git diff` shows no change under `packages/ui/test/canvas/`).
- [ ] **Step 4:** Mutation checks: change a hook's dependency list; return a stale cache; drop the lens overlay cleanup. Each must fail an existing test; any survivor gets a new pin test in a new file.
- [ ] **Step 5:** Run `gate`, then commit.

### Task 14C-1: Folder creation with rollback

**Files:**
- Modify: `packages/core/src/write/atomic.ts`, `packages/core/test/write/atomic.test.ts`

**Interfaces:**
- Produces: `AtomicIo` gains `mkdirSync(path)` and `rmdirSync(path)`. Before staging temps, `writeFilesAtomically` creates every missing parent directory of every entry inside `root`, top-down, recording each directory it created. On failure, after files are restored, it removes the recorded directories deepest first, only when empty; a directory it did not create is never touched; a non-empty created directory is left and named in the error. The outside-root guard still throws before any IO and before any mkdir. `planFingerprint` is unchanged.

- [ ] **Step 1:** Failing tests with an injected IO: a new file two levels down is created with its folders; failure on the second rename leaves no file and no created folder; a pre-existing folder survives rollback; a created folder that gains a foreign file is kept and reported; a path outside the root creates no folder; the fingerprint of the same entries is identical to before.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/write"`. Expect fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Mutation checks: skip folder cleanup; remove a folder before its files; run mkdir before the outside-root guard; remove a pre-existing folder. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-2: Handler reload seam

**Files:**
- Modify: `packages/server/src/hub.ts`, `packages/server/src/index.ts`, `packages/server/src/gbcRoutes.ts` (handler options), `packages/server/test/hub.test.ts`

**Interfaces:**
- Produces: `createProjectHandler(path, hooks?)` receives `hooks: { dirtyMaps(): string[]; reload(): void }` from the hub. `reload()` builds a new handler for the same root, swaps `current`, then disposes the old one (the order of `/api/hub/open`), clearing every cache the standing rule lists. A hub-level `reloadCurrent()` shares that path with `/api/hub/open`.

- [ ] **Step 1:** Failing tests on a scratch copy: add a map to `map_groups.json` on disk, `reload()`, and `GET /api/maps` lists it; the old handler is disposed after `current` points at the new one; `reload()` with a dirty map throws `DIRTY_MAPS` naming it and swaps nothing; a failed handler build leaves the old handler live; both families.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server/test/hub.test.ts"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: dispose before swap; skip the dirty check; reuse the old project instead of reopening. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-3: GBA connection maths

**Files:**
- Create: `packages/core/src/edit/connections.ts`, `packages/core/test/edit/connections.test.ts`, `packages/core/test/edit/connections.corpus.test.ts`

**Interfaces:**
- Produces: `placeFromConnection(here, size, direction, offset)`; `offsetBetween(here, size, direction, toX, toY)`; `offsetFromPlacement(proj, from, to, dir, toX, toY)`; `reciprocal(direction, offset)` (`{direction: opposite, offset: -offset}`); `edgeSpan(rect, direction)`; `checkNewConnection(proj, neighbour, direction, offset, size)` returning `{ refusals: ("EDGE_OVERLAP"|"NO_EDGE_OVERLAP")[], warnings: ("PLACEMENT_OVERLAP"|"ONE_WAY")[] }`. `dive`/`emerge` are rejected with a distinct error.

- [ ] **Step 1:** Failing tests: hand-derived numbers for each direction with positive, zero and negative offsets and a one-block span; the corpus test over the GBA subject (read-only): for each of the 374 planar connections place by the forward formula and re-derive the original offset; the forward formula equals `buildWorld`'s placement for every connection not in a conflict; the reciprocal round trip for the 368 connections that have a reciprocal; the 6 one-way connections produce `ONE_WAY`; `dive`/`emerge` are rejected; no-overlap and edge-overlap refusals.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/edit"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: flip a sign in `left`; use height for `left/right`; do not negate the reciprocal offset; treat `dive` as planar; skip the span check. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-4: GBC connection maths and attributes patcher

**Files:**
- Create: `packages/core/src/gbc/edit/connections.ts`, `packages/core/src/gbc/write/attributesPatch.ts`, tests under `packages/core/test/gbc/`

**Interfaces:**
- Consumes: 14C-3's maths with direction aliases.
- Produces: `addGbcConnection(text, neighbourName, { direction, targetName, targetConst, offset })` returns the new text (direction set OR-ed in canonical order, `connection` line inserted in north, south, west, east order, a set of `0` becomes the single direction); `addMapAttributes(text, afterMapName | null, entry)`; both refuse an unrecognised shape (legacy six-argument `connection`, a non-`|` set) with `NEIGHBOUR_UNSUPPORTED`; `EDGE_TAKEN` when the direction is already in the set.

- [ ] **Step 1:** Failing tests: hand-derived `after` texts for a neighbour with `0`, one and three connections, adding each of the four directions; the corpus test over PerfPlus and pret reslices every `map_attributes` block losslessly and, adding then re-reading with the existing reader, yields the old data plus one connection; the 2 known conflicts are unchanged.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/gbc"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: connection lines out of order; direction set not updated; `0` set produces `0 | WEST`; an existing direction overwritten. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-5: GBA new-map planner

**Files:**
- Create: `packages/core/src/edit/newMap.ts`, `packages/core/test/edit/newMap.test.ts`, `packages/core/test/edit/newMap.corpus.test.ts`
- Modify: `.gitattributes` (`-text` for the new golden fixtures)

**Interfaces:**
- Consumes: 14C-1 folder creation, 14C-3 maths, `insertArrayElement`, `editJson`.
- Produces: `planNewMap(proj, form): { files: AtomicEntry[], warnings, refusals }` with `form = { name, mapId?, layoutId?, group, source: {kind:"blank", width, height, fill, primary, secondary} | {kind:"copy", fromMap}, layoutVersion?, header, connection?: { neighbour, direction, offset } }`. Writes exactly the spec's C7 set, never the build-output files; refusals per the spec (`NAME_TAKEN`, `INVALID_NAME`, `SIZE_LIMIT`, `LAYOUT_VERSION_REQUIRED`, `EDGE_OVERLAP`, `NO_EDGE_OVERLAP`, `GENERATED_UNREADABLE`); the dry parse (C12) runs before return.

- [ ] **Step 1:** Failing tests: hand-derived `after` texts on a small fixture project for `map_groups.json`, `layouts.json` (sibling keys only), the new `map.json` (sibling key set, `[]` events, header copied), the neighbour's `map.json` (bare `0` replaced; list appended), `event_scripts.s`; golden `scripts.inc` vs `Route48`'s; `map.bin` bytes for a 3x2 map; every refusal writes nothing; a corpus test on a scratch copy of the subject: plan and apply in each direction, then `openProject` reads the new map, `buildWorld` places it at the ghost position with no new conflict and the existing 19 unchanged, and every untouched byte is identical.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/edit"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: default `layout_version`; give the layout `border_width` when siblings lack it; write a build-output `.inc`; skip the group registration; forget the `.include` line; reciprocal offset not negated; drop the dry parse. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-6: GBC new-map planner and shared-file patchers

**Files:**
- Create: `packages/core/src/gbc/edit/newMap.ts`, `packages/core/src/gbc/write/mapListPatch.ts`, tests under `packages/core/test/gbc/` (unit, golden, corpus)
- Modify: `.gitattributes`

**Interfaces:**
- Consumes: 14C-1, 14C-4.
- Produces: `planNewGbcMap(project, form)` with the same form and result shape as 14C-5; `mapListPatch` exports pure functions for `map_constants.asm` (append `map_const` after the group's last, id comment last + 1, spacing copied), `maps.asm` (after the group's last `map` line), `blocks.asm`, `scripts.asm` and `attributes.asm` placement (after the group's last entry, else end of file). Refusals: `NAME_TAKEN` (against every `const`/`DEF` name in `constants/` and every label), `SIZE_LIMIT` (255; padded area against `wOverworldMapBlocks`), `NEIGHBOUR_UNSUPPORTED`, `EDGE_TAKEN`, `GENERATED_UNREADABLE`.

- [ ] **Step 1:** Failing tests: hand-derived `after` texts for each shared file in a middle group and the last group; the positional invariant (the new constant's index equals its position in the group and the `maps.asm` line order matches); golden `.asm` vs `FuchsiaPokecenter2FBeta.asm`; `.blk` length; corpus test on a scratch copy of PerfPlus: plan and apply in each direction, reload with the GBC reader, the world places the new map at the ghost position, the 2 existing conflicts unchanged, pre-existing bytes identical.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/gbc"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: put the `map_const` in another group or after `endgroup`; `maps.asm` line in a different order from the constants; wrong id comment; skip the neighbour set update; skip the `.blk`. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit, then hand off (`prepare-next-session`).

### Task 14C-7: Create routes

**Files:**
- Create: `packages/server/src/mapCreateRoutes.ts`, `packages/server/test/mapCreateRoutes.test.ts`
- Modify: `packages/server/src/index.ts`, `packages/server/src/gbcRoutes.ts` (mount only)

**Interfaces:**
- Consumes: 14C-2 hooks, 14C-5 and 14C-6 planners, `planFingerprint`, `writeFilesAtomically`.
- Produces: `POST /api/map-create/plan` returns `{ files: [{ path, status, bytes, diff? }], warnings, refusals, fingerprint }`; `POST /api/map-create/commit` with `{ form, fingerprint }` re-plans, refuses `409 DIRTY_MAPS` (listing every dirty map) and `409 PLAN_CHANGED`, writes one `writeFilesAtomically` call, reloads the handler, then responds `{ ok, files }`. Both route families use the guarded decoder and the shared JSON helper.

- [ ] **Step 1:** Failing tests, both families, on scratch copies: plan lists new and modified files; commit writes all and the map list contains the new map; `DIRTY_MAPS` names a dirty map and writes nothing; a shared file changed between plan and commit gives `PLAN_CHANGED`; an injected failure on the last entry leaves no file, no folder and no one-sided connection; a malformed body and an encoded traversal path give 400; no git call.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: ignore the fingerprint at commit; drop the dirty check; write the neighbour file in a separate call; respond before the reload. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-8: Edge pick and ghost preview

**Files:**
- Modify: `packages/ui/src/canvas/WorldSurface.tsx`, `canvas/worldSurfaceAdapter.ts`, `packages/ui/src/gba/worldSurface.tsx`, `packages/ui/src/gbc/worldSurface.tsx`
- Test: `packages/ui/test/canvas/` (new files)

**Interfaces:**
- Consumes: 14C-0 hooks; 14C-3 and 14C-4 maths through the adapter (the UI computes the offset locally, the server re-validates).
- Produces: adapter slots `edgeHandles(map)` and `ghost` (side, offset, size, valid); edge pick by pointer and by keyboard (focusable handles); a ghost drawn along the picked edge in whole blocks that snaps, reports its offset, and turns invalid on `NO_EDGE_OVERLAP`.

- [ ] **Step 1:** Failing tests: handles appear for the selected map on all four sides; picking sets side; dragging the ghost reports the integer offset equal to the inverse maths; an invalid span shows the invalid state; keyboard picks an edge and arrow keys move the ghost one block; existing world tests pass unedited.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/canvas"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Mutation checks: ghost snaps to pixels not blocks; sign flip of the reported offset; handles shown for an unselected map. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14C-9: Create dialog

**Files:**
- Create: `packages/ui/src/shared/CreateMapDialog.tsx`, `packages/ui/src/gba/createMapFields.ts`, `packages/ui/src/gbc/createMapFields.ts`
- Modify: `packages/ui/src/shell/adapter.ts` (`createMap` capability and field spec), the world bar entry

**Interfaces:**
- Consumes: 14C-7 routes, 14C-8 ghost.
- Produces: a dialog with Side, Offset, Name and derived constants, Size, Tileset(s), Contents (Blank + fill, or Copy from a map), header fields copied from the neighbour and editable, GBA `layout_version` (required, no default), Review files (the plan list with warnings and refusals), Create map. Inline errors; Create stays disabled until valid. After success the project state reloads. No new global shortcut; the world-bar button works from the keyboard.

- [ ] **Step 1:** Failing tests: the dialog renders each family's fields from its spec; `layout_version` has no default and blocks Create; offset input and ghost stay in sync; Review shows the file list; refusals show their reason; success triggers the reload.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared"`. Expect fail.
- [ ] **Step 3:** Implement. **Step 4:** Re-run. Expect pass.
- [ ] **Step 5:** Run `gate`, then commit, then hand off.

### Task 14C-10: Build check and live acceptance

- [ ] Scratch clone of each subject (never the subject). Create a map off an edge in each family through the app's save. Run the `build-check` skill: GBA `make modern`, GBC `make`; assert `<Name>_MapScripts` (and the layout, GBA; `<Name>_Blocks`, GBC) reached the build. A baseline that already fails is recorded as pre-existing.
- [ ] Headless Playwright on both families: pick an edge, slide the ghost, create, see the map in the tree and at the ghost position in the world, open and paint it, check the neighbour's connection, trigger `DIRTY_MAPS` and `NAME_TAKEN`. Save the report under `docs/superpowers/task-reports/pokemap-plan-14c/`.

### Task 14C-11: Final review of phase one

- [ ] Reviewer chosen per the `delegate` skill (ask the user: GPT Astra with Claude Opus as fallback, or Claude Opus). Fix findings, re-run the gate.

### Task 14C-12: Warp-destination planner extension (phase two)

**Files:**
- Modify: `packages/core/src/edit/newMap.ts`, `packages/core/src/gbc/edit/newMap.ts`, `packages/core/src/addEvent/gbaBuild.ts`, `gbcBuild.ts` (reuse only), tests

**Interfaces:**
- Produces: `form.returnWarp?: { sourceMap, x, y }` and `form.sourceWarp?` so the plan also carries the new map's return warp (to the source warp tile) and the source map's warp event, built by the existing Add Event builder against the on-disk source map, in the same file set and one commit. Refusal when the source map is dirty.

- [ ] Failing tests, both families: the plan contains both warps; hand-derived expected event arrays or event lines; all-or-nothing under an injected failure; the post-state loads and the two warps resolve to each other; mutations: return warp omitted; source warp written to the wrong coordinates; commit split into two writes.

### Task 14C-13: Add Event warp dialog "New map" (phase two)

**Files:**
- Modify: `packages/ui/src/shared/AddEventDialog.tsx`, `gba/addEventFields.ts`, `gbc/addEventFields.ts`; reuse `CreateMapDialog.tsx`

- [ ] Failing tests: the warp destination offers Use existing and New map; New map opens the create form with no edge fields and an indoor header preset from the source map; success stages nothing extra (the plan already carries both warps) and reloads. Run `gate`, commit.

### Task 14C-14: Drag an existing connection's offset (phase two)

**Files:**
- Modify: `packages/core/src/edit/connections.ts`, `packages/core/src/gbc/edit/connections.ts`, `packages/server/src/mapCreateRoutes.ts` (`kind: "moveConnection"`), `packages/ui/src/canvas/WorldSurface.tsx`, tests

**Interfaces:**
- Produces: a plan that changes the forward connection's `offset` and the reciprocal's `-offset` (GBA `map.json`, GBC `attributes.asm` lines) and nothing else; a one-way connection edits one file and keeps its warning; the dirty rule applies.

- [ ] Failing tests: both families, drag shows the number live, the save diff is the offset values only, reload places the maps at the dragged position; mutations: reciprocal not updated; both edited with the same sign; an unrelated key reformatted. Run `gate`, commit.

## Acceptance

- Save and reload preserve the new map and its connections in both families.
- A failure leaves no partially created map, no directory and no one-sided connection.
- The round trip over every real planar connection in the GBA subject (374) returns the original offsets (requirement Connections).
- The game still builds on a scratch copy (trap 12; D29).
- Live acceptance on scratch clones in both families (Task 14C-10).
