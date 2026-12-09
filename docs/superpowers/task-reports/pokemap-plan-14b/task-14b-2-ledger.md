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

## Reviews (Codex `gpt-6-astra` hit its usage limit until 3:58 PM; Opus-tier fallback `high-risk-reviewer` per the delegate skill, separate passes)

- Spec review (Opus): **APPROVED**, 1 should-fix + 3 nits. Re-derived every grid in `apply.test.ts` by hand: all correct. Chunking independence (T15) argued sound. Report: `task-14b-2-review-spec-opus.md`.
- Quality review (Opus): FINDINGS, 1 should-fix + 5 nits. Report: `task-14b-2-review-quality-opus.md`.

## Fix round (conductor, inline: about 25 changed lines in one file plus tests; a brief would cost more, logged per delegate section 9)

- Perf (should-fix): `changed` now built from the affected set only, sorted, and the terrain `Set` of the whole grid replaced by a predicate (`isTerrainAfter`); one O(N) copy remains, like `paintCells`.
- Fractional or NaN targets are skipped; targets past the end of a short `blocks` array are skipped (no holey output); role keys must be canonical decimal text (`"0x10"` and `" 255"` ignored); `idAt(i)!` assertion removed; doc comment on the export; redundant `canonicalMask` call removed.
- Spec should-fix: new test "an erase target that is not terrain triggers no repair ...". Nits: test for the erase id listed as an extra member, full-grid expectation for erasing an extra-member cell (by hand: (3,2) mask 17 -> 31 -> 14, (2,3) mask 68 -> 124 -> 11), GBA erase cell without collision/elevation, whole-number and short-array tests, non-canonical key test. 74 tests pass, `tsc` clean.

## Mutation checks after the fix round (new code; every one fails named tests)

Original M1-M8 re-run against the refactored `apply.ts` as R1-R8 (R1 repair only targets: 5 fail; R2 out-of-map not terrain: 2; R3 erase over non-terrain: 3; R4 rewrite non-terrain neighbours: 22; R5 collision on GBC: 1; R6 masks from the pre-stroke grid: 12; R7 repair rewrites extra members: 2; R8 erased cell stays terrain: 4), plus new N1-N7: N1 erase repairs around non-terrain targets ("an erase target that is not terrain triggers no repair ..."), N2 erase id as extra member ("the erase block is never terrain ..."), N3 GBA writes missing collision ("GBA: an erase cell without collision ..."), N4 lenient role keys ("a role key that is not canonical decimal text ..."), N5 fractional targets ("targets that are not whole numbers ..."), N6 short blocks array ("a target past the end of a short blocks array ..."), N7 `changed` lists every affected cell (14 fail).

## Gate (origin/master merged in, head before this ledger line `7f12ebd7`)

6716 pass / 1 fail / 5 skipped, 336 of 337 files passed; typecheck pass; UI build pass; subjects clean. Only failure: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (known env fail). `EXPECTED_SKIPPED` unchanged.
