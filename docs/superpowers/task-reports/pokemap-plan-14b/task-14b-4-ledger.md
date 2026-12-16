# Task 14B-4 ledger: `tool: "terrain"` in both hubs' paint/apply

Tier: **High** (shared engine: undo, unsaved-block guard over repaired cells, hub I/O boundary; a wrong answer is not all caught automatically). Tests first, mutation checks, separate spec and quality reviews (Opus `high-risk-reviewer`).

## Process
- Tests brief: `OVERNIGHT\h-14b-tools\brief-14b-4-tests.md` -> chain.py tier sonnet (allow only `packages/server/test/terrainPaint.test.ts`).

## Review routing (2026-12-14)
User directive via master 9: no Codex until told. Spec and quality reviews by Claude Opus high-risk-reviewer (separate). Briefs: OVERNIGHT\h-14b-tools\review-{spec,quality}-14b-4.md.

## Mutation checks (green: 36/36 in terrainPaint.test.ts, both hubs)
Each mutation applied to both hubs, then the file rerun; every one fails named tests in GBA and GBC.
- a. guard over targets only (not repaired cells): fails test 3 (unsaved-block guard over repaired cells), both hubs.
- b. apply only the first target: fails tests 1, 2, 3, 4, 10, both hubs.
- c. re-snapshot the stroke start on every apply (undo covers the last apply only): fails test 1 (one undo/redo for a 3-apply stroke), both hubs.
- d. cache the brush by id across requests: fails test 7 (brush edited between two applies), both hubs.
- e. no guard at all: fails test 3, both hubs.
- f. wrong effective block count (GBA: split only; GBC: 1): fails 5f, 3 (GBA) and 1, 2, 3, 4, 7, 8, 10 (GBC).

## Review findings (Opus spec + quality) and outcome
Both reviews: route code correct; old test file could not pass (duplicate brush names, 3-cell stroke expecting 3x3, guard test never reached the guard, number where the tie check wants the split object, isolated cell expected centre id). Test file rewritten from scratch (parametrized, both hubs). Not changed, logged in decisions-14b.md: GBA block count accepts the primary gap (design), GBC opens the session before the brush loads, error-text/validation duplication, raw vs canonical tileset path (harmless). Added a comment on the GBC `paint` closure.

## Re-review of the rewritten tests (Opus, read-only)
`TESTS: APPROVED`, no blockers or should-fix; all earlier findings resolved, every hand-derived grid re-checked. Four nits left as is: assert `canUndo` after `clearArea`, guard `afterAll` against a failed `beforeAll`, stale overlay until next reply, `>=` vs `>` on the extra-member/erase block-count checks has no test (test 10 uses core `applyTerrain` as oracle).

## Gate (after merging origin/master)
- typecheck: pass. UI build: pass.
- `npm test -- --no-file-parallelism`: 380 of 381 files pass; 7563 tests pass, 5 skipped. One failure, the known env failure `packages/core/test/config/engine.test.ts` (the subject repo's porymap.project.cfg; unrelated).
- terrainPaint.test.ts: 36/36 (18 GBA, 18 GBC); six mutations each fail named tests (above).
- CI pin `EXPECTED_SKIPPED` ("798" in ci.yml) not changed: this PR adds no skipped tests; CI arbitrates.
- Reviewers: Claude Opus (user directive: no Codex).
