# Plan 15a task 15-1b: GBA grids, entry tables, art pairing, findings (ledger)

Tier: High (parsing boundary: decomp C source, PNG, JASC palette and tilemaps read from subject repos). Core only: no UI, no writes to any subject. API contract: [task-15-1b-contract.md](task-15-1b-contract.md).

Routing (Codex banned this run): tests by a free hop (`nemotron-3.5-super`), then conductor fixes of about ten test bugs (Buffer.fill row packing, `join.sep`, fixture paths, union narrowing, tile columns, malformed grid bodies); implementation by four free hops (three failed: verify, stray file, no diff; `nemotron-3-ultra` "passed" a cheap import check but had 115 type errors and 19 failing tests), then ONE Claude Sonnet fix round that rewrote `gridParse.ts` and `compose.ts` and rebuilt `loadGbaRegionMap`. Conductor wrote the contract, oracles and fixtures.

## What landed

`packages/core/src/regionMap/{gridParse,compose,types}.ts`, `packages/core/src/load/regionMap.ts` (`loadGbaRegionMap`, `renderGbaRegionMapPage`; the 15-1a loader is unchanged), GBA test-root copy list gains `graphics/pokenav/region_map`, `graphics/pokedex`, `graphics/region_map`. Tests: `gridParse`, `compose`, `gbaRegionMap`, `real1b` (real subject files), `corpus1b` (one `itWithCorpus`, all engines).

## Evidence

| Check | Result |
|---|---|
| Affected tests (`packages/core/test/regionMap`, 10 files) | 179 / 179 pass, 0 skipped (2026-12-22; 148 at PR time), including the real corpus (subject, pokeemerald, pokefirered, expansion, modern-emerald, pokeclassic) |
| Typecheck, both tsconfigs | clean |
| eslint on changed files | 0 errors, 0 warnings |
| CI pin | `EXPECTED_SKIPPED` 826 -> 827 (one new `itWithCorpus`); confirm with the CI skipped count |
| Full suite | CI is the gate (rules section 9); not run locally |
| Reviews (spec, quality) | One combined pass by Opus at 78a9da94: no S1, five S2, fifteen S3 ([review](task-15-1b-review.md)). S2 fixes are in ae072942; that commit has had no independent re-review, only a read of its diff on 2026-12-22 (no findings). See "Review status" |
| Mutation checks | 81 mutants, 80 killed, 1 equivalent (2026-12-22). See "Mutation check" |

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

## Review status (2026-12-22)

- S2-1 to S2-4: fixed in ae072942, each now guarded by a killed mutant (G9/G10, L1/L2, M7, M1).
- S2-5: every branch the review listed is now covered. ae072942 closed all but two; M31 and M34 needed R13 and R14.
- Two tests from ae072942 could not fail where they mattered, and are corrected:
  - R12 put its commented `#include` after `/* ` on the same line, which the line-anchored pattern never matches. The include now sits on its own line inside the comment.
  - R11 returned early when Windows refused a symlink, so it asserted nothing on the dev PC. It now uses a junction, which needs no privilege (an ordinary symlink elsewhere), and never skips.
- S3: item 10 (`#include` in comments) is fixed in ae072942, and items 13 and 14 (tests) are closed. The other twelve are open and not addressed by this PR.

## Mutation check (2026-12-22)

Baseline 230421d9. 81 mutants of `gridParse.ts`, `compose.ts` and `load/regionMap.ts`: the review's 27 (M) plus 54 new ones (G, C, L). The list from the run that died on 2026-12-16 was not recorded, so this one was written again. Each mutant ran against `gridParse`, `compose`, `gbaRegionMap` and `real1b`, with a config that leaves out the corpus copy in `globalSetup` (87 s per run, not used by these files). `corpus1b` was not needed to kill any of them. The sources were restored after each mutant and `git status` was clean at the end.

- Round 1, tests as of 230421d9: 44 killed, 37 survived.
- Then 17 tests were added (A10-A15, B8-B11, R13-R19) and R11 and R12 corrected. No source change was needed: every new test passed on the unmutated code.
- Round 2: 80 killed, 1 survived.
- G27 is equivalent. With the function-like-macro check gone, the text evaluated for `#define F(a) ...` starts after the `(`, so it always holds an unmatched `)` and `evalIntExpr` returns null, which leaves the name out of the map just the same.

Tests were written inline, not through `delegate`: the hand-derived expected values are the work, so a brief would have repeated them.

