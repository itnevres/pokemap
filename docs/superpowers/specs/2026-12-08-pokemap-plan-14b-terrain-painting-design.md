# Plan 14B design: terrain painting

Design spec for [Plan 14B](../plans/plan-14b-terrain-painting.md), phase one: water and path brushes whose strokes and erases repair neighbouring edges. Requirements come from the plan, `plans/decisions.md` (D17, D23, D25, D29, D33, D34) and the Plan 14A spec ([2026-11-28-pokemap-plan-14a-stamps-and-patterns-design.md](2026-11-28-pokemap-plan-14a-stamps-and-patterns-design.md): the capture gesture, the pattern library and its compatibility rule, which this plan reuses). Nobody was available to interview. The plan's six open questions are answered with the plan's own recommendations or with the reasoning below; each is marked **recommended, awaiting user confirmation** (Q1-Q6) and listed again under "Questions for the user".

Measurements are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus`, and the code at master `6ad4fc76`. Nothing was written to any subject (D29).

## Scope

In:

1. A **terrain brush**: a named, tileset-tied table from neighbour shape ("role") to the block that draws it. Stored in the project, authored by the user in a table editor in the rail.
2. A **Terrain tool** with paint and erase. A stroke places terrain cells and rewrites every neighbouring terrain cell whose shape changed. The repair is one pure core function, run by both hubs inside paint apply and by the browser for the preview.
3. One undoable stroke per drag, both families, through the existing begin / apply / end stroke chain.
4. Per-engine movement rules (rulings T6, T7): GBA roles carry collision and elevation; GBC roles carry a block only.

Out (each stays out unless a later plan adds it):

- Forests and cliffs: elevation, directional ledges and terrain-to-terrain transitions are a separate spec (plan: "Later phase"). The file format carries a version so the phase can extend it (T14).
- Transitions between two different brushes (water meets path). Cells of another brush are "not terrain" to this brush.
- Shipped default brushes for the stock tilesets (Q1).
- Events: terrain paint never moves or edits an event; when a stroke covered cells that hold events, the surface warns once when the mouse is released (T9).
- Autotiling that ignores brushes, porymap `.png` terrain import, brush sharing between projects.
- Brush sizes above one cell. A stroke is a drag of one-cell steps, as the Pencil is today.

## Measured facts

### Paint and stroke code (master `6ad4fc76`)

- Pure algorithms: `core/src/edit/paint.ts`. `paintCells<B>(blocks, gw, gh, targets, stamp, originX, originY, keys?)` (`:76-106`) returns a fresh array, skips out-of-bounds targets and never mutates. A stamp cell is `{metatileId?, collision?, elevation?}` (`:1-8`). The GBC wrapper `core/src/gbc/edit/paint.ts:19` passes `KEYS = ["metatileId"]`. A GBA block is `{metatileId, collision, elevation}` (`core/src/model/types.ts:45`); a GBC block is `{metatileId}` only (`core/src/gbc/model/types.ts:10`).
- GBA apply: `POST /api/edit/:name/paint/begin|apply` (`server/src/gbaEditRoutes.ts:81-152`). Apply takes `tool` = pencil, rect, bucket or shift; `guardIds` refuses unsaved metatile references (about `:116`); `begin` snapshots `strokeStartBlocks` once. GBC: `paintApply(name, body)` (`server/src/gbcEditRoutes.ts:175`), `paint/end` pushes the single undo command (`:390`). Undo is the snapshot-diff command `snapshotCommand(label, prev, next)` (`server/src/editSessions.ts:111`) over `EditCommandStack` (`core/src/edit/commands.ts:30`).
- UI: a stroke is `beginStroke`, queued `applyPaint` bodies and `endStroke` (`ui/src/shared/useStrokeChain.ts:3-19`, `:52`). Body types `PaintApplyBody` (`ui/src/hooks/useEditSession.ts:11`) and `GbcPaintBody` (`ui/src/gbc/hooks/useGbcEditSession.ts:13`).
- Paint does not touch events: `paintCells` rewrites `blocks` only; events move through `core/src/edit/events.ts`.
- Pattern library (14A): `pokemap/patterns.json` (`core/src/config/paths.ts:4`), shape guard and `isPatternCompatible(pattern, openTilesetFiles, openSplit)` (`core/src/world/patterns.ts:114,155`, browser-safe, imports only `blockEdit/canonicalTilesetPath`), routes `server/src/patternRoutes.ts` (reads the file on every request, atomic write, invalid file left untouched and refused), UI `ui/src/shared/patternApi.ts` and `PatternPanel.tsx` (mounted in `components/MapEditingWorkspace.tsx:269`).
- Canvas: `ui/src/canvas/MapSurface.tsx` is generic over tool, body, event, stamp and hover (`:51-54`); footprint ghost via `canvas/cells.ts` `footprintTargets`/`clipFootprint`. Tools: `ToolKind` in `components/Toolbar.tsx:6`; capability gating `shell/adapter.ts:33,36`; GBC `GbcActiveTool` `gbc/GbcMapCanvas.tsx:22`.
- UI imports core by deep path (`@pokemap/core/<module>`, `"./*": "./src/*.ts"`). About 40 core modules import `node:fs`; the terrain module must import none (T13).

### What a tileset gives a brush

- **GBC (PerfPlus `johto`).** A block is 4x4 tiles; its collision is four `tilecoll` entries in `data/tilesets/johto_collision.asm`, shared by every map. The water family occupies blocks `$30-$3a`: `$35` is `WATER x4` (the centre), `$34` and `$36` are the west and east shores (`BUOY, WATER, BUOY, WATER` and `WATER, BUOY, WATER, BUOY`), `$31` and `$39` the north and south shores, `$30 $32 $38 $3a` the four single-quadrant corners. The same file has 18 water-bearing blocks of 128; `$33`, `$37`, `$3b` in that run are `WALL`/`FLOOR`, not water, so **no inner-corner blocks exist in that run**: the missing-role trap (plan trap 3) is real on the stock tileset, not hypothetical. Collision comes with the block, so a GBC role cannot choose it (plan trap 1).
- **GBA subject (`gTileset_General`, `src/data/tilesets/headers.h:16`).** `data/tilesets/primary/general/metatile_attributes.bin` holds 512 attribute words; the low byte (behaviour) counts include `MB_OCEAN_WATER` 0x15 x43, `MB_POND_WATER` 0x10 x23, `MB_PUDDLE` 0x16 x9, `MB_SAND` 0x21 x13. The map cell, not the tileset, carries collision (0-3) and elevation (0-15), so a GBA role writes both (T6).

### Shape arithmetic (computed, then re-derived by hand in the Verification oracle)

Bits: N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128; a bit is set when that neighbour is **terrain**. A diagonal bit matters only when both adjacent orthogonal bits are set (a diagonal next to a missing side is already "edge"). Clearing the irrelevant diagonals maps the 256 raw masks onto **47 canonical masks**: 16 (all four sides) + 16 (three sides, two relevant diagonals, x4) + 8 (two adjacent sides, one diagonal, x4) + 2 (two opposite sides) + 4 (one side) + 1 (none) = 47. Canonical list: 0 1 4 5 7 16 17 20 21 23 28 29 31 64 65 68 69 71 80 81 84 85 87 92 93 95 112 113 116 117 119 124 125 127 193 197 199 209 213 215 221 223 241 245 247 253 255.

## Rulings

Settled by the plan or decisions: D17 (both families, shared canvas and adapter), D23 (route module once, guarded decoding, `writeFilesAtomically`, files named), D25 (a broken brush blocks that brush only), D29 (build check), D33 (no git); plan traps 1-7.

Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

- **T1. Shape model.** One scheme for every terrain: a cell's role is its canonical 8-neighbour mask over "is terrain". Areas (water) and lines (paths) both live in the 47. Narrow sections are masks 17 and 68 (straight through), 1 4 16 64 (end caps), 0 (isolated); junctions are the three-side and four-side masks (21 81 69 84 and the diagonal variants).
- **T2. Membership.** A cell is terrain for brush B iff its `metatileId` is a block B maps to a role or is in B's `extraMembers`. B's erase block is never a member (T4). Collision and elevation never decide membership. Blocks of other brushes are not terrain.
- **T3. Fallback.** The table need not be complete; only `255` (centre) is required. For a canonical mask with no mapped role, use the mapped role with the least distance, where distance = 4 per differing orthogonal bit + 1 per differing diagonal bit, ties to the lowest canonical mask. The result is a pure function of (mask, mapped set), never a hole, and `255` always exists. The editor shows "N of 47 shapes mapped" and which shapes fall back.
- **T4. Erase.** Each brush has an `erase` cell (a block, plus collision and elevation on GBA). Erase turns **only cells that are currently terrain** into the erase cell, then repairs the neighbours. The erase block must not be a member (refused at save: it would never erase).
- **T5. Repair.** After paint or erase over a target set P, the affected set is P plus every cell within one step (8-neighbourhood) of P. Every affected cell that is terrain after the change is rewritten to the role of its canonical mask. A cell that is not terrain is never rewritten, except a target in paint (written to its role) and in erase (written to the erase cell). Cells beyond one step are never touched, so a hand-drawn inconsistent map is not "fixed" outside the stroke.
- **T6. GBA permissions.** A role stores `{metatileId, collision, elevation}` and writes all three. The author edits collision and elevation per role; a new role defaults to the values of the last edited role of the same brush (UI-only default), or of the dropped map cell when assigned by capture.
- **T7. GBC permissions.** A role stores `{metatileId}` only. Collision belongs to the block (`*_collision.asm`), shared by every map, so painting cannot set it (plan trap 1). The editor shows each role block's collision quadrants read-only, so an author sees `WATER` and `BUOY` before painting. Changing a block's collision is Plan 14.2's block editor.
- **T8. Out-of-map neighbours count as terrain** (Q6). A pond drawn against the map edge ends in centre blocks, because the map continues, by connection or border, into the same terrain.
- **T9. Events (Q4, user, 2026-12-08).** Terrain paint overwrites cells under events and never moves or edits an event. When the stroke ends (mouse release, or the keyboard commit), if any cell the stroke wrote holds an event, the surface shows one non-blocking notice: "Terrain painted over N event(s): <names>" with an Undo button. The stroke is already applied and is one undo step, so Undo removes the terrain and the notice. The check runs in the UI over the stroke's `changed` cells and the map's event lists (`canvas/events.ts`); the hubs and the file formats are unchanged. No notice when no event is covered; the preview ghost marks cells that hold events with an outline.
- **T10. Tileset tie and identity (14A S9 reused).** A brush is tied to canonical resolved tileset file paths, not symbols; on GBA also to the layout split. Compatibility uses the 14A rule verbatim (the builder may extract it from `isPatternCompatible`; patterns keep their behaviour). Brush identity is `id`; names are unique per project (trimmed, 1 to 64 characters, 14A B7). A brush stores block ids only and tracks no block edits (14A S7).
- **T11. Storage.** `pokemap/terrain-brushes.json` at the project root, both families, version 1, native JSON, hand-written shape guard, atomic write, read on every request, an invalid file left untouched and refused, as for patterns (14A S6). The path constant joins `config/paths.ts`.
- **T12. Server shape.** One route module `terrainRoutes.ts` mounted by both handlers for the library (list, create, replace, rename, delete; D23a, D23b). Painting adds `tool: "terrain"` to each hub's apply body (T15) and loads the brush by id through the same module's loader, validated against the open map's tilesets, so the file stays the single source. Unsaved-block guards (`guardIds`, `refuseUnsavedBlockRefs`) run over **every cell the repair writes**, not only the targets.
- **T13. Browser safety.** `core/src/terrain/` imports nothing from `node:*`. A test like `world/patternsBrowserSafe.test.ts` pins it. The UI calls the same `applyTerrain` for the hover preview.
- **T14. Format room for phase two.** `{ version: 1, brushes: [...] }`; phase two (forests, cliffs) adds fields or a version, with its own spec. Nothing in phase one reads or writes elevation rules.
- **T15. Apply body.** `{ tool: "terrain", brushId, mode: "paint" | "erase", targets: [{x, y}] }`, targets from the same drag interpolation the Pencil uses (GBC in block units). Applying a stroke in any chunking yields the same final grid (the result depends only on final membership in the touched region; asserted by a property test).
- **T16. Tool entry.** One "Terrain" tool button (icon plus label, D5), enabled in both families, no new single-letter shortcut (14A shortcut budget). Choosing a brush in the rail activates the tool; a Paint / Erase toggle in the rail panel switches mode. `Enter` at the keyboard cursor applies the tool, as for the Pencil (14A S8); Escape cancels as usual.
- **T17. Capture helper.** The editor can fill nine roles from the active 3x3 stamp (a drawn pond captured by the 14A Dropper): the four sides, four outer corners and the centre, with collision and elevation from the captured cells on GBA. Inner corners and the rest are assigned one by one by clicking a role then a palette block. This is the only "authoring shortcut" in phase one.
- **T18. Brush validity (D25).** A brush that fails validation (no centre, an erase block that is a member, a block id beyond the tileset's saved count, an unknown role key, tileset mismatch) is listed, disabled, with the reason; the rest of the library and the project work.

## Design

### Core: `packages/core/src/terrain/` (new, pure, no node imports)

- `mask.ts`: bit constants, `canonicalMask(raw)`, `CANONICAL_MASKS` (the 47), `roleLabel(mask)` for the 13 core shapes (centre 255; edge-N 124, edge-E 241, edge-S 199, edge-W 31, where "edge-N" is "the north neighbour is not terrain"; outer-NE 112, outer-SE 193, outer-SW 7, outer-NW 28, where the two named sides are not terrain; inner-NE 253, inner-SE 247, inner-SW 223, inner-NW 127, where only that diagonal is not terrain), and the other shapes labelled by the missing sides.
- `model.ts`: `TerrainBrush`, `RoleCell` (GBA `{metatileId, collision, elevation}`, GBC `{metatileId}`), `TerrainLibraryFile`, `isTerrainLibraryFile` (ranges validated: collision 0-3, elevation 0-15, role keys canonical), `validateBrush(brush, ctx)` (T18), `isBrushCompatible(brush, openTilesetFiles, openSplit)` (T10).
- `resolve.ts`: `resolveRole(mask, mapped)` implementing T3.
- `apply.ts`: `applyTerrain<B>(blocks, gw, gh, brush, mode, targets)` returning `{ blocks, changed }` (a fresh array, never mutating, `changed` listing `{x, y}` of every cell whose value differs). Generic over the GBA and GBC block shapes the way `paintCells` is (T5, T8).

```ts
interface TerrainBrush {
  id: string; name: string;
  family: "gba" | "gbc";
  tilesetFiles: string[];          // canonical relative paths
  split?: unknown;                 // GBA only: whatever project.splitFor yields
  roles: Record<string, RoleCell>; // key = canonical mask as decimal text; "255" required
  extraMembers: number[];          // blocks that count as terrain but are never written
  erase: RoleCell;
  createdAt: number;
}
```

### Server

- `server/src/terrainRoutes.ts`: library routes (T12) and `loadBrushForMap(root, id, openTilesetFiles, split)`, the one loader both apply routes call. GBA and GBC apply (`gbaEditRoutes.ts`, `gbcEditRoutes.ts`) gain a `terrain` branch that calls `applyTerrain`, runs the unsaved-ref guard over the result, writes `session.blocks`, and leaves begin / end and the undo command unchanged.
- No new write path outside `writeFilesAtomically` (D23c). No git (D33).

### UI

- `ui/src/shared/terrainApi.ts` (client, like `patternApi.ts`), `ui/src/shared/TerrainPanel.tsx` (brush list with thumbnails of the centre block, Paint / Erase toggle, New brush, Delete with confirmation as 14A S18, disabled brushes with their reason) and `TerrainBrushEditor.tsx` (the role table: a grid of the 47 shapes drawn as 3x3 glyphs, the 13 core shapes first, a block picker driven by the palette selection, GBA collision and elevation fields, GBC read-only collision badges, "also counts as terrain" blocks, the erase cell, mapped count and fallback list, T17 capture fill, Save).
- Tool and preview: a terrain variant in `ToolKind` and `GbcActiveTool`, family data through the adapter (`shell/adapter.ts`, `gba/adapter.tsx`, `gbc/adapter.tsx`). The hover and drag preview run `applyTerrain` on the staged grid and draw the `changed` cells as a ghost through a sparse-cell ghost path added to `MapSurface` and its adapter (today the ghost is a rectangular footprint). Selection and ghost state stay in the surface (14A S13).

## Risk tier and process

**High** overall (CLAUDE.md triggers: the neighbour-mask table is a hand-derived oracle; shared canvas-core behaviour; the repair runs inside the hubs' paint apply, undo and save paths). Tasks 14B-1, 14B-2, 14B-4 and 14B-6 are High: full Superpowers workflow, separate spec and quality reviews, Opus-tier (GPT Astra first, Claude Opus fallback per `delegate`), mutation checks. 14B-3 and 14B-5a/5b are Medium. The two-derivation rule for the oracle is in Verification 1.

## Verification

1. **Mask oracle, derived twice, independently.** Derivation A: the 47-element canonical list above plus the 13 core masks, written into the test as literals from the arithmetic in "Shape arithmetic". Derivation B: a separate ASCII-picture fixture (each shape as a 3x3 of `#` terrain and `.` not terrain, centre cell `#`), written by a second author **without reading A or the implementation**, parsed into masks by a fixture helper that shares no code with `mask.ts`. The test asserts A equals B and both equal `canonicalMask` over all 256 raw inputs. Count is exactly 47 distinct canonical values.
2. **Fallback oracle (T3).** Hand-written table, distances written out beside each expectation. With the 13 core roles mapped (255 124 241 199 31 112 193 7 28 253 247 223 127): shape 17 (straight north-south) resolves to 31 (distance 6; 241 ties at 6, the lower mask wins); 68 to 124 (6; ties with 199); 21 (three sides, no diagonals) to 31 (2); 5 (corner, no diagonal) to 7 (1); 69 to 199 (2); 85 to 127 (3; ties with 223 and 247); 0 (isolated) to 7 (9; every outer corner ties). With only `255` mapped every shape resolves to 255 (17 at distance 12, 0 at 20). The expected values were computed by hand from the weights in T3 and cross-checked by a throwaway script, not by the code under test.
3. **`applyTerrain` oracle.** Hand-drawn before / after grids per family: the first stroke cell (becomes isolated or centre by fallback); a 3x3 pond (four outer corners, four edges, centre); an inner corner from an L shape; erase from the middle of a 5x5 pond repairing eight neighbours into edges and inner corners; a one-wide path with ends, a corner and a T; a stroke at the map edge (T8); a target outside the grid skipped; a block of another brush untouched; cells two steps away untouched; GBA `collision` and `elevation` written per role; GBC writes `metatileId` only.
4. **Properties.** Any chunking of a stroke gives the same grid (T15); applying the same stroke twice changes nothing the second time; the input array is never mutated; `changed` equals the cells that differ.
5. **Browser safety.** `core/src/terrain` has no `node:` import (a test reads the module graph, like `patternsBrowserSafe`).
6. **Storage and routes.** Shape guard rejects bad ranges, non-canonical keys, duplicate ids; a corrupt file is left untouched and refused; duplicate names refused; incompatible brush listed disabled; read on every request so a brush edited between two strokes is used by the second; atomic write of the library.
7. **Hub integration.** For both hubs: one terrain stroke (begin, several applies, end) is one undo step and one redo step; undo restores bytes exactly; a brush referencing an unsaved block is refused with the guard error and writes nothing; an erase that repairs a neighbour is in the same undo step; events are byte-identical before and after.
8. **Mutation checks (High; recorded in the ledger).** Repair only the targets and not their neighbours (pond-edge oracle fails); treat out-of-map as non-terrain (edge test fails); make erase paint over non-terrain cells (erase test fails); drop the diagonal-canonicalisation (inner-corner and count tests fail); swap two orthogonal weights in the fallback distance (fallback oracle fails); skip the guard over repaired cells (hub test fails); write the repair before `begin` snapshots (undo test fails); write collision on GBC (GBC test fails).
9. **Live acceptance (14B-7).** Scratch clones of both subjects (never the subjects). GBC: a water brush from the `johto` water run with `255 = $35`, the four shores and four corners; a pond, an erase in its middle, an undo, a redo; inner corners fall back (the `$30-$3a` run has no inner-corner blocks, T3) and the report says so. GBA: a water brush on `gTileset_General` ocean blocks with collision and elevation set per role, plus a path brush on a tileset that has path-like narrow blocks. Check by screenshot and by the on-disk byte diff (`cmp -l`, LESSONS), then the `build-check` skill on each clone (D29): `make modern` for GBA, `make` for GBC. A build that already fails on the clean baseline is recorded as pre-existing.
10. **Gate.** The full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim; a live check of the new UI in the real app (headless Playwright).

