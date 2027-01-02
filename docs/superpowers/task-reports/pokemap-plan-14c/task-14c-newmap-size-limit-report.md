# Card 14c-newmap-size-limit: a new GBA map over the padded limit is refused

Tier: High, because the planner writes game source and a map over the limit builds but does not load.

## Change

- `gbaSizeProblem(width, height)` in `packages/core/src/edit/newMap.ts` is now the only copy of the padding numbers, the size test and the message. `planNewMap` and `planGbaResize` both call it.
- The resize refusal keeps its condition and message. `layouts.test.ts` is unchanged and passes.
- This replaces ruling C11 of the Plan 14C spec (`width * height <= MAX_MAP_DATA_SIZE`) with the newer Plan 3 spec text, as the user asked on 2026-12-24.

## Evidence

Tests first, on the old code: 4 failed and 73 passed in `newMap.test.ts`. The failures were 114x66, 113x67, 128x80 and the message test.

After the change, `newMap.test.ts` and `layouts.test.ts`: 105 passed.

Mutation checks on `gbaSizeProblem`, all in one lock hold, source restored afterwards:

| Mutant | Failing tests |
|---|---|
| Width padding left out | "refuses: 114x66 ...", "refuses: 113x67 ..." |
| Height padding left out | "refuses: 114x66 ...", "refuses: 113x67 ..." |
| Paddings swapped | "accepts a padded size of exactly MAX_MAP_DATA_SIZE (113x66 ...)" |
| `>=` in place of `>` (`<` in place of `<=`) | "accepts a padded size of exactly MAX_MAP_DATA_SIZE (113x66 ...)" |

## Other tests that create a GBA map over the padded limit

Searched `packages/*/test` for new-map forms and large sizes. None found besides the cases in `newMap.test.ts`. The GBA corpus tests create maps of 4x3, 2x2 and 1x1. The dialog tests in `packages/ui` use 10x9.

## Review

Separate spec-compliance and code-quality passes by Claude Opus through `agy`, both read-only: approve, approve. The implementation was done inline, because the change is about 20 lines.

## Live check

None. No UI code changed; the dialog already shows the planner's refusal message.

## Gate

Gate at edca8e6e: lint pass, typecheck pass, affected 1037 pass / 0 fail / 35 files (three shards, 0 skipped), corpus included in the affected run. Both subject repositories had the same `git status` before and after. CI: see the pull request.
