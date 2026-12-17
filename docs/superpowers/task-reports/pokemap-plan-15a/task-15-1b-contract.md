## CONTRACT (the API the tests pin and the implementation must provide)

Spec for background (do NOT read it whole): `docs/superpowers/specs/2026-12-09-pokemap-plan-15a-town-map-view-design.md` rulings R1, R5-R8, R11 (lines 71-81). Two spec statements are WRONG and this contract overrides them: (a) the 4,096-byte `.bin` files are NOT 32x32 u16 entries (that would be 2,048 bytes); the real ones are 64x64 **u8 affine** tile indices; (b) the `.pal` colours are not indexed by the raw PNG index: the game loads the `.pal` at palette slot 112 (`BG_PLTT_ID(7)`), and the real `map.png` uses indices 113..140 with a 32-colour `.pal`, so the loader derives a `palBase`.

All new code is under `packages/core/src/`. Imports use the `.js` suffix. Source and test files are CRLF.

### `regionMap/types.ts` (APPEND to the existing file; do not change existing exports)

```ts
export type FindingCode = /* existing members */ | "GRID_SIZE_UNRESOLVED" | "GRID_SHAPE" | "ENTRY_TABLE_SHAPE"
  | "ART_SHAPE" | "ART_PAL_MISSING" | "ART_PNG_UNREADABLE" | "ART_PAL_UNREADABLE" | "ART_PAL_RANGE" | "ART_PAL_OFFSET"
  | "FOOTPRINT_MISMATCH" | "SECTION_NO_GRID" | "GRID_ID_NOT_IN_JSON" | "MAP_SECTION_NOT_IN_JSON" | "UNSUPPORTED_SHAPE";
export interface Rect { x: number; y: number; w: number; h: number }
export interface ArtRef { stem: string; png: string; pal: string; bin: string; widthPx: number; heightPx: number; palBase: number }
export interface RegionMapItem {
  id: string; label: string; kind: "section" | "landmark" | "flypoint";
  rect: Rect | null; point: { x: number; y: number } | null;   // page pixels
  detail: Record<string, unknown>;
}
export interface RegionMapPage { id: string; label: string; widthPx: number; heightPx: number; art: ArtRef | null; items: RegionMapItem[] }
export interface FileSource {
  path: string; kind: "grid-header" | "entry-table" | "art" | "unsupported-shape";
  liveness: Liveness; rawSha256: string;
  items: { name: string; detail: Record<string, string | number | null> }[];
}
export interface RegionMapModel { family: "gba" | "gbc"; pages: RegionMapPage[]; sources: Array<RegionMapSource | FileSource>; findings: RegionMapFinding[] }
```

### `regionMap/gridParse.ts` (pure functions on text)