## Task breakdown

Tasks 14B-1 to 14B-8; tiers, files, steps and mutation checks are in the plan file. Order: 14B-1, 14B-2; 14B-3 beside 14B-2; 14B-4 after 14B-2 and 14B-3; 14B-5a after 14B-3; 14B-5b after 14B-5a; 14B-6 after 14B-4 and 14B-5b; 14B-7; 14B-8. The plan has eight tasks, so the session hands off at the 14B-4 / 14B-5a boundary.

## Acceptance

- In both families a user creates a water brush and a path brush from the table editor, paints, erases and undoes; the edges, corners, narrow sections and junctions it has roles for come out right, and shapes without a role use the nearest mapped role, never a hole.
- A stroke and the repairs it causes are one undo step. A previewed stroke shows the cells that will change, repairs included, before the click.
- GBA roles write collision and elevation; GBC strokes write block ids only and the editor shows the block's collision read-only.
- A brush for another tileset is listed disabled with the reason; a broken brush blocks only itself (D25).
- The scratch clones still build (D29). No event is edited by terrain paint, and a stroke over events shows the release-time notice with Undo. No code uses git (D33).

## Questions for the user

None blocks starting. Q1-Q3, Q5 and Q6 were decided by recommendation and are **awaiting user confirmation**; Q4 is answered. Reversing one changes only the task it names.

