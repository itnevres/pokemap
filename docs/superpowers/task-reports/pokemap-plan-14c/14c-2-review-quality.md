# 14C-2 quality / adversarial review (handler reload seam)

Range: `cd605cef..f0233da3` (working tree clean, no uncommitted test changes). Read: `packages/server/src/hub.ts`, `index.ts`, `gbcRoutes.ts` (hooks spread into `createGbcEditRoutes`), `test/hubReload.test.ts`, both mutation reports, plan Task 14C-2 + Traps, spec C14/C15/C17. No tests were run (per brief); claims below come from reading the code.

## What holds up

- **Swap ordering.** `swapTo` (hub.ts:239-250) is fully synchronous: dirty check, build, `current = next`, `old.dispose()`. There is no `await` between the dirty check and the swap, so the check and the swap cannot race on the single hub thread. A build failure throws before `current` is touched, so `current` stays consistent on every error path (dirty → HubReloadError, build → original error, no project → "no project open").
- **POST /api/hub/open behaviour.** Same 409 body (`error` text and `dirtyMaps`), same 500 on build failure. If `current.dirtyMaps()` throws, the result is still a 500: it now comes from the inner catch instead of the outer one, with the same `errorMessage` text. The only observable difference is that handlers now receive `hooks`. Neither family reads `dirtyMaps`/`reload` yet. GBC spreads them into `createGbcEditRoutes`' options (gbcRoutes.ts:355), where no key collides (`onCommit`, `clearTilesetCaches`, `symbols`, `verifyCandidate`). GBA passes them to `createGbaAddEventRoutes`, which reads only `verifyCandidate`.
- **Cache clearing.** Every per-project cache is per-handler (`createSymbolIndexCache`, png/world/coverage caches) or a WeakMap keyed by the project object (core/src/blockEdit/usage.ts:51,291). A rebuilt handler therefore starts cold, and I found no module-level cache keyed by root.
- **Mutation evidence.** M1 (dispose before swap), M2 (skip dirty check), M3 (reuse old), M4 (clear current before build), M5, M6, M7 and M8 are all reported KILLED by named tests. The three mutations the plan requires (M1, M2, M3) are covered for both families.
- **Scratch hygiene.** Every write goes to a `createScratchDir()` copy under the real tmpdir. The subject roots are only read through `cpSync`. Scratch copies and homes are removed in `finally` / `afterAll`, through the owned-dir guard in `removeScratchDir`. No sleeps and no timing-based assertions.

## Findings

1. **major: the hooks handed over on the swap path are unpinned, so a mutant that drops them survives.** File: packages/server/test/hubReload.test.ts:243-262, guarding hub.ts:242.
   Test 9 reads `calls[calls.length - 1][1]`, which is the `createProjectHandler(path, hooks)` call made at startup (`opts.open`, hub.ts:401). It then uses that same closure-backed object. Mutant: change hub.ts:242 to `createProjectHandler(path)` without hooks. Test 9 still passes: `hooks.reload()` works through the closure whatever the rebuilt handler received. No other test inspects the hooks.
   Failure scenario: in the normal UI flow, the project is opened through POST /api/hub/open with no `--open`, so every handler comes from `swapTo`. That handler then has no `dirtyMaps`/`reload`. In 14C-7, `hooks.reload?.()` silently does nothing, so a created map never shows up and the GBC dirty check sees `[]`. This is the "wrong answer not caught automatically" case.
   Fix: in test 9, after `hooks.reload()` (and after a POST /api/hub/open), assert that the newest mock call's `[1]` is also a working hooks object: `toBe(hooks)`, or call its `dirtyMaps`/`reload`. Then record the mutant as KILLED.

2. **minor (forward risk for 14C-7): the hooks are hub-global, not bound to the handler that receives them.** File: hub.ts:236.
   `dirtyMaps` and `reload` always act on whatever `current` is now, not on the handler that calls them. The handler already documents a race (index.ts:334-340 "ponytail"): a POST that awaits `readBody` can resume after a swap and dispose.
   Scenario: a 14C-7 create commit on project A awaits its body. Meanwhile POST /api/hub/open switches to B. The commit resumes, calls `hooks.dirtyMaps()` and gets B's dirty list, writes A's files, then calls `hooks.reload()`, which rebuilds B (or throws DIRTY_MAPS for B after A was already written).
   This does no harm in 14C-2 because nothing calls the hooks yet. Either bind the hooks per handler (make `reload` refuse when `current !== self`), or require 14C-7 to re-check `ctx.disposed` after every await, before it calls either hook. Record whichever is chosen in the plan's 14C-7 interfaces.

3. **minor: GBC has no test showing the map list is re-read.** File: hubReload.test.ts:126-142.
   The plan's Step 1 asks for "add a map ... lists it" in both families. GBC test 1 edits `maps/NewBarkTown.asm`, which is read on every request (the comment admits this), so it would pass even without a reload. Reuse-old for GBC is caught only by identity checks (tests 2 and 3: `not.toBe(old)`). A mutant that builds a new handler around a cached or shared `GbcProject` would survive for GBC.
   Suggested oracle: add a header to `data/maps/maps.asm` plus `map_constants.asm` on the scratch copy, or edit one header's tileset or size, which is read at open (Trap 6), and assert the change appears only after `reloadCurrent()`.

4. **minor: `toThrow()` without a matcher.** File: hubReload.test.ts:220.
   Test 5 accepts any throw. If the GBC fixture stopped breaking the loader and something else threw instead (for example a future `detectEngineFamily` refusal), the test would still pass while testing a different path. Pin the expected message, or at least `not.toThrow(HubReloadError)` plus a pattern.

5. **minor: test 7 is close to vacuous.** File: hubReload.test.ts:228-237.
   It only shows that `createProjectHandler` accepts extra keys, which TypeScript already enforces, and no mutation targets it. Keep it as a smoke test or drop it. Do not count it as evidence.

6. **minor: `copySubject` leaks its scratch directory if the copy fails.** File: hubReload.test.ts:40-55.
   If `cpSync` throws partway, the directory is never passed to `removeScratchDir`. Wrap the copy loop in try/catch and remove the directory on failure. Also, each GBA test copies the full allow-list (about 19 s per test in the mutation logs), so the file costs about 2.5 min per run. That is not flaky with the 60 s timeouts, but it is worth sharing one read-only copy across the tests that do not write (tests 2, 3, 8 and 9).

7. **minor (note): `hub.close()` does not dispose `current`.** File: hub.ts:426.
   This is pre-existing and not introduced by this task. Tests 4 and 9 close the hub with a live dirty session. It is harmless today because the session is in memory only, but any future watcher or handle in a handler would outlive `close()` in these tests.

VERDICT: changes needed (finding 1 only; it is a test-only fix. The source change itself is correct.)
