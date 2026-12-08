# Plan 14B: Terrain painting

Tileset-specific named brushes with thumbnails and editable tile assignments. Phase one: water and path brushes with centres, inner and outer corners, narrow sections and junctions; painting and erasing repair neighbouring edges, show a preview and form one undoable stroke. GBA roles set collision and elevation; GBC roles choose a block only. Forests and cliffs are a later phase, specced and verified separately.

## Status

Open. Spec written: [2026-12-08-pokemap-plan-14b-terrain-painting-design.md](../specs/2026-12-08-pokemap-plan-14b-terrain-painting-design.md) (measurements, rulings T1-T18, verification). Its six questions are answered with recommendations awaiting user confirmation (see Questions). The step plan is below; execution starts at Task 14B-1.

## Depends on

- Plans 12, 14 and 14A (D17), Plan 19 merged (D24f).
- Risk: high (shared canvas, terrain rules, hub paint apply and undo). Reuses the 14A capture gesture, pattern-style library and compatibility rule; no large stamp library is a prerequisite.

## Binding decisions

- D17, D23, D25, D29, D33 (text in [decisions.md](decisions.md)).

## Traps and pitfalls

1. **GBC painting cannot set movement permissions.** A GBC block's collision is four `tilecoll` entries in the tileset's `*_collision.asm`, shared by every map; a GBA cell carries its own collision and elevation (`core/src/edit/paint.ts:3-8`). A GBA role writes collision and elevation; a GBC role only chooses a block, and the editor shows the block's collision read-only.
2. **Ledges and water are block properties in both families.** GBA ledges are metatile behaviours in the tileset attributes; GBC ledges are collision types (`HI_NYBBLE_LEDGES`, PerfPlus `constants/collision_constants.asm:127`). The cliff phase cannot paint a ledge onto a block that does not have it.
3. **A tileset may not have every transition block.** PerfPlus `johto` has the centre, four shores and four corners of water in blocks `$30-$3a` and no inner-corner blocks. A brush needs a total fallback (nearest mapped role), or painting leaves holes that a complete fixture never shows.
4. **The neighbour-mask table is a hand-derived oracle.** The 47 canonical shapes and the fallback table are derived twice, independently, and the tests are mutation-checked.
5. **Repairs touch cells the pointer never crossed.** A stroke is begin, queued applies, end (`ui/src/shared/useStrokeChain.ts`). The repair is one pure core function called by both hubs inside paint apply, and by the browser for the preview. The unsaved-block guard must cover every cell the repair writes.
6. **The preview needs that function in the browser.** The UI imports core by deep path and cannot bundle a module that imports `node:fs`; `core/src/terrain/` imports nothing from `node:*`.
7. **Brush definitions are project data with a tileset identity.** Same storage and identity rules as 14A patterns: a project file, canonical tileset file paths, compatibility by file not name, a broken file left untouched and refused.
8. **The ghost today is a rectangle.** The map surface draws stamp footprints; a terrain preview is a sparse set of changed cells, so the surface and its adapter gain a sparse-cell ghost path.

## Questions

Answered (spec "Questions for the user"); all but 4 are recommendations awaiting user confirmation:

1. Who authors the role table: the user, in a table editor, with a 3x3 capture helper; no shipped defaults.
2. Role set: all 47 canonical shapes available, only the centre required, nearest-role fallback.
3. Erase paints a per-brush erase cell and converts only cells that are terrain.
4. Cells under events are overwritten and never edited; a stroke that covered events shows a notice with Undo when the mouse is released (user).
5. GBA: every role stores collision and elevation, edited per role.
6. Acceptance fixtures: GBC `johto` water and GBA `gTileset_General` ocean water, plus a path brush per subject; out-of-map neighbours count as terrain.

## Global Constraints

Every task includes these. Builders read [the spec](../specs/2026-12-08-pokemap-plan-14b-terrain-painting-design.md) (T1-T18, Shape arithmetic, Verification) as well.

