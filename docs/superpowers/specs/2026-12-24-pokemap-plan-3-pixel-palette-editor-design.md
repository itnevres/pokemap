# Plan 3 pixel and palette editor design: rows 7a and 7b

Design spec for the tile-pixel editor (row 7a) and the palette editor (row 7b) of [Plan 3](../plans/plan-03-data-editors.md), in both families. It builds on row 6a's two writers, which are merged (#173) and specified in the [layout editor spec](2026-12-23-pokemap-plan-3-layout-editor-design.md), and shares its generic parts with the town-map art of [Plan 15b](2026-12-09-pokemap-plan-15b-town-map-tools-design.md).

Measurements are read-only, taken 2026-12-24 at master `41882865` on the two subjects in `pokemap.config.json` (`game` for GBA, PerfPlus for GBC) and some reference checkouts. Paths are repo-relative; `core/`, `server/` and `ui/` mean `packages/<name>/src/`. Anything that does not exist yet is marked **(new)**.

Each ruling says whose it is: **user** (interview of 2026-12-24, or the answers given in review of this spec the same day), **earlier** (a decision already on record, named), or **writer** (this spec's own call, open to change without a new interview).

## How an edit works

1. In the block editor, the person picks a tile and presses "Edit pixels". On either tab of the window that opens, "Pixels" or "Palette", they edit.
2. Nothing reaches the hub or the disk while they edit. Undo and redo work inside the window.
3. "Save" asks the hub for a plan. The save dialog shows every map that uses the tileset, the changed tiles as the game draws them, and the files.
4. On confirm, the hub plans again, compares fingerprints, writes every file in one atomic set and clears the image caches.
5. The block editor underneath shows the new art. Its own draft, and every map's unsaved changes, are untouched.

## Rulings

| # | Ruling | Whose |
|---|---|---|
| P1 | The pixel editor opens from the block editor: pick a tile, then "Edit pixels". | user |
| P2 | Tile and palette edits have their own save dialog, which lists every map that uses the tileset. They are separate from the edits of a map. | user |
| P3 | The GBC palette editor edits the colours in the `.pal` files and each tile's palette-map choice, and warns which maps share them. | user |
| P4 | Tileset sheets keep their size. No new tiles. | user |
| P5 | Tools and undo are those of W16: pencil, eraser (palette index 0), flood fill, colour pick, line, rectangle, flip and rotate of the selected tile; undo and redo per edit; zoom 8 to 32 x; indices only. | user, taking over W16 |
| P6 | PokeMap edits pixels and colours itself, and the shared parts are built once by whichever of Plan 3 and Plan 15b starts first. | earlier (D26, D27) |
| P7 | A colour is 5 bits per channel. The editor shows the quantised value. | earlier (Plan 3, Task 7; W12f, W16) |
| P8 | Build outputs (`.4bpp`, `.gbapal`, `.lz`, `.2bpp`) are never written, and git is never used. | earlier (I3, D33) |
| P9 | An edit lives in the window, in the browser, until it is saved. The hub keeps no draft of it. | writer |
| P10 | One undo stack covers both tabs. A save keeps it, so an undo followed by another save puts the old art back. | writer |
| P11 | A save is allowed while maps have unsaved changes. It is refused only for a file that a staged block edit also holds. | writer |
| P12 | A commit does not reload the project. It refreshes the caches in place, so open map sessions and their undo history survive. | writer |
| P13 | A tile that the game replaces at run time can be edited, with a warning. | writer |
| P14 | A tileset PNG's own palette (`PLTE`) is never changed, by a pixel edit or a palette edit. Plan 15b's W12e, which rewrites a `PLTE` that equalled its `.pal`, stays for town-map art only. | writer; the limit on W12e is the user's (review) |
| P15 | `port.png`, the one RGBA sheet, is converted to 2-bit grey by its first saved pixel edit. The save dialog says so first, and a build check covers it. | user (review), against the spec's recommendation of read-only |
| P16 | The block editor keeps its "All" palette choice beside the new palette editor. | user (review) |
| P17 | Animation frames and GBC roof images are not edited here. The window only warns; opening those files is left to issue #54. | user (review) |

### Where W16 and the interview disagree

W16 says "GBC sheets use the fixed four-level ramp with no palette editor". The interview wins for tilesets: **GBC tilesets get a palette editor** (P3), and the pixel editor shows a GBC tile in its real colours for the chosen time of day. W16 stays as it is for the town-map art, whose GBC colours are read-only (Plan 15b, question 5). The shared components therefore take the palette and whether it is editable as input, and never derive either from the family.

### Why the edit is not staged like a block edit

A block edit is staged in one map's session, saved with that map and undone with that map's Undo. P2 rules that out here. A second kind of staged state on the hub would need its own dirty flag, owner, discard and project-switch rules. The window is modal, so an edit can only be left by saving or discarding it, and the browser can hold it safely. This is also the shape of Plan 15b's W2 and W10.

## Measured facts

### GBA

| | subject | pokefirered |
|---|---|---|
| tilesets (used by a map) | 242 (212) | 68 (61) |
| tile sheets; shared by 2+ tilesets | 241; 1 (`secondary/condominiums`, 2 tilesets) | 67; 1 (2 tilesets) |
| `.pal` files named; shared by 2+ tilesets | 3,426; 119 (at most 9 tilesets) | 1,072; 16 (2 tilesets) |
| `.pal` files that some layout loads | 1,317 | 374 |
| maps on the most used sheet; median | 230 (`primary/general`); 3 | 234; 4 |
| depth of the sheets | 124 at 8-bit, 117 at 4-bit | 67 at 4-bit |

- Every sheet that could be read is indexed and 128 pixels wide, and no sheet uses an index above 15, including the 8-bit ones. The build keeps only the low 4 bits of an index (`ConvertBitDepth`, `tools/gbagfx/convert_png.c`).
- **More `.pal` files are named than are used.** The game loads slots 0 to `pals - 1` from the primary tileset and `pals` to 12 from the secondary (`LoadTilesetPalette`, `src/fieldmap.c`). `pals` comes from the layout's split. 14 tilesets are used under two splits, so `gTileset_General` slot 6 is loaded on some maps and not on others.
- The most shared palette file reaches 233 maps, the median 3. The largest group of tilesets on one file is `primary/building`, with 9.
- Of the subject's 54,809 colours, 23,404 have a component that is not a multiple of 8. 64,247 components are 5-bit values scaled up to 255, and 758 fit neither form. The build divides by 8, so different numbers in a file can be the same colour in the game.
- In 178 of 241 sheets the PNG's own palette equals none of its tileset's `.pal` files.
- Two `.pal` files declare 10 and 15 colours. The loader pads them to 16 with black.
- Reuse: 47,701 tiles are drawn by some metatile. 33,345 appear in two or more metatiles, 15,348 in two or more orientations, 2,082 only flipped, and 11,294 with two or more palettes. A tile can also be drawn by the other tileset's metatiles.
- 48 tilesets have an animation callback. The game then overwrites some tiles with frames from other PNGs (`src/tileset_anims.c`).
- Time of day does not choose a palette file. The subject tints the loaded colours at run time (`gTimeOfDayBlend`), and PokeMap draws them untinted.
- The game forces colour 0 of the primary tileset's first palette to black, and index 0 is transparent in every tile.

In the pokeemerald checkout `core/load/tilesets.ts` resolves no palettes for its 75 tilesets, because that version declares them in a form the parser does not read. `secret_base/tiles.png` is missing there too. Palette rows are therefore not testable on it.

### GBC

| | PerfPlus | pokecrystal |
|---|---|---|
| maps; tilesets used | 391; 35 | 388; 35 |
| tile sheets; shared by 2+ tilesets | 30; 2 | 30; 2 |
| palette-map files; shared by 2+ tilesets | 30; 2 | 30; 2 |
| maps on the most used sheet; median | 57 (`house.png`); 7 | 57; 7 |

- **The two kinds of sharing differ.** `ruins_of_alph` lends its sheet and its palette map to 5 tilesets. `johto_modern.png` serves 2 tilesets with a palette map each, and `cave_palette_map.asm` serves 2 tilesets with a sheet each.
- **A tile has one palette choice**, stored by tile id in `gfx/tilesets/<name>_palette_map.asm` as one of eight names (GRAY to TEXT). A block cannot override it, and a GBC block cannot flip a tile. So the choice is shared by every block that uses the tile and every map on every tileset with that file.
- **The colours are not stored per tileset.** They are in nine files of `RGB` lines under `gfx/tilesets/`:

| File | Palettes | Who sees it (PerfPlus) |
|---|---|---|
| `bg_tiles.pal` | 42 | the 312 maps whose tileset has no palettes of its own |
| `house.pal` | 8 | 57 maps |
| `mansion_1.pal`, `mansion_2.pal` | 9 and 1 | 6 maps |
| `radio_tower.pal` | 8 | 6 maps |
| `ice_path.pal` | 8 | 5 maps (a sixth, INDOOR, uses `bg_tiles.pal`) |
| `battle_tower_inside.pal` | 8 | 4 maps |
| `pokecom_center.pal` | 8 | 1 map |
| `roofs.pal` | 27 map groups, 4 colours each | the 77 TOWN and ROUTE maps; 25 groups in use, 1 to 7 maps each |

- **Time of day picks the palette.** The map's `PALETTE_*` value and the clock give a row, and `data/maps/environment_colors.asm` turns the map's environment and that row into eight entries of `bg_tiles.pal`. Only 91 of the 391 maps can show more than one row (78 are `PALETTE_AUTO`, 13 `PALETTE_DARK`); the others look the same all day. The tilesets with their own files ignore the time.
- **One entry reaches many maps.** An entry of `bg_tiles.pal` can be seen on 116 maps in the median case and on 237 at most (entry 7). Entry 39 is seen on none. Editing the "house" colours is local; editing a colour of an ordinary tileset is not.
- **Roof colours sit on top.** On TOWN and ROUTE maps, colours 1 and 2 of ROOF come from the map group's lines in `roofs.pal`, one pair for morning and day and one for night. Editing the `bg_tiles.pal` value there would change nothing on that map.
- `MansionPalette1` holds entries that the game replaces: YELLOW comes from `mansion_2.pal`, WATER from entry 6 and ROOF from entry 8.
- 29 of PerfPlus's 30 sheets are 2-bit grey PNGs. `port.png`, used by 3 maps, is 8-bit RGBA, holds only the four greys, and has two extra chunks, `gAMA` and `sRGB`. In pokecrystal the same sheet is 2-bit grey, with other pixels.
- **Converting `port.png` does not change what the game gets.** On a scratch copy, `encodeGrayPng(readShadesPng(...))` gave the same 6,144 shades, and `rgbgfx` 0.6.1, called as the Makefile calls it for this file, gave the same 1,536 bytes of `.2bpp` for both files.
- Reuse: 3,447 tiles are drawn by some block, 1,988 of them by two or more.
- **856 of those 3,447 tiles cannot be picked in the block editor today.** `loadGbcReservedTiles` (`core/blockEdit/gbcSheet.ts`) marks 32 tile ids that roofs and animations write to, and applies them to every tileset. That is right for choosing a free slot, and too strict for editing pixels: each tileset has its own animation list, and roofs are swapped only on some tilesets, so an id replaced in one tileset can be ordinary art in another. `engine/tilesets/tileset_anims.asm` replaces water with frames from another image and scrolls some other tiles from the sheet's own pixels.
- **Nothing drops the colour tables from memory.** `GbcProject.paletteTables()` (`core/gbc/project.ts`) is read once and not cleared by `setTilesetOverlay` or by a commit.

## Behaviour both rows share

### Opening the window

- "Edit pixels" is a button beside the tile picker in `ui/shared/BlockEditorDialog.tsx`. It opens on the tile picked in the sheet, or on the tile of the current square when none is picked (writer).
- The picker ignores clicks on a reserved GBC tile, and keeps doing so for placing. Such a tile is reached through its square, or in the pixel window, whose own sheet view lets the person choose any tile that has pixels (P13).
- The window is modal and sits above the block editor. The block editor keeps its unapplied draft.
- On GBA a tile number belongs to the primary or the secondary sheet. The window opens the right one, says which tileset it is, and shows the palette of the square it came from. The person can view the tile under any palette; that changes the view only.

### Staging, undo and leaving (P9, P10)

- One undo entry is one stroke, one fill, one line, one rectangle, one flip or rotation, one swatch change or one palette choice. A drag on a colour slider is one entry, taken on release.
- An entry records only what it changed: pixels, colours or palette choices, before and after.
- Ctrl+Z and Ctrl+Y inside the window act on this stack and never reach the map's.
- Closing with unsaved edits asks: Save, Discard or Keep editing. Closing the tab uses `useBeforeUnloadGuard` (`ui/shared/useBeforeUnloadGuard.ts`).
- An edit that ends where it started is not an edit. Save is disabled when nothing differs from the disk.

### A map with unsaved changes, or a staged block edit (P11)

- **Unsaved map changes do not block a save.** Pixels and colours change no block id, size, event or file that a map session holds.
- **A staged block edit blocks a save only when it holds the same file.** `requireTilesetOwnership` (`server/blockEditOwnership.ts`) decides this, called with an empty map name so that no map is exempt, not even the one the window was opened from. The refusal is the existing `NOT_OWNER`, which names the map.
  - GBA: it cannot happen. A block edit writes only `metatiles.bin` and `metatile_attributes.bin`.
  - GBC: a block edit with a palette set to Local or All stages the palette map, and Local may also stage the sheet.
- The person learns this on opening, not on saving: the part whose file is held is read-only and names the map to save or discard first. The other parts stay editable.
- A block edit that was undone does not hold its files. If a pixel save happens in between, the existing baseline check refuses the redo with `FILE_CHANGED` instead of putting old bytes back.
- The block editor's own open draft survives a save. Because the sheet and palette map are part of its revision, it must read its revision again after the window saves, or its OK would be refused as `STALE`.

### Before saving: what the dialog shows (P2)

`TilesetSaveDialog` **(new)** shows, in this order:

1. **Every map that uses the tileset**, in full, in a scrolling list with a count. It is never shortened to "and N more". The maps that draw a changed tile or colour come first and are marked. A shared file adds the maps of the other tilesets on it, and the dialog names those tilesets. For a GBC colour, the list also holds every map that can show the colour at any time of day, with or without Flash, on whatever tileset.
2. **Each changed tile**, before and after, in every orientation the blocks use. A tile used only flipped is labelled so.
3. **Every block that draws a changed tile**, before and after, drawn by the hub as the game draws it, flips and palettes included, with the number of blocks. The images load a page at a time; the count is always complete.
4. **Warnings**, see "Tiles the game replaces", and the format change when `port.png` is converted (P15).
5. **The files** that will be written, and one sentence: saving writes them at once, and the map's Undo does not cover it.

While editing, the pixel tab already shows how many blocks and maps draw the tile, and a small preview in the orientations in use, so that a person drawing a flipped tile sees it.

### Tiles the game replaces (P13)

- GBC: a tile id in `loadGbcReservedTiles` gets "The game may replace this tile while it runs". On the tilesets that swap roofs, PokeMap draws the roof tiles from the map group's roof image (`roofSwappedTiles`, `core/gbc/render/map.ts`), so an edit of the sheet's roof tiles does not show on those maps.
- GBA: a tileset with a `.callback` in `headers.h` gets "This tileset has animated tiles; the game overwrites some of them". PokeMap does not know which ones.
- The animation frames and roof images are other PNG files and are not edited by these rows (P17).

### What a commit clears (P12, the standing rule on caches)

| Cache | Where | After a commit |
|---|---|---|
| tileset cache | `core/project.ts`, `core/gbc/project.ts` | cleared by setting the same overlay again |
| usage relations | `core/blockEdit/usage.ts`, keyed on `tilesetGeneration` | rebuilt, because setting the overlay raises that number |
| rendered images | `pngCache` in `server/index.ts`; `renderCache` and `metatileCache` in `server/gbcRoutes.ts` | cleared through `OverlayState.clearCaches` |
| GBC colour tables | `paletteTables()` in `core/gbc/project.ts` | dropped by `forgetPalettes()` **(new)** |
| images in the browser | `ui/shared/tilesetVersion.ts` | the reply carries a raised tileset version, passed to `noteTilesetStamp` |
| map list, world view, warps, encounters, symbols | both hubs | not affected; GBC's existing hook also drops warps and coverage, which is harmless |

`refreshTilesetFiles` **(new)** in `server/tilesetOverlay.ts` does the first three and raises the version. It runs after a failed write as well, since a failed rollback can leave changed files. Clearing all images follows today's practice; clearing by tileset is built only if it measures as a stall (Plan 3, Task 7).

## Contracts

The types live in `core/edit/tilesetArt.ts` **(new)**. Both families use them.

```ts
interface TilesetArtChange {
  map: string;                                                      // the map the window was opened on
  tiles: { sheet: string; index: number; pixels: string }[];        // 64 hex digits, row by row
  colours: { file: string; colour: number; rgb5: [number, number, number] }[];
  tilePalettes: { file: string; tile: number; name: string }[];     // GBC only
}

interface TilesetArtPlan {
  files: AtomicEntry[];     // core/write/atomic.ts; empty when refused
  refusals: Refusal[];      // core/write/guards.ts
  report: TilesetArtReport; // maps, tiles with orientations, blocks, warnings
}
```

- The change holds the **result**, not the strokes. The hub needs no drawing code, and undo stays in the browser.
- `index` is the tile's position in the sheet. `colour` is the colour's position in its file, counted from 0 over the whole file. `tile` is a GBC tile id.
- `sheet` and `file` must be art files of the named map, as the project resolves them. Anything else is refused `UNKNOWN_FILE`, so a request can never name a path of its own (D25).
- A planner is pure. It reads from disk, changes only the named tiles, colours and names (and, for P15, the PNG format of the sheet), decodes its own output with the project's loaders, and refuses `GENERATED_UNREADABLE` unless the result is exactly the source plus the change.
- A file whose bytes or decoded content come out equal is left out of the set (trap 11).

| Refusal | When |
|---|---|
| `NOT_OWNER` | a staged block edit holds the file; names the map (exists) |
| `STALE` | a source file or the project folder is not the one the window opened on (exists) |
| `PLAN_CHANGED` | the plan's fingerprint no longer matches at commit (exists in `server/mapCreateRoutes.ts`) |
| `UNKNOWN_FILE` **(new)** | the file is not an art file of this map |
| `SHEET_FORMAT` **(new)** | the sheet is not in a form PokeMap writes: GBA, not an indexed PNG of depth 4 or 8, or an index above 15; GBC, neither 2-bit grey nor an RGBA image that `readShadesPng` accepts |
| `BAD_VALUE` | a pixel, colour, tile or palette name out of range (exists) |
| `broken-path` | the tileset's path leaves the project (D25; exists in `server/brokenComponents.ts`) |
| `GENERATED_UNREADABLE` | the planner's own check failed (exists) |

On `STALE` the edits stay on screen, and the person chooses between keeping the window open and reloading, which drops them.

### Routes

One module, `server/tilesetArtRoutes.ts` **(new)**, mounted by both handlers (D23a), with bodies read by `jsonBody` and names by `decodeSegment` (`server/http.ts`, D23b).

- `GET /api/tileset-art/:map`: the sheets as indices with their tile numbers, the palettes as resolved colours, the palette map (GBC), the use of each tile, the files held by a block edit, and `base`. `base` covers the project folder and the bytes of each art file. Row 7a-4 returns the resolved colours only, which is all the pixel tab needs. Row 7b-4 adds the source of each colour, which on GBC needs `paletteSource.ts` from row 7b-2.
- `POST /api/tileset-art/plan` with the change and `base`: refusals, report, files and `planFingerprint` (`core/write/atomic.ts`). It never writes.
- `POST /api/tileset-art/blocks` with the change and a list of block ids: one before and one after image per block.
- `POST /api/tileset-art/commit` with the change, `base` and the fingerprint. In one synchronous step: check the owners, plan again, compare, `writeFilesAtomically`, refresh the caches. The reply carries `tilesetVersion`, `tilesetInstance` and the new `base`, which the next save in the same window uses.

**Until the palette rows are merged**, a change with a non-empty `colours` or `tilePalettes` is refused `BAD_VALUE`, saying that palette edits are not supported yet. It is never ignored silently, and nothing is written, not even the pixels sent with it. The planners refuse it from row 7a-3 until row 7b-3 teaches them to write it. The `plan`, `blocks` and `commit` routes refuse it from row 7a-4 until row 7b-4, because only then does a commit also drop the GBC colour tables.

Block and tile use is read through the overlay and the staged grids, so a block that was edited but not saved counts as it looks now.

## Row 7a: tile pixels

### The editor

`ui/shared/PixelEditor.tsx` **(new)** draws one region of an indexed image and returns the changed indices. It takes the image (width, height, depth, indices), the region, a list of colours, which index is transparent if any, and the number of usable indices. For a tileset the region is one 8x8 tile. The tools are pure functions in `ui/shared/pixelTools.ts` **(new)**.

- Tools as P5. The eraser paints index 0: transparent on GBA and colour 0 of the palette on GBC, where nothing is transparent. The button says which.
- Flip works horizontally and vertically; rotate turns by 90 degrees. Both act on the whole tile and change its pixels, not the blocks' flip flags, and the hint says so.
- Pixels are drawn on a canvas. Every tool also works from the keyboard: arrow keys move a cell cursor and Enter applies the tool.

### GBA

- 16 colours per tile. On an 8-bit sheet the same 16 indices are offered, since the build drops the rest. Indices past the end of the sheet's `PLTE` are not offered, because `encodeIndexedPng` refuses an index with no `PLTE` entry and P14 keeps the `PLTE` as it is; no sheet of the subject's tilesets is affected today.
- Written by `encodeIndexedPng` (row 6a), keeping the source's depth, palette and extra chunks.
- **`encodeIndexedPng` covers depth 4 and 8 only**, and so does `readIndexedPng` (`core/load/png.ts`), which it reads with. That is enough here: every GBA tile sheet is one or the other. A 2-bit indexed PNG needs both functions extended. **Plan 15b's row 15-5a does that**, since 15b's W1 and its image tests already ask for depth 2. Row 6a is merged, so 15-5a shrinks to this extension; it is not dropped. No row of this spec needs it. GBC's 2-bit sheets are grey, not indexed, and have their own writer.
- A tile past the part of the sheet that the layout loads has no tile number and is not offered.

### GBC

- 4 colours per tile, shown in the map's real palette for the chosen time. The file stores shades, which `readShadesPng` (`core/gbc/load/png.ts`) reads with white as 0.
- Written by `setSheetTiles` **(new)** in `core/blockEdit/gbcSheet.ts`: the loop `copySheetTile` already has, given pixels instead of a second tile. It re-encodes a 2-bit grey sheet with `encodeGrayPng` and keeps every other chunk.
- **`port.png` is converted on its first edit (P15).** The rule goes by format, not by file name: a sheet that `readShadesPng` accepts as RGBA.
  - `setSheetTiles` returns the plain output of `encodeGrayPng`, with the edited pixels in it. Size and all other pixels stay. The old `gAMA` and `sRGB` chunks are dropped, so the file has the same form as `encodeGrayPng` gives any sheet (writer).
  - Only a save that changes a pixel of the sheet converts it. Opening the window, a palette edit, or an edit that ends where it started leaves the file alone.
  - The pixel tab and the save dialog say: "port.png is an RGBA image. Saving rewrites it as 2-bit grey, like the other tilesets." The planner puts it in the report's warnings.
  - Undo followed by another save brings the old pixels back, not the old format. The dialog's sentence is shown before the first save for that reason.
  - An RGBA sheet with a colour other than the four greys, or with transparency, is refused `SHEET_FORMAT` and shown read-only. It is never rounded.
  - `copySheetTile` keeps refusing RGBA, so a block edit that needs a tile copy on this sheet works only after the conversion (writer).

## Row 7b: palettes

### The editor

`ui/shared/PaletteEditor.tsx` **(new)** shows a list of palettes with 4 or 16 swatches. The chosen swatch has three native sliders from 0 to 31, the resulting colour, and its number: BGR555 on GBA, `RGB r,g,b` on GBC. There is no 24-bit picker, since it would show colours the hardware cannot. A swatch can be read-only with a reason.

The pixel tab uses the edited colours at once, and the palette tab shows the current tile.

### GBA

- The window shows the 13 slots as the map loads them: the primary tileset's files below the split, the secondary's above. Slots a layout does not load are not shown, because an edit there would change nothing on this map.
- The report counts a map only when its layout loads that slot from that file. For `gTileset_General` slot 6 that leaves out the maps on the smaller split.
- A changed colour is written as three multiples of 8, the form W12f asks for. A colour whose 5-bit value did not change keeps its digits, so the many colours in other forms are not rewritten.
- Colour 0 is editable and labelled "transparent in tiles".
- A swatch past the count that a short `.pal` declares is read-only: the file does not hold it.
- Written by `encodeJascPal` (row 6a).

### GBC

**Finding the colour to write.** Each of the 32 colours on screen has one source, a file and a position in it. `core/gbc/load/paletteSource.ts` **(new)** answers it for a map, a time and Flash, by the same steps as `resolveFromTables` (`core/gbc/load/palette.ts`): the tileset's own file, or the entry that the environment table names, then the roof lines on top. The Mansion replacements and the Ice Path exception are part of it. A swatch names its source, for example "bg_tiles.pal, entry 13 (day)" or "roofs.pal, group 24, night".

**Time.** The tab has Morning, Day and Night, and on `PALETTE_DARK` maps "Dark, no Flash", without which entries 24 to 31 could not be reached. On a map that does not follow the clock it says so.

**Who else shows it.** `gbcMapsShowingColour` **(new)** in the same file lists the maps that reach a colour at any clock time, with and without Flash. The warning stands beside the swatch before the edit, for example "Shown on 117 maps, on 18 tilesets", and the save dialog lists them all.

**Each tile's palette choice.** A list of the eight names for the current tile. It is written by `patchGbcPaletteMap` (`core/blockEdit/gbcPatch.ts`), which changes one name and nothing else. The tile keeps its choice on every tileset that shares the palette-map file, and the editor names them. The block editor's own Palette control stays, "All" included (P16), and stages the same change with a map. The two cannot overwrite each other: a palette map held by a staged block edit is read-only here (P11).

**Writing colours.** `patchGbcPalette` **(new)** in `core/gbc/write/palPatch.ts` finds the `RGB` calls with `scanCalls` (`core/gbc/load/asm.ts`) and replaces the changed arguments with `spliceArg` (`core/gbc/write/asmSplice.ts`). Files differ in shape: `bg_tiles.pal` has four colours on a line, `house.pal` one. Numbers keep two digits, since the files write `07`. Comments, spacing and line endings stay.

**Not edited:** `environment_colors.asm`, which decides who uses which entry, and the sprite and town-map palettes.

## What Plan 15b shares

| Part | File | Built by |
|---|---|---|
| Indexed PNG writer, depth 4 and 8 | `core/write/indexedPng.ts` | row 6a, merged (#173) |
| Its extension to depth 2 | `core/write/indexedPng.ts`, `core/load/png.ts` | Plan 15b's row 15-5a |
| JASC `.pal` writer | `core/write/pal.ts` | row 6a, merged (#173) |
| Tools and their undo entries | `ui/shared/pixelTools.ts` **(new)** | row 7a-1 |
| Pixel editor | `ui/shared/PixelEditor.tsx` **(new)** | row 7a-1 |
| Palette editor and 5-bit conversion | `ui/shared/PaletteEditor.tsx`, `ui/shared/rgb5.ts` **(new)** | row 7b-1 |

Rows 7a-1 and 7b-1 are the same work as Plan 15b's row 15-7a, minus its PNG import. Whichever plan is cut into cards first builds them, and the planner drops them from the other. These files know nothing about tilesets, maps, town maps or the family.

`encodeIndexedPng` takes the palette to write, so both rules fit the one writer: the tileset planner always passes the source's own `PLTE` (P14), and only 15b's town-map planner may pass a changed one (W12e).

Not shared: the planners, routes, window and save dialog of this spec. Plan 15b stages its art in its own op list (W2) and saves through its own dialog.

**What must not block issue #54** (opening other PNGs, later work): the pixel editor takes any width, height and region, and depths 2, 4 and 8; the writers take any indexed image of depth 4 or 8, and of depth 2 once 15-5a has extended them (the subject has 11 such files, all fonts); the 128-pixel width and 8x8 tile are values the tileset window passes in, not constants of the shared files. No file picker, search for PNGs or general route is built now.

## Rows

Every row is one change. High rows carry mutation checks. "After" lists what must be merged first.

| Id | What | Files | Tier | Tests | After |
|---|---|---|---|---|---|
| 7a-1 | Pixel editor and tools, generic | `ui/shared/pixelTools.ts`, `ui/shared/PixelEditor.tsx` **(new)**; `ui/styles/editors.css` | Medium | `packages/ui/test/shared/pixelTools.test.ts`, `packages/ui/test/shared/PixelEditor.test.tsx` **(new)** | - |
| 7a-2 | Use of art files, both families: maps and tilesets per sheet, and blocks, orientations and maps per tile, through overlay and staged grids | `core/blockEdit/artUsage.ts` **(new)**; `core/blockEdit/usage.ts` (exports what it shares) | High (a missing map would fail no check) | `packages/core/test/blockEdit/artUsage.test.ts` **(new)**, `packages/core/test/blockEdit/usage.test.ts` | - |
| 7a-3 | Pixel planner, both families, with the conversion of an RGBA GBC sheet | `core/edit/tilesetArt.ts`, `core/gbc/edit/tilesetArt.ts` **(new)**; `core/blockEdit/gbcSheet.ts`; `core/load/tilesets.ts` (reads whether a tileset has a `.callback`) | High (subject writes) | `packages/core/test/edit/tilesetArt.test.ts`, `packages/core/test/gbc/edit/tilesetArt.test.ts` **(new)**, `packages/core/test/blockEdit/gbcSheet.test.ts`, `packages/core/test/load` | 7a-2 |
| 7a-4 | Routes (resolved colours only, palette changes refused), owner check and cache refresh | `server/tilesetArtRoutes.ts` **(new)**; `server/tilesetOverlay.ts`, `server/index.ts`, `server/gbcRoutes.ts`, `server/gbcEditRoutes.ts` | High (subject writes, ownership) | `packages/server/test/tilesetArtRoutes.test.ts` **(new)**, `packages/server/test/tilesetOverlay.test.ts` | 7a-3 |
| 7a-5 | The window, its save dialog and "Edit pixels" in the block editor | `ui/shared/TilesetArtDialog.tsx`, `ui/shared/TilesetSaveDialog.tsx`, `ui/shared/useTilesetArt.ts` **(new)**; `ui/shared/BlockEditorDialog.tsx`, `ui/shared/blockEditor/useBlockEditor.ts` | High (save and discard) | `packages/ui/test/shared/TilesetArtDialog.test.tsx`, `packages/ui/test/shared/TilesetSaveDialog.test.tsx` **(new)**, `packages/ui/test/shared/BlockEditorDialog.test.tsx`, `packages/ui/test/shared/useBlockEditor.test.tsx` | 7a-1, 7a-4 |
| 7b-1 | Palette editor and 5-bit conversion, generic | `ui/shared/rgb5.ts`, `ui/shared/PaletteEditor.tsx` **(new)**; `ui/styles/editors.css` | Medium | `packages/ui/test/shared/rgb5.test.ts`, `packages/ui/test/shared/PaletteEditor.test.tsx` **(new)** | - |
| 7b-2 | GBC: the source of each colour, the maps that show it, and the `RGB` line writer | `core/gbc/load/paletteSource.ts`, `core/gbc/write/palPatch.ts` **(new)**; `core/gbc/load/palette.ts` (keeps the file paths it resolves) | High (parsing, subject writes) | `packages/core/test/gbc/load/paletteSource.test.ts`, `packages/core/test/gbc/write/palPatch.test.ts` **(new)**, `packages/core/test/gbc/load/palette.test.ts` | - |
| 7b-3 | Colours and palette choices in the planners; maps per palette file and slot | `core/edit/tilesetArt.ts`, `core/gbc/edit/tilesetArt.ts`, `core/blockEdit/artUsage.ts`, `core/gbc/project.ts` (`forgetPalettes`) | High (subject writes) | the tests of 7a-2 and 7a-3, `packages/core/test/gbc/project.test.ts` | 7a-3, 7b-2 |
| 7b-4 | The palette tab; colours, their sources and palette choices through routes and save dialog | `server/tilesetArtRoutes.ts`, `server/gbcRoutes.ts`, `ui/shared/TilesetArtDialog.tsx`, `ui/shared/TilesetSaveDialog.tsx`, `ui/shared/useTilesetArt.ts` | High (subject writes) | the tests of 7a-4 and 7a-5 | 7a-5, 7b-1, 7b-3 |

**Order.** Row 6a is merged (#173). 7a-1, 7a-2, 7b-1 and 7b-2 can start at once. Then 7a-3, 7a-4, 7a-5, which delivers pixel editing in both families. Then 7b-3 and 7b-4.

**What the tests must show.**

- 7a-1: each tool against a hand-written grid, at region edges and corners; every tool followed by undo gives the source; four rotations and two flips give the source; a drag is one entry; the keyboard path.
- 7a-2: a primary tile drawn by a secondary's metatiles; a sheet shared by two tilesets; a GBC sheet whose tilesets have different palette maps; a tile used only flipped; a staged block edit that adds and one that removes a use; a border-only use. The totals above for the subject and PerfPlus are recounted by a separate, plain loop.
- 7a-3 and 7b-3: the output decodes to exactly the change, for indexed sheets at depth 4 and 8 and for 2-bit grey sheets; the `PLTE` keeps its bytes, also when it equals the `.pal`; an unchanged file is absent; every refusal, including palette changes in 7a-3; a path that is not the map's.
- 7a-3, the conversion (P15): one changed pixel in an RGBA sheet gives a 2-bit grey PNG of the same size whose shades differ in that pixel only; the report carries the warning; no pixel change gives no file; a second edit of the converted sheet is an ordinary one, without the warning; a fifth grey, a colour and a transparent pixel are each refused. On PerfPlus, the real `port.png` is planned in memory. Mutation checks: the conversion skipped, the warning dropped, an unchanged RGBA sheet planned.
- 7a-3, the build check (P15): on two scratch clones of PerfPlus, one untouched and one with `port.png` converted but no pixel changed, the `build-check` skill passes and the two ROMs are equal byte for byte. The row's report records it.
- 7a-4: a plan that never writes; `plan`, `blocks` and `commit` each refuse a non-empty `colours` and a non-empty `tilePalettes`, with nothing written; `NOT_OWNER` for the same map and for another; a commit with dirty maps that keeps their sessions and undo; redo of a block edit after a commit is `FILE_CHANGED`; the next map image is new in both families, and after 7b-4 for a colour in `bg_tiles.pal`; a failed write still refreshes.
- 7a-5: the format warning shows in the pixel tab and the save dialog for an RGBA sheet, and is gone after the save; the three ways to leave; the block draft and its OK survive a save; a held file is read-only and names the map; the map list is complete with 230 maps; undo after a save.
- 7b-1: all 32 values convert to 8 bits and back; one entry per slider drag; a read-only swatch.
- 7b-2: for every map, time and Flash state, reading the colour at its source equals `resolveFromTables`. This is the oracle, and it covers roofs, Mansion and Ice Path. Changing one colour leaves every other byte equal, for both line shapes, with LF and CRLF.

## Acceptance

- Every row's tests pass, with recorded mutation checks for the High rows.
- The corpus gates (`packages/core/test/write/corpus.test.ts`, `packages/core/test/gbc/write/writeGate.test.ts`) cover tile sheets, both kinds of `.pal` and palette maps: planning no change writes nothing, and one change decodes to exactly that change.
- Rows 7a-5 and 7b-4 each end with a live check on scratch clones of both subjects: edit a tile that some block flips (GBA), edit a pixel (GBC), see the save dialog name the maps, save, and see a second map on the tileset change without a page reload. 7b-4 adds a tile's palette choice (GBC), a GBA colour, a `bg_tiles.pal` colour at night and a roof colour.
- Row 7a-5's live check also edits one pixel of `port.png` on the PerfPlus clone: the dialog announces the conversion, the file on disk is 2-bit grey afterwards, a map that uses it shows the edit, and the clone builds.
- Both clones still build (D29): `make` for GBC, `make modern` for GBA.
