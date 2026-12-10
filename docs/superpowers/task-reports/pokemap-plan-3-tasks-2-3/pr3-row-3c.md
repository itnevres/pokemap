# Plan 3 Tasks 2-3, PR3 row 3c: routes, ownership, caches, used-by counts

Tier: **High** (writes to subject source, save ownership, cache ordering; CLAUDE.md triggers). Branch `claude/ecstatic-kapitsa-32c481`, merged with origin/master d44599cc.

## What it adds
- Core: `Project.forgetEncounters`, `GbcProject.forgetWild`, `loadGbcWildData(root, overrides)` + `gbcWildNames`, `wildSharing.ts` (used-by counts), `EditCommandStack.undo(session, validate?)`, `parseFishGroups` shares one record array across stacked labels.
- Server: `sharedFileOwnership.ts` (`requireSharedFileOwnership`, one owner check for `wild_encounters.json`, `maps.asm`-style whole-file edits and all `data/wild/*.asm`), `encounterRoutes.ts` (one module, `GET`/`POST /api/edit/:name/encounters`, mounted in both hubs), `gbaEncounterOps.ts` (slot, rate, addMethod), `gbcWildOps.ts` (grass/water/swarm slot+rate, fishRod/fishTime/fishChance, treemonList/treemonMap, roam, contest), `commitInvalidators.ts` (one named list per hub; GBA: encountersCache, coverageCache, speciesCache, project.forgetEncounters; GBC: symbols, options, render, warp, coverage, wild).
- Each op is one undoable command; refused and no-op requests push nothing and leave no session behind; undo and redo re-check ownership (both families).
- Read payload: staged tables with percentages from the staged parse, used-by counts (fish group users, treemon set users and shared data, time-group rod rows, roam target counts), swarm fishing group, loader defects.

## Decisions and known limits
- Reference pokecrystal's data-less `TreeMonSet_None` label makes the existing `parseTreemonSets` refuse that file. The reader is NOT changed: the read route answers 200 `unavailable: true` with a defect, ops answer 400. Test helper `gbcWildLoadableRoots()` skips such roots.
- Fish, treemon-list, roam and contest ops are not limited to the URL map's tables (shared tables; ownership is per file). The 3i UI must show that.
- GBA payload `percent` is the raw weight (a true percent only when weights sum to 100); `chances` has the merged per-species numbers.
- Each request re-parses the wild corpus (no per-request cache).
- E11 linked-sign test is deferred to row 3d.

## Reviews
- Round 1: Opus spec review and Opus quality review (`high-risk-reviewer`): 2 blockers each (GBA no-op dirtied the session; GBC redo skipped the owner check), plus should-fix (undo owner check, snapshot deep copy, stale baseline, `baseLabel` not tied to map, swarm fishing group missing). All closed in fix rounds 1-2 (f83384b6, 6f4af854).
- **Not done:** the Opus re-review of the two fix rounds (weekly usage reached 94%, stop rule 97%). Reviewer of PR3 should look at fix round 2 first: `EditCommandStack.undo` validate hook (`packages/core/src/edit/commands.ts`), the snapshot-by-reference change in `editSessions.ts`, `parseFishGroups` shared arrays.

## Mutation checks (driver `mut3c.py`, 6 of 6 caught, working tree restored clean)
| Mutation | Result |
|---|---|
| Owner check skipped on POST | CAUGHT (GBA + GBC ownership tests) |
| GBC redo/undo wild owner check never matches | CAUGHT (redo and undo tests) |
| GBA coverageCache not cleared on commit | CAUGHT (freshness test) |
| GBC wild cache not cleared on commit | CAUGHT (3 tests) |
| GBA `snapshotOf` omits encounterEdits | CAUGHT |
| `fishGroupUsers` inverted | CAUGHT (fixture + corpus tests) |
Not mutated: baseLabel-map guard, GBC `mapId` spoof guard (tests exist, mutation run skipped for usage).

## Gate (merged tree, through the lock)
- `npm run typecheck`: pass. `npm run build -w packages/ui`: pass.
- Full `vitest run --no-file-parallelism`: 364 files, 7177 pass, 2 fail, 5 skipped. Failures: `engine.test` real porymap.project.cfg (known env fail) and `ui/test/WorldCanvasContext.test.tsx` (load flake; passes solo 38/38; this PR changes nothing under packages/ui).
