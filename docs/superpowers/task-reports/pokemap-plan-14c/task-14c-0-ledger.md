# Task 14C-0 ledger: hook extraction from WorldSurface

- Tier: High (canvas core). Pure refactor; oracle = existing `packages/ui/test/canvas` (382 tests, 18 files, none edited) plus new pin tests in a NEW file.
- Implementer: `chain.py --tier sonnet`: free hops failed/capped, `nvidia/nemotron-3.5-super-vl-120b-a12b` done (commit f51e131b). Orchestrator fix a403a6a6: the encounter hook was handed a fresh `{fetchEncounters}` object each render (effect dependency churn); now passes `adapter`.
- Mutation checks: 10 mutants, 5 killed by existing tests, 5 survived (M4, M6, M7, M8, M10); 8 pin tests in `useWorldHooksPins.test.tsx` kill them (see 14c-0-mutations.md). M10 is pinned at hook level (effect run count), not via WorldSurface.
- Reviews: Codex `gpt-6-astra` (gpt-6.2-astra is not in this account's catalog), separate spec and quality passes: `14c-0-review-spec.md`, `14c-0-review-quality.md`. Both "changes needed".
  - Applied: unused imports removed; `warpEpoch` no longer returned; caches returned as `ReadonlyMap`; `useWorldWarps` typed from `WorldSurfaceAdapter<P, C, W>` (no `unknown` world); pin test hoists its empty `levelByMap`.
  - Declined (spec finding 1): `sideByMap`/`borderEntries`, connection lines and the lens controls stay in the component. They are render derivations that share the one rect projection (P12-6), not fetch seams; moving them would widen the hook parameter lists with no behaviour gain. The plan's seams (warp fetch, encounter fetch, lens overlay inputs) are all moved.

- Gate at 511b3dff: 6642 pass / 1 fail / 332 files (known env fail: core/test/config/engine.test.ts); typecheck pass, UI build pass; subjects unchanged. Canvas dir: 18 files / 382 existing tests unedited, plus 8 new pin tests.
