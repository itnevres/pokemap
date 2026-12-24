# Task 15-1c report: the GBA town map loader reports what it cannot use

Tier: High, because it parses game source and a silent wrong read would later be written back.

## Changes

- **S3-7:** `validateArt` draws the art once with `composeTilemapArt`. A tile the PNG lacks (`ART_SHAPE`, names the `.bin`) or a colour outside the palette (`ART_PAL_RANGE`, names the `.pal`) is a defect, and the page gets `art: null`.
- **S3-11:** the later of two pages with one grid name gets the id `<name>~2`, and a `PAGE_ID_DUPLICATE` finding names both headers. Order follows header path and line, so ids are the same on every load.
- **S3-2:** `resolveGrid` refuses (`GRID_SHAPE`) a row designator that differs from its position. Numeric layer designators must also match. A layer enum name that the defines do not hold is accepted if it is one plain name used once.
- **S3-4:** entry tables accept any bracket text. The body is split into top-level items, and an item that is not `[SECTION] = {...}` is a bad row reported by `ENTRY_TABLE_SHAPE`. Preprocessor lines end an item.
- **S3-9:** an unreadable `.bin` gets `rawSha256: ""` and a `SOURCE_UNREADABLE` finding.

## Tests

The new tests are S1-S5 in `gbaRegionMap.test.ts` and A20-A22 in `gridParse.test.ts`. Each fix also asserts the accepted case beside it.

The five acceptance files (`gridParse`, `gbaRegionMap`, `compose`, `corpus1b`, `real1b`) passed with 79 tests, 0 failed and 0 skipped. The corpus counts are unedited. `EXPECTED_SKIPPED` is unchanged because no new test skips.

## Mutation checks

All mutants ran in one lock hold against `gridParse.test.ts` and `gbaRegionMap.test.ts` (57 tests).

| Mutant | Tests that failed |
|---|---|
| Skip the tile check | S1 |
| Give both duplicate pages one id | S3 |
| Ignore the row designator | A20, A21 |
| Drop the finding for positional rows | S4 |
| Hash the empty buffer | S5 |

The new tests run against the `origin/master` versions of `regionMap.ts` and `gridParse.ts` give 7 failures (S1-S5, A20, A21) and 50 passes.

## Note

An earlier worker timed out with the tile check disabled (`if (false && !drawn.ok)`) in the committed work in progress. It is restored.

## Review

One combined read-only review by Codex `gpt-6.3-astra`, after agy Claude Opus hit its usage limit. Its verdict was `changes`, with four should-fix findings and none severe.

- **Fixed:** a table size with nested brackets made the whole table vanish.
- **Fixed:** a `}` inside a string or character literal ended the table early. The row pattern now also allows braces inside a string. Test A23 covers both fixes.
- **Known limit:** layer enum names are not in the defines, so `[CAVE], [SURFACE]` written out of order is not detected. Numeric and `#define` designators are checked.
- **Out of scope:** `lineOf` rescans from the start for every row, which is review item S3-12.

After these fixes the five acceptance files pass with 80 tests. The mutation checks above ran before them, with 57 tests in the two files.
