# Plan 15a task 15-1b: GBA grids, entry tables, art pairing, findings (ledger)

Tier: High (parsing boundary: decomp C source, PNG, JASC palette and tilemaps read from subject repos). Core only: no UI, no writes to any subject. API contract: [task-15-1b-contract.md](task-15-1b-contract.md).

Routing (Codex banned this run): tests by a free hop (`nemotron-3.5-super`), then conductor fixes of about ten test bugs (Buffer.fill row packing, `join.sep`, fixture paths, union narrowing, tile columns, malformed grid bodies); implementation by four free hops (three failed: verify, stray file, no diff; `nemotron-3-ultra` "passed" a cheap import check but had 115 type errors and 19 failing tests), then ONE Claude Sonnet fix round that rewrote `gridParse.ts` and `compose.ts` and rebuilt `loadGbaRegionMap`. Conductor wrote the contract, oracles and fixtures.

## What landed

`packages/core/src/regionMap/{gridParse,compose,types}.ts`, `packages/core/src/load/regionMap.ts` (`loadGbaRegionMap`, `renderGbaRegionMapPage`; the 15-1a loader is unchanged), GBA test-root copy list gains `graphics/pokenav/region_map`, `graphics/pokedex`, `graphics/region_map`. Tests: `gridParse`, `compose`, `gbaRegionMap`, `real1b` (real subject files), `corpus1b` (one `itWithCorpus`, all engines).

## Evidence

| Check | Result |
|---|---|
| Affected tests (`packages/core/test/regionMap`, 10 files) | 148 / 148 pass, including the real corpus (subject, pokeemerald, pokefirered, expansion, modern-emerald, pokeclassic) |
| Typecheck, both tsconfigs | clean |
| eslint on changed files (17) | 0 errors, 0 warnings |
| CI pin | `EXPECTED_SKIPPED` 826 -> 827 (one new `itWithCorpus`); confirm with the CI skipped count |
| Full suite | CI is the gate (rules section 9); not run locally |
| Reviews (spec, quality) | NOT DONE at PR time: see handoff `h-15a-next5.md` |
| Mutation checks | NOT DONE at PR time: see handoff |

Corpus facts pinned (python hand counts): subject grids 4 x 15x28 (u16, u16, u16, JK u8 unreferenced), pages Main 92 / Hoenn 54 / Johto 56, Johto table 115 rows in `region_map.c` and 114 in the unreferenced `region_map_entries_johto.h`, cross findings 12 / 47 / 135; pokefirered 4 two-layer u8 grids 15x22; expansion 5 grids; pokeclassic one 213-row hand header.

## Spec deviations (measured, binding for 15-3 and 15-4)

1. R8 is wrong about the 4,096-byte `.bin`: it is 64x64 **u8 affine** tile indices (not 32x32 u16). 2,048 = text 32x32 u16 (flips bits 10/11, bank 12-15), 1,200 = text 30x20 u16; other sizes `ART_SHAPE`.
2. `.pal` is loaded by the game at palette slot 112 (`BG_PLTT_ID(7)`, `region_map.c:924`); PNG indices are 113..140 with a 32-colour `.pal`. The loader derives `palBase` (floor(min non-zero index / 16) * 16 when the indices exceed the palette; index 0 maps to `pal[0]`) and records an `ART_PAL_OFFSET` finding. An inference: check in the 15-4b live check.
3. The subject's `johtomap` has no `.pal` (the game loads `map.gbapal`): the Johto page has `art: null` and one `ART_PAL_MISSING` defect.

## Decisions / cuts

- Entry tables match a page by name suffix (`gRegionMapEntries` + `_Label`, `Main` = no suffix); footprint wins, entry rect dashed on difference (`FOOTPRINT_MISMATCH`).
- Cell to pixel: `(cell + MAPCURSOR_*_MIN) * 8` (derived; verify live).
- 3-D grids: one page per grid, footprints over all layers, layer count from the body (`LAYER_COUNT` is an enum).
- `SECTION_NO_GRID` counts a section present in any grid even one that did not resolve; `GRID_ID_NOT_IN_JSON` scans included headers only.
- Not implemented: the `gRegionMapEntries[214..216]` out-of-range finding (needs the generated header's MAPSEC values); `graphics/pokedex` art is listed, not drawn.
- `encodePng` lives in `packages/cli`; `compose.ts` returns an RGBA raster for the 15-3 route to encode.
