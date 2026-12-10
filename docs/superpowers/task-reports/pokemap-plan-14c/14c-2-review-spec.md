# 14C-2 spec compliance review (handler reload seam)

Pass: SPEC. Range `cd605cef..f0233da3` (no uncommitted changes in the worktree). Read-only; no vitest/typecheck/build run (per the brief), so test outcomes below are reasoned from the code plus the recorded mutation tables, not re-executed.

Sources checked: plan `plan-14c-adjacent-maps.md` Task 14C-2 and Traps 6-7; spec rulings C14, C15, C17, the hub/handler interface lines (spec:95-96) and verification items 6-7; decisions.md Standing rule.

## Interfaces: what the task requires vs the code

| Requirement | Where | Verdict |
|---|---|---|
| `createProjectHandler(path, hooks?)` receives `{ dirtyMaps(), reload() }` from the hub | `index.ts:79-81` (`HubHooks`), `hub.ts:236` (hooks object), passed at `hub.ts:242` (swap) and `hub.ts:401` (startup open) | Met. Both build sites pass the hooks, so every handler the hub builds gets them. |
| `reload()` builds a new handler for the same root | `hub.ts:236` `reload: () => reloadCurrent()`, `hub.ts:252-256` `swapTo(current.info.root, false)` | Met. `info.root` is the normed root; test 3 pins equality. |
| Swap `current`, then dispose the old (order of `/api/hub/open`) | `hub.ts:239-249` | Met. Dirty check, then build (failure propagates before any state change), then `current = next`, then `old?.dispose()`. |
| Clears every cache the standing rule lists | per-handler caches at `index.ts:85,92,146`, `gbcRoutes.ts:281,298-299,402`; `openProject`/`openGbcProject` are not memoized | Met structurally: a new handler reopens the project and builds fresh symbol index and render caches. The only module-level caches found (`core/src/addEvent/sources.ts:9-10`) are test-snapshot-only; `blockEdit/usage.ts` uses WeakMaps keyed by the project object, so they reset with a new project. |
| Hub-level `reloadCurrent()` shares the path with `/api/hub/open` | `hub.ts:241` `swapTo`, used by `hub.ts:349` (open route) and `hub.ts:254` (reload) | Met. The open route's 409/500 responses and SR-F5 follow-up are preserved (`hub.ts:348-370`). |
| Dirty map refuses with `DIRTY_MAPS` naming it, swaps nothing | `hub.ts:28-36` `HubReloadError` (`code = "DIRTY_MAPS"`, `dirtyMaps`), thrown at `hub.ts:244` | Met. |
| Failed build leaves the old handler live | `hub.ts:245` builds before touching `current` | Met. |

## Step 1 test coverage (both families)

| Step 1 case | GBA | GBC |
|---|---|---|
| Add a map on disk, `reload()`, the map list shows it | test 1 (`hubReload.test.ts:104-125`), via `/api/groups` (no `/api/maps` route exists; `/api/groups` is the map-list route) | **Not covered**: test 1 GBC (`:126-141`) edits an object line in `maps/NewBarkTown.asm`, which the GBC route reads per request. See finding 1. |
| Old handler disposed after `current` points at the new one | test 2 (`:148-164`) | test 2 |
| Dirty map throws `DIRTY_MAPS` naming it, swaps nothing | test 4 (`:180-206`), real paint session | test 4 |
| Failed build leaves the old handler live | test 5 (`:210-226`), broken `map_groups.json` | test 5, emptied `attributes.asm` |
| Hooks actually wired (`reload()` via the hook, `dirtyMaps()` reads current) | test 9 (`:243-262`) | test 9 |

Mutation checks required by Step 5: dispose before swap (M1, killed by test 2 in both families), skip the dirty check (M2, killed by test 4 in both families and by hub.test.ts test 10), reuse the old project (M3, killed). M7/M8 (hook wiring) survived the first run and were killed by test 9, added in f0233da3. The recorded mutants match the source strings in `mutrun.py`.

## Findings

