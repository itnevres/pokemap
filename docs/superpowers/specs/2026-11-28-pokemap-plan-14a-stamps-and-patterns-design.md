# Plan 14A: Shared stamps and saved patterns (design)

Draft design spec for Plan 14A. Based on the accepted playback, the Plan 14A plan file (`docs/superpowers/plans/archive/plan-14a-stamps-and-patterns.md`), user rulings, and orchestrator decisions. Tier: **High** (shared canvas core, keyboard navigation, edit session grid painting, project-level file storage).

---

## Intent and why

PokeMap supports single-block and multi-block stamp painting from palette selections, but lacks the ability to capture rectangular regions directly from the map canvas, store named arrangements (such as houses, pond clusters, or recurring terrain features) across editing sessions, or navigate and paint on the map canvas using the keyboard. 

Plan 14A delivers:
1. Unified rectangular multi-block capture from the map canvas for both GBA and GBC.
2. A shared project pattern library saved to disk in a human-readable PokeMap-native format.
3. Palette multi-block selection on GBC to match GBA.
4. Full keyboard navigation and painting accessibility on the map canvas.

---

## Goals

- Unify core stamp painting and flood fill across GBA and GBC into a single engine implementation.
- Allow capturing rectangular map regions using the Dropper tool and saving them as named patterns in a project library.
- Store pattern libraries at a standard root path (`pokemap/patterns.json`) committed by the user's own repository (PokeMap never calls git), written atomically and guarded on read.
- Support selecting, previewing (with ghost overlay), and stamping patterns with edge clipping onto compatible maps.
- Provide full keyboard navigation (cell cursor, view panning, tool activation, selection capture) for the map canvas with accessible labels and focus restoration.
- Provide multi-block rectangular selection in the GBC metatile palette.

---

## Non-goals

- Terrain brush generation or rule-based auto-tiling (reserved for Plan 14B).
- Copying or serializing map events (NPCs, warps, triggers) inside captured patterns.
- Porymap prefab file import/export or compatibility.
- Pattern reordering, tagging, or nested folder organization.
- Block fingerprinting or detecting subsequent tileset/metatile edits.
- Keyboard selection or movement of map events (painting and dialog invocation only).
- Creating new backend grid-writing routes specifically for pattern placement.

---

## Anti-goals

- Shell-level state for capture marquees or ghost cursor positions (avoids full React tree re-renders).
- Storing pattern data in machine-local sidecars or dot-directories ignored by git (`.pokemap/`).
- Bypassing session locks and unsaved block reference checks (`refuseUnsavedBlockRefs`).

---

## Constraints

- **Engine unification:** GBA stamp cells carry `metatileId`, `collision`, and `elevation` (`core/src/edit/paint.ts:3-8`). GBC cells carry `metatileId` only (`core/src/gbc/edit/paint.ts:5`). The unified core engine must copy only the attributes present in the respective block format.
- **File tracking:** The GBA test subject ignores `.*` in its root `.gitignore`. Pattern files must reside in a visible directory (`pokemap/patterns.json`) so they can be committed to repository version control. PokeMap itself never invokes git (D33).
- **Shortcut budget:** Existing shortcuts (P, R, B, I, S, C, G, K, F, Ctrl+Z, Ctrl+Y, `+`, `=`, `-`, `_`, Enter, Escape) are heavily congested across tools and the world view (`components/Toolbar.tsx:15`, `shared/useFitShortcut.ts:17`, `canvas/WorldSurface.tsx:662-680`). No new single-letter tool keys may be allocated.
- **Escape listeners:** Escape handlers already exist in capture phases (`shared/AddEventBar.tsx:50`, `shared/useWorldContext.ts:123`). Cancellation logic must coordinate cleanly with these listeners.

---

## Approaches

### Considered and rejected

1. **GBA-first vertical slice:** Building GBA capture and pattern placement first, then retrofitting GBC later.  
   *Why rejected:* Core grid painting (`paintCells`) is already architecturally identical across families. Slicing GBA first would duplicate pattern schemas, complicate API contracts, and defer known GBC palette parity gaps without reducing overall risk (violating D21 and D22).