- One shape model: the canonical 8-neighbour mask over "is terrain", 47 shapes, centre (255) required, `resolveRole` as in T3. Membership is by `metatileId` only (T2).
- Repair is local: paint or erase over targets P rewrites terrain cells within one step of P and nothing else (T5). Erase converts only terrain cells (T4). Out-of-map neighbours count as terrain (T8).
- `core/src/terrain/` is pure and imports nothing from `node:*` (T13). The file is `pokemap/terrain-brushes.json`, version 1, written only through `writeFilesAtomically`, read on every request (T11, D23c). PokeMap never runs git (D33).
- One route module for the library, mounted by both handlers, guarded path and body decoding (D23a, D23b). Painting reuses each hub's apply route with `tool: "terrain"`; the stroke, undo and `guardIds` machinery are unchanged except that the guard covers every written cell (T12, T15).
- A broken brush blocks that brush only, with its reason (D25, T18).
- Files each task modifies are named in the task (D23e). Tasks that touch `gbaEditRoutes.ts`, `gbcEditRoutes.ts` or `MapSurface.tsx` do not run beside another plan's work on those files.
- Tests write only to temp project roots, never a subject repo (D29). Every `vitest`, typecheck and UI build runs through `python -I C:/Users/Serve/.claude/locks/lockrun.py "<cmd>"`, and every vitest carries `--no-file-parallelism`. Implementer briefs say "Do not run vitest, npm test, typecheck or builds; the orchestrator verifies."
- Commit messages end with `Co-Authored-By: <model name> <noreply@anthropic.com>`.

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-14b/`). The session hands off (`prepare-next-session`) after 14B-4, at a clean boundary. Order: 14B-1, 14B-2; 14B-3 may run beside 14B-2 (different files); 14B-4 after both; 14B-5a after 14B-3; 14B-5b after 14B-5a; 14B-6 after 14B-4 and 14B-5b; 14B-7; 14B-8.

| Task | What | Tier | Process |
|---|---|---|---|
| 14B-1 | Mask model, role table and fallback (pure core) | High (hand-derived oracle) | Full Superpowers workflow, separate spec and quality reviews, Opus-tier, mutation checks |
| 14B-2 | `applyTerrain`: paint, erase, local repair (pure core) | High (shared engine) | As 14B-1 |
| 14B-3 | Brush file model, shape guard, compatibility, library routes | Medium | Short acceptance criteria, one combined review |
| 14B-4 | `tool: "terrain"` in both hubs' paint apply | High (shared engine, undo, guards) | As 14B-1 |
| 14B-5a | Client, brush list panel and tool wiring through the adapter | Medium | One combined review |
| 14B-5b | Brush table editor | Medium | One combined review |
| 14B-6 | Terrain tool, sparse ghost preview on the map surface | High (canvas core) | As 14B-1 |
| 14B-7 | Live acceptance and build check, both families | - | Report |
| 14B-8 | Final review | - | Per the `delegate` skill |

### Task 14B-1: Mask model, role table and fallback

**Files:**
- Create: `packages/core/src/terrain/mask.ts`, `packages/core/src/terrain/model.ts` (types only in this task), `packages/core/src/terrain/resolve.ts`, `packages/core/test/terrain/mask.test.ts`, `packages/core/test/terrain/resolve.test.ts`, `packages/core/test/terrain/fixtures/shapes.txt` (the ASCII-picture derivation), `packages/core/test/terrain/browserSafe.test.ts`
- Modify: none.

**Interfaces:**
- Consumes: nothing.
- Produces: `N NE E SE S SW W NW` bit constants; `canonicalMask(raw)`; `CANONICAL_MASKS` (47); `roleLabel(mask)`; `resolveRole(mask, mappedMasks)` (T3); types `RoleCell` (GBA and GBC), `TerrainBrush` (spec Design).

- [ ] **Step 1:** Failing tests. Derivation A: the 47 canonical masks and the 13 core masks as literals from the spec's arithmetic. Derivation B: `fixtures/shapes.txt`, each shape as a 3x3 of `#` and `.`, written without reading A or the implementation, parsed by a helper in the test that shares no code with `mask.ts`. Assert A equals B, both equal `canonicalMask` over all 256 raw values, exactly 47 distinct. Fallback oracle exactly as in the spec's Verification 2.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/terrain"`. Expect fail.
- [ ] **Step 3:** Implement `mask.ts`, `resolve.ts` and the types.
- [ ] **Step 4:** Re-run step 2. Expect pass. Add the browser-safe test (no `node:` import in `core/src/terrain`, modelled on `core/test/world/patternsBrowserSafe.test.ts`).
- [ ] **Step 5:** Mutation checks (record in the ledger): do not clear irrelevant diagonals (count and A=B tests fail); swap the orthogonal and diagonal weights (fallback oracle fails); break distance ties toward the highest mask (tie cases fail); let `resolveRole` return nothing when `255` is the only mapped role (total-function test fails).
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14B-2: `applyTerrain`