```ts
export function parseDefines(text: string): Map<string, number>;
export interface GridDecl { name: string; elementType: string; dims: string[]; layers: { label: string | null; rows: string[][] }[]; line: number; error: string | null }
export function parseGridDecls(text: string): GridDecl[];
export interface Grid { name: string; elementType: string; layers: { label: string | null; cells: string[][] }[]; rows: number; cols: number; line: number }
export type ResolvedGrid = { ok: true; grid: Grid } | { ok: false; code: "GRID_SIZE_UNRESOLVED" | "GRID_SHAPE"; message: string };
export function resolveGrid(decl: GridDecl, defines: Map<string, number>): ResolvedGrid;
export interface Footprint { section: string; x: number; y: number; w: number; h: number; cells: number; layers: number[] }
export function gridFootprints(grid: Grid): Footprint[];
export interface EntryRow { section: string; x: number; y: number; width: number; height: number; nameRef: string; line: number }
export interface EntryTable { name: string; line: number; rows: EntryRow[]; badRows: { line: number; text: string }[] }
export function parseEntryTables(text: string): EntryTable[];
export function isGeneratedHeader(text: string): boolean;
export function parseOneDimLists(text: string): { name: string; line: number }[];
```
Rules:
- `parseDefines`: `#define NAME <expr>` where expr is an integer expression: decimal or `0x` hex literals, previously defined names, `+ - * /`, parentheses; a trailing `//` or `/* */` comment is ignored. Function-like macros (`#define F(a) ...`), strings and expressions with an unknown name are absent from the map. A later define of the same name wins.
- `parseGridDecls`: finds `[qualifiers] TYPE NAME[d1][d2] = {` (2 dims) and `NAME[d1][d2][d3] = {` (3 dims) anywhere in the text (outside `//` and `/* */` comments). `elementType` = the identifier immediately before NAME (e.g. `u16`, `mapsec_u8_t`). `dims` = the raw trimmed text of each bracket. `line` = 1-based line of NAME. Body: 2-D = rows of `{...}` groups of comma-separated cell tokens (trimmed text, e.g. `MAPSEC_A`, `0`); one layer with `label: null`. 3-D = layer groups, each optionally prefixed by a designated initialiser `[LAYER_X] =` (label = `LAYER_X`, else null) holding row groups. Trailing commas allowed. Unbalanced braces, a row where a layer is expected, or a layer where cells are expected: `error` is a non-null message and `layers` is `[]`. Declarations with 1 dimension, or whose type is `struct RegionMapLocation`/`RegionMapLocation`, are not returned.
- `resolveGrid`: a dim token is an integer literal, a name resolvable through `defines`, or a simple expression of those. 2-D dims are `[rows][cols]`; 3-D are `[layers][rows][cols]`. Rows or cols unresolved: `GRID_SIZE_UNRESOLVED` (message names the unresolved token). The layers dim may be unresolved (`LAYER_COUNT` is an enum, not a define): the layer count is then the body's. A resolved layers dim that differs from the body, a body row count different from rows, or any row whose cell count differs from cols: `GRID_SHAPE`. `decl.error` non-null: `GRID_SHAPE` with that message. `Grid.rows`/`cols` are the resolved numbers.
- `gridFootprints`: per section, the bounding box (in cells) of all its cells over ALL layers. A cell is "none" when it is `MAPSEC_NONE` or the literal `0`. `cells` = how many cells carry it (all layers), `layers` = ascending layer indices where it occurs. Order of the result: first appearance scanning layer, then row, then column.
- `parseEntryTables`: finds `[static] [const] [struct] RegionMapLocation NAME[] = {`, then rows `[MAPSEC_X] = { x, y, w, h, nameRef },` (whitespace free, a row may span lines, an end-of-line `//` comment is ignored). Numbers are decimal integers (optionally negative). `nameRef` is the 5th field's text. A row whose first four fields are not integers, or that has fewer than five fields, is not a row: it goes into `badRows` with its 1-based `line` and its trimmed source text. `line` of the table = line of NAME.
- `isGeneratedHeader`: true when `DO NOT MODIFY THIS FILE` (any case) appears in the first 10 lines.
- `parseOneDimLists`: one-dimensional array definitions `NAME[...] = {` (the bracket may hold any text, e.g. `[]`, `[MAP_HEIGHT * MAP_WIDTH]`) whose NAME starts with `sRegionMap` or contains `Section`, excluding `RegionMapLocation` tables. Result in file order.

### `regionMap/compose.ts`

