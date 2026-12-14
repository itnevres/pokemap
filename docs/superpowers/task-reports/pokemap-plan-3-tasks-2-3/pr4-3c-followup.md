# Plan 3 Tasks 2-3: row 3c follow-up (SF1, SF2, M1)

Tier: High (save/discard ownership, stale-baseline handling on undo/redo). Source: Opus re-review of PR #126 (`3c-re-review-master.md`).

## Changes
- SF1: `checkWildBaselines` (`packages/server/src/sharedFileOwnership.ts`) runs in the undo and redo validators of both families. GBA compares the staged `encounterEdits.originalJson` with `wild_encounters.json`; GBC compares each staged `data/wild/` constEdit `before` with the file (same comparison as `guardGbcSave`). A stale baseline answers 409 `FILE_CHANGED`; the session and both stacks stay untouched.
- SF2: `sharing.swarmFishGroup.usedBy` now lists the maps whose main fishing group swaps to the swarm group (`swarmGroupUsers`, `fishSwarmGroup` exported from the GBC loader). The route test oracle was rewritten.
- M1: `stage()` replaces a staged edit in place, so a no-op re-set no longer reorders `edits` or pushes an undo step.

## Evidence
- Implementer: chain.py hop `opencode/deepseek-v4.1-flash-free` (commit ff022300 before reword).
- Opus review (`high-risk-reviewer`): APPROVE, no blockers or should-fix. Minors left: (a) once the file changes outside the app, every undo/redo in a session holding stale wild edits answers 409 and only discard recovers (the check could be limited to candidates whose baseline differs from the live session); (b) the `baseline === undefined` branch in `checkWildBaselines` is unreachable; (c) the SF1 tests restore disk without clearing server caches (safe under the current order).
- Mutations 8/8 caught (`mutation-3c-followup.md` in the p3c notes folder): GBA undo/redo check removed, GBA compare never refuses, GBC check removed, GBC compare never refuses, swarmGroupUsers inverted, route back to fishGroupUsers, stage() reorders again.
- Gate: typecheck pass, UI build pass, vitest 7203 pass / 1 fail / 5 skipped. The failure is `packages/core/test/config/engine.test.ts` (subject repo's real `porymap.project.cfg`: `warpBehaviors[0]` 96 vs 98), a data difference in the subject repo, unrelated to this diff.
