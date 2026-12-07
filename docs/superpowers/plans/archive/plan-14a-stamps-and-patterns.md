# Plan 14A: Shared stamps and saved patterns

Rectangular selection in both families: capture a map area, preview and place exact arrangements, and save named patterns tied to compatible tilesets. Reuse existing stamp painting; keep pattern management small. Stamps place exact arrangements; terrain brushes remain a separate tool (Plan 14B). The plan also gives the map canvas keyboard access, decided in the same interview as the capture gesture.

## Status

Complete. Tasks 14A-1 to 14A-8 are merged to `master`; every step below is ticked. Spec: [2026-11-28-pokemap-plan-14a-stamps-and-patterns-design.md](../../specs/2026-11-28-pokemap-plan-14a-stamps-and-patterns-design.md) (S1-S18, B1-B11).

Merged PRs: #85, #86, #87, #88, #89, #91, #92, #94, #95, #96 (14A-7 live acceptance on scratch clones, both families, 0 defects), #97 (14A-8 final review), #99 (14A-9 review fixes). Task reports and ledgers: `docs/superpowers/task-reports/pokemap-plan-14a/`; the final review is `14a-8-final-review.md`.

14A-9 is merged as [#99](https://github.com/itnevres/pokemap/pull/99). It fixes review findings 1 (S2: Escape on the pattern delete confirmation left world in-context editing), 2 (S3: a late first list GET overwrote a just-created pattern) and 4 (S3: the library guard now rejects duplicate ids and names and untrimmed or out-of-range names), plus a library-prop-change race found by Astra. Five review findings stay unfixed and are listed in `RESUME.md`.

## Depends on

- Plans 12 and 14 (merged) and Plan H, every batch (D21, D35).
- Risk: high (shared canvas interactions and edit-session behaviour).

## Binding decisions

- D17, D21, D22, D23, D24a, D35 (text in [decisions.md](../decisions.md)).

## Requirements

- **Requirements (D22).** Saved patterns are named, reusable multi-block stamps (a house, a tree cluster, a pond) placed as a unit, with a pattern library panel and a "create pattern from selection" action. Patterns are tileset-specific: the picker filters by the open layout's tilesets and, on GBA, its split (trap 4). On GBA, collision and elevation travel with the pattern, not just metatile ids (trap 1). The subject has no Porymap prefabs (`prefabs_filepath=` empty, `prefabs_import_prompted=0`).
- **First task:** one generic `paintCells`/`floodFill` for both families (`core/src/edit/paint.ts:36-87`, `core/src/gbc/edit/paint.ts:23-72`). It copies only the keys the existing block already has; the GBC file re-exports it, as it already does for `readBlock` and `shiftGrid`.
- **Map-canvas keyboard access (U3; Task 14A-4b).** The map editor canvas (`shared/MapCanvasViewport.tsx:29`) has no `tabIndex`, accessible name or key handler. The world canvas has all three (`canvas/WorldSurface.tsx:874-900`). The keyboard model (cell cursor, paint key, pan keys) is decided in one interview with the capture gesture (D24a). Tier High (canvas-core pointer and keyboard behaviour); run `superpowers:brainstorming` first, because it cannot be broken down before that session.
- **Focus restore.** After the map context menu or a dialog closes, focus returns to the map canvas. The canvas cannot take focus today; the keyboard model gives it focus, so the restore is built with it.

## Traps and pitfalls

1. **The two families' stamps are not the same type.** A GBA stamp cell carries `metatileId`, `collision` and `elevation` (`core/src/edit/paint.ts:3-8`); a GBC one carries `metatileId` only (`core/src/gbc/edit/paint.ts:5`), because GBC collision belongs to the block, not the cell. "Collision and elevation travel with the pattern" is a GBA rule; the spec states the GBC rule (ids only) instead of leaving it to a task.
2. **GBC cannot select more than one block.** `gbc/GbcMetatilePalette.tsx:21,86` picks a single cell as a 1x1 stamp; the GBA palette drag-selects a rectangle (`components/MetatilePalette.tsx:145-163`). Core paints a stamp grid in both families already (`paintCells`), so the gap is UI only, and it is in no task text.
3. **The map canvas has no selection concept.** Tools are pencil, rect, bucket, dropper, shift, collision, sign and edit block (`components/Toolbar.tsx:6`), and the dropper picks one cell (`canvas/MapSurface.tsx:212-217`). The world canvas has a marquee (`canvas/useWorldDrag.ts:42,129-164`) to model on. A capture drag is new canvas-core behaviour (High) and must follow the measured release order outside the canvas (LESSONS, Live Browser Verification: "A release outside a captured canvas").
4. **"Compatible tileset" is a set of files, not a name.** The block editor keys everything by resolved tileset files because tilesets alias them (`specs/2026-11-08-pokemap-plan-14-2-block-editor-design.md`, "Identity: physical files"). On GBA a metatile id at or above the split means a different block under a different primary and secondary pair or split (invariant I1, `project.splitFor`). A pattern records the files and, on GBA, the split it was captured under.
5. **Block ids can change meaning under a saved pattern.** The block editor's OK edits a block everywhere. The spec decides whether a pattern notices (a fingerprint of the blocks it uses) or simply draws the edited block.
6. **`.pokemap/` is treated differently by the two subjects.** The GBA subject ignores it (`.gitignore:1` `.*`), so a pattern file there is never committed; PerfPlus has no `.pokemap/` and does not ignore it, so the file shows as untracked. Sidecars are written by plain `writeFileSync` behind a hand-written shape guard (`core/src/world/sidecar.ts:33-93`), not by `writeFilesAtomically`; the spec says which writer the pattern file uses.
7. **Placing a pattern must go through the existing paint routes.** `refuseUnsavedBlockRefs` sits in every grid-writing path (`server/src/index.ts:947`, `gbcEditRoutes.ts:216`); a new "place" route that writes the grid itself skips it.
8. **Tool keys are nearly used up.** P R B I S C G, K and F are taken (`Toolbar.tsx:15`, `shared/useFitShortcut.ts:17`).
9. **Selection state in the shell re-renders everything** (LESSONS, React: "Shell-level state re-renders everything below it"). The capture rectangle lives in the surface.
10. **"Dropper-then-Pencil gave no stamp" on GBA is recorded and unconfirmed** (LESSONS, GBA / Porymap Quirks). Check it before building capture on the dropper path.
11. **The keyboard model is designed against keys already taken.** Tools use P R B I S C G and K, Edit block (`components/Toolbar.tsx:15`); F fits (`shared/useFitShortcut.ts:17`); Ctrl+Z/Y undo and redo (`Toolbar.tsx:76-81`); `+ = - _`, Enter and Escape belong to the world canvas (`canvas/WorldSurface.tsx:662-680`); Escape has capture-phase listeners (`shared/AddEventBar.tsx:50`, `shared/useWorldContext.ts:123`; LESSONS, Live Browser Verification). There is no Ctrl+S and no map-canvas selection today.

## Questions

**Rulings (user, 2026-11-16).** The pattern file is a PokeMap-native format, not Porymap's prefab file. The library is project data, committed, in a tracked path the spec names for each family (trap 6). Capture is a drag with the Dropper that fills the brush, plus "Save as pattern"; no new tool key. The keyboard side of selection is decided in the same interview as the map-canvas keyboard model (D24a).

**Open, for the spec interview:**

1. Whether events inside the captured area are copied. Recommendation: no.
2. An incompatible pattern: hidden, or shown disabled with the reason. Recommendation: shown disabled.
3. Placement at the map edge: clipped or refused. Recommendation: clipped, as stamps are today.
4. Pattern management: rename and delete only. Recommendation: yes.
5. The map-canvas keyboard model: a cell cursor on the arrow keys, which key applies the tool, how Rect and Shift take a second point, how pan works. Decided with the capture gesture, in one interview (trap 11; D24a).
6. Whether events can be selected and moved from the keyboard in this plan. Recommendation: no; canvas painting only.
7. Whether the world canvas gains arrow-key panning to match.
8. Whether the dialogs opened from the canvas (Add Event placement, Edit block) need the same cell cursor to be reachable without a mouse.

## Answers

1. no, per Recommendation
2. shown disabled, per Recommendation
3. Clipped, as stamps are today, per Recommendation
4. yes, per Recommendation

## Global Constraints

Every task includes these. Builders read [the spec](../../specs/2026-11-28-pokemap-plan-14a-stamps-and-patterns-design.md) (S1-S18, B1-B11) as well.

- Pattern library path: `pokemap/patterns.json` at the project root, both families; never `.pokemap/` (S6). Written with `writeFilesAtomically`, read through a hand-written shape guard. PokeMap never runs git (D33).
- Pattern file shape: `{ version: 1, patterns: SavedPattern[] }`; `SavedPattern` fields per the spec's Data model (`id`, `name`, `width`, `height`, `family`, `tilesetFiles`, `split?`, `cells[y][x]`, `createdAt`). Builder confirms `split` and the block field ranges (`collision`, `elevation`) against the real types before writing the guard (B4).
- Name rule: trimmed, 1-64 characters, unique per project; a duplicate is refused with an inline message (S15, B7).
- Cells: GBA `{ metatileId, collision, elevation }`; GBC `{ metatileId }` only (S10). `paintCells` copies only the keys the existing block already has.
- Compatibility: canonical resolved tileset file paths (S9); on GBA the layout split must also be deep-equal. A pattern never tracks block edits (S7).
- Placement is a standard paint through the existing grid routes (`refuseUnsavedBlockRefs` stays in the path); pattern routes do library CRUD only (S11). Edge placement is clipped (S3). Events are never captured (S1).
- Capture and ghost state live in `MapSurface`, never in shell state (S13).
- No new single-letter tool keys. Existing keys, undo/redo and the world canvas keys stay as they are (S8). Escape must coexist with the capture-phase listeners in `shared/AddEventBar.tsx:50` and `shared/useWorldContext.ts:123`.
- Every `vitest`, typecheck and UI build runs through `python -I C:/Users/Serve/.claude/locks/lockrun.py "<cmd>"`, and every vitest carries `--no-file-parallelism`.
- Commit messages end with `Co-Authored-By: <model name> <noreply@anthropic.com>`.

## Review Focus

Input classes the spec implies but a happy-path test misses; each is pinned by a test in the owning task.

1. A pattern placed so that part lies off the map (all four edges, and larger than the map) clips and never throws or writes outside the grid (14A-1).
2. Tileset file paths that differ only by separator or case-of-path spelling (`\` vs `/`) still compare equal; a different primary or secondary file, or a different GBA split, is incompatible with a reason (14A-2).
3. A corrupt, truncated or wrong-`version` `pokemap/patterns.json` is refused on every route and is never overwritten by a save (14A-3).
4. A negative-direction drag (right-to-left, bottom-to-top) and a one-cell drag capture the right rectangle; a GBC capture never carries `collision` or `elevation` (14A-4).
5. Escape while an anchor or selection exists cancels it only; with none, Escape still reaches the Add Event bar and dialogs. Closing a dialog after a map switch focuses the new canvas (B6) (14A-4b).

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-14a/`). Nine tasks: after 14A-5 the session hands off (`prepare-next-session`) at a clean boundary.

| Task | What | Tier | Process |
|---|---|---|---|
| 14A-1 | One generic `paintCells`/`floodFill` | High (shared engine) | Full Superpowers workflow, separate spec and quality reviews, Opus-tier, mutation checks |
| 14A-2 | Pattern model, compatibility, shape guard | Medium | Short acceptance criteria, one combined review |
| 14A-3 | Pattern library routes, one module for both handlers | Medium | One combined review |
| 14A-4 | Capture gesture and ghost on the map surface | High (canvas core) | As 14A-1 |
| 14A-4b | Map-canvas keyboard model and focus restore | High (canvas core) | As 14A-1 |
| 14A-5 | GBC palette multi-block selection | Medium | One combined review |
| 14A-6 | Pattern panel, shared, family data through the adapter | Medium | One combined review |
| 14A-7 | Live acceptance on scratch clones, both families | - | Report |
| 14A-8 | Final review | - | Per the `delegate` skill |

### Task 14A-1: Generic `paintCells` and `floodFill`

**Files:**
- Modify: `packages/core/src/edit/paint.ts` (lines 36-87 today), `packages/core/src/gbc/edit/paint.ts` (lines 23-72 today)
- Test: `packages/core/test/edit/`, `packages/core/test/gbc/` (the existing paint tests; add cases)

**Interfaces:**
- Consumes: the existing GBA `Block` (`metatileId`, `collision`, `elevation`) and GBC block types.
- Produces: `paintCells` and `floodFill` in `core/src/edit/paint.ts`, generic over the cell type with the same call shapes and results as today; `core/src/gbc/edit/paint.ts` re-exports them, as it already does for `readBlock` and `shiftGrid`. Builder confirms the exact current signatures by reading both files first.

- [x] **Step 1:** Add failing tests: GBA `paintCells` with a 3-field stamp keeps `collision` and `elevation`; GBC `paintCells` with `{ metatileId }` stamp cells leaves no `collision` or `elevation` key on any result cell; a stamp overlapping each of the four edges and a stamp larger than the map clip without throwing and leave out-of-bounds nothing; `floodFill` on both families changes the same cells as the old per-family version (copy two existing fill cases per family as oracles).
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/edit packages/core/test/gbc"`. Expect the new cases to fail.
- [x] **Step 3:** Make `paintCells` and `floodFill` generic: copy only the keys the existing block already has. Replace the GBC bodies with re-exports.
- [x] **Step 4:** Re-run the command from step 2. Expect all pass, no existing paint test edited.
- [x] **Step 5:** Mutation checks (record in the report): drop `elevation` from the copy (GBA test fails); add `collision: 0` to GBC cells (GBC test fails); shift the clip bound by one (edge test fails).
- [x] **Step 6:** Run `gate`, then commit.

### Task 14A-2: Pattern model, compatibility check, shape guard

**Files:**
- Create: `packages/core/src/world/patterns.ts`
- Modify: `packages/core/src/config/paths.ts` (add the library path constant)
- Test: `packages/core/test/world/patterns.test.ts`

**Interfaces:**
- Consumes: the project's resolved tileset files and `project.splitFor` (builder confirms the real names by reading `core/src/world/sidecar.ts:33-93` for the guard style and `core/src/project.ts` for the split).
- Produces: `PATTERN_LIBRARY_PATH = "pokemap/patterns.json"` (paths.ts); types `PatternCellGba`, `PatternCellGbc`, `PatternCell`, `SavedPattern`, `PatternLibraryFile` (spec Data model); `isPatternLibraryFile(data: unknown): data is PatternLibraryFile`; `isPatternCompatible(pattern: SavedPattern, openTilesetFiles: string[], openSplit: unknown): { compatible: true } | { compatible: false; reason: string }`; no read or write helpers: the routes in 14A-3 read the file and call `writeFilesAtomically` themselves.

- [x] **Step 1:** Failing tests: the guard accepts a valid GBA and a valid GBC library; rejects wrong `version`, a non-array `patterns`, a non-string `name`, cells whose rows do not match `width` and `height`, out-of-range `collision` or `elevation`, and a GBC cell that has `collision`; `isPatternCompatible` is true for equal file sets (also when separators differ), false with a reason naming the mismatch for a different primary, a different secondary, and (GBA) a different split; GBC ignores `split`.
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/world"`. Expect fail.
- [x] **Step 3:** Implement the constant, the types, the guard and the compatibility function in the two files above.
- [x] **Step 4:** Re-run the step 2 command. Expect pass.
- [x] **Step 5:** Run `gate`, then commit.

### Task 14A-3: Pattern library routes

**Files:**
- Create: `packages/server/src/patternRoutes.ts`, `packages/server/test/patternRoutes.test.ts`
- Modify: `packages/server/src/index.ts`, `packages/server/src/gbcRoutes.ts` (mount the one module in both)

**Interfaces:**
- Consumes: `PATTERN_LIBRARY_PATH`, `isPatternLibraryFile` (14A-2), `writeFilesAtomically`. Builder reads the route modules Plan H added (`server/src/*Routes.ts`) and follows their registration style and request-boundary checks (D23a).
- Produces: one routes module mounted by both handlers with list, create, rename and delete for the library. Placement never uses these routes (B10). Builder confirms which handler files serve each family (`index.ts` and `gbcRoutes.ts`; the paint routes sit in `gbcEditRoutes.ts`) and fixes the URL shapes and documents them in the module header; 14A-6 consumes them.

- [x] **Step 1:** Failing route tests (both families through the same module): list on a project with no file returns an empty library; create writes `pokemap/patterns.json` and the file passes `isPatternLibraryFile`; create with an empty, 65-character or duplicate name is refused and leaves the file unchanged; rename follows the same rules; delete removes one pattern; a corrupt or wrong-`version` file makes every route refuse and the file bytes are unchanged afterwards.
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server/test/patternRoutes.test.ts"`. Expect fail.
- [x] **Step 3:** Implement the module and mount it in `index.ts` and `gbcRoutes.ts`. All tests write only to temp project roots, never a subject repo.
- [x] **Step 4:** Re-run step 2 and `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server"`. Expect pass.
- [x] **Step 5:** Run `gate`, then commit.

### Task 14A-4: Capture gesture and ghost on the map surface

**Files:**
- Modify: `packages/ui/src/canvas/MapSurface.tsx`, `packages/ui/src/canvas/mapSurfaceAdapter.ts`, `packages/ui/src/gba/mapSurface.tsx`, `packages/ui/src/gbc/mapSurface.tsx`
- Test: `packages/ui/test/canvas/` (new file `capture.test.tsx`)

**Interfaces:**
- Consumes: the active tool and brush from the shell, and `core` cell types. Builder reads `canvas/useWorldDrag.ts:42,129-164` (marquee to model on) and `canvas/MapSurface.tsx:212-217` (dropper today).
- Produces: a Dropper drag that draws a marquee held in `MapSurface` state and, on release, sets the brush to the captured rectangle (GBA cells with collision and elevation, GBC cells `{ metatileId }`); a single-cell drag keeps today's one-cell pick; a ghost overlay of the current brush at the pointer, clipped at the map edge (S14); 14A-4b anchors the same ghost at the keyboard cursor cell. The gesture follows the measured release order outside the canvas (LESSONS, Live Browser Verification, "A release outside a captured canvas"). Adapter additions are the builder's, named in the report.

- [x] **Step 1 (S12):** Before any code, reproduce "Dropper-then-Pencil gave no stamp" on GBA in the live app (headless Playwright, scratch copy). If it reproduces, capture sets the brush through a fresh path (B11); record the result.
- [x] **Step 2:** Failing tests: a drag from (2,2) to (4,3) sets a 3x2 brush; the reverse drag (4,3) to (2,2) sets the same brush; a one-cell drag sets a 1x1 brush; a release outside the canvas still commits once; a GBC capture has no `collision` or `elevation` key; the ghost clips at the right and bottom edge; the marquee state change does not re-render a spy component placed in the shell.
- [x] **Step 3:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/canvas"`. Expect fail.
- [x] **Step 4:** Implement the marquee, release capture and ghost in `MapSurface.tsx` and the two family `mapSurface.tsx` files.
- [x] **Step 5:** Re-run step 3. Expect pass.
- [x] **Step 6:** Mutation checks: store the marquee in shell state (isolation test fails); use unsorted corners (reverse-drag test fails); skip clipping (ghost test fails).
- [x] **Step 7:** Live check in the real app on both families; run `gate`; commit.

### Task 14A-4b: Map-canvas keyboard model and focus restore

**Files:**
- Modify: `packages/ui/src/shared/MapCanvasViewport.tsx`, `packages/ui/src/canvas/MapSurface.tsx`, `packages/ui/src/canvas/WorldSurface.tsx` (Ctrl+Arrow pan only)
- Test: `packages/ui/test/canvas/` (new file `mapKeyboard.test.tsx`)

**Interfaces:**
- Consumes: 14A-4's capture state; the tool set in `components/Toolbar.tsx`; the dialog and context-menu close paths (builder finds them from `MapSurface.tsx` and `shared/AddEventBar.tsx`).
- Produces: the keyboard model of spec S8 and its "Keyboard model" section: `tabIndex={0}`, `aria-label="Map canvas, cell X,Y"` following the cursor, Arrow moves a clamped cell cursor and scrolls it into view, `Ctrl+Arrow` pans without moving the cursor (map and world canvas), `Enter` per tool (Pencil, Bucket, Collision, Sign act at the cursor; Rect and Shift anchor then commit; Dropper picks one cell, or captures the marquee grown by `Shift+Arrow`; Add Event and Edit block open at the cursor cell), `Escape` cancels an anchor or selection only, focus returns to the canvas after the context menu or a dialog closes. B1: switching tool clears any anchor or selection; B2: `Shift+Arrow` does nothing outside the Dropper.

- [x] **Step 1:** Failing tests: tab focuses the canvas; the label equals exactly `Map canvas, cell X,Y` for the cursor cell and updates after each Arrow press; `Space` does nothing on every tool; Arrow clamps at all four edges; `Ctrl+Arrow` changes the viewport and leaves the cursor; Pencil `Enter` paints the cursor cell; Rect `Enter`, move, `Enter` fills the rectangle; Dropper `Shift+Arrow` x2 then `Enter` sets a 3-cell-wide brush; `Escape` with an anchor clears it and does not reach a spy listener on the Add Event bar, and with no anchor `Escape` still reaches it; switching tool clears the anchor; closing the context menu and closing Edit block each return focus to the canvas; after a map switch, focus goes to the new canvas element (B6).
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/canvas"`. Expect fail.
- [x] **Step 3:** Implement the handlers and focus restore in the three files above.
- [x] **Step 4:** Re-run step 2. Expect pass.
- [x] **Step 5:** Mutation checks: let `Escape` always propagate (containment test fails); remove cursor clamping (edge test fails); drop the focus-restore call (dialog test fails).
- [x] **Step 6:** Live check in the real app, both families (Tab, arrows, `Ctrl+Arrow`, capture, Edit block round trip); run `gate`; commit.

### Task 14A-5: GBC palette multi-block selection

**Files:**
- Modify: `packages/ui/src/gbc/GbcMetatilePalette.tsx` (single cell today, lines 21 and 86)
- Test: `packages/ui/test/gbc/` (the existing palette test; add cases)

**Interfaces:**
- Consumes: the GBA rectangle selection in `components/MetatilePalette.tsx:145-163` as the model.
- Produces: a drag in the GBC palette selects a rectangle and hands the shell a `{ metatileId }` stamp grid, the same brush contract the GBA palette uses; a click still selects one cell.

- [x] **Step 1:** Failing tests: drag from tile A to tile B yields a grid of the rectangle's metatile ids in row-major order; a reverse drag yields the same grid; a click yields a 1x1 stamp; the painted result on a GBC map equals the stamp.
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/gbc"`. Expect fail.
- [x] **Step 3:** Implement the drag selection in `GbcMetatilePalette.tsx`.
- [x] **Step 4:** Re-run step 2. Expect pass.
- [x] **Step 5:** Run `gate`, live-check the palette in the GBC app, then commit.

### Task 14A-6: Pattern panel and adapter data

**Files:**
- Create: `packages/ui/src/shared/PatternPanel.tsx`
- Modify: `packages/ui/src/shell/adapter.ts`, `packages/ui/src/gba/adapter.tsx`, `packages/ui/src/gbc/adapter.tsx`
- Test: `packages/ui/test/shared/PatternPanel.test.tsx`

**Interfaces:**
- Consumes: 14A-3's routes; `isPatternCompatible` (14A-2); the current brush from 14A-4 and the open layout's tileset files and split (builder finds both in the adapters).
- Produces: adapter methods for the library (list, create, rename, delete; B9), and `PatternPanel` in the rail: a list (arrows move between rows, `Enter` loads the pattern into the brush, `Delete` asks for confirmation; B8), incompatible rows shown disabled with their reason (S2), the name field in the pattern rail itself, a "Save as pattern" action with an inline name field (S18) that builds a `SavedPattern` from the current brush plus the open tileset files (and split on GBA), inline rename, and delete with confirmation.

- [x] **Step 1:** Failing tests: compatible and incompatible rows render, the latter disabled with the reason text; `Enter` on a compatible row sets the brush; `ArrowDown` and `ArrowUp` move between rows and `Enter` on a disabled row does nothing; `Delete` on a row opens the confirmation and cancelling makes no request; a duplicate or 65-character name shows an inline error and makes no request; delete calls the adapter only after confirming; "Save as pattern" sends the brush cells, tileset files and (GBA) split.
- [x] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared packages/ui/test/shell"`. Expect fail.
- [x] **Step 3:** Implement the panel and the adapter methods in both families; mount the panel in the rail.
- [x] **Step 4:** Re-run step 2. Expect pass.
- [x] **Step 5:** Live check: save, place (undo in one step), rename, delete, on both families. Run `gate`, commit.

### Task 14A-7: Live acceptance on scratch clones

Scratch copies of both subjects, never the subject repos (D29); use the `build-check` skill afterwards.

- [x] **Step 1:** Run `gate` on the merged result.
- [x] **Step 2:** On a scratch copy of each family, with headless Playwright: capture with the Dropper, save as a pattern, reload and see it listed, open an incompatible map and see it disabled with the reason, place near each edge (clipped), undo in one step, rename, delete. On GBC, multi-block palette selection paints the stamp.
- [x] **Step 3:** Keyboard pass on both families: Tab to the canvas, arrows, `Ctrl+Arrow`, `Shift+Arrow` capture, `Enter` tools, Edit block round trip with focus restored.
- [x] **Step 4:** Run `build-check` on both scratch copies. Write the report to `docs/superpowers/task-reports/pokemap-plan-14a/`.

### Task 14A-8: Final review

- [x] **Step 1:** Ask the user which reviewer (`delegate` skill section 5: GPT Astra with Claude Opus as fallback, or Claude Opus); non-interactive: Claude Opus.
- [x] **Step 2:** Review the whole branch against the spec (S1-S18, B1-B11) and the Acceptance list below; fix findings; re-gate; merge.

## Acceptance

- Both families can capture, save, reselect and place a pattern, reject incompatible tilesets, and undo a placement.
- The map canvas takes focus, has an accessible name and paints from the keyboard per the interview's model; focus returns to it after the context menu or a dialog closes (Task 14A-4b).
- Live acceptance on scratch clones in both families (Task 14A-7).