2. **Dedicated backend "place pattern" route:** Creating a specific REST endpoint to stamp patterns onto maps.  
   *Why rejected:* Existing paint routes (`server/src/index.ts:947`, `gbcEditRoutes.ts:216`) already enforce critical invariants such as `refuseUnsavedBlockRefs` (preventing referencing uncommitted block IDs from another session) and manage undo/redo history. Bypassing them introduces duplicate grid modification code and bypasses safety checks (Trap 7). Patterns simply load into the active brush as stamps, and placement runs through standard paint commands.

### Chosen approach

One unified pattern model and paint pipeline. Capture runs on the canvas via the Dropper tool. Saved patterns are persisted to `pokemap/patterns.json` via dedicated library management routes (list, create, rename, delete) mounted on both handlers (D23a). Pattern placement reuses standard paint routes by loading pattern cells directly into the active brush.

---

## Rulings

### S1. Events excluded from capture (USER)
Events inside a captured map area are not copied. Patterns capture only tile/metatile layout and elevation/collision data.

### S2. Incompatible pattern visibility (USER)
An incompatible pattern is shown disabled in the pattern picker rail, displaying a clear reason (such as mismatched primary/secondary tileset files or split mismatch).

### S3. Canvas edge placement (USER)
Placing a pattern or multi-block stamp that extends past the boundaries of the map is clipped at the map edge, identical to single-cell and stamp behavior today.

### S4. Pattern library management scope (USER)
Pattern library management in Plan 14A is strictly limited to renaming and deleting saved patterns. No reordering, tagging, or folder nesting is supported.

### S5. Native storage format and Dropper capture (USER)
The pattern file uses a native PokeMap JSON format, not Porymap prefabs. Region capture is performed using a Dropper drag that fills the active brush, paired with a "Save as pattern" action in the UI. No new tool key is introduced.

### S6. Pattern file storage and writer (USER)
Pattern data is stored at `pokemap/patterns.json` at the project root for both GBA and GBC (not under `.pokemap/`). The file is written using `writeFilesAtomically` and validated on read using a hand-written shape guard. PokeMap never calls git; project tracking relies on the user's repository committing this path.

### S7. Metatile block mutability and fingerprints (USER)
A saved pattern does not track block editor modifications. It stores metatile IDs and tileset file paths only, rendering whatever the referenced block contains at render time without block fingerprint validation.

### S8. Map canvas keyboard model (USER)
The map canvas receives `tabIndex={0}` and an accessible name (`aria-label="Map canvas, cell X,Y"`). Focus returns to the canvas after dialogs or the context menu close. Arrow keys move a single-cell cursor, scrolling to keep it visible; `Ctrl + Arrow` keys pan the view without moving the cursor. `Enter` applies the active tool at the cursor (Pencil, Dropper, Bucket, Collision, Sign act immediately; Rect and Shift anchor on first `Enter` and commit on second; Dropper captures a multi-cell selection grown via `Shift + Arrow` or picks a single cell on bare `Enter`). `Escape` cancels an active anchor or selection. `Space` is unused. Existing tool shortcuts, undo/redo, and world canvas keys are untouched. World canvas also gains `Ctrl + Arrow` panning. Events are not selectable or movable via keyboard. Canvas-triggered dialogs (Add Event placement, Edit Block) activate at the cursor cell via `Enter`.

### S9. Tileset compatibility identity (ORCHESTRATOR)
Pattern compatibility is determined by canonical resolved tileset file paths, not tileset symbol names. On GBA, compatibility also requires matching the layout split under which the pattern was captured (invariant I1, `project.splitFor`). GBC checks canonical file paths only.

### S10. Cell data representation by family (ORCHESTRATOR)
GBA pattern cells store `metatileId`, `collision`, and `elevation`. GBC pattern cells store `metatileId` only, as collision in GBC is a property of the metatile block itself rather than the cell grid.

### S11. Placement routing via standard paint (ORCHESTRATOR)
Placing a pattern issues a standard paint transaction through existing grid modification routes (`server/src/index.ts:947`, `gbcEditRoutes.ts:216`) to maintain `refuseUnsavedBlockRefs` invariant validation and undo/redo stacks. New routes in 14A-3 handle pattern library CRUD only.

