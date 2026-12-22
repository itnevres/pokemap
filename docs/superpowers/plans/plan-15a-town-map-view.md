# Plan 15a: Town map loaders and read-only view

Per-engine loaders for the in-game region map (GBA `src/data/region_map/`; Crystal's town map data and pokegear graphics) behind the adapter, and a fourth view in the shell that shows them read-only in both families. It first finishes the layout rules (the 1,024 px minimum width, the light theme removed, stylesheet tokens and split). It then starts with a measurement of both formats in the subject decomp and pokecrystal-PerfPlus, written into the spec. Plan 15b adds the writers and tools; Plan 16 builds on these loaders (D24b).

## Status

Open. In progress: 15-1b is done (itnevres/pokemap#148) and leaves the fixes in 15-1c. Spec: [2026-12-09-pokemap-plan-15a-town-map-view-design.md](../specs/2026-12-09-pokemap-plan-15a-town-map-view-design.md).

## Depends on

- Plan 14C (D17), then Plan 3 Tasks 2-3, in the execution order.
- Risk: high. Two unfamiliar formats.

## Binding decisions

- D14, D22, D23, D24a, D24b, D26, D35 (text in [decisions.md](decisions.md)).

## Requirements

**Layout and stylesheet first (steps 15-L1 to 15-L4).** The new view is built on finished layout rules (D24a). The layout work and the stylesheet work run together; both rewrite layout rules.

- **Minimum width (U1).** `styles.css` has no `@media` rule. The sidebar (280 px, line 230), the rail (272 px, line 2831) and the canvas minimum (`min-width: 480px`, line 239) overflow below 1,032 px. `packages/ui/DESIGN.md:236-238,250` specifies a 260 px tree that resizes between 240 and 420 px; neither exists. The smallest supported width is 1,024 px and the tree collapses to a toggle first, under 1,032 px (280 + 480 + 272, tied to the declared widths by a test); the CSS (280 px, fixed) is right, so the resize claim leaves `DESIGN.md`. The GBC toolbar overflows at 720 px (page `scrollWidth` 803), below that minimum; re-check the toolbar at 1,024 px in both families.
- **Light theme (U4).** `[data-theme="light"]` (`styles.css:132-169`) cannot be reached; no code sets `data-theme`. Delete the block (`styles.css:151-188`), its "light mode" comments, and the claim and token copy in `packages/ui/DESIGN.md` (:33 and :129-155 on).
- **Stylesheet tokens and split (U5).** `styles.css` is one global sheet of 3,474 lines. It has 21 raw `z-index` declarations (values 1-12 and 1000) and no scale. The shadow `0 4px 16px rgba(0, 0, 0, 0.4)` is written out at lines 944, 973, 1047, 1085, 1287, 1460 and 1548.

  ```css
  /* before */
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  /* after */
  box-shadow: var(--shadow-popover);
  ```

  Add `--shadow-popover` and a named z-index scale (`--z-overlay`, `--z-popover`, `--z-dialog`, `--z-toast`). Then split the sheet by area (shell, canvas, palette, dialogs, world) and import the parts in the current order. Tier Low for the tokens (mechanical; `styles.test.ts` and a live check), Medium for the split.

**Town map.**

GBA. `region_map_sections.json` is the file that broke the build on 2026-08-18: Porymap 6 renamed `map_section` to `id` on all 115 entries (`{ "map_section": "MAPSEC_VIOLET_CITY", "name": "VIOLET CITY", "x": 12, "y": 4, "width": 1, "height": 1 }`), `jsonproc` renders `region_map_entries.h` from an Inja template that reads `map_section.map_section`, and the make rule deletes its own output on failure, so every later build failed while naming a file nobody had touched.

**Loader** (new `core/src/load/regionMap.ts`): reads whichever key is present and records which one, so the writer puts back the same key; it never normalises. It discovers files by globbing `src/data/region_map/region_map_sections*.json`, not one hardcoded path (trap 2). It parses the template `src/data/region_map/region_map_sections.json.txt` to learn which key the build reads, and rejects a file whose key differs from the template's.

## Traps and pitfalls

1. **The GBA region map is five kinds of file, and the JSON is the smallest part.** In the subject: `region_map_sections.json` with its template (build input, `json_data_rules.mk:10-11`); the per-cell section grids as C arrays in `region_map_layout.h`, `_hoenn.h`, `_johto.h` and `_jk.h`; hand-written entry headers `region_map_entries_johto.h` and `_jk.h`; and the art in `graphics/pokedex/` (`region_map.png`, `.pal`, the tilemap `region_map.bin`, `johto_region_map.*`, `region_map_affine.*`). The art the game draws is in `graphics/pokenav/region_map/` (`map`, `map_hoenn`, `johtomap`: `.png`, `.pal`, `.bin`); `graphics/pokedex/region_map*` serves the Pokédex area screen. "Section boundaries" means writing a C array, and PokeMap's only C writer splices `#define` lines (`core/src/addEvent/gbaBuild.ts:38,112-129`).
2. **`region_map_sections_johto.json` has no build rule.** No makefile, C file or template in the subject names it. The loader's glob would build an editor for a file the game never reads; the loader marks each file `built`, `included` or `unreferenced` from the build rules and `#include` lines.
3. **Crystal has no section boundaries.** A landmark is a point and a name (`data/maps/landmarks.asm:1-12`); a fly point is a landmark and spawn pair (`data/maps/flypoints.asm:1-12`); the tilemaps are `gfx/pokegear/johto.bin` and `kanto.bin`, 361 bytes each, over `town_map.png` and `town_map_palette_map.asm`. D14's first tool has no GBC counterpart. The interview rules what GBC gets (landmark position and name), so no task discovers it.
4. **A fourth view compiles without being handled.** `Mode` is `"map" | "world" | "dungeon"` (`ui/src/shell/adapter.ts:10`) and the shell switches on it with ternaries (`shell/FamilyApp.tsx:257-273`), so a new mode falls into the dungeon branch silently. The adapters gate their hooks on it (`gba/adapter.tsx:30-31`, `gbc/adapter.tsx:30-32`) and `FamilyRuntime` has one render slot per mode (`adapter.ts:76-78`). The first UI task adds an exhaustive check.
5. **Count `z-index` declarations, not grep lines.** `styles.css` has 21 `z-index` declarations; a plain grep finds 25 `z-index:` matches and 34 lines that mention `z-index`, because comments count too. Recount on the day. The split changes what `packages/ui/test/styles.test.ts` parses, so that test changes with it.

## Questions

**Rulings.** The plan is split into 15a (loaders and a read-only view) and 15b (the tools); Plan 16 follows 15a (D24b).
- The smallest supported window width is 1,024 px; the tree collapses to a toggle first.
- The sidebar CSS (280 px, fixed) is right; delete the resize claim from `DESIGN.md`.
- The light theme is deleted: the block and the `DESIGN.md:33` claim.

**Answered by the user, 2026-12-08** (the spec's "Questions for the user" holds all six):

1. GBA: one page per included grid, files the game does not read listed muted; the grid footprint wins over the entry rectangle.
2. GBC: landmark point and name, plus fly points, read-only (trap 3).

## Subtasks

Provisional phases:

- 15-L1 minimum width 1,024 px, the tree collapsing to a toggle first, the `DESIGN.md` resize claim removed, the toolbar re-checked at 1,024 px in both families (`packages/ui/src/styles.css`, `DESIGN.md`, `packages/ui/test/styles.test.ts`; High, layout; verify `packages/ui/test/styles.test.ts` and live).
- 15-L2 delete the light theme block and the `DESIGN.md:33` claim (Low; verify `packages/ui/test/styles.test.ts`).
- 15-L3 shadow token and z-index scale (`packages/ui/src/styles.css`, `packages/ui/test/styles.test.ts`; Low; verify `packages/ui/test/styles.test.ts` and live).
- 15-L4 split the sheet by area (`packages/ui/src/styles/*.css`, the import site, `packages/ui/test/styles.test.ts`; Medium; verify `packages/ui/test/styles.test.ts`, the UI build and live). After 15-L3.
- 15-0 the three residual checks the spec lists (regenerate the entries header in a scratch clone and build; the GBC tile-id sources; the town map palette colours). The spec holds the measurement of both formats, including that the GBA game reads `src/data/heal_locations.h`, not the JSON (Plan 5 trap 9).
- 15-1a GBA sections: types, discovery, liveness, template key, JSON lists, key-preserving (High, parsing).
- 15-1b GBA grids, entry tables, art pairing, findings (High, parsing). Done.
- 15-1c GBA loader fixes left by the 15-1b review, **before 15-3** (High, parsing; `packages/core/src/regionMap/gridParse.ts`, `packages/core/src/load/regionMap.ts`; verify `packages/core/test/regionMap`, with a mutation check). The numbers are the S3 items of the [15-1b review](../task-reports/pokemap-plan-15a/task-15-1b-review.md), which gives the evidence and a fix for each:
  - S3-7: art whose tilemap names a tile the PNG lacks, or a colour outside the palette, loads as valid and only fails when drawn. Report it at load and give the page no art.
  - S3-11: two included headers that declare the same grid name produce two pages with one id, so the 15-3 image route cannot tell them apart. Make the ids unique and add a finding.
  - S3-2: designated rows (`[1] = {...}, [0] = {...}`) are placed in source order. Refuse a row whose designator differs from its position.
  - S3-4: entry tables with positional rows or a sized bracket (`[MAPSEC_COUNT]`) are skipped without a finding. Read them or report them.
  - S3-9: an unreadable `.bin` gets the SHA-256 of an empty buffer. Give it no hash and a finding, so the Plan 15b conflict check cannot take it for real content.
  - Not needed before 15-3, take them only if they are cheap: S3-1 (comment markers inside string literals), S3-3 (`nameRef` cut at a comma), S3-5 (`u16 const`, octal), S3-6 (a row taken from an unreferenced header's table), S3-8 (the code of a render failure), S3-12 (speed on very large files), S3-15 (one deleted comment).
- 15-2a GBC landmarks and fly points (High, parsing).
- 15-2b GBC tilemaps, tile sources, palette, page PNG (High, parsing).
- 15-3 read routes, one module (Medium). After 15-1c.
- 15-4a the fourth mode and its exhaustive check (Medium, shell).
- 15-4b the read-only view, both families (High, shell).

A conductor hands off after 15-L4 and 15-2b, and after 15-4b.

## Acceptance

- The shell works at 1,024 px in both families: the tree collapses to a toggle first and the toolbar fits (15-L1).
- The light theme block and its `DESIGN.md:33` claim are gone, and the resize claim has left `DESIGN.md` (15-L1, 15-L2).
- `packages/ui/test/styles.test.ts` passes on the token scale and on the split sheet, the UI builds, and a live check looks unchanged (15-L3, 15-L4).
- The spec records the measurement of both formats in both subjects and the reference engines, and the ledger answers its three residual checks (15-0).
- The loaders read every region map JSON, template, grid and entry table of both subjects and the reference engines and record the key each one uses; a file of an unsupported shape is listed by name with a reason.
- The read-only view opens in both families, and the shell handles the new mode exhaustively (trap 4).