**Files:**
- Create: `packages/core/src/terrain/apply.ts`, `packages/core/test/terrain/apply.test.ts`, `packages/core/test/terrain/applyProperties.test.ts`
- Modify: none (it does not touch `edit/paint.ts` or `gbc/edit/paint.ts`).

**Interfaces:**
- Consumes: 14B-1's `canonicalMask`, `resolveRole`, `TerrainBrush`. Builder reads `core/src/edit/paint.ts:76-106` for the `paintCells` generic pattern (fresh array, out-of-bounds skipped, GBC key list) and confirms the real names.
- Produces: `applyTerrain<B>(blocks, gw, gh, brush, mode, targets)` returning `{ blocks, changed }`; membership per T2; erase per T4; repair per T5; out-of-map per T8; GBA writes `metatileId`, `collision`, `elevation`, GBC writes `metatileId` only.

- [ ] **Step 1:** Failing tests on hand-drawn before / after grids per family: first stroke cell; a 3x3 pond (four outer corners, four edges, centre); an L giving an inner corner; erase in the middle of a 5x5 pond repairing eight neighbours; a one-wide path with ends, a corner and a T; a stroke at the map edge; a target outside the grid skipped; a block of another brush untouched; cells two steps away untouched; erase on a non-terrain cell is a no-op; extraMembers count as terrain and are never written; GBA collision and elevation written per role; GBC writes `metatileId` only.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/terrain"`. Expect fail.
- [ ] **Step 3:** Implement `applyTerrain`.
- [ ] **Step 4:** Re-run step 2. Expect pass. Add the properties (`applyProperties.test.ts`): any chunking of a stroke gives the same grid; applying twice changes nothing; input never mutated; `changed` equals the cells that differ.
- [ ] **Step 5:** Mutation checks: repair only the targets; out-of-map as non-terrain; erase paints over non-terrain cells; rewrite non-terrain neighbours; write collision on GBC; recompute with the pre-stroke grid instead of the post-stroke grid. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 14B-3: Brush file model, guard, compatibility, library routes

**Files:**
- Create: `packages/core/src/terrain/library.ts` (shape guard `isTerrainLibraryFile`, `validateBrush`, `isBrushCompatible`), `packages/server/src/terrainRoutes.ts`, `packages/core/test/terrain/library.test.ts`, `packages/server/test/terrainRoutes.test.ts`
- Modify: `packages/core/src/config/paths.ts` (add `TERRAIN_LIBRARY_PATH = "pokemap/terrain-brushes.json"`), `packages/server/src/index.ts` and `packages/server/src/gbcRoutes.ts` (mount only)

**Interfaces:**
- Consumes: 14B-1 types and `canonicalMask`; `core/src/world/patterns.ts` (`isPatternLibraryFile`, `isPatternCompatible`) and `server/src/patternRoutes.ts` as the pattern to follow; `blockEdit/canonicalTilesetPath`. Builder confirms real names and whether `split` is plain JSON.
- Produces: `GET /api/terrain-brushes`, `POST` (create), `PUT /:id` (replace role table), `PATCH /:id` (rename), `DELETE /:id`; `loadBrushForMap(root, id, openTilesetFiles, split)` returning the brush or a typed refusal; validation per T18 and T10 (name unique, trimmed, 1 to 64).

- [ ] **Step 1:** Failing tests: guard rejects bad collision (not 0-3) and elevation (not 0-15), non-canonical role keys, missing `255`, duplicate ids, a non-array `extraMembers`; `validateBrush` flags an erase block that is a member and a block id past the tileset's saved count; compatible and incompatible brushes (path alias, split mismatch); routes: list, create, replace, rename, delete; duplicate name refused; a corrupt file untouched and refused; the file is re-read on every request; write goes through `writeFilesAtomically` into a temp root.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/terrain packages/server/test/terrainRoutes.test.ts"`. Expect fail.
- [ ] **Step 3:** Implement the library module, the routes and the mounts.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Run `gate`, then commit.

### Task 14B-4: `tool: "terrain"` in both hubs

**Files:**
- Modify: `packages/server/src/gbaEditRoutes.ts` (apply, `guardIds` over written cells), `packages/server/src/gbcEditRoutes.ts` (`paintApply`), `packages/server/src/terrainRoutes.ts` (export the loader if not already), `packages/ui/src/hooks/useEditSession.ts` and `packages/ui/src/gbc/hooks/useGbcEditSession.ts` (body types only)
- Create: `packages/server/test/terrainPaint.test.ts`