```ts
import type { RGB } from "../model/types.js";
export interface Raster { width: number; height: number; data: Uint8ClampedArray } // RGBA
export interface TilemapLayout { kind: "text16" | "affine8"; tilesWide: number; tilesHigh: number }
export function tilemapLayoutFor(byteLength: number): TilemapLayout | null;
export function derivePalBase(indices: Uint8Array, palLength: number): { palBase: number } | { error: string };
export type ComposeResult = { ok: true; raster: Raster } | { ok: false; code: "ART_SHAPE" | "ART_PNG_UNREADABLE" | "ART_PAL_RANGE"; message: string };
export function composeTilemapArt(input: { png: Buffer; pal: RGB[]; bin: Buffer; palBase?: number }): ComposeResult;
```
- `tilemapLayoutFor`: 2048 -> `{text16, 32, 32}`; 4096 -> `{affine8, 64, 64}`; 1200 -> `{text16, 30, 20}`; anything else null.
- `text16`: little-endian u16 per tile position, row-major: tile index = bits 0-9, h-flip = bit 10, v-flip = bit 11, palette bank = bits 12-15. `affine8`: one byte per position = the tile index; no flips.
- Image: `readIndexedPng` (`../load/png.js`). Tile t of the PNG is at tile column `t % (png.width/8)`, tile row `floor(t / (png.width/8))`, 8x8 pixels, row-major. A tile index at or beyond the PNG's tile count: `ART_SHAPE`. Output raster = `tilesWide*8` x `tilesHigh*8`.
- Colour of a pixel with PNG index `i`: `pal[i - palBase]` (default `palBase` 0), alpha 255; except that index 0 with `palBase > 0` is `pal[0]` (index 0 is the transparent/backdrop slot of the game's palette bank 0; the real Hoenn art mixes index 0 with indices 113..140). Only for a 4-bit PNG (IHDR bit depth, byte 24 of the file, equals 4) with `text16` tilemaps the bank is added first: `pal[bank*16 + i - palBase]`; 8-bit PNGs ignore the bank bits. The PNG's own PLTE is never used for colour. An index outside the palette after the shift: `ART_PAL_RANGE`. An unreadable PNG: `ART_PNG_UNREADABLE`. A `bin` length with no layout: `ART_SHAPE`.
- `derivePalBase(indices, palLength)`: `max < palLength` -> `{palBase: 0}`; else `base = floor(min/16)*16` and, when `max - base < palLength`, `{palBase: base}`; otherwise `{error}`. `min`/`max` are over the NON-ZERO pixels of the PNG (index 0 is ignored; with no non-zero pixel the result is `{palBase: 0}`).

### `load/regionMap.ts` (EXTEND; keep `loadGbaRegionMapSources` and `sourceLiveness` as they are)

```ts
export function loadGbaRegionMap(root: string): RegionMapModel;
export function renderGbaRegionMapPage(root: string, page: RegionMapPage): ComposeResult | null; // null when page.art is null
```
Never throws on a bad file, never writes. `family` is `"gba"`. `sources` = the 15-1a sources (unchanged, same order), then `FileSource`s in this order: grid-header, entry-table, art, unsupported-shape, each group sorted by `path` (plain `<` on the string). `findings` = the 15-1a findings, then the new ones.

Discovery (all paths project-relative, `/`):
1. `.c` files: every `src/*.c` (not recursive), read once. For each, `#include "data/region_map/<file>"` lines are recorded (a header is **included** by every .c that has such a line) and the .c's `parseDefines` kept.
2. Headers: every `src/data/region_map/*.h`. A header with `isGeneratedHeader` true is skipped entirely (no source, no finding). Others: `parseGridDecls` (grids), `parseEntryTables` (tables), `parseOneDimLists`. Also `parseEntryTables` runs on every `src/*.c`.
3. Liveness: a grid/entry header is `included` when some `src/*.c` includes it, else `unreferenced`. A table found in a `src/*.c` file has liveness `built`. When there is no readable `src/*.c` at all, headers are `unknown`.
4. Grid defines: the defines of the including .c (the first by file name when several include it). A header no .c includes uses the defines of the first (by file name) .c that includes any other grid header of the directory; none -> `{}` (so it resolves only literal sizes).
5. Each resolved grid is a `grid-header` source item `{ name, detail: { elementType, layers, rows, cols } }`; an unresolved one has `layers/rows/cols` null and a finding (`GRID_SIZE_UNRESOLVED` or `GRID_SHAPE`, severity `defect`, `path` = the header, `fix` names the define to add or the shape to fix). A header with no grid declaration still gets a source if it has tables; a header with nothing is not listed.
6. `entry-table` source: one per file holding >= 1 table; items `{ name, detail: { rows: n, badRows: m } }`; `ENTRY_TABLE_SHAPE` (defect) per table with bad rows, naming the first bad line.
7. `unsupported-shape` source: one per file holding `parseOneDimLists` results, items `{ name, detail: { line } }`, plus one `UNSUPPORTED_SHAPE` finding (severity `finding`) per such list, message containing the name.
8. Pages: one per **included** resolved grid, in order of header `path` then declaration line. `id` = the grid name. `label`: strip a leading `s`, then remove a leading `RegionMap_MapSectionLayout` or `RegionMapSections`, then one leading `_`; the remainder, or `Main` when empty (so `sRegionMap_MapSectionLayout_Hoenn` -> `Hoenn`, `sRegionMapSections_Sevii123` -> `Sevii123`, `sRegionMap_MapSectionLayout` -> `Main`); a name matching neither prefix keeps itself minus the leading `s`.
9. Items: one `kind: "section"` per `gridFootprints` entry, `id` = the section name, `label` = the section name, `point: null`. Cell -> pixel: `px = (cell + origin) * 8` with origin = `MAPCURSOR_X_MIN`/`MAPCURSOR_Y_MIN` from the including .c's defines (0 when absent). `rect` = the footprint in pixels. `detail`: `{ footprintCells: Rect, entryCells: Rect | null, entryRectPx: Rect | null, layers: number[], cells: number, grid: string, nameRef: string | null }`. The entry comes from the table named `gRegionMapEntries` + (`_` + label, compared case-insensitively) -- `gRegionMapEntries` itself for label `Main` -- among the non-generated tables, row with the same `section`. No such table or row: `entryCells`, `entryRectPx`, `nameRef` null. When the row exists: `entryCells = {x,y,w,h}` from the row; `entryRectPx` is that rect in pixels when it differs from the footprint, else null; a difference also yields one `FOOTPRINT_MISMATCH` finding (severity `finding`, `path` = the file holding the table, message containing the section name).
10. Art: scan the directories `graphics/pokenav/region_map` and `graphics/region_map` (non-recursive); also `graphics/pokedex`, but there only sets whose stem file name contains `region_map` count, and those are listed only (never attached to a page, never validated). A **set** = a stem having both `<stem>.png` and `<stem>.bin`; `.pal` optional. Source `art`: `path` = the `.bin` path, `rawSha256` of the `.bin`, one item `{ name: stem path (no extension), detail: { png, pal (or null), bin, proof (e.g. "src/region_map.c:7", or null) } }`. Liveness: `included` when a string literal inside an `INCBIN*`/`INCGFX*` call in some `src/*.c` equals the stem plus any run of the suffixes `.gbapal .pal .png .8bpp .4bpp .1bpp .bin .lz .smol .smolTM .rl` (proof = first such `path:line`), `unreferenced` when none, `unknown` when no `.c` was readable.
11. Page art (sets from the first two directories only): a page of label L gets the set whose stem file name, lower-cased with `_` removed, contains L lower-cased (first by path); the label `Main` gets the stem named `map` in the same directory scan (first by path); none -> `art: null` and no finding. A matched set is validated: `.pal` missing -> `ART_PAL_MISSING`; unreadable `.pal` -> `ART_PAL_UNREADABLE`; unreadable PNG -> `ART_PNG_UNREADABLE`; `.bin` size with no layout -> `ART_SHAPE`; `derivePalBase` error -> `ART_PAL_RANGE` (all `defect`, `path` = the offending file); each yields `art: null` for that page only. On success `art = { stem, png, pal, bin, widthPx: tilesWide*8, heightPx: tilesHigh*8, palBase }`, and when `palBase !== 0` one `ART_PAL_OFFSET` finding (severity `finding`, message containing the number). Page `widthPx/heightPx` = the art's, or `8*(originX+cols)` x `8*(originY+rows)` without art.
12. Cross-file findings (severity `finding`; one finding per id; only when at least one JSON list of a `built` sections-json source has a non-null `idKey`; "JSON ids" = ids of the entries of all such lists):
    - `SECTION_NO_GRID`: a JSON id appearing as a cell in no grid of any header (included or not). `path` = the JSON.
    - `GRID_ID_NOT_IN_JSON`: an id (not `MAPSEC_NONE`/`0`) appearing in a grid of an **included** header but in no JSON id. `path` = that header; one finding per id (first header), first-appearance order.
    - `MAP_SECTION_NOT_IN_JSON`: each distinct string `region_map_section` found in `data/maps/*/map.json` (JSON.parse; an unreadable or invalid file is silently skipped) that is in no JSON id. `path` = `data/maps`; ascending order.
    In each message the id appears verbatim.
13. `renderGbaRegionMapPage(root, page)`: reads `page.art`'s png/pal/bin from `root`, `composeTilemapArt` with `art.palBase`; `null` for no art; a read failure is an `ART_PNG_UNREADABLE`-style `{ok:false}` result, never a throw.

### `core/test/helpers/testRoots.ts`
`COPY_ALLOW_LISTS.gba` gains `graphics/pokenav/region_map`, `graphics/pokedex` and `graphics/region_map` (so the scratch copy of a subject carries the art).

## Review amendments (15-1b review, S2-1 and S2-2)

- `FindingCode` gains `"SOURCE_UNREADABLE"` (defect, path = the file): a `src/*.c` or `src/data/region_map/*.h` that is listed but cannot be read is reported, not dropped (spec R11).
- The parsers never throw on pathological nesting: `{` nesting deeper than 16 makes the grid a `GRID_SHAPE` (`unbalanced braces`) defect, and expressions nested deeper than 64 levels (parentheses or unary minus) evaluate to unresolved.
- `#include` lines are matched on comment-stripped text.