### S12. Verification of GBA Dropper quirk (ORCHESTRATOR)
Subtask 14A-4 must begin by testing and confirming the recorded unconfirmed behavior ("Dropper-then-Pencil gave no stamp" on GBA) in the live subject before implementing capture on the Dropper pathway.

### S13. Canvas selection state isolation (ORCHESTRATOR)
Active selection and capture rectangle state must reside in canvas surface state (`MapSurface.tsx`), not in the top-level shell state, preventing excessive re-rendering of peripheral panels during drag gestures.

### S14. Ghost placement overlay (ORCHESTRATOR)
Hovering a loaded pattern over the map canvas renders a semi-transparent ghost preview clipped to the map boundaries, anchored at the active cursor or pointer coordinate.

### S15. Pattern naming uniqueness (ORCHESTRATOR)
Pattern names must be unique within a project. Creating or renaming a pattern to an existing name is refused with a validation error.

### S17. No size cap on a captured pattern (ORCHESTRATOR)
A captured pattern may be as large as the map; there is no separate cap. Placement is clipped at the map edge (S3).

### S18. Naming and deleting in the UI (ORCHESTRATOR)
"Save as pattern" asks for the name with an inline text field in the pattern rail, not a modal. Deleting a pattern asks for confirmation first (the file is committed project data); there is no undo toast.

### S16. GBC palette multi-block selection scope (ORCHESTRATOR)
GBC palette multi-block drag-selection (14A-5) is a UI-only enhancement in `GbcMetatilePalette.tsx`. The underlying core paint engine already supports stamp grid painting for both families.

---

## Data model

### Storage path
`pokemap/patterns.json` at the project root.

### JSON schema

Illustrative: the builder confirms field shapes against the real types (notably `split`) before writing the shape guard.

```typescript
export interface PatternCellGba {
  metatileId: number;
  collision: number;
  elevation: number;
}

export interface PatternCellGbc {
  metatileId: number;
}

export type PatternCell = PatternCellGba | PatternCellGbc;

export interface SavedPattern {
  id: string; // builder's call: any stable unique id
  name: string; // Unique per project
  width: number;
  height: number;
  family: 'gba' | 'gbc';
  tilesetFiles: string[]; // Normalized canonical relative paths
  split?: unknown; // GBA only; absent on GBC. Shape is whatever `project.splitFor` yields; the builder records exactly that value and compares it for equality
  cells: PatternCell[][]; // Row-major: cells[y][x]
  createdAt: number; // Unix timestamp ms
}

export interface PatternLibraryFile {
  version: 1;
  patterns: SavedPattern[];
}
```

### Shape guard implementation
`packages/core/src/world/patterns.ts` provides a runtime guard function `isPatternLibraryFile(data: unknown): data is PatternLibraryFile`. It validates schema version, array types, string fields, and ensures that cell dimensions match `width` and `height`, rejecting malformed or partially written JSON on load.

---

## Keyboard model

### Canvas focus and identification
- `MapSurface` viewport element receives `tabIndex={0}`.
- Dynamic accessibility label: `aria-label="Map canvas, cell ${cursor.x},${cursor.y}"`.
- Focus restoration: when dialogs (Edit Block, Add Event) or the right-click context menu close, focus explicitly returns to the canvas element.

### Navigation and panning
- **Arrow keys (`Up`, `Down`, `Left`, `Right`):** Move the cell cursor by 1 cell, clamped to `[0, width - 1]` and `[0, height - 1]`. Viewport scrolls automatically to keep the cursor cell visible.
- **`Ctrl + Arrow`:** Pan the canvas viewport view without altering the cursor's map coordinate. Applied to both `MapSurface` and `WorldSurface`.

### Tool activation via `Enter`
- **Pencil, Bucket, Collision, Sign:** Executes the tool immediately on the cell at `(cursor.x, cursor.y)`.
- **Dropper (single cell):** With no selection active, `Enter` picks the metatile (and GBA collision/elevation) at `(cursor.x, cursor.y)` into the active brush.
- **Dropper (capture drag):**
  - The first `Shift + Arrow` anchors the selection at the cursor cell and grows the marquee from it; further `Shift + Arrow` presses expand or shrink it.
  - `Enter` captures the selected rectangular region into the active brush as a multi-block stamp.