**Interfaces:**
- Consumes: `applyTerrain` (14B-2), `loadBrushForMap` (14B-3). Builder reads `gbaEditRoutes.ts:81-152` and `gbcEditRoutes.ts:175` and confirms the real branch points.
- Produces: apply body `{ tool: "terrain", brushId, mode: "paint" | "erase", targets }` in both hubs (T15); the result written to the session blocks; one undo command per stroke unchanged; a refusal naming the brush when it is missing, invalid or incompatible with the map.

- [ ] **Step 1:** Failing tests per hub, against temp project roots: a three-apply stroke is one undo step and one redo step, and undo restores the bytes exactly; an erase that repairs a neighbour sits in the same undo step; a brush that references an unsaved block is refused and writes nothing (guard runs over repaired cells, not only targets); events are byte-identical before and after; an incompatible brush is refused with its reason; a brush edited between two applies is used by the second; GBC applies write block ids only.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server"`. Expect fail.
- [ ] **Step 3:** Implement the two branches.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Mutation checks: skip the guard over repaired cells; write the repair before `begin` snapshots; push one undo command per apply; apply with the previous request's brush. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit. Hand off here (`prepare-next-session`).

### Task 14B-5a: Client, brush list and tool wiring

**Files:**
- Create: `packages/ui/src/shared/terrainApi.ts`, `packages/ui/src/shared/TerrainPanel.tsx`, `packages/ui/test/shared/terrainApi.test.ts`, `packages/ui/test/shared/TerrainPanel.test.tsx`
- Modify: `packages/ui/src/components/Toolbar.tsx` (terrain in `ToolKind`, `TOOLS`), `packages/ui/src/components/toolIcons.tsx`, `packages/ui/src/shell/adapter.ts` (family data for the library and the tool), `packages/ui/src/gba/adapter.tsx`, `packages/ui/src/gbc/adapter.tsx`, `packages/ui/src/components/MapEditingWorkspace.tsx` (mount the panel next to `PatternPanel`)

**Interfaces:**
- Consumes: 14B-3's routes; `PatternPanel.tsx` and `patternApi.ts` as the pattern; `isBrushCompatible` from core by deep path.
- Produces: `TerrainLibrary { list, create, replace, rename, remove }`; `TerrainPanel` listing brushes with the centre block's thumbnail, incompatible or broken brushes disabled with their reason, a Paint / Erase toggle, New brush and Delete (confirmation); choosing a brush activates the Terrain tool; no new single-letter shortcut (T16).

- [ ] **Step 1:** Failing tests: client calls and error mapping; the panel lists brushes, disables incompatible ones with the reason, activates the tool on selection, switches mode, asks before delete; the tool appears in both families' toolbars.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared packages/ui/test/shell"`. Expect fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Run `gate` (typecheck and UI build included), then commit.

### Task 14B-5b: Brush table editor

**Files:**
- Create: `packages/ui/src/shared/TerrainBrushEditor.tsx`, `packages/ui/test/shared/TerrainBrushEditor.test.tsx`
- Modify: `packages/ui/src/shared/TerrainPanel.tsx` (open the editor)

**Interfaces:**
- Consumes: `CANONICAL_MASKS`, `roleLabel`, `resolveRole`, `validateBrush`; the palette selection and the active stamp (14A) through the adapter.
- Produces: a role grid (47 shapes drawn as 3x3 glyphs, 13 core first); click a role then a palette block to assign; GBA collision and elevation fields per role (T6); GBC read-only collision badges from the loaded collision info (T7); "also counts as terrain" blocks; the erase cell; "N of 47 shapes mapped" with the shapes that fall back; "Fill nine roles from the active 3x3 stamp" (T17); Save through `replace`, with `validateBrush` errors inline and Save disabled.

- [ ] **Step 1:** Failing tests: assign by palette click; the 3x3 fill assigns exactly the nine roles with captured collision and elevation on GBA and blocks only on GBC; mapped count and fallback list update; Save disabled without `255`, with an erase block that is a member, or with an out-of-range collision.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared"`. Expect fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Live check at the harness size (a new rail panel and a large table can clip a workspace; screenshot it), result recorded. Run `gate`, then commit.

### Task 14B-6: Terrain tool and ghost preview

