# Task 14B-2 ledger: `applyTerrain` (paint, erase, local repair)

Tier: **High** (shared engine; hand-derived oracle grids; chunking-independence property). Tests first, separate Astra spec and quality reviews, mutation checks, gate.

## Process

- Tests committed red first (`ddb31b4b`): `apply.test.ts` (hand-drawn before/after grids per rule, each worked out by hand from T2-T5/T8 and the 13-role and path brushes), `applyProperties.test.ts` (300 seeded random cases: chunking independence, idempotence, input never mutated, `changed` exact and row-major, locality, only terrain written), `gridHelpers.ts`.
- Implementation through the `delegate` chain (tier sonnet): `particle-1:free` failed (no diff) -> `nemotron-3.5-super-vl-120b-a12b` failed (no diff) -> `z-ai/glm-5.3-flash` done (`d81a92a0`). Conductor re-ran verify: 5 files, 67 tests pass; `tsc -p tsconfig.base.json` clean.
- Rulings made here (OVERNIGHT decisions-14b.md): a cell holding only an `extraMembers` block is terrain for its neighbours but never rewritten by a repair (a paint or erase target on it still is); an erase target that is not terrain is ignored with no repair; the erase block id is never a member.

## Mutation checks (applied to `apply.ts`, tests run, restored)

| # | Mutation | Failing tests (named) |
|---|---|---|
| M1 | repair only the targets (affected set = targets) | "erasing the middle of a 5x5 pond ...", "erasing the middle of a straight run ...", "repairs a hand-drawn terrain neighbour ...", property "any chunking of a stroke ..." (4) |
| M2 | out-of-map neighbours are not terrain | "a stroke along the top edge ...", "a single cell in the top-left corner ..." (2) |
| M3 | erase writes over non-terrain targets | "erase leaves a block of another brush alone", property "paint never changes a cell that is not terrain ..." (2) |
| M4 | rewrite non-terrain neighbours | 21 tests, incl. every pond, path, edge and "two steps away" case |
| M5 | write collision/elevation on GBC | "GBC: only metatileId is written ..." (1) |
| M6 | masks from the pre-stroke grid (targets not terrain) | 12 tests, incl. "a 3x3 pond ...", "an L-shaped stroke ...", the path cases |
| M7 | repair rewrites extra members | "an extra member counts as terrain ... never rewrites it", property "paint never changes a cell that is not terrain ..." (2) |
| M8 | erased cell stays terrain for its neighbours | "erasing the middle of a 5x5 pond ...", "erasing the middle of a straight run ...", property "any chunking ..." (3) |
