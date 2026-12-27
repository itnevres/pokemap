# Row 8a: GBA layout resize planner

**Tier: High.** The planner decides what is written to many game files, and a wrong shift or offset sign still loads.

## What was built

- `packages/core/src/edit/layoutChange.ts`: the shared types, as the spec's "Contracts" section fixes them.
- `packages/core/src/edit/resizeGrid.ts`: the anchor, fill and offset rules. It knows no family, so row 8b can reuse it.
- `packages/core/src/edit/layouts.ts`: `planGbaResize`. It reads from disk and writes nothing.

Implemented inline by the driver's worker, because the card is one self-contained unit of work.

## Choices the spec leaves open

- **Which maps are on the layout** is read from the `map.json` files on disk, not through `gbaMapsByLayout`. That function answers from the project's cache, and the card asks for disk. Every `map.json` has to be read anyway, to find `shared_events_map` and links from other maps.
- **Shared events inside one layout** are allowed: when the borrowing map and the lending map are both on the resized layout, the events follow the content of both. `SHARED_EVENTS` covers the cases where only one of the two is on it.
- **A refused plan has no report items.** It lists every refusal it found, not only the first.
- **`EVENTS_OUTSIDE` is one refusal** whose message has a heading and then one line per event.
- **`GENERATED_UNREADABLE` also covers files the planner cannot trust**: a `map.json` that does not parse, and a `map.bin` shorter than its declared size. Neither occurs in the six measured projects.
- **`guardLayoutSave` keeps its own codes** (`metatile-out-of-range`, `border-size-mismatch`, `missing-layout-version`), so a plan can carry them next to the spec's codes.
- **Splicing goes through latin1**, so a byte that is not valid UTF-8 survives.
- **`SIZE_CHANGE` names `map.bin` only when its bytes change**, since an unchanged file is not in the plan.

## Mutation checks

Run in one lock hold with `resizeGrid.test.ts` and `layouts.test.ts`, on a config without the subject-copying global setup (neither file uses the subjects). The unchanged code passed on the same config. Every mutant was killed.

| Mutant | Tests failed | One of them |
|---|---|---|
| Centre shift rounded down instead of towards zero | 9 | `grow then shrink returns the original bytes of every file` |
| Neighbour's offset shifted with the wrong sign (up, down) | 7 | `moves blocks, events and offsets of both maps on the layout and their neighbours` |
| Neighbour's offset shifted with the wrong sign (left, right) | 6 | `moves blocks, events and offsets of both maps on the layout and their neighbours` |
| Second map on the layout forgotten | 7 | `EVENTS_OUTSIDE lists every stranded event of every map on the layout` |
| Filled cells keep the border's collision | 3 | `leaves out the maps whose bytes do not change` |
| Old `map.bin` length kept | 6 | `NO_BORDER only when cells must be filled` |
| An event already outside causes a refusal | 7 | `an event that was already outside is listed and does not refuse` |
| Padding left out of `SIZE_LIMIT` | 1 | `SIZE_LIMIT uses the engine's padded rule` |

With the old `map.bin` length kept, the planner's own read-back check refuses the plan, which is what those tests notice.

## Read-only check on real projects

Planned (never applied) a centred, bottom-anchored growth of 3 columns and 1 row for a sample of maps:

- GBA subject: 33 maps, 32 planned, 1 refused with `SHARED_EVENTS` (a contest hall). About 0.16 s per plan. `git status` of the subject was the same before and after.
- pokefirered: 12 maps, all planned.

## Gate

- Lint: pass. Typecheck: pass.
- Affected tests with `newMap.test.ts`: 156 passed, 0 failed, 3 files. Run as one call, not three shards, because only the two new test files import the new modules.
- Private-corpus tests: n/a, no existing module changed. CI skip count: unchanged.
- UI live check: n/a, no UI change.

## Follow-up after the PR was read: unknown anchors

The anchor was trusted at runtime, so an unknown value gave an undefined shift. `planGbaResize` now refuses it with `UNKNOWN_VALUE`, the planner's code for a value it does not know, and returns no files. The check is `isAnchor` in `resizeGrid.ts`, so row 8b can reuse it. It runs before the same-size return, so a wrong anchor is refused at any size. A missing or null anchor is refused the same way.

The new test failed before the change. Mutation checks, run in one lock hold with `resizeGrid.test.ts` and `layouts.test.ts`, on a config without the global setup (83 passed on the unchanged code). Each mutant failed exactly one test, `UNKNOWN_VALUE for an anchor that is not one of the nine`:

| Mutant | Tests failed |
|---|---|
| Anchor check removed | 1 |
| Anchor check placed after the same-size return | 1 |
| Row not checked | 1 |
| Column not checked | 1 |

Gate for this change: lint pass, typecheck pass, affected tests 83 passed, 0 failed, 2 files. Private-corpus tests: n/a. CI skip count: unchanged.

## Follow-up after the PR was read: shared block files

A `map.bin` used by two layouts was refused as `GENERATED_UNREADABLE`, which did not say why. `planGbaResize` now refuses it with `SHARED_GRID`, the code the block editor already uses for a shared grid file. The message names the block file and every other layout that uses it. The plan still has no files. The refusal comes before the block file is read, so a problem in that file cannot hide the reason.

The new test, `SHARED_GRID names every other layout that uses the same map.bin`, failed on the old code and was the only test that did (26 passed). It covers one and two other layouts.

Gate for this change: lint pass, typecheck pass, affected tests 27 passed, 0 failed, 1 file. Run as one call, not three shards, because only one test file imports the module. Private-corpus tests: n/a. CI skip count: unchanged.

## Follow-up after the PR was read: two spellings of one block file

Sharing was found by exact path text, so `data/layouts/./MAIN/map.bin` and `data/layouts/MAIN/map.bin` counted as two files. `planGbaResize` and `gbaMapsByGridFile` now both compare paths through `canonicalTilesetPath`, the helper the block editor already uses for tileset files. The map from `gbaMapsByGridFile` is keyed by the normalised path, so its readers in `gbaOps.ts` and `usage.ts` look files up the same way.

New tests: `SHARED_GRID when two layouts spell the same map.bin differently` (`layouts.test.ts`) and `two spellings of one map.bin count as one shared grid` (`gbaOps.test.ts`). Mutation checks, each run against the test file named in the row (99 passed across both files on the unchanged code):

| Mutant | Tests failed |
|---|---|
| Exact text compared in `planGbaResize` | 1, the `layouts.test.ts` test |
| Exact text as the key in `gbaMapsByGridFile` | 1, the `gbaOps.test.ts` test |

Left as it is, because the card rules out `packages/server`: `blockEditRoutes.ts` still compares exact text when it looks for a staged grid of another map on the same file.

Gate for this change, at 404735fe with `origin/master` merged: lint pass, typecheck pass. Affected tests, in three shards: 1,841 passed, 1 failed, 0 skipped, 74 files. The failure was an 8-second timeout in `gbcAddEventRoutes.test.ts`, which covers GBC event routes this change does not touch; that file passed when run again alone (72 passed). Private-corpus tests ran within the shards, with none skipped. CI skip count: unchanged.
