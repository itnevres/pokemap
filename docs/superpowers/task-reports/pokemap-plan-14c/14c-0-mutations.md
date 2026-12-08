# 14C-0 mutation checks

Suite: `npx vitest run --no-file-parallelism packages/ui/test/canvas/WorldSurface.test.tsx packages/ui/test/canvas/WorldSurfaceInteraction.test.tsx` (72 tests). Baseline: 72 passed. Each mutation was applied alone, run, then reverted with `git checkout -- packages/ui/src`.

| Mutation | Result | Failing test (first reported) | Failures |
|---|---|---|---|
| M1 useWorldWarps: drop `warpEpoch` from fetch effect deps | killed | a stale failure response after a newer request never adds to the count (resolve newer request) | 7 |
| M2 useWorldWarps: delete `warpCache.current.delete(name)` in tile-version layout effect | killed | a stale failure response after a newer request never adds to the count (resolve newer request) | 7 |
| M3 useWorldWarps: delete unmount cleanup effect | killed | ignores a warp fetch that resolves after unmount without state writes or errors | 3 |
| M4 useWorldEncounters: delete `if (encounterCache.current.has(p.map)) continue;` | survived | none | 0 |
| M5 useWorldEncounters: remove `setFailedCount((n) => n + 1)` in rejection handler | killed | hands the border [] for a map whose encounter fetch failed and undefined for one still loading | 2 |
| M6 useWorldEncounters: store `null` instead of `FAILED_ENCOUNTERS` | survived | none | 0 |
| M7 useLensOverlays: `methodTintFor` always returns null | survived | none | 0 |
| M8 useLensOverlays: `levelColorByMap` ignores its input | survived | none | 0 |
| M9 useWorldWarps: drop `warpVersion` from warpMarkerEntries deps | killed | marker clicks within eight pixels select nothing; nine pixels selects the map; double-click requests the popup | 10 |
| M10 WorldSurface: `useWorldEncounters(visible, { fetchEncounters: adapter.fetchEncounters })` | survived | none | 0 |

Survivors: M4, M6, M7, M8, M10 (5 of 10). Killed: M1, M2, M3, M5, M9.

## Pin tests

New file `packages/ui/test/canvas/useWorldHooksPins.test.tsx` (8 tests, all pass unmutated). Each mutant applied alone to `packages/ui/src`, the file run via lockrun, then reverted with `git checkout -- packages/ui/src`.

| Mutant | Killing test (in useWorldHooksPins.test.tsx) | Failures |
|---|---|---|
| M4 delete `if (encounterCache.current.has(p.map)) continue;` | useWorldEncounters pins > fetches a map at most once: a new visible array with the same map does not refetch (resolved); also "does not refetch a map whose first fetch is still pending" | 3 |
| M6 store `null` instead of `FAILED_ENCOUNTERS` | useWorldEncounters pins > a rejected fetch is cached as exactly FAILED_ENCOUNTERS, counted, and bumps the version | 1 |
| M7 `methodTintFor` always null | useLensOverlays pins > method lens uses the cached methodTint per map and skips maps with no tint | 1 |
| M8 `levelColorByMap` ignores `levelByMap` (`themedLevelColorMap([])`) | useLensOverlays pins > level-curve lens colours each map from themedLevelColorMap(levelByMap); also "level-curve lens emits nothing for maps without a level entry" | 2 |
| M10 effect re-runs on every render (hook-level analogue: dependency array removed) | useWorldEncounters pins > does not re-run the effect when only the component re-renders with the same visible and adapter | 1 |

Note on M10: the original mutant lives in WorldSurface.tsx (a fresh `{ fetchEncounters }` object per render). Its only effect is an extra effect run that the has-cache check makes idempotent, so it is not observable through WorldSurface. The pin is at hook level: it kills the dependency-array mutant, and any caller that passes a fresh adapter each render would re-run the effect (visible iterated again). The literal WorldSurface mutant was not separately re-run.
