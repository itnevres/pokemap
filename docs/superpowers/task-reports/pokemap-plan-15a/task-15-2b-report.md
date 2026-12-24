# Task 15-2b: Crystal town-map art

Tier: High. The task reads a binary format, and a wrong tile or palette mapping still gives a plausible picture.

## What changed
- `composeGbcTownMap` (`regionMap/compose.ts`) draws the 160 x 144 raster. The GBA composer is unchanged.
- `loadGbcRegionMap` sets `art` on the Johto and Kanto pages and lists the five art files. `renderGbcRegionMapPage` draws a page.
- `ArtRef` gained one optional field, `palMap`.
- The GBC test-root copy list gained `gfx/pokegear` and `gfx/font.asm`.
- The liveness scan now also reads `INCBIN` lines and `gfx/*.asm`.

## Choices the card did not fix
- A PNG the reader rejects is `ART_PNG_UNREADABLE`, and a missing tilemap is `ART_SHAPE` (as for GBA).
- A palette map with fewer than 96 entries (the game reads ids `$00`-`$5f`) counts as unreadable, so the page is grey.
- An unpaired last name in a `townmappals` line is dropped, as the game's macro drops it.
- A colour value outside 0-31, a negative palette number, or a `.pal` file with too few palettes gives the grey page.
- Implemented inline by the card's Sonnet worker, without a separate brief.

## Corpus pixels, worked out by hand
Cell = (column, row) of the tilemap, so its id is byte `row * 20 + column`. The pixel is (3, 3) in that cell. The grey sample of the same pixel of the PNG tile gives shade = 3 - sample. The palette comes from line `id / 8` of `town_map_palette_map.asm`, position `id % 8`. A 5-bit value `c` becomes `(c << 3) | (c >> 2)`, so 15 is 123, 7 is 57, and 21 is 173.

| Page | Cell | Id | Palette | Shade | RGB |
|---|---|---|---|---|---|
| Johto | 0,0 | `$06` | BORDER | 1 | 173,173,173 |
| Johto | 1,1 | `$14` | MOUNTAIN | 2 | 123,57,0 |
| Johto | 3,1 | `$11` | EARTH | 1 | 0,255,0 |
| Johto | 8,5 | `$0a` | CITY | 1 | 255,123,0 |
| Johto | 13,3 | `$0e` | POI | 3 | 255,0,0 |
| Kanto | 1,5 | `$11` | EARTH | 1 | 0,255,0 |
| Kanto | 14,5 | `$05` | MOUNTAIN | 2 | 123,57,0 |
| Kanto | 6,6 | `$0a` | CITY | 1 | 255,123,0 |
| Kanto | 8,16 | `$0e` | POI | 3 | 255,0,0 |

## Pictures
`15-2b-johto.png` and `15-2b-kanto.png` (PerfPlus, 4x) were looked at. Both show a coherent town map. On the Johto picture, the magenta cross is New Bark Town's source point (140, 100) and the cyan cross is its sprite point (148, 116). **The source point sits on the town's tile** (cell 17,12, id `$0a`). The sprite point falls in the sea. It is the OAM coordinate, which the hardware shows 8 left and 16 up. The model's `point` is unchanged.

## Mutation checks (run on the final code)
| Mutation | A test that failed |
|---|---|
| Accept a tilemap without `0xFF` | refuses a tilemap with a wrong last byte |
| Swap rows and columns | draws 160 x 144 with each tile's own pixels and palette |
| Every tile in the first PNG row | draws 160 x 144 with each tile's own pixels and palette |
| Palette 0 for every tile | gives tile ids from `$60` up palette 0 |
| Reverse the shade order | draws 160 x 144 with each tile's own pixels and palette |
| Every tile row drawn as row 3 (added after review) | keeps each tile's rows apart |

## Review
- Nemotron (free) reported "changes". Its defects did not hold: the diff it saw omitted untracked files, and typecheck and the tests passed.
- agy Claude Opus was over its usage limit.
- Codex `gpt-6.3-astra` (read-only, spec and quality in one run) reported "changes": a negative palette number threw at render, out-of-range RGB values passed, an unpaired palette name shifted tiles, a short `.pal` file was blamed on the wrong file, and the pixel tests missed vertical detail. All five were fixed with tests. There was no second review round.

## Gate
- eslint on the changed files: pass. `npm run typecheck`: pass.
- `vitest related`, 3 shards: 3,053 passed, 1 failed, 5 skipped. The failure is the known `core/test/config/engine.test.ts` environment failure (RESUME).
- Private GBA-corpus tests: GBA code paths are unchanged.
- `EXPECTED_SKIPPED` is unchanged: CI has both GBC corpora, so the new corpus test runs there.
- The three subject repositories were clean afterwards.

## Fix round after the user read PR 170

- When both colour files are bad, each one now gets its own finding. The palette-count range check runs only when `pokegear.pal` was read.
- An `INCLUDE` or `INCBIN` on the same line as its label now counts as referenced. A commented-out one still does not.
- The 4 new cases failed before the change. The town map art, corpus and compose tests then passed (42 of 42).
- Local gate before the commit: eslint pass, typecheck pass, affected tests 51 pass and 0 fail in 4 files.
