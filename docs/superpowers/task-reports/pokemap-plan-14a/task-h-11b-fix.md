# Task h-11b-fix: blockEditRoutes 11b.2 / 11b.3 local failures

Tier: Low. Cause is in the test oracle (`packages/server/test/helpers/blockEditRoutesSuite.ts`), not production code. Edit is ~20 lines in one helper, done inline (a brief would cost more).

## Cause
- CI has no subject repo, so `describe.skipIf(!present)` skips the whole suite there. Locally it runs.
- `findGbaConfirm` (used twice by 11b.2) calls `gbaConfirm(name, id)` for every (map, block id) pair. Each call re-ran `gba.mapNames().filter(layoutForMap...)` and `gbaConsumingLayouts` from scratch.
- Measured alone at master `b2448cc`: 11b.2 = 97.6 s (e-stream gate log: 91 s) against `it(..., 120_000)`. 11b.3 = 1.2-1.6 s.
- Result: any extra machine load pushes 11b.2 past 120 s and it fails with a timeout.
- Not reproduced: the failures themselves. All 53 tests passed alone, twice, in this worktree. The 11b.3 failure is a hypothesis (the timed-out 11b.2 keeps running and leaves state); 11b.3 is fast and correct on its own.

## Fix
Memoize `gbaConsumingLayouts` per symbol and the layout-id to maps index (`consumingOf`, `mapsOfLayout`). `gbaConfirm` returns the same answers in the same order. No assertion, fixture or timeout changed.

## Evidence
- Before: 11b.2 97635 ms. After: 1835 ms (same fixture found, test passes). 11b.3 1243 ms. 26 passed / 27 skipped under `-t 11b`.
- Mutation check: not applicable (no assertion or production logic changed; the oracle still throws "fixture needs ..." if it finds no fixture).
- Gate: see the line below.

Gate at c246de8: 5656 pass / 1 fail / 305 files; typecheck pass, UI build pass; subjects unchanged. The one fail is `packages/core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg", the known environment failure (RESUME.md; RULES section 10).
