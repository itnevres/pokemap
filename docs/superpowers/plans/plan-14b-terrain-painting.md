# Plan 14B: Terrain painting

Tileset-specific named brushes with thumbnails and editable tile assignments. Phase one: water and path brushes with centres, inner and outer corners, narrow sections and junctions; painting and erasing repair neighbouring edges, show a preview and form one undoable stroke. GBA roles set collision and elevation; GBC roles choose a block only. Forests and cliffs are a later phase, specced and verified separately.

## Status

In progress. Left: 14B-6 to 14B-8. Finished task text: [archive/plan-14b-tasks-1-to-5b.md](archive/plan-14b-tasks-1-to-5b.md). Spec: [2026-12-08-pokemap-plan-14b-terrain-painting-design.md](../specs/2026-12-08-pokemap-plan-14b-terrain-painting-design.md) (measurements, rulings T1-T18, verification).

## Depends on

- Nothing unbuilt. Risk: high (shared canvas).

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

## Rulings

Settled: 4 by the user on 2026-12-08, the rest confirmed by the user on 2026-12-22.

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
- Tests write only to temp project roots, never a subject repo (D29).
- **Verify with the `gate` skill.** It holds the test flags, the machine-wide test lock and what CI covers. Only one test run may use that lock at a time, so implementer briefs say "Do not run vitest, npm test, typecheck or builds; the orchestrator verifies."
- **Implementers and reviewers are routed by the `delegate` skill.** High tasks get the full Superpowers workflow with separate spec and quality reviews; Medium tasks get short acceptance criteria and one combined review.
- **Every build task runs in this order:** write the listed tests and see them fail for the right reason; implement; see them pass; run the listed mutations, each of which must fail a named test, and record them in the ledger; run `gate`; commit.

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-14b/`). Order: 14B-6, 14B-7, 14B-8.

| Task | What | Tier |
|---|---|---|
| 14B-6 | Terrain tool, sparse ghost preview on the map surface | High (canvas core) |
| 14B-7 | Live acceptance and build check, both families | - |
| 14B-8 | Final review | - |

### Task 14B-6: Terrain tool and ghost preview

**Files:**
- Modify: `packages/ui/src/canvas/MapSurface.tsx`, `packages/ui/src/canvas/mapSurfaceAdapter.ts`, `packages/ui/src/gba/mapSurface.tsx`, `packages/ui/src/gbc/mapSurface.tsx`, `packages/ui/src/canvas/cells.ts` (sparse-cell helpers), `packages/ui/src/hooks/useMapEditing.ts`, `packages/ui/src/gbc/GbcMapCanvas.tsx`, `packages/ui/src/gbc/GbcMapEditing.tsx`
- Create: `packages/ui/test/canvas/terrainTool.test.tsx`, `packages/ui/test/canvas/sparseGhost.test.ts`

**Interfaces:**
- Consumes: `applyTerrain` from core by deep path (`packages/core/src/terrain/apply.ts`), the brush selection and mode the rail's `TerrainPanel` already holds (`terrainSel` in `GbcMapEditing.tsx` and its GBA counterpart; the canvas tool is still `null` for `"terrain"`), the stroke chain (`useStrokeChain.ts`), the 14A keyboard model (`canvas/mapKeyboard.ts`: Enter applies at the cursor, Escape cancels).
- Produces: a terrain tool variant in `ToolKind` and `GbcActiveTool`; at stroke end a notice "Terrain painted over N event(s)" with Undo when any changed cell holds an event (T9; events from `canvas/events.ts`, no hub change); the ghost outlines cells that hold events; on hover and drag the surface runs `applyTerrain` on the staged grid and draws the `changed` cells as a ghost through a sparse-cell path in the adapter; mouse and keyboard produce the same apply bodies as T15; ghost and drag state stay in the surface (14A S13).

**Tests** (`packages/ui/test/canvas`):
- Hover draws the ghost of exactly the changed cells, repairs included; erase mode previews only terrain cells; the ghost clips at the map edge.
- A drag queues `terrain` bodies through the stroke chain and ends one stroke; keyboard Enter applies at the cursor; Escape clears.
- The notice appears once at stroke end only when a changed cell holds an event, names them, and Undo reverts the stroke and dismisses it; no notice otherwise.

**Mutations:** show the notice on every stroke; leave repaired cells out of the event check; draw the ghost from the targets only; run the preview on the pre-hover grid after a staged apply; apply on mouse-up only; skip clipping.

**Live check** in the real app, both families, headless Playwright: paint a pond, erase its middle, undo, redo; screenshot and record the result.

### Task 14B-7: Live acceptance and build check

**Files:**
- Create: `docs/superpowers/task-reports/pokemap-plan-14b/live-acceptance.md`

- [ ] Use scratch clones of the GBA subject and PerfPlus, never the subjects. Pick the path-brush tilesets by measurement and record them.
- [ ] GBC: build a water brush from `johto` blocks `$30-$3a`; paint a pond, erase its middle, undo, redo; check the shapes with no role fall back and the report says which. GBA: build a water brush on `gTileset_General` ocean blocks with per-role collision and elevation; paint, erase, undo, redo. A path brush in each family: ends, corner, T, straight.
- [ ] Confirm by the on-disk byte diff (`cmp -l`, octal) that only map cells and `pokemap/terrain-brushes.json` changed, and that events are byte-identical.
- [ ] Run the `build-check` skill on each clone. A build that already fails on the clean baseline is recorded as pre-existing.
- [ ] Record the report and any defect as a follow-up.

### Task 14B-8: Final review

- [ ] Final review of the whole plan, reviewer chosen as the `delegate` skill says. Fix the findings, rerun `gate`, close the ledger.

## Acceptance

- The phase-one shapes (centres, inner and outer corners, narrow sections, junctions) and erase repairs work in both families, by brushes the user builds in the table editor; shapes without a role use the nearest mapped role.
- A stroke and its repairs are one undo step (a notice on release when it covered events); the preview shows the changed cells before the click.
- GBA writes collision and elevation per role; GBC writes block ids only and shows collision read-only.
- The scratch clones still build (D29). No event is edited by terrain paint; a stroke over events shows the release-time notice with Undo.
- Live acceptance (14B-7).
