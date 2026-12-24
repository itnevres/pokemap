# Task 14C-7: new-map plan and commit routes

Tier: High. The commit writes several game source files at once and replaces the open project.

## What was built

- `packages/server/src/mapCreateRoutes.ts`: `POST /api/map-create/plan` and `/commit`, mounted by both handlers. The planner is passed in.
- `packages/server/src/sessionStore.ts`: `dirty()` now also counts an open paint stroke. The hub's open-project guard uses the same list.
- After a commit whose reload failed, the same handler refuses further creates with `409 REOPEN_REQUIRED`, because its project no longer lists what is on disk.
- `EXPECTED_SKIPPED` in CI is 830 (the three GBA tests in `mapCreateRoutes.test.ts`).

## Mutation checks

Each mutant makes the named test fail.

| Mutant | Failing test |
|---|---|
| Ignore the fingerprint at commit | PLAN_CHANGED when a shared file changed after the plan |
| Drop the dirty check | DIRTY_MAPS names every dirty map and writes nothing |
| Write the neighbour's file in a separate call | a failed write of neighbour.json leaves no new file or folder |
| Answer before the reload | commit writes every file and reloads before it answers |
| Drop the replaced-handler check | a handler replaced while the body is still arriving |
| Keep creating after a failed reload | a reload that throws / is absent still reports the create |
| Ignore an open paint stroke | dirty counts an open paint stroke |

An interrupted earlier run had left the replaced-handler mutant in the source. It is restored.

## Reviews

- Spec compliance (agy, Claude Opus): `changes`. One test gap, fixed: the real-project commit test now checks that every modified file changed. Nits on the other real-project assertions are left, because the made-up project compares the whole tree.
- Quality (agy returned no verdict twice; Codex `gpt-6.3-astra`): `severe`. Fixed: the open paint stroke, the handler left stale by a failed reload, the phantom last line in diffs, and the timing delay in the replaced-handler test.

## Known gaps, not changed here

- An edit request that is still reading its body when the create reloads the project can answer 200 from the discarded handler. This affects every reload, and `index.ts` already records it as deferred.
- `planNewMap` reads source and neighbour layout files without checking `brokenPaths`, so a layout path that leaves the project is read. The card excludes planner changes.
- `planNewMap` accepts any tileset name for a blank GBA map. The card excludes planner changes.