1. **Q1 (plan question 1): who authors the role table.** (a) **The user, in the table editor, plus the 3x3 capture helper (recommended; T17).** (b) Shipped default brushes for the stock tilesets as well: faster first use, but two subjects, two tilesets and a maintenance burden for every tileset edit. (c) Auto-detect roles from block collision/behaviour: unreliable (GBC `johto` shores are `BUOY`/`WATER` mixes; GBA edges share behaviours). Affects 14B-5b only.
2. **Q2 (plan question 2): role set.** (a) **All 47 canonical shapes available, only the centre required, the 13 core shapes listed first, nearest-role fallback (recommended; T1, T3).** Narrow sections and junctions are just more of the 47. (b) Strictly the 13 core roles plus a hand-picked few for paths: smaller table, but a path of width one has no honest roles. (c) Require all 47: tilesets such as `johto` have no inner corners, so such a brush could never be saved. Affects 14B-1 and 14B-5b.
3. **Q3 (plan question 3): what erase paints.** (a) **A per-brush erase cell, required before Erase is enabled; erase only converts cells that are terrain (recommended; T4).** (b) Erase paints whatever block is selected in the palette: flexible, but a user can erase water into more water. (c) Erase paints the brush's own outermost-neighbour block: needs a rule that fails for ponds beside different land types. Affects 14B-2.
4. **Q4 (plan question 4): cells under events. Answered by the user, 2026-12-08:** overwrite, with a warning when the mouse is released (T9). Alternatives not taken: overwrite silently; skip cells that hold an event.
5. **Q5 (plan question 5): GBA collision and elevation.** (a) **Every role stores collision and elevation, edited per role, defaulting to the last edited role or the captured cell (recommended; T6).** (b) One collision and one elevation per brush: simpler, but a shore often differs from open water. (c) Never written: the cell keeps whatever collision it had, which retains the very mistake the plan says not to keep (plan: "define movement permissions per engine"). Affects 14B-1, 14B-2 and 14B-5b.
6. **Q6 (plan question 6) and map edge.** Acceptance fixtures: **GBC `johto` water on PerfPlus and GBA `gTileset_General` ocean water on the subject, with a path brush on whichever tileset in each subject has path-like narrow blocks (picked in 14B-7 by measurement; recommended).** Out-of-map neighbours count as terrain (T8); the alternative is "not terrain", which puts a shore on every map edge. One answer covers both.