**Files:**
- Modify: `packages/ui/src/canvas/MapSurface.tsx`, `packages/ui/src/canvas/mapSurfaceAdapter.ts`, `packages/ui/src/gba/mapSurface.tsx`, `packages/ui/src/gbc/mapSurface.tsx`, `packages/ui/src/canvas/cells.ts` (sparse-cell helpers), `packages/ui/src/hooks/useMapEditing.ts`, `packages/ui/src/gbc/GbcMapCanvas.tsx`, `packages/ui/src/gbc/GbcMapEditing.tsx`
- Create: `packages/ui/test/canvas/terrainTool.test.tsx`, `packages/ui/test/canvas/sparseGhost.test.ts`

**Interfaces:**
- Consumes: `applyTerrain` from core by deep path (14B-2), the stroke chain (`useStrokeChain.ts`), the 14A keyboard model (`canvas/mapKeyboard.ts`: Enter applies at the cursor, Escape cancels).
- Produces: a terrain tool variant in `ToolKind` and `GbcActiveTool`; at stroke end a notice "Terrain painted over N event(s)" with Undo when any changed cell holds an event (T9; events from `canvas/events.ts`, no hub change); the ghost outlines cells that hold events; on hover and drag the surface runs `applyTerrain` on the staged grid and draws the `changed` cells as a ghost through a sparse-cell path in the adapter; mouse and keyboard produce the same apply bodies as T15; ghost and drag state stay in the surface (14A S13).

- [ ] **Step 1:** Failing tests: hover draws the ghost of exactly the changed cells, repairs included; a drag queues `terrain` bodies through the stroke chain and ends one stroke; keyboard Enter applies at the cursor; Escape clears; the notice appears once at stroke end only when a changed cell holds an event, names them, and Undo reverts the stroke and dismisses it; no notice otherwise; erase mode previews only terrain cells; the ghost clips at the map edge.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/canvas"`. Expect fail.
- [ ] **Step 3:** Implement the tool, the sparse ghost and the adapter data in both families.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Mutation checks: show the notice on every stroke; leave repaired cells out of the event check; draw the ghost from the targets only; run the preview on the pre-hover grid after a staged apply; apply on mouse-up only; skip clipping. Each must fail a named test.
- [ ] **Step 6:** Live check in the real app, both families, headless Playwright: paint a pond, erase its middle, undo, redo; screenshot and record the result. Run `gate`, then commit.

### Task 14B-7: Live acceptance and build check

**Files:**
- Create: `docs/superpowers/task-reports/pokemap-plan-14b/live-acceptance.md`

- [ ] **Step 1:** Scratch clones of the GBA subject and PerfPlus (never the subjects). Pick the path-brush tilesets by measurement and record them.
- [ ] **Step 2:** GBC: build a water brush from `johto` blocks `$30-$3a`; paint a pond, erase its middle, undo, redo; check the shapes with no role fall back and the report says which. GBA: build a water brush on `gTileset_General` ocean blocks with per-role collision and elevation; paint, erase, undo, redo. A path brush in each family: ends, corner, T, straight.
- [ ] **Step 3:** Confirm by the on-disk byte diff (`cmp -l`, octal) that only map cells and `pokemap/terrain-brushes.json` changed, and that events are byte-identical.
- [ ] **Step 4:** Run the `build-check` skill on each clone: `make modern` (GBA), `make` (GBC). A build that already fails on the clean baseline is recorded as pre-existing.
- [ ] **Step 5:** Record the report and any defect as a follow-up.

### Task 14B-8: Final review

- [ ] **Step 1:** Ask the user for the reviewer per the `delegate` skill (header "Reviewer": GPT Astra with Claude Opus as fallback, or Claude Opus); non-interactive: Claude Opus.
- [ ] **Step 2:** Fix findings with the fix-round rules of the `delegate` skill, rerun the gate, close the ledger.

## Acceptance

- The phase-one shapes (centres, inner and outer corners, narrow sections, junctions) and erase repairs work in both families, by brushes the user builds in the table editor; shapes without a role use the nearest mapped role.
- A stroke and its repairs are one undo step (a notice on release when it covered events); the preview shows the changed cells before the click.
- GBA writes collision and elevation per role; GBC writes block ids only and shows collision read-only.
- The scratch clones still build (D29). No event is edited by terrain paint; a stroke over events shows the release-time notice with Undo.
- Live acceptance (14B-7).
