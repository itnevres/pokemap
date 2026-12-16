# Plan 3 Tasks 2-3: row 2c (GBC map header edit: maps.asm patcher, core op, route)

Tier: High. Reason: parses and rewrites a subject-repo source file (`data/maps/maps.asm`, argument splicing with CRLF and neighbour-line traps), shared-file ownership between maps (409), save/discard ownership and undo baseline, and a hook that runs after a committed save (a throw there makes a successful commit answer 500). A wrong answer would not be caught automatically.

## Changes
- `core/src/gbc/write/mapsPatch.ts`: `patchMapHeader` locates the `map` call by exact name (`===`, not prefix), requires the exact argument count and a unique name, splices arguments highest-first, re-parses the result and refuses (GENERATED_UNREADABLE) when another map's parse changed. Refusals are `MapsPatchError` (HEADER_UNSUPPORTED, BAD_VALUE, GENERATED_UNREADABLE).
- `core/src/gbc/edit/header.ts`: stages one field per POST as a constEdit on maps.asm (environment, landmark, music, phone flag, palette, fishing group); constants are validated against the project's lists, but the map's current and original values are always accepted (compound music, hack constants); setting a field back to its original removes the staged entry; one POST = one undo step.
- `core/src/gbc/project.ts`: `refreshHeaders` re-reads maps.asm into the existing `GbcMap` objects after a commit.
- `server`: `headerRoutes.ts` serves GET/POST `/api/edit/:map/header` for both families; GBC wiring in `gbcRoutes.ts` / `gbcHeaderOps`; `sharedFileOwnership.ts` makes a second map's edit answer 409 NOT_OWNER while another map holds maps.asm, and refuses undo/redo when the maps.asm baseline changed on disk (FILE_CHANGED); `commitInvalidators.ts` gains `addGuarded` (a failing post-commit hook is reported to `onError`, never rethrown) and the "headers" refresh and "metatile" invalidators.

## Process
- Implementer: Claude Opus subagent (tests first, 101 calls, 13 min; it could run nothing, so the conductor fixed typecheck/test errors found by the gate). Free hops and Codex not used (user directive 2026-12-14, no Codex until lifted; free hops failed on this size earlier).
- Reviews (Claude Opus, spec and quality as separate passes): spec PASS with S2 (a throw in `refreshHeaders` made a committed save answer 500: FIXED, guarded hook + test); quality S2-1 (metatile cache not cleared after commit: FIXED by registering a "metatile" invalidator) and S2-2 (FIXED).
- Review class to remember: ask reviewers "what runs after the commit succeeded".

## Evidence
- Gate (lock), full suite on the pre-merge head: eslint clean, typecheck pass, UI build pass, 7447 pass / 1 fail / 5 skipped (381 files); the 1 fail is the known `core/test/config/engine.test.ts` (subject cfg 96 vs 98).
- After merging `origin/master` (d57a5e8c) in (no conflicts): eslint, typecheck, UI build pass and the 7 task test files pass (111 tests).
- Mutation checks (19, run through the lock; `mut-2c.py`): 18 CAUGHT, 1 equivalent:
  - M6 (byte-equality guard `if (value === call.args[index].text) continue` dropped): EQUIVALENT mutant. Splicing an argument's own text back in produces identical bytes, so no test can tell; the guard is only a shortcut.
  - M19 (metatile cache not cleared on commit) was first NOT CAUGHT (registration-only test). Added `headerRoutesGbc.test.ts` "a commit clears the metatile thumbnail cache" (24 thumbnails of Route30 before and after a committed environment change, and again after putting it back); the test passes, and M19 re-run alone: CAUGHT. Affected file after the new test: 13/13 pass. The test uses the public PerfPlus corpus like its neighbours, so CI counts it as run, not skipped (CI on #136 passed with `EXPECTED_SKIPPED` "816" before it; unchanged).
- Live check: not done through the UI (the GBC header panel is row 2d). Covered by the route tests (`headerRoutesGbc.test.ts`, real routes against temp copies of the subject).
- CI `EXPECTED_SKIPPED`: this row adds corpus-gated tests (temp subject copies); the quoted pin in `.github/workflows/ci.yml` is bumped to the count CI reports.

## Follow-ups (S3, not done)
- `checkMapsAsmBaseline` also blocks undo/redo of unrelated steps; phone flag has no current/original escape; `import * as mapsPatch` only for `vi.spyOn`; `refreshHeaders` keeps the last of duplicate names; fish ops ignore a staged `fishGroup` (wildSharing.ts); no test for `===` vs `startsWith` at mapsPatch.ts outside the corpus-gated test; BAD_VALUE wrapper untested; refusal text repeats the map name ("Route30: Route30:"); no "opens no session" assertion for every refusal; the hook-names test only checks registration; CRLF fixture does not touch the last argument; shared `headerRoutes` imports the GBC `MapsPatchError`.