- **Rect / Shift tools:**
  - First `Enter` sets the start coordinate anchor.
  - Arrow keys move cursor to target coordinate.
  - Second `Enter` commits the rectangle/line fill or shift operation.
- **Contextual dialog triggers:** Pressing `Enter` when in Add Event or Edit Block mode targets the cursor cell and opens the respective dialog without requiring a mouse click.

### Cancellation and safety
- **`Escape`:** Clears an active selection rectangle or a Rect/Shift anchor. It must coordinate with the existing capture-phase Escape listeners (`shared/AddEventBar.tsx:50`, `shared/useWorldContext.ts:123`) so it never also dismisses a modal or Add Event bar in the same press.
- **`Space`:** Unassigned and reserved.
- **Protected keys:** Tool keys (`P`, `R`, `B`, `I`, `S`, `C`, `G`, `K`, `F`), undo/redo (`Ctrl+Z`, `Ctrl+Y`), and world zoom/pan shortcuts remain untouched.

---

## Files and subtasks

Provisional tasks preserved from Plan 14A. All verify commands run from repo root after `npm run typecheck`.

| Id | What | Files | Tier | Verify | After |
|---|---|---|---|---|---|
| 14A-1 | One generic `paintCells`/`floodFill` | `packages/core/src/edit/paint.ts`, `packages/core/src/gbc/edit/paint.ts`, tests under `packages/core/test/edit/` and `packages/core/test/gbc/` | High (shared engine) | `npx vitest run --no-file-parallelism packages/core/test/edit packages/core/test/gbc` | Plan H H1-H3 |
| 14A-2 | Pattern model, compatibility check, file read and write with a shape guard | new `packages/core/src/world/patterns.ts`, `packages/core/src/config/paths.ts`, test under `packages/core/test/world/` | Medium | `npx vitest run --no-file-parallelism packages/core/test/world` | 14A-1 |
| 14A-3 | Pattern routes, one module mounted by both handlers (D23a) | new `packages/server/src/patternRoutes.ts` and its test; `packages/server/src/{index,gbcRoutes}.ts` | Medium | `npx vitest run --no-file-parallelism packages/server` | 14A-2; Plan H Task H |
| 14A-4 | Capture gesture on the map surface, both families | `packages/ui/src/canvas/{MapSurface.tsx,mapSurfaceAdapter.ts}`, `gba/mapSurface.tsx`, `gbc/mapSurface.tsx`, `packages/ui/test/canvas/` | High (canvas core) | `npx vitest run --no-file-parallelism packages/ui/test/canvas` | 14A-1 |
| 14A-4b | Map-canvas keyboard model (U3): focus, accessible name, key handler and cell cursor; focus restore after context menu or dialog close | `packages/ui/src/shared/MapCanvasViewport.tsx`, `packages/ui/src/canvas/MapSurface.tsx`, `packages/ui/test/canvas/` | High (canvas core) | `npx vitest run --no-file-parallelism packages/ui/test/canvas` | 14A-4 |
| 14A-5 | GBC palette multi-block selection | `packages/ui/src/gbc/GbcMetatilePalette.tsx`, its test | Medium | `npx vitest run --no-file-parallelism packages/ui/test/gbc` | 14A-1 |
| 14A-6 | Pattern panel in the rail, shared, with family data through the adapter | new `packages/ui/src/shared/PatternPanel.tsx`; `shell/adapter.ts`, `gba/adapter.tsx`, `gbc/adapter.tsx` | Medium | `npx vitest run --no-file-parallelism packages/ui/test/shared packages/ui/test/shell` | 14A-3, 14A-4 |
| 14A-7 | Live acceptance on scratch clones, both families | report | - | live report | all |
| 14A-8 | Final review | - | - | reviewer per `delegate` skill | 14A-7 |

---

## Acceptance