| Id | Mutant | Round 1 | Killed in round 2 by |
|---|---|---|---|
| M1 | block comments not stripped | killed | R12 |
| M7 | srcY = 0 | killed | R1 |
| M10 | table name match case-sensitive | killed | R5 |
| M11 | render catch rethrows | killed | R8 |
| M13 | header liveness unknown dropped | killed | R2 |
| M14 | SUFFIX_RUN accepts anything | killed | R3 |
| M15 | art and table groups swapped | killed | R4 |
| M19 | 1-D list: RegionMapLocation not excluded | killed | A7 |
| M27 | SECTION_NO_GRID looks at included headers only | killed | R10 |
| M29 | ART_PAL_MISSING path wrong | killed | R7 |
| M30 | art liveness unknown dropped | killed | R2 |
| M31 | Main falls back to sets[0] | survived | R13 |
| M32 | last bad line named | killed | R9 |
| M33 | pokedex region_map filter removed | killed | R6 |
| M34 | pokedex sets attached to pages | survived | R14 |
| M35 | ART_PAL_UNREADABLE swallowed | killed | R7 |
| M2 | "0" counted as a section | killed | C10 |
| M3 | layer-count check removed | killed | A3 |
| M4 | first define wins | killed | A1 |
| M5 | hex read as decimal | killed | A1 |
| M6 | row line = table line | killed | R9 |
| M9 | palBase min counts index 0 | killed | B5 |
| M12 | GRID_ID_NOT_IN_JSON scans every header | killed | projB built JSON |
| M17 | mismatch always reported | killed | projA loader |
| M22 | generated marker searched in 20 lines | killed | A6 |
| M26 | no fallback includer | killed | projA loader |
| M28 | map sections not deduplicated | killed | projB built JSON |
| G1 | line comments not stripped | killed | A1 |
| G2 | newlines lost in block comments | survived | A11 |
| G3 | integer suffix not accepted | survived | A10 |
| G4 | division rounds instead of truncating | survived | A10 |
| G5 | division by zero accepted | survived | A10 |
| G6 | unary minus ignored | survived | A10 |
| G7 | trailing tokens accepted | survived | A10 |
| G8 | missing ) accepted | survived | A10 |
| G9 | brace depth cap removed | killed | A9 |
| G10 | expression depth cap removed | killed | A9 |
| G11 | commas inside parentheses split a cell | survived | A14 |
| G12 | 2-D+ RegionMapLocation returned as a grid | survived | A14 |
| G13 | grid line = 1 | survived | A11 |
| G14 | 3-D rows and cols swapped | survived | A12 |
| G15 | row-count check removed | killed | C5 |
| G16 | cell-count check removed | killed | A4 |
| G17 | box never grows left | survived | A13 |
| G18 | box never grows up | survived | A13 |
| G19 | box never grows right | killed | projA loader |
| G20 | box never grows down | killed | projA loader |
| G21 | layer label dropped | killed | A3 |
| G22 | entry width and height swapped | killed | projA loader |
| G23 | negative entry numbers refused | killed | A5 |
| G24 | table end not found | killed | projA loader |
| G25 | generated marker case-sensitive | survived | A15 |
| G26 | 1-D names containing "Section" ignored | survived | A15 |
| G27 | bad define keeps text (function-like macro read) | survived | none (equivalent) |
| C1 | tile index == tile count accepted | survived | B8 |
| C2 | tile index masked to 8 bits | survived | B8 |
| C3 | map row stride uses the height | survived | B9 |
| C4 | index 0 is pal[0] even at base 0 | survived | B10 |
| C5 | palBase boundary: max == length fits | survived | B11 |
| C6 | palBase boundary: span == length fits | survived | B11 |
| C7 | bank applied to 8-bit PNGs | killed | B6 |
| C8 | h-flip ignored | killed | B2 |
| C9 | v-flip ignored | killed | B2 |
| L1 | unreadable .c not reported | survived | R11 |
| L2 | unreadable .h not reported | survived | R11 |
| L3 | INCBIN in a comment counts as proof | survived | R15 |
| L4 | INCGFX not recognised | survived | R15 |
| L5 | proof line wrong | survived | R15 |
| L6 | #include in a comment counts | survived | R12 |
| L7 | generated header read | killed | projA loader |
| L8 | .bin without .png listed as art | survived | R16 |
| L9 | underscores kept when matching art to a label | survived | R17 |
| L10 | header table wins over the built .c table | survived | R18 |
| L11 | table sources not sorted by path | survived | R18 |
| L12 | SECTION_NO_GRID repeated for a duplicate id | survived | R19 |
| L13 | GRID_ID_NOT_IN_JSON repeated per cell | survived | R19 |
| L14 | MAPSEC_NONE reported as an unknown id | killed | projB built JSON |
| L15 | unreferenced grids become pages | killed | projA loader |
| L16 | RegionMapSections prefix kept in the label | survived | R17 |
| L17 | palBase not passed to the renderer | killed | C8 |
| L18 | art hash is of the .png | killed | projA loader |
