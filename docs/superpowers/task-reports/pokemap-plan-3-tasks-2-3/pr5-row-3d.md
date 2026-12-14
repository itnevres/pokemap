# Plan 3 Tasks 2-3: row 3d (linked signs and Indicator read the staged wild table; off-table list)

Tier: High (save/session ownership, a wrong answer would not be caught automatically). Spec: E11, Q5(a).

## Changes
- `stagedWild.ts`: `stagedGbaView` / `stagedGbcWildView` give a project view whose `encounters()` / `wild()` answers the session's STAGED wild table (GBC only counts `data/wild/` constEdits). With nothing staged the project is returned unchanged.
- `signRefresh.ts`: species-linked sign refresh (GBA and GBC) reads the staged view, so a save that stages a wild edit and refreshes a linked sign in the same plan writes the new species. `refresh*LinkedSigns` also return `unrefreshed` (the map's sign-event signs the refresh did not rewrite: free, unmarked, hand-edited), with escaped GBA newlines (`\n`, `\l`, `\p`, `\r`) turned into spaces.
- Indicator species suggestions (GBA and GBC routes) read the staged view.
- Off-table list (Q5(a)): core `offTableSigns` (whole-word, unicode-safe, case-insensitive), `linkedSpecies(..., { includeSwarm })`, `gbaOffTableSigns` / `gbcOffTableSigns`, and an `offTableSigns` field in the save plan body of both families (preview and commit). Signs are listed, never rewritten. The sign-list flag is row 3e (UI).
- The four existing GBC plan-body assertions now include `offTableSigns: []`.

## Process note
A free model (glm-5.3-flash) reported "done" with only the core helper and no tests; Opus review caught it. Codex terra produced no usable diff twice; a Sonnet subagent finished the work. Two Opus reviews plus a review-fix round (E11 test rewritten to read through the server caches, escaped newlines, swallowed catch removed).

## Evidence
- Opus review round 2: ACCEPTABLE WITH FIXES, 0 blockers; all three should-fix items fixed (S1 E11 test reads through the server caches, S2 escaped newlines, S3 swallowed catch removed).
- Mutations 9/10 caught (`mutation-3d.md` in the p3d notes folder): GBA/GBC refresh reads disk, GBA/GBC Indicator read disk, GBA/GBC off-table `after` = disk, includeSwarm ignored, substring matching, case-sensitive matching. D5 (staged view counts every constEdit instead of only `data/wild/`) is an equivalent mutant: non-wild constEdits do not change the parsed wild data, so no test can observe it. The cache-invalidator mutations for the E11 test (GBC `forgetWild`, GBA `forgetEncounters`) were run by the implementer: the three E11 tests fail without them.
- Gate: eslint clean, typecheck pass, UI build pass, vitest 7304 pass / 5 fail / 5 skipped before the plan-body fix; the 4 plan-body failures are fixed (85/85 on the three affected files); the remaining failure is `engine.test.ts` (subject repo `porymap.project.cfg`, known, unrelated).
- Not covered: a route-level case for a hand-edited linked sign naming a dropped species (the text path is covered by `rawSignText` and `offTableSigns` unit tests); the sign-list flag (3e); the new server tests use temp subject copies and may skip in CI, so `EXPECTED_SKIPPED` may change.