1. **Major: no GBC oracle that the open-time map list is re-read on reload** (`packages/server/test/hubReload.test.ts:126-141`). Step 1 asks for "add a map ... reload ... the list shows it" in both families. Trap 6 names GBC's open-time reads (`maps.asm`, `map_constants.asm`, `attributes.asm`, `blocks.asm` via `core/src/gbc/load/map.ts:254-257`). The GBC branch of test 1 instead duplicates an `object_event` line. Its own comment says this "does not discriminate reuse-old on its own", because `/api/map/:name` re-reads `maps/<name>.asm` per request. M3 as implemented (`const next = current;`, a no-op reload) is killed in GBC only by object-identity checks (tests 2, 3 and 9). The realistic regression is a new handler that keeps the old `GbcProject`, for example an `openGbcProject` memo keyed by root or a handler factory that reuses a passed-in project. That regression passes every GBC test: identity changes, dispose runs, and test 1's object count still goes up. In that case, after 14C-7 creates a GBC map, the reload "succeeds" while `/api/groups` and the world view never show it, and no test fails. Fix: in the GBC case, append a map to the scratch copy's `data/maps/maps.asm` group (plus a matching `map_const` line in `constants/map_constants.asm`, and `attributes.asm`/`blocks.asm` entries if the loader requires them, cloned from an existing small map). Assert `/api/groups` lacks it before `reloadCurrent()` and has it after. Then re-run M3 in a stronger form (cache `openGbcProject` by root) to show the kill.

2. **Minor: tests are in a new file, not the plan's `packages/server/test/hub.test.ts`** (plan Task 14C-2 "Files" and the Step 2/4 command). The new `hubReload.test.ts` is reasonable, since it needs a module-level `vi.mock` of `../src/index.js` for test 9, and that would affect every test in `hub.test.ts`. But the plan's Step 2 command no longer runs these tests. The ledger or plan should record the file change, and the verification command must include `hubReload.test.ts` (the mutation runner already does, `mutrun.py:21`).

3. **Minor: hook members are optional, not required** (`packages/server/src/index.ts:79`; `gbcRoutes.ts:280` repeats the shape inline instead of importing `HubHooks`). The interface says `hooks: { dirtyMaps(): string[]; reload(): void }`. With `dirtyMaps?`/`reload?`, a handler built without the hub (as in test 7 or standalone tests) gets no hooks, and 14C-7's create route must decide what to do then. If it treats a missing `dirtyMaps` as "no dirty maps", it can write while sessions are dirty, against C15/C17. Either make the members required on the hub path, or record here that 14C-7 must refuse (not skip the check) when a hook is missing. The duplicated inline type in `gbcRoutes.ts` can drift from `HubHooks`. Importing the type (a type-only import does not create a runtime cycle) would keep one definition.

4. **Minor: no post-reload 503 assertion on the old handler** (`hubReload.test.ts:148-176`). Test 2 shows `dispose` was called after the swap, and test 8 shows a 503 only for the `/api/hub/open` path. No test drives `probeStatus(old)` after `reloadCurrent()`. That is covered transitively because `dispose` is the same function, so this is low value. It is listed because the spec (verification 6) asks that "the old handler is disposed" after a reload.

5. **Minor (note for 14C-7, not a defect here): reentrant reload from inside a request** (`hub.ts:236`). 14C-7 will call `hooks.reload()` from a route running on the current handler. `swapTo` then disposes that same handler while its request is still running. Disposal only sets `disposed` and closes sessions, and the guard runs at request entry (`index.ts:331`, `gbcRoutes.ts:410`), so the response can still be sent, which matches C15 ("before the commit response is sent"). Also, `hooks.dirtyMaps()` reads the hub's *current* handler, not the caller's. An in-flight request on an already swapped-away handler would therefore check, and reload, the new project. 14C-7 should test both behaviours.

6. **Minor (naming): `HubReloadError` is also the 409 signal for `/api/hub/open`** (`hub.ts:349-352`). Behaviour is unchanged (same body, same `OpenConflict` shape). The class name and message prefix (`DIRTY_MAPS: ...`) describe the reload case only. This is cosmetic.

No Critical or blocker findings: the production code does exactly what the Interfaces line requires, and the `/api/hub/open` behaviour is preserved. The test-gap finding 1 is the reason for the verdict, because Step 1 explicitly requires both families and this is the case a wrong answer would not catch automatically.

VERDICT: changes needed
