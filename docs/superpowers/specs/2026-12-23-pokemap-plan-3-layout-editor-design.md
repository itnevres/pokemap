# Plan 3 layout editor design: rows 8a-8h, 6a and 7c

Design spec for the layout editor (rows 8a-8h), the indexed PNG and palette writers (row 6a) and the FireRed attribute fields (row 7c) of [Plan 3](../plans/plan-03-data-editors.md). Rows 7a and 7b wait for their own interview and are not covered.

Measurements are read-only, taken 2026-12-23 at master `8dc7b899` on the two subjects and the reference checkouts in `pokemap.config.json`. Paths are repo-relative; `core/`, `server/` and `ui/` mean `packages/<name>/src/`. Anything that does not exist yet is marked **(new)**.

Each ruling below says whose it is: **user** (interview of 2026-12-23), **approved** (a proposal the user approved), **D27** (an earlier ruling), or **writer** (this spec's own call, open to change without a new interview).

## How a layout change works

1. The person opens the layout editor on a map. It states what the map's layout is shared with and what each kind of change alters.
2. They choose one change: size, border size, tilesets, another layout, or delete a layout.
3. The hub plans the change without writing: the files, the refusals and the impact report.
4. The dialog shows the report. Confirm is available only when nothing is refused.
5. On confirm, the hub plans again, compares fingerprints, writes every file in one atomic set and reloads the project.

## Rulings

| # | Ruling | Whose |
|---|---|---|
| L1 | A resize picks one of 9 anchors in a 3x3 grid. Events and connection offsets move with the content. | user |
| L2 | A shrink that would leave events outside the map is refused, and the refusal lists them. | user |
| L3 | New cells are filled from the map's border block. This replaces the engine-profile default metatile. | user |
| L4 | A layout change is written on confirm, after the warning, and is refused while any map has unsaved changes. | user |
| L5 | Delete layout and switch layout are GBA only. | approved |
| L6 | PokeMap writes tile PNGs and `.pal` files itself, and the writers are shared with Plan 15b (row 6a). The FireRed fields are built and accepted on a scratch copy of the pokefirered reference (row 7c). | D27 |
| L7 | A border pattern larger than one block is tiled from the new map's top-left cell (see "Fill"). | writer |
| L8 | A centre anchor halves an odd size change towards zero, so the odd row or column is at the right or bottom (see "Anchors"). | writer |
| L9 | A filled GBA cell takes the border's metatile, collision 1 and elevation 0 (see "Fill"). | writer |
| L10 | One confirm makes one kind of change. A person who wants a new size and new tilesets confirms twice. | writer |
| L11 | Events that were already outside the old map move with the content and are listed, but do not cause a refusal. | writer |
| L12 | Coordinates kept outside the event lists (scripts, heal locations, spawn points) are listed in the report and never rewritten. | writer |
| L13 | `layout_version` is shown and not editable. No row or decision asks for it. | writer |

What L4 means for the older requirements: a layout change is never staged in an edit session, so it can never meet pending painted cells. The editor does not list "cells you would lose from this session"; it names the maps that must be saved or discarded first. It also means a confirmed change is not on any undo stack. The dialog says so before Confirm.

## Measured facts

### GBA

| | subject | pokeemerald | pokefirered | expansion | modern-emerald | pokeclassic |
|---|---|---|---|---|---|---|
| layouts | 1,020 | 441 | 365 (plus 18 `{}` entries) | 785 | 464 | 685 |
| used by no map | 36 | 35 | 56 | 74 | 34 | 98 |
| used by 2+ maps (most maps on one) | 49 (18) | 31 (17) | 18 (18) | 49 (18) | 32 (17) | 42 (29) |
| border keys | 1,013 2x2, 7 3x2 | absent | 330 2x2, 7 3x2, 28 0x0 | 337 2x2, 7 3x2, 441 absent | absent | 680 2x2, 5 3x2 |
| events already outside (maps) | 90 (50) | 10 (7) | 9 (9) | 19 (16) | 23 (16) | 10 (7) |
| `map.bin` not exactly width x height | 19 | 20 | 0 | 20 | 19 | 21 |

- No two layouts share a `border.bin` or `map.bin` in any of the six projects.
- 11 maps in every project except pokefirered carry `shared_events_map` (for example `UnusedContestHall1` uses the events of `ContestHall`), and none of them is on the same layout as the map it borrows from. `parseMap` does not read that key.
- Every one of the border words in all six projects has collision 0 and elevation 0. The engine makes the border impassable when it draws it: `GetBorderBlockAt` in the subject's `src/fieldmap.c` ORs in the collision mask.
- The same macro picks the border cell from the map coordinate modulo the border size, counted from the map's own (0,0). `renderLayout` (`core/render/layout.ts`) keeps the same phase.
- The most common block in the subject's maps, 458,713 cells, has collision 1 and elevation 0. The same is true in pokefirered.
- The engine loads a map only when `(width + 15) * (height + 14) <= 10240` (`InitMapLayoutData`, `MAP_OFFSET_W`, `MAP_OFFSET_H`, `MAX_MAP_DATA_SIZE`). Every existing layout passes.
- Layout ids are positions: `mapjson` numbers the `LAYOUT_*` constants in `layouts.json` order, and a saved game stores that number (`gSaveBlock1Ptr->mapLayoutId`).
- 14 of the subject's 36 layouts that no map uses are named in game source, as are 20 of pokefirered's 56. Scripts load some with `setmaplayoutindex`.
- Tile sheets are indexed at depth 4 or 8: the subject has 118 at depth 4 and 127 at depth 8, pokefirered 67 at depth 4. Some carry `tRNS`, `iCCP`, `pHYs` or text chunks.
- Every tileset `.pal` in both is JASC-PAL with CRLF and a final newline. Two of the subject's 3,724 declare 10 and 15 colours, the rest 16.

### GBC

- PerfPlus has 391 maps on 305 named `.blk` files, and 23 of those files back two or more maps (up to 50). Vanilla pokecrystal has 388 maps and the same sharing.
- Maps that share a `.blk` always have equal `map_const` sizes and equal border blocks in both projects.
- Two PerfPlus files, `maps/CeruleanCave2F.blk` and `maps/CeruleanCaveB1.blk`, are longer than their declared size. The loader reads the declared prefix.
- Event coordinates count half-blocks: a map of `w` x `h` blocks has `2w` x `2h` steps.
- `wOverworldMapBlocks` holds 1,300 blocks in both projects, padding of 3 on each side included.
- The `connection` macro derives its strips from the `_WIDTH` and `_HEIGHT` constants, so a rebuilt ROM follows a new size. Only the offset argument is a stored number.

## Shared rules for a resize

Both families use these rules through one pure module, `core/edit/resizeGrid.ts` **(new, row 8a)**. All sizes are in blocks.

### Anchors

The anchor names the place in the new map where the old content sits. Growing with the top-left anchor adds cells at the right and bottom; growing with the bottom-right anchor adds them at the left and top.

The old cell (0,0) lands at (`dx`, `dy`) in the new map:

| Anchor column | `dx` | Anchor row | `dy` |
|---|---|---|---|
| left | 0 | top | 0 |
| centre | `trunc((newW - oldW) / 2)` | middle | `trunc((newH - oldH) / 2)` |
| right | `newW - oldW` | bottom | `newH - oldH` |

`trunc` rounds towards zero, and a result of `-0` is stored as `0`. So when the change is odd, the larger half is at the right or bottom (writer's call, L8):

- Growing from 10 to 13 wide, centred: `dx` = 1. One new column at the left, two at the right.
- Shrinking from 13 to 10 wide, centred: `dx` = -1. One column is cut at the left, two at the right.

Rounding towards zero is what makes those two cancel out: a centred grow followed by the same centred shrink returns every cell and event to its place. Rounding down would not.

### Fill

New cell (x, y) holds old cell (x - dx, y - dy) when that lies inside the old map, and the fill otherwise.

- **GBA.** The fill at (x, y) is border cell (`x mod borderWidth`, `y mod borderHeight`), counted from the new map's (0,0) (writer's call, L7). That is the block the game itself draws at that position, so filled cells run into the border outside the map without a seam. When `dx` or `dy` is not a multiple of the border size, the border pattern shifts against the old content on every side. No fill rule avoids that, because the game counts from the new corner, so the report says it (`BORDER_PHASE`).
- **GBA attributes.** The metatile comes from the border; collision is 1 and elevation 0 (writer's call, L9). Copying the border word unchanged would make every new cell walkable, since border files store collision 0. The value 1/0 is what most impassable cells in both measured games hold.
- **GBC.** A border is one block, so the fill is the map's border block id (the third `map_attributes` argument, `GbcMap.border`) and there is no pattern.

### Events

Every event of every map on the layout moves by (`dx`, `dy`) blocks: GBA adds them to `x` and `y`; GBC adds `2 * dx` and `2 * dy` steps. Warp ids do not change, so warps that lead into the map still work.

An event that was inside the old map and would be outside the new one refuses the resize (L2). An event that was already outside moves and is listed (L11): the subject has 90 of those, and refusing on them would block 50 maps for a fault the resize did not cause.

### Connections

A connection's offset is the target's position along the shared edge, relative to the source map. For every connection from map A to map B:

- up, down, north, south: `offset' = offset + dx(A) - dx(B)`
- left, right, west, east: `offset' = offset + dy(A) - dy(B)`

`dx` and `dy` are the shift for a map whose content moved and 0 for any other. This one formula covers the map's own connections, the neighbours' connections back to it, one-way links, and two connected maps that share the resized layout. `dive` and `emerge` links have no offset on the grid and stay as they are.

After the offsets are computed, each touched connection is checked with the new sizes, using `placeFromConnection` and `edgeSpan` (`core/edit/connections.ts`) or their GBC twins (`core/gbc/edit/connections.ts`):

- `NO_EDGE_OVERLAP`: the two maps no longer share any block of the edge.
- `EDGE_OVERLAP` (GBA): the target now overlaps another target on the same edge. GBC allows one connection per side, so it cannot happen there.

Each refuses the resize only when it was not already true before it.

## Contracts

Row 8a creates the shared types in `core/edit/layoutChange.ts` **(new)**. Names are fixed here so the rows can be built apart.

```ts
type Anchor = { col: "left" | "centre" | "right"; row: "top" | "middle" | "bottom" };

type LayoutChange =
  | { kind: "resize"; map: string; width: number; height: number; anchor: Anchor }  // both families
  | { kind: "border"; map: string; width: number; height: number }                  // GBA
  | { kind: "tilesets"; map: string; primary: string; secondary: string }           // GBA
  | { kind: "tileset"; map: string; tileset: string }                               // GBC
  | { kind: "switch"; map: string; layout: string }                                 // GBA
  | { kind: "delete"; layout: string };                                             // GBA

interface ImpactItem {
  code: string;            // e.g. "EVENT_MOVED"
  subject: string;         // the map, layout or file it is about
  message: string;         // one sentence for the dialog
  files: string[];         // project-relative files it explains; empty for advice
}

interface LayoutChangePlan {
  files: AtomicEntry[];    // empty when refused
  refusals: Refusal[];     // core/write/guards.ts
  impact: ImpactItem[];
}
```

A planner is pure: it reads files and returns a plan, like `planNewMap` (`core/edit/newMap.ts`) and `planNewGbcMap` (`core/gbc/edit/newMap.ts`). It reads every file it changes from disk, never from a project cache, and changes it by splicing. Before returning, it re-parses its own output with the project's loaders and refuses `GENERATED_UNREADABLE` when the result is not exactly the requested change.

`AtomicEntry.after` is a `Buffer` today. Row 8e widens it to `Buffer | null`, where null means "remove this file".

### Refusals

Refusal and report codes are new unless the code base already defines them (`SIZE_LIMIT`, `NO_EDGE_OVERLAP`, `EDGE_OVERLAP`, `DIRTY_MAPS`, `STALE`, `GENERATED_UNREADABLE`, `SIDE_UNDER_PADDING`).

| Code | When | Rows |
|---|---|---|
| `DIRTY_MAPS` | any map has unsaved changes; names them | the route (8d) |
| `STALE` | the plan's fingerprint no longer matches the disk | the route (8d) |
| `SIZE_LIMIT` | below 1x1, or over the engine's limit | 8a, 8b |
| `EVENTS_OUTSIDE` | L2; one line per event: map, kind, index, position, new position | 8a, 8b, 8g |
| `NO_EDGE_OVERLAP`, `EDGE_OVERLAP` | see "Connections" | 8a, 8b, 8g |
| `SHARED_EVENTS` | the events cannot follow the content (row 8a) | 8a, 8g |
| `NO_BORDER` | cells must be filled and the border has no cells | 8a, 8c |
| `SHARED_BLK_MISMATCH` | maps on one `.blk` declare different sizes | 8b |
| `EVENT_RANGE` | a GBC event coordinate would leave 0-255 | 8b |
| `CONNECTION_UNSUPPORTED` | an `attributes.asm` block has a form PokeMap cannot patch | 8b |
| `BORDER_SIZE_UNSUPPORTED` | the layout has no `border_width` and `border_height` keys | 8c |
| `IN_USE`, `REFERENCED` | a map or game source still names the layout | 8e |
| `BLOCKS_OUT_OF_RANGE` | block ids that do not exist under the new tilesets | 8f |
| `UNKNOWN_VALUE` | a tileset, layout or map the project does not define | all |
| `BROKEN_PATH` | the layout's or tileset's path leaves the project (D25) | all |
| `GENERATED_UNREADABLE` | the planner's own check failed | all |

A request that changes nothing returns no files, no refusals and no items; Confirm stays disabled.

## Row 8a: GBA resize

**Files.** `core/edit/layouts.ts` **(new)** with `planGbaResize` **(new)**; `core/edit/resizeGrid.ts` **(new)**; `core/edit/layoutChange.ts` **(new)**. `core/write/save.ts` is not touched: nothing goes through a session (L4).

**What it writes, in one atomic set:**

1. `data/layouts/layouts.json`: `width` and `height` of the one entry, through `editJson` (`core/write/jsonEdit.ts`).
2. The layout's `map.bin`: exactly `newW * newH` words, from `encodeBlocks` (`core/load/blocks.ts`). The extra trailing block that 19 subject layouts carry is dropped, and the report says so (`TAIL_DROPPED`). Do not use `planBlockdataWrite` (`core/write/binary.ts`): it keeps bytes past the encoded words, so a shrink would leave the old length.
3. `map.json` of every map on the layout: event `x` and `y`, and connection offsets.
4. `map.json` of every other map with a connection to one of those: the offset.

`border.bin` does not change on a resize. Files whose bytes come out equal are left out of the set.

**Which maps.** `gbaMapsByLayout` (`core/blockEdit/usage.ts`) maps a layout id to its maps. `gbaConsumingLayouts` answers a different question, which layouts use a tileset.

**Refusals of its own.**

- `SIZE_LIMIT` uses the engine's padded rule, `(width + 15) * (height + 14) <= MAX_MAP_DATA_SIZE`. `planNewMap` compares `width * height` without the padding, so it accepts maps the engine will not load. That is a separate fix, outside these rows.
- `SHARED_EVENTS`: a map on this layout takes its events from another map (`shared_events_map` in the raw JSON), or a map on another layout takes its events from one on this layout. The two cannot both follow the content. Refuse when `dx` or `dy` is not 0, or when a shared event would fall outside. A resize that keeps the content in place and strands nothing is allowed.
- `NO_BORDER`: the map grows and the border is declared 0x0 (28 pokefirered layouts).
- The planned layout must pass `guardLayoutSave` (`core/write/guards.ts`).

**Tests.** All 9 anchors with odd and even growth and shrink, against hand-written grids; grow then shrink returns the original bytes; fill phase with 2x2 and 3x2 borders and `dx` of 0, 1 and 2; a layout with two maps; the offset formula for own, back, one-way and both-ends-shift links; each refusal; exact lengths of every file and a reload through `openProject` (trap 13).

## Row 8b: GBC resize

**Files.** `core/gbc/edit/layouts.ts` **(new)** with `planGbcResize` **(new)**; `core/gbc/write/attributesPatch.ts` gains `setGbcConnectionOffset` **(new)**; `core/gbc/write/mapListPatch.ts` gains `patchMapConstantSize` **(new)**. `core/gbc/write/save.ts` is not touched.

**What it writes, in one atomic set:**

1. The `.blk`: exactly `newW * newH` bytes, from `encodeBlk` (`core/gbc/load/blocks.ts`). Bytes past the declared size (two PerfPlus files) are dropped and reported.
2. `constants/map_constants.asm`: the width and height arguments of the `map_const` line of **every** map on the `.blk`, each through `spliceArg` (`core/gbc/write/asmSplice.ts`).
3. `maps/<Map>.asm` of each of those maps: event coordinates, through `moveGbcEvent` (`core/gbc/edit/events.ts`).
4. `data/maps/attributes.asm`: the offset argument of each connection line to or from those maps.

**Which maps.** Every map whose `blkPath` is the same, as `openGbcEditSession` (`core/gbc/write/save.ts`) finds them.

**Refusals of its own.**

- `SIZE_LIMIT`: each side 1 to 255, and `(w + 2 * padding) * (h + 2 * padding)` at most `wOverworldMapBlocks`. The two checks exist inside `planNewGbcMap`; export `overworldLimit` and reuse it. The padding is `GbcProject.paddingWidth()`.
- `SHARED_BLK_MISMATCH`: the maps on the file declare different sizes. No measured project has this, and there is no right answer for the content when it does.
- `EVENT_RANGE`: `moveGbcEvent` accepts 0 to 255 only.
- `CONNECTION_UNSUPPORTED`: `setGbcConnectionOffset` applies the same block check as `addGbcConnection`, which refuses the old 6-argument `connection` form.

**Report of its own.** When maps on the file have different border blocks, the fill uses the block of the map the editor was opened on and the report names the others (`BORDER_DIFFERS`). When a connected side drops below 3 blocks, the report says the connection strip runs past the map (`SIDE_UNDER_PADDING`, the warning `planNewGbcMap` already gives).

**Tests.** The anchor and fill cases of row 8a with a one-block border; event shifts of 2 steps per block; a `.blk` shared by three maps, where all three `map_const` lines change; every byte outside the changed arguments unchanged, with LF and CRLF; each refusal; a reload through `openGbcProject`.

## Row 8c: GBA border size

**Files.** `core/edit/layouts.ts`: `planGbaBorderSize` **(new)**.

**What it writes.** `border_width` and `border_height` of the layout's entry, and `border.bin` at exactly `width * height` words. Nothing else: events, offsets and `map.bin` do not depend on the border size. The report always carries `BORDER_SIZE_CHANGED`, which names both files.

**Rules** (writer's calls):

- The border has no anchor. Its cell (0,0) stays, because the game counts from there. A larger border repeats the old pattern: new cell (x, y) takes old cell (`x mod oldWidth`, `y mod oldHeight`). So 2x2 to 4x2 looks unchanged until it is painted, and 2x2 to 3x2 changes the rhythm at once, which the report says (`BORDER_PATTERN_CHANGED`). A smaller border keeps the top-left cells.
- Each side is 1 to 255 (`borderWidth` and `borderHeight` are `u8` in the engine).
- A layout without the two keys is refused (`BORDER_SIZE_UNSUPPORTED`). pokeemerald and modern-emerald have none, and 441 of the expansion's layouts lack them. Adding a key the game may not read would write a size that does nothing.
- A border declared 0x0 may become 2x2 when its `border.bin` holds 4 words, which are kept. Any other growth from 0x0 is refused `NO_BORDER`.

**GBC does not apply:** a border is always one block, the third `map_attributes` argument, and has no size.

**Not in this row or any other:** choosing which blocks the border holds. See "Left for the planner".

**Tests.** 2x2 to 3x2 and back, 2x2 to 4x4, a layout without the keys, both 0x0 cases, exact file length and a reload.

## Row 8d: the dialog and its route

**Files.** `ui/shared/LayoutEditorDialog.tsx` **(new)**; `ui/shell/adapter.ts` (a `layoutEditorSpec` field, **new**, naming the sections a family has); both `adapter.tsx` files; `server/layoutRoutes.ts` **(new)**, one module mounted by both handlers (D23a).

The route commits a write to the game, so this row is High tier. The planner may cut it in two: the route (High), then the dialog (Medium).

**Route.** `dirtyMaps()` and `reload()` come from `HubHooks` (`server/index.ts`). Bodies are read with `jsonBody` and path segments with `decodeSegment` (`server/http.ts`, D23b).

- `GET /api/layout/:map`: current size, border size, tilesets, `layout_version`, sharing maps, the choices for each list, and the dirty maps. For GBA also every layout with its size and the number of maps using it.
- `POST /api/layout/plan` with a `LayoutChange`: refusals, impact, the file list and `planFingerprint` (`core/write/atomic.ts`). It never writes, and it answers while maps are dirty so the person can read the report first.
- `POST /api/layout/commit` with the same change and the fingerprint. In one synchronous step: refuse 409 `DIRTY_MAPS` if any map is dirty, plan again, refuse 409 on a refusal or a different fingerprint (`STALE`), call `writeFilesAtomically`, call `reload()`. If the reload throws after the write, the reply says the files were written and the project must be reopened. It never reports the write as failed.

The reload replaces the project handler, so every cache the standing rule asks about (map list, layouts, tilesets, tile images, usage relations) is rebuilt. It also drops the undo history of open sessions that are clean; the report says so.

**Dialog.** One component for both families, opened from a "Layout" button beside the map header panel (`ui/shared/HeaderPanel.tsx`). Both `adapter.tsx` files already build that panel and pass it on as `headerPanel`, so they add the button there.

- It opens on the warning (row 8h's opening report), above the controls.
- Sections: Size (width, height, a 3x3 anchor grid as a radio group with a text label per cell, default top-left), Border size (GBA), Tilesets (two lists on GBA, one on GBC), Switch layout (GBA), Delete a layout (GBA). A section the family lacks is absent, not disabled.
- Delete works on a chosen layout, not the open map's, since a layout that can be deleted is on no map. The list shows only unused layouts.
- Review plans the change and shows refusals first, then the impact items, then the files. Editing any field clears the review.
- Confirm is disabled while there is a refusal, no change, or a dirty map. The dirty maps are named, and the person saves or discards them in the usual way.
- The dialog states that a layout change cannot be undone with Undo.
- After a commit the shell remounts as it does after a project is opened, on the same map, so the map, palette and world view all show the new state without a page reload.
- Focus and Escape follow `trapDialogFocus` and `useRestoreFocus` (`ui/shared/dialogFocus.ts`).

**Tests.** `packages/ui/test/shared/LayoutEditorDialog.test.tsx` **(new)**: sections per family, each disabled-Confirm reason, review cleared on edit, the anchor grid by keyboard. `packages/server/test/layoutRoutes.test.ts` **(new)**: dirty map refused with no bytes written, stale fingerprint, a plan that never writes, reload after commit, a failing reload.

## Row 8e: GBA delete layout

**Files.** `core/edit/layouts.ts`: `planGbaDeleteLayout` **(new)**; `core/write/atomic.ts`: file removal.

**What it does, in one atomic set.** Removes the entry from `layouts.json` with `removeArrayElement` (`core/write/jsonEdit.ts`) and removes its `border.bin` and `map.bin`. A file another layout also names is kept. After the set succeeds, the layout's folder is removed if it is empty; a folder that still holds something stays, and that is not an error.

**Refusals.**

- `IN_USE`: any map uses the layout; names them all (`gbaMapsByLayout`).
- `REFERENCED`: game source names the layout's constant or its data labels (`<name>`, `<name>_Border`, `<name>_Blockdata`); lists file and line. Search `.c`, `.h`, `.inc` and `.s` under `src`, `data`, `include` and `asm`, whole words only, skipping what `mapjson` generates: `include/constants/layouts.h`, `data/layouts/*.inc` and `data/maps/*/header.inc`. Without this check, 14 of the subject's 36 unused layouts could be deleted and the game would no longer build.

**Report.** `LAYOUT_DELETED` is always present. It names `layouts.json` and each removed file, says PokeMap cannot bring those files back (D33), and names a `.bin` that is kept because another layout uses it. `LAYOUT_IDS_SHIFT` is added when the entry is not the last one: deleting it renumbers every later layout. The game builds correctly, but a saved game made before the change can load the wrong layout. The item gives the number of layouts that move.

**Atomic removal.** `writeFilesAtomically` keeps its order: check every baseline first, then swap. A removal is a rename to an owned temporary name during the swap and an unlink after every swap succeeded. On failure the rename is reversed. An unlink that fails after success is reported as a leftover file, not as a failed save. `planFingerprint` must encode "removed" differently from "empty file". Every other caller passes a `Buffer` and behaves as before.

**GBC does not apply** (L5): there is no layout entity. A `.blk` belongs to its maps, and removing it means removing a map.

**Tests.** `packages/core/test/write/atomic.test.ts`: removal, a changed baseline, a failure after the removal swap restores the file, leftover reporting. `packages/core/test/edit/layouts.test.ts` **(new)**: each refusal, first, middle and last entry, every other byte of `layouts.json` unchanged.

## Row 8f: change tilesets

**GBA.** `core/edit/layouts.ts`: `planGbaTilesets` **(new)** splices `primary_tileset` and `secondary_tileset` of the layout's entry. The change reaches every map on the layout.

- The lists come from `Project.tilesetSymbols()`, split by `TilesetPaths.isSecondary` (`core/load/tilesets.ts`). A primary in the secondary slot, or the reverse, is refused `UNKNOWN_VALUE`.
- `BLOCKS_OUT_OF_RANGE`: run `guardLayoutSave` on the layout with its new tilesets, for the map's blocks and again for the border's, which that guard does not check. The refusal gives the ids and how many cells use each. Writing anyway would leave a layout whose every later save is refused for the same reason.
- `VERSION_MIX` in the report: no other layout with this `layout_version` uses the chosen tileset. The split comes from the version (`resolveSplit`, `core/load/layouts.ts`), so such a pair usually draws wrong. It is a warning, since it can be intended.

**GBC.** `core/gbc/edit/layouts.ts`: `planGbcTileset` **(new)** changes the tileset argument of the map's line in `data/maps/maps.asm`. `patchMapHeader` (`core/gbc/write/mapsPatch.ts`) gains an optional `tileset` field at argument 1. The header panel must not gain a tileset row from it: `GBC_HEADER_KEYS` (`core/gbc/edit/header.ts`) stays as it is.

- It changes one map. When other maps share the `.blk`, they keep their tileset, and the report names them (`BLK_SHARED_OTHER_TILESET`).
- The value must be a `TILESET_*` constant; the check exists inside `planNewGbcMap` as `constNames`, to be exported.
- `BLOCKS_OUT_OF_RANGE` covers the map's blocks and its border block, against `GbcProject.tileset(...).metatiles.length`.
- `refreshHeaders` does not refresh a tileset. The full reload after the commit does.

**Both.** Block ids stay and their graphics change, so the report always says that the map will look different, and that collision and behaviour now come from the new tileset too (`GRAPHICS_CHANGE`).

**Tests.** One slot and both slots; wrong role; out-of-range in the map and only in the border; all other bytes unchanged; GBC with a shared `.blk`; `packages/core/test/gbc/write/mapsPatch.test.ts` for the new argument.

## Row 8g: switch a map to another layout (GBA)

**Files.** `core/edit/layouts.ts`: `planGbaSwitchLayout` **(new)**. `core/edit/header.ts` and `core/write/save.ts` are not touched: with L4 the switch does not go through a session, so the session's `layout`, `blocks` and `border` (trap 3) are never exchanged under a person's edits.

**What it writes.** The `layout` value in the map's `map.json`. Nothing else: the old and the new layout both stay as they are. The report always carries `LAYOUT_SWITCHED`, which names that file, so a switch between layouts of equal size is explained too.

**Rules** (writer's calls):

- The content does not move, so events and offsets keep their values.
- An event inside the old layout and outside the new one refuses the switch, by the same rule as a shrink (L2).
- Connections are checked with the new size, as in a resize.
- A map that takes its events from another map is checked against that map's events; one that falls outside refuses the switch (`SHARED_EVENTS`). A map that borrows this map's events is not affected, because no event moves.
- A map whose `layout` names no entry in `layouts.json` can be switched, since that is its repair (D25). There is no old size to compare with, so events outside the new one are listed instead of refused.

The reload after the commit re-resolves the split. Switching from an `emerald` layout to an `hns` one moves the palette boundary in the tile palette without a page reload.

**GBC does not apply** (L5): a map has no layout field. Its blocks, size and tileset are its own lines.

**Tests.** A smaller, larger and equal-size layout; a stranded event; a lost edge; a dangling layout id; split and palette boundary after the reload.

## Row 8h: the change report

**Files.** `core/edit/layoutImpact.ts` **(new)**, both families.

Each planner returns the items it knows. This row adds the opening report and the items that need a look across the project, and joins them in one fixed order: what is lost, what changes on other maps, what the person must check by hand, then advice.

**Opening report**, before any change is chosen: the other maps on this layout or `.blk`, the maps with unsaved changes, the connected maps, one sentence per section on what that change alters, and that a layout change is written at once and not undoable.

**Items for a planned change.** Every kind of change has one item that is always present and names the files the change itself writes: `SIZE_CHANGE` for a resize, `BORDER_SIZE_CHANGED`, `GRAPHICS_CHANGE` for tilesets, `LAYOUT_SWITCHED` and `LAYOUT_DELETED`. The others appear only when they apply. The files of `EVENT_MOVED` and `OFFSET_CHANGED` are the ones that hold those events and connections.

| Item | Says | Change |
|---|---|---|
| `SIZE_CHANGE` | the size changes from one to the other; on a resize it names `layouts.json` and `map.bin`, or `map_constants.asm` and the `.blk` | resize (always), switch (when the sizes differ) |
| `BORDER_SIZE_CHANGED` | the border's old and new size; names `layouts.json` and `border.bin` (row 8c) | border (always) |
| `LAYOUT_SWITCHED` | the map's old and new layout; names its `map.json` (row 8g) | switch (always) |
| `LAYOUT_DELETED` | the deleted layout; names `layouts.json` and the removed files, which cannot be brought back (row 8e) | delete (always) |
| `SHARED_WITH` | every other map that changes with this one | resize, border, tilesets |
| `CELLS_CUT` | how many cells are cut, and how many of them differ from the border fill | resize |
| `CELLS_ADDED` | how many cells are filled, on which sides | resize |
| `TAIL_DROPPED` | how many blocks past the declared size are dropped from the `map.bin` or `.blk` (rows 8a, 8b) | resize |
| `EVENT_MOVED` | per map, how many events move and by how much | resize |
| `EVENT_ALREADY_OUTSIDE` | each event that was already outside (L11) | resize, switch |
| `OFFSET_CHANGED` | each connection with its old and new offset | resize |
| `BORDER_PHASE` | the border pattern shifts against the content | resize (GBA) |
| `BORDER_PATTERN_CHANGED` | the pattern drawn around the map changes; absent when the new border only repeats the old one whole, as from 2x2 to 4x4 (row 8c) | border |
| `BORDER_DIFFERS` | the maps on the `.blk` whose border block is not the one used as fill (row 8b) | resize (GBC) that adds cells |
| `SIDE_UNDER_PADDING` | a connected side drops below 3 blocks, so the connection strip runs past the map (row 8b) | resize (GBC) |
| `COORDS_NOT_MOVED` | script, heal and spawn coordinates to check (below) | resize with a shift |
| `CLONE_CHECK` | objects with `"type": "clone"` on this map or a neighbour, which mirror a neighbour's object | resize |
| `DIVE_PARTNER` | the map above or below, which the game enters at the same x and y | resize with a shift |
| `WORLD_CONFLICT` | placements that newly overlap or disagree in the world view | resize, switch |
| `GRAPHICS_CHANGE` | the map will look different, and collision and behaviour change with the tileset; names `layouts.json`, or `maps.asm` on GBC (row 8f) | tilesets (always) |
| `VERSION_MIX` | no other layout with this `layout_version` uses the tileset (row 8f) | tilesets (GBA) |
| `BLK_SHARED_OTHER_TILESET` | the maps on the `.blk` that keep their tileset (row 8f) | tilesets (GBC) |
| `LAYOUT_IDS_SHIFT` | how many later layouts are renumbered (row 8e) | delete, unless the entry is the last |

`CELLS_CUT` is a warning, not a refusal: only events refuse a shrink (L2).

The commands and macros named next are the games' own, not PokeMap code.

**`COORDS_NOT_MOVED`** (L12). When `dx` or `dy` is not 0, positions written elsewhere still point at the old place. The report lists file, line and old text, and PokeMap rewrites none of them:

- GBA: `src/data/heal_locations.json` entries whose `map` is an affected map; in an affected map's `scripts.inc`, lines with `setmetatile`, `setobjectxy`, `setobjectxyperm`, `opendoor` or `closedoor`; in any script, a `warp*` command that names an affected map and gives coordinates.
- GBC: `spawn` lines in `data/maps/spawn_points.asm` naming an affected map; in an affected map's file, lines with `changeblock` or `moveobject`; in any map file, `warp` or `warpfacing` naming an affected map.

The item says plainly that the list may not be complete: C code, assembly and shared scripts can hold positions this scan does not see.

**`WORLD_CONFLICT`** compares the `conflicts` of `buildWorld` (`core/world/connections.ts`) or `buildGbcWorld` (`core/gbc/world/connections.ts`) before the change with those of the planned state, and lists only new ones.

**Tests.** A missing item fails nothing by itself, so the tests look for gaps:

- For every planner fixture, each file in the plan is named by at least one item's `files`, and each number that differs between the old and new JSON or assembly is explained by an item. The fixtures cover every planner (rows 8a, 8b, 8c, 8e, 8f and 8g) and include three where only the always-present item names the files: a 2x2 to 4x4 border on a layout with one map, deleting the last layout, and a switch to a layout of equal size.
- One fixture per row of the table above in which the item must appear, and one in which it must not. For an item that is always present, the second is a fixture of another kind of change.
- Mutation check: removing any one producer turns a test red.

## Row 6a: indexed PNG and palette writers

**Files.** `core/write/indexedPng.ts` **(new)** and `core/write/pal.ts` **(new)**; `core/blockEdit/gbcSheet.ts`, whose private chunk reader and writer (`pngChunks`, `chunk`) move to the first file and are imported back.

Both writers are pure: bytes in, bytes out. The caller turns the result into an `AtomicEntry`.

**`encodeIndexedPng(source: Buffer, next: { indices: Uint8Array; palette: RGB[] }): Buffer`** (new)

- Returns `source` itself when the decoded indices and palette are equal to `next`. The caller then writes nothing (trap 11).
- Keeps the source's width, height and depth, 4 or 8. Both depths occur in tile sheets as well as in town-map art.
- Replaces the `IDAT` chunks, and `PLTE` only when the palette changed. Every other chunk (`tRNS`, `iCCP`, `pHYs`, text) stays byte for byte and in place, the way `copySheetTile` treats a GBC sheet.
- Refuses with `BlockEditRefusal` `BAD_VALUE`: a source `readIndexedPng` (`core/load/png.ts`) cannot read, a different pixel count, an index that does not fit the depth or has no palette entry, a different number of palette colours.
- Changing the size of a sheet is not included. Row 7a's spec decides whether it needs that.

**`encodeJascPal(source: string, colours: RGB[]): string`** (new)

- Returns `source` itself when the colours are equal.
- Otherwise replaces only the lines of the colours that changed. The header, the declared count, the line endings and the end of the file stay.
- Refuses a different number of colours, and a component that is not a whole number from 0 to 255. Rounding to 5 bits is row 7b's job; this writer writes what it is given.

**Never written:** `.4bpp`, `.gbapal`, `.lz` (I3). A caller's path is always `TilesetPaths.tilesPng` or the `.pal` beside a `.gbapal`.

**GBC does not apply to these two formats.** GBC sheets are 2-bit grey PNGs, which `encodeGrayPng` already writes, and GBC palettes are `RGB` lines in assembly text, not JASC files. How GBC palettes are edited belongs to rows 7a and 7b. The module lives in `core/write/` so Plan 15b can use it.

**Tests.** `packages/core/test/write/indexedPng.test.ts` and `pal.test.ts` **(new)**. Depth 4 and 8; odd widths at depth 4; every filter type in the source; extra chunks kept; each refusal. Corpus: for every tileset of every GBA project, re-encoding what was read returns the same buffer object, and changing one pixel or one colour decodes to exactly that change at the same depth.

## Row 7c: FireRed terrain and encounter type

**What it adds.** Two more fields in the block editor, terrain and encounter type, for projects whose engine profile has them. `EngineProfile` already carries `metatileTerrainTypeMask` and `metatileEncounterTypeMask` (`core/config/engine.ts`), 0 when the engine has no such field. Nothing hardcodes a mask or a game name.

**Files.**

- `core/load/tilesetData.ts`: `terrainType(id)` and `encounterType(id)` **(new)** beside `layerType(id)`, each shifted down to its mask's low bit.
- `core/blockEdit/gbaPatch.ts`: two more entries in the field list of `patchGbaAttribute`, with the same mask checks. A mask of 0 with a value given is `BAD_VALUE`.
- `core/blockEdit/gbaOps.ts`: `GbaBlockDraft` gains the two as optional numbers; the planner refuses them when the mask is 0.
- `server/blockEditRoutes.ts`: reads and checks the two draft values against their masks, and sends their options. Names come from the `TILE_TERRAIN_*` and `TILE_ENCOUNTER_*` enums in the project's `include/global.fieldmap.h`; when they cannot be read, the field shows plain numbers. A value the file already holds is always selectable, even without a name.
- `ui/shell/adapter.ts` (the `optionsKey` union), `ui/gba/adapter.tsx` (two `blockFields`) and `ui/shared/BlockEditorDialog.tsx`: a field whose options the server did not send is not shown.

**Both families.** GBC has no such attribute: its `blockFields` do not change. On both subjects the masks are 0 or absent, so nothing changes on screen and an edit there writes the same bytes as before.

**Tests and acceptance.** `packages/core/test/blockEdit/gbaPatch.test.ts` and `gbaOps.test.ts`: each field alone and with the others, all other bits of the 4-byte word kept, out-of-mask values, a 2-byte engine. No subject is FireRed (trap 12), so acceptance is on a scratch copy of the pokefirered reference: change both fields of one block through the hub, save, reopen, and compare the file. Exactly one attribute word differs, and the block editor shows the new values. Never write to the reference checkout itself.

## Acceptance for Task 8

- Every row's tests, with mutation checks (all rows except the dialog are High).
- The corpus gate (`packages/core/test/write/corpus.test.ts`) and its GBC counterpart (`packages/core/test/gbc/write/writeGate.test.ts`) cover the new kinds: for each project, a resize to the same size plans no files, and a centred grow by 3 followed by the matching shrink returns the original bytes for a sample that includes a shared layout, a 3x2 border and a connected map. Layouts with a trailing block return without it.
- A live check in the real app on scratch clones of both subjects: a centred odd resize of a connected map, a refused shrink that lists its events, a refused confirm with a dirty map, a tileset change, and on GBA a border change to 3x2, a switch and a delete.
- Both clones still build (D29): `make` for GBC, `make modern` for GBA. Check the resized map and its neighbour in the built ROM where possible.

## Order

8a first: it fixes the contracts. 8b, 8c, 8e, 8f and 8g follow in any order; those that share `core/edit/layouts.ts` (8c, 8e, 8f, 8g) run one after another. 8h comes after all of them (8a, 8b, 8c, 8e, 8f and 8g), because it joins and tests every planner's items. 8d is last. 6a and 7c depend on none of these.

## Left for the planner

- **Border contents.** The user's ruling of 2026-11-21 names "size, border, and tilesets". The rows cover the border's size, but none lets a person choose its blocks, on GBA (`border.bin`) or GBC (the `map_attributes` argument), and no existing tool does. It needs a row or a decision to leave it out.
- **New maps over the engine limit.** `planNewMap` checks the size without the engine's padding (row 8a). It needs its own fix card.