1. **Unification:** `core/src/edit/paint.ts` exports a single generic `paintCells` and `floodFill`. GBC re-exports it. Tests verify both 3-field (GBA) and 1-field (GBC) block mutations without loss of collision/elevation data on GBA.
2. **Capture gesture:** Dragging with the Dropper on the map canvas draws a marquee. Releasing fills the brush with the multi-cell stamp. A "Save as pattern" button creates a pattern draft.
3. **Pattern storage:** `pokemap/patterns.json` is created at the project root using `writeFilesAtomically`. Reading corrupted or invalid JSON is safely rejected via the shape guard without application crash.
4. **Compatibility filtering:** The pattern panel lists all saved patterns. Patterns matching the open map's tileset files (and GBA split) are selectable; incompatible patterns are disabled with an explicit explanation tooltip.
5. **Placement & undo:** Placing a pattern on the map clips gracefully at edges, updates staged map grids, and can be undone and redone in a single step via standard paint history.
6. **GBC palette parity:** Dragging a rectangle in `GbcMetatilePalette.tsx` selects a multi-block stamp and paints it accurately on the map canvas.
7. **Keyboard navigation:** 
   - Tabbing into the map canvas focuses it and announces the cell coordinate.
   - Arrow keys move the cursor cell; viewport scrolls to maintain visibility.
   - `Ctrl + Arrow` keys pan view on both map and world canvases.
   - `Enter` activates tools, initiates/commits selections, captures Dropper regions, and opens dialogs.
   - Closing a dialog or context menu restores focus to the map canvas.
8. **Live acceptance:** Scratch clone tests on both GBA and GBC subjects pass all verify commands and manual UI validation.

---

## Left to the builder

- Marquee overlay style details (CSS border dashing, selection highlight opacity) in `MapSurface.tsx`.
- Toast notification message wording when a duplicate pattern name is entered during rename or creation.
- Layout of pattern items within `PatternPanel.tsx` (list view vs. thumbnail grid).
- Specific debouncing delay, if any, when scrolling the canvas viewport to track rapid arrow key movement.

---

## Open risks

- **Live dropper quirk:** If the unconfirmed "Dropper-then-Pencil gave no stamp" quirk on GBA is reproducible in 14A-4, resolving it in `MapSurface` or the brush state machine may require adjusting tool transition hooks before capture drag can be wired.
- **Focus stealing:** Third-party browser extensions or complex modal component hierarchies could interfere with canvas focus restoration upon dialog dismissal.

---

## Questions for the user

None open. Gemini's three questions (size cap, name prompt UI, delete confirmation) were settled as S17 and S18; the user may overrule them.

---

## Calls added after the builder check (ORCHESTRATOR)

A free-model builder read this spec cold (Nemotron Ultra). Its minor findings are settled here; none changes what gets built.

- **B1. Mode priority for Enter.** There is one active tool at a time. Enter acts on that tool. The Add Event bar and the Edit block tool are tools in this sense, so they never compete with Rect/Shift anchors; switching tool clears any anchor or selection.
- **B2. Shift+Arrow** only means anything with the Dropper (marquee growth). Elsewhere it is ignored.
- **B3. Ctrl+Arrow on the world canvas** is intentional. It fires only while a canvas has focus, so it does not collide with word navigation in text inputs.
- **B4. Shape guard ranges.** The guard validates `collision` and `elevation` against the existing GBA block types' ranges, not just `number`. `split` is compared for deep equality with the value `project.splitFor` yields; the guard checks only that it is a plain JSON value.
- **B5. Mouse and keyboard capture agree.** A Dropper drag with the mouse fills the brush on release, the same result as Shift+Arrow then Enter. Both leave "Save as pattern" available.
- **B6. Focus restore** applies only when the canvas is mounted. If the map was switched and the canvas remounted, focus goes to the new canvas element.
- **B7. Pattern name validation.** Trimmed, 1 to 64 characters, no other character rules; a duplicate is refused with an inline message (wording is the builder's).
- **B8. Pattern panel.** Standard list semantics: arrows move between patterns, Enter loads the pattern into the brush, Delete asks to delete. Thumbnails are the builder's call; a large pattern is scaled to fit.
- **B9. `paths.ts`** (14A-2) gains the `pokemap/patterns.json` path constant. The adapter interface for the library (list, create, rename, delete) is defined by 14A-6 against the routes from 14A-3.
- **B10. Naming.** The routes in 14A-3 are the pattern library routes (list, create, rename, delete); placement never uses them.
- **B11. If the Dropper quirk reproduces (S12)** the capture gesture is built on a fresh brush-setting path instead of the dropper-then-pencil path; the spec's behaviour (drag fills the brush) is unchanged.
