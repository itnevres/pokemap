# Plan 3: Data editors

Tileset-pixel, palette and layout editors in both families, through the save funnel: Task 6 (the indexed PNG and `.pal` writers, merged), Task 7 (pixel and palette editing, FireRed fields) and Task 8 (the layout editor: a map's layout, size, border and tilesets, and deleting a layout). Every editor sits behind the engine adapter and works in both families (README, goal). Every editor is a UI over the save funnel (`core/src/write/save.ts`); no editor writes directly. New guards are added to `write/guards.ts`, never bypassed.

## Status

In progress. Tasks 2 and 3 (map header and wild encounters, rows 2a-3i) are merged: [archive/plan-03-tasks-2-and-3.md](archive/plan-03-tasks-2-and-3.md). Row 6a (the indexed PNG and `.pal` writers) is merged (#173). Rows 7c and 8a-8h have a spec, [2026-12-23-pokemap-plan-3-layout-editor-design.md](../specs/2026-12-23-pokemap-plan-3-layout-editor-design.md), and are ready to be cut into cards. Rows 7a and 7b are split into 7a-1 to 7a-5 and 7b-1 to 7b-4 by their own spec, [2026-12-24-pokemap-plan-3-pixel-palette-editor-design.md](../specs/2026-12-24-pokemap-plan-3-pixel-palette-editor-design.md), and are ready to be cut into cards. The Task requirements below hold the detail; where the spec, a trap or a ruling disagrees with them, the spec, trap or ruling wins.

## Depends on

- Nothing unbuilt. After a change to a file read at open, use the hub's `reload()` hook (`server/src/hub.ts`) or an in-place refresh such as `refreshHeaders` (`core/src/gbc/project.ts`).
- Invariants I1-I8 ([Plan 0](archive/plan-00-gba-roadmap.md)) bind every task.

## Binding decisions

- D22, D23, D26, D27, D29 (text in [decisions.md](decisions.md)).

## Traps and pitfalls

The trap numbers are fixed names; the ones missing here belong to the archived tasks.

- **Trap 1. Editors are one shared component with family data through the adapter.** Models: `ui/src/shared/AddEventDialog.tsx` with `gba/addEventFields.ts` and `gbc/addEventFields.ts`; `ui/src/shared/BlockEditorDialog.tsx`. Every row in the Subtasks table names both families.
- **Trap 3. Task 2, `layout` is not a scalar edit.** The session holds the old layout's `layout`, `blocks` and `border` (`core/src/write/save.ts:76-82`), so changing it with painted cells pending has no defined meaning. It is its own subtask (row 8g), and it never goes through a session: a layout change is refused while any map has unsaved changes (Questions).
- **Trap 16. A layout is shared, so a layout change reaches every map on it.** Size, border and tilesets belong to the layout, not the map (GBA `layouts.json`), and several maps can use one layout; `gbaMapsByLayout` (`core/src/blockEdit/usage.ts`) lists them (`gbaConsumingLayouts` lists the layouts on a tileset). The warning names those maps. Under new tilesets the metatile ids stay and their graphics change, so the warning says that too. GBC keeps the tileset on the map's `maps.asm` line (trap 4), so there it changes one map; a GBC resize still reaches every map on the same `.blk`.
- **Trap 4. GBC: a map's tileset sits on its header line in a file shared by every map.** `map NewBarkTown, TILESET_JOHTO, TOWN, LANDMARK_NEW_BARK_TOWN, MUSIC_NEW_BARK_TOWN, FALSE, PALETTE_AUTO, FISHGROUP_OCEAN` in `data/maps/maps.asm`. `patchMapHeader` (`core/src/gbc/write/mapsPatch.ts`) edits the other header values and not the tileset argument. Header edits follow the shared-file owner rule (`server/src/sharedFileOwnership.ts`); a tileset change is written on confirm instead (row 8f).
- **Trap 11. Task 6: "zero bytes changed" cannot hold for a PNG.** A re-encoded PNG differs from the original in its compressed stream even when every pixel is equal. The rule: a sheet whose pixels and palette did not change is not written, and a written one decodes to exactly the intended pixels and palette at the source depth. The indexed encoder is `encodeIndexedPng` (`core/src/write/indexedPng.ts`, row 6a), which returns the source itself when nothing changed; the 2-bit grey one is `encodeGrayPng` (`core/src/blockEdit/gbcSheet.ts`).
- **Trap 12. Task 7's FireRed fields have no subject.** Attributes are patched through masks (`core/src/blockEdit/gbaPatch.ts:89`); terrain and encounter type are two more fields in its field spec. Neither subject is FireRed, so only the reference corpus exercises them and no live check is possible.
- **Trap 13. Task 8: a half-done resize still loads.** A size mismatch is never read-only, so the loader accepts a `map.bin` that disagrees with `layouts.json`. Resize tests assert exact sizes in every file and on a reload. Resize also strands events outside the new bounds and shifts connection offsets.
- **Trap 14. Task 8, GBC: the size lives in a constants file.** `map_const` dimensions in `constants/map_constants.asm`, read once at open (`core/src/gbc/load/map.ts:254`), plus the `.blk` length. Every map on the `.blk` has its own `map_const` line, and all of them change. The project must be reloaded after the write (the hub's `reload()` hook).
- **Trap 15. The build checks run in WSL** (D29; RESUME, Environments): GBC builds with `make`, the GBA subject with `make modern`, on a scratch copy.

## Questions

**Rulings (D27):**
- PokeMap edits tile pixels and palette colours itself (rows 6a, 7a, 7b). The pixel editor and the two writers are shared with Plan 15b's town-map art (D26); whichever of the two plans starts first builds them. The two writers are built (row 6a, #173).
- The FireRed fields are built (row 7c). Their acceptance runs on a scratch copy of the pokefirered reference engine.
- Deleting a layout is in scope while maps cannot be deleted (row 8e).
- The user said (2026-11-21): "I want to be able to edit the town map and how the different maps link together". The town map is Plans 15a and 15b; how maps link together is Plan 14C.
- **The layout editor stays in scope (user, 2026-11-21):** "changing size, border, and tilesets of a map is a huge part of this tool and must be kept. Add a warning outlining what changing it will change/lose of something will be lost when launching the layout editor". Changing a map's `layout`, its size, its border and its tilesets are rows 8a-8d, 8f and 8g; the warning is row 8h (traps 3, 16).

**Resize and layout decisions (user, interview of 2026-12-23):**
- A resize picks one of 9 anchors in a 3x3 grid. Events and connection offsets move with the content.
- A shrink that would leave events outside the map is refused and lists them.
- New cells are filled from the map's border block.
- A layout change is written on confirm, after the warning, and is refused while any map has unsaved changes.
- Approved proposals: delete layout and switch layout are GBA only; rows 6a and 7c follow the D27 rulings above.

How a border pattern is tiled and where an odd size change puts the old content are the spec writer's calls, marked as such in the [spec](../specs/2026-12-23-pokemap-plan-3-layout-editor-design.md).

**Pixel and palette decisions (user, interview of 2026-12-24):**
- The pixel editor opens from the block editor: pick a tile, then "Edit pixels".
- Tile and palette edits have their own save dialog, which lists every map that uses the tileset. They are separate from the edits of a map.
- The GBC palette editor edits the colours in the `.pal` files and each tile's palette-map choice, and warns which maps share them.
- Tileset sheets keep their size. No new tiles.
- Tools and undo are those of Plan 15b's ruling W16. Its "no palette editor" for GBC sheets does not apply to tilesets.

**Pixel and palette decisions (user, in review of the [spec](../specs/2026-12-24-pokemap-plan-3-pixel-palette-editor-design.md), 2026-12-24):**
- `port.png` (PerfPlus), the one RGBA sheet, is converted to 2-bit grey by its first saved pixel edit, with a warning in the save dialog and a build check (row 7a-3).
- The block editor keeps its "All" palette choice beside the new palette editor.
- Animation frames and GBC roof images: the window only warns. Opening those files is left to issue #54.
- Plan 15b's W12e (rewriting a PNG's `PLTE`) stays for town-map art only. A tileset's `PLTE` is never changed.
- Row 6a's `encodeIndexedPng` covers depth 4 and 8 only. Plan 15b's row 15-5a extends it to 2-bit indexed PNGs; no row here needs that.

**Open:** nothing for rows 7a and 7b.

## Subtasks

Rows 6a, 7c and 8a-8h are specified in the [layout editor spec](../specs/2026-12-23-pokemap-plan-3-layout-editor-design.md); rows 7a-1 to 7b-4 in the [pixel and palette editor spec](../specs/2026-12-24-pokemap-plan-3-pixel-palette-editor-design.md), which also holds what each row's tests must show. Both families are named in every row. The Verify column lists the test paths the row must pass; run them, and everything else, through the `gate` skill.

| Id | What | Files | Tier | Verify (test paths) | After |
|---|---|---|---|---|---|
| 6a | **Merged (#173).** Indexed PNG writer at the source depth (tile sheets are 4-bit or 8-bit; also the 8-bit town-map art for Plan 15b) and JASC `.pal` writer; rule per trap 11. GBA formats only: GBC sheets have a writer (`encodeGrayPng`) and GBC palettes are assembly text (rows 7a, 7b) | `packages/core/src/write/{indexedPng,pal}.ts` and tests; `packages/core/src/blockEdit/gbcSheet.ts` (shares its PNG chunk code) | High (subject writes) | `packages/core/test/write packages/core/test/blockEdit` | - |
| 7a-1 | Pixel editor and its tools, generic, shared with Plan 15b's row 15-7a | new `packages/ui/src/shared/{pixelTools.ts,PixelEditor.tsx}`; `packages/ui/src/styles/editors.css` | Medium | `packages/ui/test/shared/{pixelTools.test.ts,PixelEditor.test.tsx}` | - |
| 7a-2 | Which maps, blocks and orientations use a sheet and a tile, both families | new `packages/core/src/blockEdit/artUsage.ts`; `packages/core/src/blockEdit/usage.ts` | High (a missing map would not fail a check) | `packages/core/test/blockEdit` | - |
| 7a-3 | Pixel planner, both families: GBA through row 6a's writer, GBC's 2-bit grey sheets through `gbcSheet.ts`, which also converts an RGBA sheet (`port.png`) to 2-bit grey on its first edit | new `packages/core/src/edit/tilesetArt.ts`, new `packages/core/src/gbc/edit/tilesetArt.ts`; `packages/core/src/blockEdit/gbcSheet.ts`, `packages/core/src/load/tilesets.ts` | High (subject writes) | `packages/core/test/edit packages/core/test/gbc/edit packages/core/test/blockEdit packages/core/test/load`; `build-check` on a scratch clone with `port.png` converted | 7a-2 |
| 7a-4 | Plan and commit routes, both families: owner check against staged block edits, cache refresh without a reload | new `packages/server/src/tilesetArtRoutes.ts`; `packages/server/src/{tilesetOverlay,index,gbcRoutes,gbcEditRoutes}.ts` | High (subject writes, save ownership) | `packages/server/test/tilesetArtRoutes.test.ts packages/server/test/tilesetOverlay.test.ts` | 7a-3 |
| 7a-5 | The window, its save dialog and "Edit pixels" in the block editor, both families | new `packages/ui/src/shared/{TilesetArtDialog.tsx,TilesetSaveDialog.tsx,useTilesetArt.ts}`; `packages/ui/src/shared/BlockEditorDialog.tsx`, `packages/ui/src/shared/blockEditor/useBlockEditor.ts` | High (save and discard) | `packages/ui/test/shared` | 7a-1, 7a-4 |
| 7b-1 | Palette editor with 5-bit quantising, generic, shared with Plan 15b's row 15-7a | new `packages/ui/src/shared/{rgb5.ts,PaletteEditor.tsx}`; `packages/ui/src/styles/editors.css` | Medium | `packages/ui/test/shared/{rgb5.test.ts,PaletteEditor.test.tsx}` | - |
| 7b-2 | GBC: the file and position each colour comes from, the maps that show it, and the `RGB` line writer. GBA reads its colours straight from the tileset's `.pal` files | new `packages/core/src/gbc/load/paletteSource.ts`, new `packages/core/src/gbc/write/palPatch.ts`; `packages/core/src/gbc/load/palette.ts` | High (parsing, subject writes) | `packages/core/test/gbc/load packages/core/test/gbc/write` | - |
| 7b-3 | Colours, and GBC palette-map choices, in the planners of row 7a-3 | `packages/core/src/edit/tilesetArt.ts`, `packages/core/src/gbc/edit/tilesetArt.ts`, `packages/core/src/blockEdit/artUsage.ts`, `packages/core/src/gbc/project.ts` | High (subject writes) | `packages/core/test/edit packages/core/test/gbc/edit packages/core/test/blockEdit packages/core/test/gbc/project.test.ts` | 7a-3, 7b-2 |
| 7b-4 | The palette tab, both families, through the routes and the save dialog | `packages/server/src/{tilesetArtRoutes,gbcRoutes}.ts`, `packages/ui/src/shared/{TilesetArtDialog.tsx,TilesetSaveDialog.tsx,useTilesetArt.ts}` | High (subject writes) | `packages/server/test/tilesetArtRoutes.test.ts packages/ui/test/shared` | 7a-5, 7b-1, 7b-3 |
| 7c | FireRed terrain and encounter-type fields in the block editor's field spec, from the profile masks. GBC has no such attribute | `packages/core/src/load/tilesetData.ts`, `packages/core/src/blockEdit/{gbaPatch,gbaOps}.ts`, `packages/server/src/blockEditRoutes.ts`, `packages/ui/src/gba/adapter.tsx`, `packages/ui/src/shell/adapter.ts`, `packages/ui/src/shared/BlockEditorDialog.tsx`; tests on a scratch copy of the pokefirered reference | High (subject writes) | `packages/core/test/blockEdit packages/server/test/blockEditRoutes.test.ts packages/ui/test/shared/BlockEditorDialog.test.tsx` | - |
| 8a | GBA resize: the shared change types, anchor and fill rules; `layouts.json`, `map.bin`, and the events and connection offsets of every map on the layout and its neighbours; the refusals | new `packages/core/src/edit/{layoutChange,resizeGrid,layouts}.ts`; tests | High (subject writes) | `packages/core/test/edit` | - |
| 8b | GBC resize: `.blk`, the `map_const` line of every map on it, events, and connection offsets in `attributes.asm` | new `packages/core/src/gbc/edit/layouts.ts`; `packages/core/src/gbc/write/{attributesPatch,mapListPatch}.ts`, `packages/core/src/gbc/edit/newMap.ts` (exports its size limit); tests | High (subject writes) | `packages/core/test/gbc/edit packages/core/test/gbc/write` | 8a |
| 8c | GBA border size, on layouts that carry the border keys. GBC: a border is one block and has no size | `packages/core/src/edit/layouts.ts`; tests | High (subject writes) | `packages/core/test/edit` | 8a |
| 8d | Layout editor, shared: one dialog for the map's layout, size, border size and tilesets, and for deleting an unused layout; it opens with row 8h's warning. One route module plans, and writes on confirm. May be cut in two: route (High), dialog (Medium) | new `packages/ui/src/shared/LayoutEditorDialog.tsx`, new `packages/server/src/layoutRoutes.ts` (mounted by both handlers); `packages/ui/src/shell/adapter.ts`, `packages/ui/src/{gba,gbc}/adapter.tsx` | High (subject writes) | `packages/ui/test/shared packages/server/test/layoutRoutes.test.ts` | 8a, 8b, 8c, 8e, 8f, 8g, 8h |
| 8e | GBA delete layout: refuse while any map uses it, naming the maps (`gbaMapsByLayout`, `packages/core/src/blockEdit/usage.ts`), or while game source names it; remove the `layouts.json` entry and its two `.bin` files in one atomic set. GBA only (approved): GBC has no separate layout entity | `packages/core/src/edit/layouts.ts`, `packages/core/src/write/atomic.ts` (file removal in the atomic set); tests | High (subject writes) | `packages/core/test/edit packages/core/test/write` | 8a |
| 8f | Change tilesets, refused when blocks or border would not exist under them: GBA `primary_tileset` and `secondary_tileset` spliced in `layouts.json`; GBC the tileset argument of the map's `maps.asm` line by extending `patchMapHeader` | `packages/core/src/edit/layouts.ts`, `packages/core/src/gbc/edit/layouts.ts`, `packages/core/src/gbc/write/mapsPatch.ts`, `packages/core/src/gbc/edit/newMap.ts` (exports its constant list); tests | High (subject writes) | `packages/core/test/edit packages/core/test/gbc/edit packages/core/test/gbc/write` | 8a, 8b |
| 8g | Switch a map to another layout (GBA `layout` in `map.json`), written on confirm like every layout change; the split re-resolves without a page reload; refused when events would fall outside. GBA only (approved): GBC has no layout field | `packages/core/src/edit/layouts.ts`; tests | High (subject writes) | `packages/core/test/edit` | 8a |
| 8h | The change report behind the warning, both families: the maps sharing the layout, the maps with unsaved changes, cells cut and added, events and connection offsets that move, script and spawn coordinates that do not, new world-view conflicts, and that metatile graphics change under new tilesets (traps 13, 16). Every kind of change has an item that is always present, so each written or removed file is explained | new `packages/core/src/edit/layoutImpact.ts`, reusing `gbaMapsByLayout`; tests | High (a missing item would not fail a check) | `packages/core/test/edit` | 8a, 8b, 8c, 8e, 8f, 8g |

Task 8 ends with a live check on scratch clones in both families and extends the corpus gates (`packages/core/test/write/corpus.test.ts`, `packages/core/test/gbc/write/writeGate.test.ts`) for the file kinds it writes.

### New files

New files only; the files each row modifies are in its row.

| File | Responsibility | Row |
|---|---|---|
| `packages/core/src/write/{indexedPng,pal}.ts` | Indexed `tiles.png` and JASC `.pal` writing. The `.bin` writers are `core/src/blockEdit/gbaPatch.ts` | 6a (merged) |
| `packages/ui/src/shared/{pixelTools.ts,PixelEditor.tsx}` | Pixel tools and editor, generic (shared with Plan 15b) | 7a-1 |
| `packages/ui/src/shared/{rgb5.ts,PaletteEditor.tsx}` | 5-bit colours and palette editor, generic (shared with Plan 15b) | 7b-1 |
| `packages/core/src/blockEdit/artUsage.ts` | Who uses a sheet, a tile, a palette file | 7a-2, 7b-3 |
| `packages/core/src/edit/tilesetArt.ts`, `packages/core/src/gbc/edit/tilesetArt.ts` | The change and plan types, and the pixel and palette planners. Metatile composition and attributes are in `core/src/blockEdit/` | 7a-3, 7b-3 |
| `packages/core/src/gbc/load/paletteSource.ts`, `packages/core/src/gbc/write/palPatch.ts` | Where a GBC colour comes from, and the `RGB` line writer | 7b-2 |
| `packages/server/src/tilesetArtRoutes.ts` | Read, plan and commit routes for tile and palette edits | 7a-4, 7b-4 |
| `packages/ui/src/shared/{TilesetArtDialog.tsx,TilesetSaveDialog.tsx,useTilesetArt.ts}` | The window, its undo stack and its save dialog | 7a-5, 7b-4 |
| `packages/core/src/edit/layoutChange.ts` | The change, plan and report types both families share | 8a |
| `packages/core/src/edit/resizeGrid.ts` | Anchor, fill and offset rules, both families | 8a |
| `packages/core/src/edit/layouts.ts` | GBA resize, border size, tilesets, layout switch and delete | 8a, 8c, 8e, 8f, 8g |
| `packages/core/src/gbc/edit/layouts.ts` | GBC resize and tileset change | 8b, 8f |
| `packages/ui/src/shared/LayoutEditorDialog.tsx` | Shared layout editor: layout, size, border size, tilesets, with the opening warning | 8d |
| `packages/server/src/layoutRoutes.ts` | Plan and commit routes for a layout change, both families | 8d |
| `packages/core/src/edit/layoutImpact.ts` | What a layout change alters and loses, both families | 8h |

### Task 6 requirements: tileset image and palette writing

Done in row 6a (#173): the indexed `tiles.png` writer and the `.pal` writer, built once and shared with Plan 15b. The `.bin` writers exist too (`core/src/blockEdit/gbaPatch.ts`). The requirements the row met:

- Write `tiles.png` as an **indexed** PNG at the source file's original bit depth and palette — re-encoding a depth-4 sheet as depth-8 would work but produces a gratuitous diff, and `gbagfx` cares about the format.
- Write `.pal` files as JASC-PAL with the same header and line endings as the original.
- **Never write `.4bpp`, `.gbapal` or `.lz`** — invariant **I3**. Those are build outputs; writing them creates files that `.gitignore` hides and that `make` will overwrite, which is exactly the kind of ghost that costs a day.
- Round-trip test, per trap 11: load and re-save every tileset in every reference engine. An unchanged `tiles.png` or `.pal` is not written; a written `tiles.png` decodes to exactly the intended pixels and palette at the source depth.

### Task 7 requirements: tileset editor

Tile pixel editing and palette editing (rows 7a and 7b, shared with Plan 15b) and the FireRed attribute fields (row 7c). Metatile composition, behaviour, layer type, the usage warning and cache invalidation are in the block editor (`ui/src/shared/BlockEditorDialog.tsx`, `core/src/blockEdit/`).

- Edit tile pixels (row 7a). The [pixel and palette editor spec](../specs/2026-12-24-pokemap-plan-3-pixel-palette-editor-design.md) settles the tools, undo, how a sheet edit is staged and owned, and GBC's 2-bit sheets.
- Edit palettes as 16 colours on GBA and as 4 on GBC, where the tile's palette-map choice is edited too (row 7b); colours are BGR555 in both, so the editor must quantise to 5 bits per channel and show the quantised value. A colour picker offering 24-bit precision that silently rounds is a lie about what the hardware will show.
- Before a save, the save dialog names every map that uses the edited tileset.
- On FireRed, edit the terrain and encounter-type attributes in the block editor's field spec, read from the profile masks, never hardcoded (row 7c).
- Only if the whole-cache clear (`pngCache.clear()` on every overlay change, `server/src/index.ts`) measures as a stall after a tileset edit: invalidate by tileset instead, with a test that a layout on another tileset keeps its cached image. With 1,020 layouts, re-rendering everything is a several-second stall.

### Task 8 requirements: the layout editor (rows 8a-8h)

- **Opening warning (user ruling).** When the layout editor opens, it states what a change will alter and, when anything would be lost, exactly what: the other maps that share the layout, cells outside a smaller size, events and connection offsets that shift, and that metatiles show different graphics under new tilesets (row 8h; traps 13, 16). Pending painted cells cannot be lost: the change is refused while any map has unsaved changes, and the warning names those maps.
- **Written on confirm (user, 2026-12-23).** No layout change is staged in an edit session or can be undone with Undo; the dialog says so.
- `layout` is editable (GBA), and confirming a change re-resolves the split. Switching a map from an `emerald` layout to an `hns` one must visibly change the palette boundary in the tile palette without a page reload (row 8g, trap 3).
- Change a layout's tilesets (row 8f).
- Resize a layout from one of 9 anchors, preserving overlapping blockdata and filling new area from the map's border block; events and connection offsets move with the content, and a shrink that would leave events outside is refused and lists them (rows 8a, 8b; traps 13, 14).
- Change border size (GBA), honouring the 3×2 case (row 8c).
- Delete a layout (GBA), refusing when any map or game source still references it and naming where (row 8e).

## Acceptance

Demonstrated, not asserted:

1. Edit a tile's pixels or a palette colour and see every map that uses that tileset change.
2. The 5-engine write corpus still passes at zero bytes changed, and it covers each file kind this plan writes.

- [ ] The `gate` skill passes, and the corpus gate covers each file kind this plan writes
- [ ] Task 8 (rows 8a-8h) ends with a live check on scratch clones in both families
- [x] Row 6a: an unchanged `tiles.png` or `.pal` is not written; a written one decodes to exactly the intended pixels and palette at the source depth (trap 11)
- [ ] Rows 7a, 7b: edit a tile's pixels or a palette colour; every map using that tileset updates, and the save dialog named them beforehand
- [ ] Row 7a-3: with `port.png` converted and no pixel changed, a scratch clone of PerfPlus builds the same ROM as an untouched one
- [ ] Row 7c: the FireRed fields' acceptance passes on a scratch copy of the pokefirered reference
