# Task 15-1c report: the GBA town map loader reports what it cannot use

Tier: High, because it parses game source and a silent wrong read would later be written back.

## Changes

- **S3-7:** `validateArt` draws the art once with `composeTilemapArt`. A tile the PNG lacks (`ART_SHAPE`, names the `.bin`) or a colour outside the palette (`ART_PAL_RANGE`, names the `.pal`) is a defect, and the page gets `art: null`.
- **S3-11:** the later of two pages with one grid name gets the id `<name>~2`, and a `PAGE_ID_DUPLICATE` finding names both headers. Order follows header path and line, so ids are the same on every load.
- **S3-2:** `resolveGrid` refuses (`GRID_SHAPE`) a row designator that differs from its position. Layer designators must also match. The loader reads the plain `enum {...}` constants of the including `.c`, so `LAYER_MAP` and `LAYER_DUNGEON` are checked. A layer name that stays unresolved is accepted if it is one plain name used once, with a `LAYER_NAME_UNRESOLVED` finding.
- **S3-4:** entry tables accept any bracket text. The body is split into top-level items, and an item that is not `[SECTION] = {...}` is a bad row reported by `ENTRY_TABLE_SHAPE`. Preprocessor lines end an item.
- **S3-9:** an unreadable `.bin` gets `rawSha256: ""` and a `SOURCE_UNREADABLE` finding.

## Tests

The new tests are S1-S5 in `gbaRegionMap.test.ts` and A20-A22 in `gridParse.test.ts`. Each fix also asserts the accepted case beside it.

The five acceptance files (`gridParse`, `gbaRegionMap`, `compose`, `corpus1b`, `real1b`) passed with 79 tests, 0 failed and 0 skipped. The corpus counts are unedited. `EXPECTED_SKIPPED` is unchanged because no new test skips.

## Mutation checks

All mutants ran in one lock hold against `gridParse.test.ts` and `gbaRegionMap.test.ts` (60 tests), after the enum fix.

| Mutant | Tests that failed |
|---|---|
| Skip the tile check | S1, S2 |
| Give both duplicate pages one id | S3 |
| Ignore the row designator | A20, A21 |
| Drop the finding for positional rows | A23, S4 |
| Hash the empty buffer | S5 |
| Skip the enum constants | S6 |
| Drop the layer name finding | A21, S6 |

The five acceptance files now pass with 82 tests, 0 failed and 0 skipped, with the corpus counts unedited.

Before the review fixes, the new tests run against the `origin/master` versions of `regionMap.ts` and `gridParse.ts` gave 7 failures (S1-S5, A20, A21) and 50 passes.

## Note

An earlier worker timed out with the tile check disabled (`if (false && !drawn.ok)`) in the committed work in progress. It is restored.

## Review

One combined read-only review by Codex `gpt-6.3-astra`, after agy Claude Opus hit its usage limit. Its verdict was `changes`, with four should-fix findings and none severe.

- **Fixed:** a table size with nested brackets made the whole table vanish.
- **Fixed:** a `}` inside a string or character literal ended the table early. The row pattern now also allows braces inside a string. Test A23 covers both fixes.
- **Fixed after the review on PR 166:** `[LAYER_DUNGEON]` written before `[LAYER_MAP]` was not detected. The enum of the including `.c` is now read (tests S6 and A24). An enum declared in a header, or with a preprocessor line in its body, is not read and gives the finding.
- **Out of scope:** `lineOf` rescans from the start for every row, which is review item S3-12.


## Gate

Gate at bf3271b1: lint pass, typecheck pass, affected 111 pass / 0 fail / 7 files, corpus (corpus1b, real1b) pass with counts unedited; CI https://github.com/itnevres/pokemap/actions/runs/51658533980 green (7485 passed, 0 failed, 827 skipped, `EXPECTED_SKIPPED` 827).

## Fixes from the review notes (f288e862)

- **Cell designators:** a designator inside a row that differs from its position now refuses the grid with `GRID_SHAPE`, like a row designator. A matching one is accepted (test A25).
- **Conflicting enums:** a name that two enum blocks give different values, as in `#if`/`#else` branches, is now unresolved. The page gets `LAYER_NAME_UNRESOLVED`; branches that agree stay resolved (tests A26, S7).
- **Duplicate page ids:** `PAGE_ID_DUPLICATE` now gives `path:line` for both grids (test S8).

All four new tests failed before the change (4 failed, 60 passed). Mutation checks: ignoring the cell designator fails A25; keeping the conflicting name fails A26 and S7; dropping the lines from the message fails S8.

The two test files above plus `compose`, `corpus1b` and `real1b` pass: 86 passed, 0 failed, 0 skipped, with the corpus counts unedited.

Gate at f288e862: lint pass, typecheck pass, affected 115 pass / 0 fail / 7 files, corpus (corpus1b, real1b) pass with counts unedited; CI https://github.com/itnevres/pokemap/actions/runs/51670273003 green (7530 passed, 0 failed, 830 skipped).

## Partly readable enum in the other branch (6309c6da)

- A name that any enum block lists where its value cannot be read (a body with a preprocessor line, or at and after an unknown value) is now unresolved, even if another block gave it a value. The page gets `LAYER_NAME_UNRESOLVED`. A real `#define` still wins.
- Test S8 failed before the fix (`expected [] to deeply equal [ 'LAYER_NAME_UNRESOLVED' ]`). Its accepted neighbour is a partly readable enum that does not name the layers.

Gate at 6309c6da: lint pass, typecheck pass, affected 116 pass / 0 fail / 7 files, corpus (corpus1b, real1b) 8 pass / 0 skip with counts unedited. The CI result is in the PR description.
