# Task 14B-3 ledger: terrain brush library (guard, validation, routes)

Tier: **Medium** (connected components, every wrong answer fails a test: strict guard, T18 validation, CRUD routes). Tests first, one combined spec-and-quality review, gate.

## Process

- Tests committed red first (`0abf871b`): `core/test/terrain/library.test.ts`, `server/test/terrainRoutes.test.ts`.
- Implementation through the `delegate` chain (tier sonnet): `particle-1:free` failed verify -> `nemotron-3.5-super-vl-120b-a12b` done (`3bbc8028`). Conductor fix: `TerrainBrush` imported from the model (tsc TS2459).
- Shared helper extracted: `isTilesetTieCompatible` in `core/src/world/patterns.ts` (14A pattern rule, noun parameter); `isPatternCompatible` delegates. `isObject`, `isIntegerIn`, `isJsonValue`, `hasExactlyKeys` exported for reuse.
- `loadBrushForMap(root, id, {family, openTilesetFiles, split, blockCount?})` is the one loader for 14B-4: order corrupt, missing, family, compat, invalid. A plain I/O error throws (the apply routes must catch it).

## Review (Codex out until Dec 12; Sonnet tier fallback `quality-reviewer`, combined)

- Result: **APPROVED**, 6 nits. Report: `task-14b-3-review-sonnet.md`.
- Applied (conductor, inline: about 10 lines): PATCH no longer calls `validateBrush`, so a brush listed disabled can still be renamed (new test "a brush that is listed disabled ... can still be renamed"); doc comment on `loadBrushForMap` about thrown I/O errors.

## Gate (origin/master merged in)

7082 pass / 1 fail / 16 skipped (355 of 357 files passed); typecheck pass; UI build pass. Failures: `core/test/config/engine.test.ts` (known env fail) and a `beforeAll` 10 s hook timeout in `addEvent/gbaCopy.test.ts` under load (known flake; passes alone, 11 of 11).
