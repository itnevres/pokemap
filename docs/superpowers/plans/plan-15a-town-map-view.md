# Plan 15a: Town map loaders and read-only view

Per-engine loaders for the in-game region map (GBA `src/data/region_map/`; Crystal's town map data and pokegear graphics) behind the adapter, and a fourth view in the shell that shows them read-only in both families. Plan 15b adds the writers and tools; Plan 16 builds on these loaders (D24b).

## Status

In progress. Left: 15-1c, 15-2a, 15-2b, 15-3 and 15-4b. Finished step text: [archive/plan-15a-layout-and-gba-loader-tasks.md](archive/plan-15a-layout-and-gba-loader-tasks.md). Spec: [2026-12-09-pokemap-plan-15a-town-map-view-design.md](../specs/2026-12-09-pokemap-plan-15a-town-map-view-design.md).

## Depends on

- Nothing unbuilt.
- Risk: high. Two unfamiliar formats.

## Binding decisions

- D14, D22, D23, D24a, D24b, D26, D35 (text in [decisions.md](decisions.md)).

## Requirements

**Town map.**

GBA. `region_map_sections.json` is the file that broke the build on 2026-08-18: Porymap 6 renamed `map_section` to `id` on all 115 entries (`{ "map_section": "MAPSEC_VIOLET_CITY", "name": "VIOLET CITY", "x": 12, "y": 4, "width": 1, "height": 1 }`), `jsonproc` renders `region_map_entries.h` from an Inja template that reads `map_section.map_section`, and the make rule deletes its own output on failure, so every later build failed while naming a file nobody had touched.

**Loader** (`core/src/load/regionMap.ts`): reads whichever key is present and records which one, so the writer puts back the same key; it never normalises. It discovers files by globbing `src/data/region_map/region_map_sections*.json`, not one hardcoded path (trap 2). It parses the template `src/data/region_map/region_map_sections.json.txt` to learn which key the build reads, and rejects a file whose key differs from the template's.

## Traps and pitfalls

1. **The GBA region map is five kinds of file, and the JSON is the smallest part.** In the subject: `region_map_sections.json` with its template (build input, `json_data_rules.mk:10-11`); the per-cell section grids as C arrays in `region_map_layout.h`, `_hoenn.h`, `_johto.h` and `_jk.h`; hand-written entry headers `region_map_entries_johto.h` and `_jk.h`; and the art in `graphics/pokedex/` (`region_map.png`, `.pal`, the tilemap `region_map.bin`, `johto_region_map.*`, `region_map_affine.*`). The art the game draws is in `graphics/pokenav/region_map/` (`map`, `map_hoenn`, `johtomap`: `.png`, `.pal`, `.bin`); `graphics/pokedex/region_map*` serves the Pokédex area screen. "Section boundaries" means writing a C array, and PokeMap's only C writer splices `#define` lines (`core/src/addEvent/gbaBuild.ts:38,112-129`).
2. **`region_map_sections_johto.json` has no build rule.** No makefile, C file or template in the subject names it. The loader's glob would build an editor for a file the game never reads; the loader marks each file `built`, `included` or `unreferenced` from the build rules and `#include` lines.
3. **Crystal has no section boundaries.** A landmark is a point and a name (`data/maps/landmarks.asm:1-12`); a fly point is a landmark and spawn pair (`data/maps/flypoints.asm:1-12`); the tilemaps are `gfx/pokegear/johto.bin` and `kanto.bin`, 361 bytes each, over `town_map.png` and `town_map_palette_map.asm`. D14's first tool has no GBC counterpart. The interview rules what GBC gets (landmark position and name), so no task discovers it.

## Questions

**Rulings.** The plan is split into 15a (loaders and a read-only view) and 15b (the tools); Plan 16 follows 15a (D24b).
- The smallest supported window width is 1,024 px.

**Answered by the user, 2026-12-08** (the spec's "Questions for the user" holds all six):

1. GBA: one page per included grid, files the game does not read listed muted; the grid footprint wins over the entry rectangle.
2. GBC: landmark point and name, plus fly points, read-only (trap 3).

## Subtasks

Tiers, files and test paths are in the spec's table. Run tests and checks through the `gate` skill; route builders and reviewers through `delegate`.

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
- 15-4b the read-only view, both families (High, shell), in the `regionMap` mode's slot (`renderRegionMap` in `ui/src/shell/adapter.ts`, a placeholder today). Its live check runs at 1,024 px in both families and also opens the GBC tree drawer, the Add Event dialog, the palette rail and the encounter lens once each.

A conductor hands off after 15-2b and after 15-4b.

## Acceptance

- The loaders read every region map JSON, template, grid and entry table of both subjects and the reference engines and record the key each one uses; a file of an unsupported shape is listed by name with a reason.
- The read-only view opens in both families and works at 1,024 px (15-4b).
