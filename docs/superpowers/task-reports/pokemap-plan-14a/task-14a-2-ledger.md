# Task 14A-2 ledger: pattern model, shape guard, compatibility check

- **Tier:** Medium. Reason: new pure module in `packages/core` with an ordinary shape guard; every wrong answer fails an automatic test (the conductor wrote the test file first as the oracle). No trigger from the High list: no async ordering, no ROM/decomp parsing, no writes (the file reader and writer are 14A-3).
- **Process:** tests first (`012e5ff`, failing); implementation through `delegate` (`chain.py --tier sonnet`); one combined spec-and-quality review; mutation checks (extra, cheap); gate.
- **Base:** master `b2448cc`. Branch `claude/plan-14a-2`.

## Files
- `packages/core/src/world/patterns.ts` (new): types `PatternCellGba`, `PatternCellGbc`, `PatternCell`, `SavedPattern`, `PatternLibraryFile`, `PatternCompatibility`; `isPatternLibraryFile`; `isPatternCompatible`.
- `packages/core/src/config/paths.ts`: `PATTERN_LIBRARY_PATH = "pokemap/patterns.json"` (a plain export; not in `ProjectPaths`).
- `packages/core/test/world/patterns.test.ts` (new, 40+ cases).

## Design calls (also in `OVERNIGHT\decisions-14a-2.md`)
- GBA pattern must carry `split` (any plain JSON value); GBC pattern must not.
- Ranges: GBA metatileId 0..1023, collision 0..3, elevation 0..15; GBC metatileId 0..255. Cells with extra or missing keys are rejected.
- Tileset files compared positionally after `canonicalTilesetPath` (slashes only, no lowercasing); reasons name primary / secondary / "tileset file N" and both paths; the split reason contains "split".
- The guard does not check the name rule (14A-3 routes own it).
- Split equality is a small own-key JSON deep-equal.

## Hop trail
- Implementer: `RESULT done task=14A-2 base=012e5ff30 head=c93eb43 | openrouter/baidu/ernie-5.5-flash-preview:free done` (first hop, no retry).
- Conductor fix: `jsonEqual` used `key in b` (prototype keys); changed to `Object.hasOwn` (one token).
- The first background launch of `chain.py` was started with `nohup ... &` and a second launch printed "worktree is dirty" while the first hop was still editing; the first run finished normally. Lesson: launch the chain once, with `run_in_background`, never with a shell `&`.

## Review
See `task-14a-2-review.md`.

## Mutation checks
See the table in the review file.

## Gate
See the end of this file.

Gate at `07565ac` (+ one test-types commit after it; `origin/master` already merged, "Already up to date" at `b2448cc`): 5697 pass / 1 fail / 306 files (1 failed file: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg", the known env fail); UI build pass; typecheck: the gate run failed on 7 `noUncheckedIndexedAccess` errors in the new test file (`gbaFiles[1]`, `cells[0][0]`), fixed by typing the fixtures; typecheck re-run on the fixed tree: pass, 0 errors; patterns test re-run after the fix: 41 pass. Subjects unchanged (both subject repos `git status --porcelain` empty before and after).
