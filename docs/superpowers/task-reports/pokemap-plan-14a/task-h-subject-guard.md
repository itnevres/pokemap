# Task h-subject-guard: guard the 20 subject-only test files, delete SUBJECT_ONLY_TESTS

Tier: Medium (about 20 test files plus CI config; a wrong guard could hide a test silently, so each file is proved below).

## What was wrong
Most of the 20 files already used `itWithCorpus` per test. They still failed CI at collection because:
1. Module-level `const proj = openProject(SUBJECT_ROOT)` (13 files) and module-level file reads (`encounters`, `tilesetData`, `metatile`) run even when every test is skipped.
2. `gbaBuild` and `gbaCopy` use plain `it` plus a `beforeAll` that copies the subject.
3. `mcp/writes` has two `describe`s whose `beforeAll` copies the subject (`cpSync(SUBJECT_ROOT, ...)`).
4. `charmap` had one plain `it` reading `${SUBJECT_ROOT}/charmap.txt`.

CI was reproduced locally by pointing `projectPath` in `pokemap.config.json` at a missing folder (reverted before commit): 22 failed suites over the 20 files.

## Change (guards only; no assertion edited)
- `core/test/helpers/corpus.ts`: new `subjectOnly(() => load())`. Subject present: returns `load()`. Absent: a stand-in that throws "guard this test with itWithCorpus" on any use.
- 13 files: `const proj = subjectOnly(() => openProject(SUBJECT_ROOT))` (query, renderWorld, coverage, layout, overlays, species, visual, suggest, metatileRange, connections, resolve, warpGraph, server `editSessions`).
- `encounters`, `tilesetData`, `metatile`: module-level `enc`, `PATHS`, `primary`, `secondary` wrapped in `subjectOnly`.
- `gbaBuild`, `gbaCopy`: `import { itWithCorpus as it }`.
- `charmap`: one `it` became `itWithCorpus`.
- `mcp/writes`: `describeWithCorpus = describe.skipIf(!hasProject(SUBJECT_ROOT))` for the hub `describe.each` and "GBA writes"; hooks of a skipped describe do not run. The 10 tests that need no subject now run in CI.
- `server/editSessions.test.ts` imports the helper by relative path (`../../core/test/helpers/corpus.js`) like the cli and mcp tests: in a worktree vitest resolved `@pokemap/core/...` to the main checkout's copy, which has no `subjectOnly` yet.
- `.github/workflows/ci.yml`: `SUBJECT_ONLY_TESTS`, its drift check and the per-file filter removed; the Test step is one plain `vitest run`. `EXPECTED_SKIPPED` raised (see below).
- `plans/plan-h-hardening.md`: follow-up bullet replaced by a done note.

## Evidence
Per-file results, 20 files, subject present, `--no-file-parallelism`, before (master) vs after: identical, 188 passed / 0 failed / 0 skipped in both runs; per file: query 2, renderWorld 3, writes 27, editSessions 6, gbaBuild 32, gbaCopy 11, coverage 7, encounters 11, tilesetData 8, layout 8, metatile 13, overlays 4, species 7, visual 2, charmap 16, suggest 7, metatileRange 4, connections 7, resolve 4, warpGraph 9.

Subject absent (CI simulation), after: 0 failed suites, 0 failed tests, 159 skipped (mcp 17, editSessions 6, the rest per file), the files that need no subject pass.

Mutation check (subject absent): changed one `itWithCorpus` in `coverage.test.ts` to plain `it`. It failed with `The GBA subject repo is not present, so "paths" is unavailable: guard this test with itWithCorpus`; the other six tests skipped. Reverted.

`EXPECTED_SKIPPED`: master pins 501. Local estimate 501 + 159 = 660; the exact CI number is taken from CI's own "Skipped count" step (the pinned public corpora differ from the local reference checkouts).

Not run locally: ESLint (not installed in this checkout); CI runs it.

## CI result
PR #93 CI green: 313 files, 5205 passed, 0 failed, 660 skipped. The `EXPECTED_SKIPPED` estimate of 660 was exact. Lint, typecheck and UI build also pass in CI.

## Gate
Gate at 5878743 (local, worktree, subjects present): 5868 pass / 3 fail / 313 files (2 failed); CI (subjects absent) is the green run above; subjects unchanged (both repos clean before and after).
Local failures, none caused by this change (no `packages/core/src` or `packages/server/src` diff vs master):
- `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg": known local failure, fails the same on master.
- `server/test/brokenPaths.test.ts` (2 tests, `toThrow(PathEscapeError)`): passes 15/15 on the main checkout (master), fails 2/15 in this worktree. Worktree artifact: the root `node_modules/@pokemap/*` junctions point at the main checkout, so the test's `@pokemap/core/gbc/load/pathGuard` import and the worktree's core `src` are two module instances and `instanceof` fails. Passes in CI.
