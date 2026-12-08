# Task 14B-2 spec review (Claude Opus, fallback for Codex)

Range `d7685b77..HEAD`, `packages/core/src/terrain/apply.ts` and `packages/core/test/terrain/{apply.test.ts,applyProperties.test.ts,gridHelpers.ts}`. Read-only review; vitest was not run (per brief).

**SPEC: APPROVED** (no blockers; 1 should-fix, 3 nits)

## Findings

1. **should-fix**: `packages/core/test/terrain/apply.test.ts:288-292`. Nothing tests ruling (b), "a non-terrain erase target triggers no neighbour repair". The only test uses a consistent pond, where a repair would rewrite every edge with its existing role anyway. Mutation: in `apply.ts:80-82,86-94`, build `affected` from every valid erase target and still write the erase cell only on terrain seeds. Every test would pass: the oracle pond does not change, the locality property allows changes within one step of any valid target, the chunking and idempotence properties stay true, and the erase branch of the "only terrain written" property allows role-to-role changes. Failing scenario: a hand-drawn inconsistent role block next to a land erase target gets rewritten, which the ruling forbids, and no test fails. Fix: add an erase on a land cell next to a stray `10` (a wrong shape) and assert the grid is unchanged and `changed` is `[]`.
2. **nit**: `apply.ts:39-43` and the tests overall. Nothing tests ruling (c), "the erase id is never a member". If you drop `id !== erase.metatileId` in the `extras` filter (line 43) or in `roleIds` (line 41), no test fails, because no brush in the tests has `erase.metatileId` among its role or extra ids. T18 validation (14B-3) refuses such brushes, so this cannot be reached through the hubs. It still matters for chunking: with a role whose id is the erase id, a painted seed stops being a member in the next chunk, and T15 breaks. Suggest one case with `extraMembers: [LAND]` where erase still erases and a LAND neighbour stays non-terrain.
3. **nit**: `apply.test.ts:307-320`. "erase does convert an extra-member cell ... and repairs the pond around it" asserts only the centre cell. It never checks the repair the name promises. By hand, the ring around the erased (2,2) becomes masks 20/80/5/65 (corners) and 124-less shapes, so it should differ from the input. A full-grid expectation would pin it.
4. **nit**: `apply.ts:38-45`. A role keyed by a non-canonical mask still makes its block id a member (`roleIds`), but `mapped` drops it, so the role can never be written. This only matters for brushes that T18 validation already refuses, so it is noted for the record.

## What I verified

- **Every expected grid in `apply.test.ts`, re-derived by hand** from T2/T4/T5/T8 and the CORE_IDS/PATH_IDS tables, with canonicalisation and nearest-role fallback (4 per orthogonal bit, 1 per diagonal, ties to the lowest mask). All are correct:
  - Isolated cell: mask 0, the four outer corners tie at 9, so 7 wins (17).
  - 3x3 pond: 28/124/112/31/255/241/7/199/193.
  - L shape: centre 247 (20); (3,2) raw N|SW|W|NW, SW dropped, 193 (16); (2,3) raw N|NE|W|NW, NE dropped, 193 (16).
  - Stray centre: mask 4 resolves to 7 (ties with 28 at 5); mask 64 resolves to 112 (ties with 193 at 5).
  - Top-edge row: 7/199/193 (NW of (1,0) and NE of (3,0) are dropped).
  - Top-left corner: raw N|NE|NW|W|SW resolves to 193.
  - 5x5 erase: 247, 199, 223 / 241, -, 31 / 253, 124, 127, so 20 13 21 / 12 1 14 / 19 11 22. `changed` = rect(2,2,4,4).
  - Path T: 4, 68 (SE dropped), 84, 68 (SW dropped), 64, 17 (NE/NW dropped), 1.
  - Corner: 4, 68, 80, 17, 1.
  - Cross: 16, 4, 85, 64, 1.
  - Path erase: both neighbours become mask 0 (30).
  - GBA pond, erase and collision-only repair: values match `gbaCell` and the erase cell {1,2,7}.
  - GBC key-only writes are correct.
- **apply.ts against the spec and rulings:**
  - Membership is by `metatileId` only, and the erase id is excluded (ruling c).
  - The post-stroke terrain set is built up front: pre-stroke members plus P, or minus the terrain targets (lines 71-80).
  - Affected = seeds + their in-bounds 8-neighbourhoods (84-92).
  - Seeds are written as role (paint) or erase cell (erase). Non-seeds are rewritten only when they hold a role id, so extras and non-terrain cells are never repaired (ruling a, T5) (111-115).
  - An erase with no terrain targets returns early with no repair (ruling b, T4).
  - T8: out-of-bounds neighbours set their bit (56).
  - GBC writes only `metatileId`, even when the role cell carries collision/elevation. GBA writes collision/elevation (98-107).
  - The output is a fresh array with fresh blocks, and the input is never written.
  - `changed` is row-major and does a shallow every-key comparison with a key-count check.
  - Out-of-bounds targets are skipped and duplicates removed (62-69).
- **T15 chunking independence holds (proof sketch, no counterexample found):**
  1. Every non-seed write turns a role block into a role block, so membership is preserved. Paint seeds become members; erase seeds become the erase id, which is never a member.
  2. So the union of the per-chunk seed sets equals the one-shot seed set. For erase this holds because a target that was terrain and was not erased earlier is still terrain.
  3. A cell's last write comes from the last chunk whose affected set contains it. No later chunk has a target within one step of that cell, so its 8-neighbourhood membership at that moment already equals the final membership.
  4. The decision to write or skip is also the same: in both cases a cell is written if it is a seed or currently holds a role id, and a seed in an earlier chunk holds a role id later.
  5. This covers erase, extras, GBA permissions and hand-drawn inconsistent grids.
  6. The only break needs a role id equal to the erase id (finding 2), which T18 refuses.
- **The properties are strong enough** for the defects they target: 300 seeded random grids mixing land, other-brush blocks, extras and every role id; both families; both modes; out-of-bounds and (randomly) duplicate targets; random chunk sizes 1-4. Idempotence holds because repair preserves membership, so a second pass sees the same terrain set. The locality property checks within one step of any valid target, which is weaker than "of a terrain erase target" (finding 1).
- **Mutation record** (ledger M1-M8): plausible against the tests I read. M3 rightly does not list the land-target erase test, because erasing land with land is a no-op. I did not run mutations (the brief rules out running tests). Finding 1 names the surviving mutation.
- **Scope:** only `apply.ts` plus tests and helpers. `paint.ts` is untouched, as the plan says. Consumers import by deep path (plan 14B-4 and 14B-6), so no `index.ts` export is needed. `TerrainResult` is exported.
