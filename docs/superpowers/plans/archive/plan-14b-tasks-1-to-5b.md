# Plan 14B: Tasks 14B-1 to 14B-5b (merged)

Merged: 14B-1 (#115), 14B-2 (#118), 14B-3 (#125), 14B-4 (#134), 14B-5a (#139), 14B-5b (#142). Ledgers and reviews: [task-reports/pokemap-plan-14b](../../task-reports/pokemap-plan-14b/). Text as it stood at `b2d9b69b`; its test commands and gate steps are history, the `gate` skill has the current ones.

| Task | What | Tier | Process |
|---|---|---|---|
| 14B-1 | Mask model, role table and fallback (pure core) | High (hand-derived oracle) | Full Superpowers workflow, separate spec and quality reviews, Opus-tier, mutation checks |
| 14B-2 | `applyTerrain`: paint, erase, local repair (pure core) | High (shared engine) | As 14B-1 |
| 14B-3 | Brush file model, shape guard, compatibility, library routes | Medium | Short acceptance criteria, one combined review |
| 14B-4 | `tool: "terrain"` in both hubs' paint apply | High (shared engine, undo, guards) | As 14B-1 |
| 14B-5a | Client, brush list panel and tool wiring through the adapter | Medium | One combined review |
| 14B-5b | Brush table editor | Medium | One combined review |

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
