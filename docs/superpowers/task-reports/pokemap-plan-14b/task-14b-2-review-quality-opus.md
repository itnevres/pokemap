# Task 14B-2 quality review (Opus fallback for Codex)

Range reviewed: `d7685b77..HEAD -- packages/core` (apply.ts +122, apply.test.ts +509, applyProperties.test.ts +132, gridHelpers.ts +112). Read-only. No vitest or builds were run, per the brief.

**QUALITY: FINDINGS** (1 should-fix, 5 nits, no blockers)

## Findings

1. **should-fix: per-call cost on the hover path.** `packages/core/src/terrain/apply.ts:72-73` and `:114-120`.
   Every call makes three full-grid passes, even though only `affected` (at most 9 cells per target) can change:
   - the `blocks.map` spread at line 32 (required: the purity test at apply.test.ts:493 pins fresh blocks);
   - a `Set` of every terrain cell (lines 72-73);
   - a `sameBlock` scan of every cell, which allocates two `Object.keys` arrays per cell (lines 114-120).

   On a 256x256 map (65,536 cells), plan 14B-6 runs this on every hover move over the staged grid. That comes to about 65k object spreads, up to 65k Set inserts, and about 131k key-array allocations for a ghost of roughly 9 cells. By my estimate (not measured) that is several milliseconds per move plus steady GC churn, which is a real share of a 16 ms frame.

   Two cheap fixes keep the same results:
   - Build `changed` from `affected` only, sorted ascending by index. Nothing outside `affected` is ever written, so the result is identical and the property test at applyProperties.test.ts:81 still pins it.
   - Replace the `terrain` Set with a predicate: `(paint && seedSet.has(i)) || (!seedSet.has(i) && isTerrain(i))`. For erase, seeds are removed, so the predicate is `!seedSet.has(i) && isTerrain(i)`.

   This leaves one O(N) copy, the same as `paintCells`.

2. **nit: fractional targets are not rejected.** `apply.ts:62-64`.
   The bounds check accepts non-integers.
   - `{x: 0, y: 0.5}` on a 4-wide grid gives `i = 2`, so cell (2,0) is painted and repaired. That is a cell the caller did not name.
   - `{x: 1.5, y: 0}` gives `i = 1.5`. The code writes `out["1.5"]` (a non-index property on the returned array) and `changed` misses it.

   NaN is filtered correctly, because every comparison is false. `paintCells` (edit/paint.ts:92-98) has the same gap, so this matches house style. Still, hover and drag targets reach the hub as request JSON in 14B-4. Add `Number.isInteger(t.x) && Number.isInteger(t.y)` to the `valid` filter here, or make sure the 14B-4 body validation rejects them.

3. **nit: a target past a short `blocks` array grows a holey output.** `apply.ts:98` with `:110`.
   If `blocks.length < w*h`, a paint target at an index at or beyond `blocks.length` spreads `undefined` and writes a block holding only `metatileId` (plus collision and elevation on GBA). If the target is not the last index, `out` gets holes, which later breaks any `blocks[i].metatileId` reader such as the `picture` helper or hub serialisers.

   `paintCells` without a key list skips such targets (paint.ts:96-98, "skipped (as the old GBA code did)"). Either skip `i >= blocks.length` in `valid`, or document the behaviour.

   Related type-safety point: the `!` in `idAt(i)!` at line 111 claims a value that can be `undefined` in this case. It is harmless because `Set.has(undefined)` is false, but the assertion is false. Write `const id = idAt(i); id !== undefined && roleIds.has(id)` instead.

4. **nit: role keys are parsed leniently.** `apply.ts:40`.
   `Number(key)` accepts `"0x10"` (16), `"1e1"` (10), `" 255"` (255) and `""` (0, which is a canonical mask). model.ts:26 says keys are "canonical mask as decimal text". A hand-edited brush with `"0x10"` would therefore silently map role 16.

   Non-numeric keys such as `"abc"` become NaN and drop out of `mapped`, which is correct. Their `metatileId` still joins `roleIds`, so membership and repair still apply, which is fine per T2.

   If brush save or load (14B-3) already validates keys, this needs no change. Otherwise parse with `/^\d+$/`.

5. **nit: an under-asserting test and an untested GBA guard.**
   - `apply.test.ts:307-320` is titled "erase does convert an extra-member cell ... and repairs the pond around it", but it only asserts index 12. The repair of the eight neighbours (for example (1,1) going from 18 to the role resolved for mask 20) is never checked. Either assert the full picture or drop "and repairs" from the title.
   - The `typeof cell.collision === "number"` and `typeof cell.elevation === "number"` guards at apply.ts:101-102 are not covered. No test passes a GBA role cell or erase cell that lacks those keys. Removing the guards would write `collision: undefined` into blocks and no test would fail. Add one case: a GBA brush whose erase cell is `{ metatileId: LAND }` keeps the block's own collision and elevation.

6. **nit: redundant canonicalisation.** `apply.ts:56`.
   `resolveRole` canonicalises its input itself (resolve.ts:17), so `canonicalMask(raw)` here runs twice. This is harmless. Pass `raw` or keep it for readability; either is fine.

## Checked and fine

- **Role cell for a mapped key.** `roleByMask.get(resolveRole(...))!` (line 56) is safe. `resolveRole` only returns members of `mapped`, and `mapped` is a subset of `roleByMask`'s keys. An empty `mapped` throws `RangeError` only when a cell needs a role, which T-validation ("255" is required) prevents.
- **`blocks.length > w*h`.** The extra entries are copied, never read, and never reported. That is acceptable.
- **GBC family.** It writes `metatileId` only, even when a cell carries collision and elevation. This is tested, including the key list.
- **GBA family.** It writes collision and elevation only when they are numbers.
- **The `as B` casts (lines 98, 100).** These are the minimum the generic spread needs and match paint.ts.
- **Membership.** It goes by id only, the erase id is excluded (T2/T4), and extras are never repaired.
- **Fixed post-stroke terrain set.** Repair reads the post-stroke set, and only role blocks (by pre-stroke id) are rewritten (T5). Seeds take precedence over role repair.
- **T8.** Out-of-map neighbours set the bit.
- **Erase with no terrain seeds.** It short-circuits to a fresh copy with no changes.
- **Hand fixtures.** I re-derived several by hand:
  - erase-middle-of-pond: (2,2) gives 247 = 20, (3,2) gives 199 = 13, (2,3) gives 241 = 12;
  - the top-edge stroke: 7, 199 and 193;
  - the corner fallback, 16.
- **Comments.** None of them lie.
- **Dead code and imports.** There is no dead code. All imports are used.
- **Tone.** The file is terser than paint.ts and documents less on `applyTerrain` itself (no doc comment on the export). That is acceptable, but a two-line doc on the exported function, covering the contract and the purity, would match house style.
- **Property tests.** The mulberry32 seeds are deterministic, and the 300 cases mix land, other, extra and wrong-shape role blocks, so repair is exercised. The properties are meaningful:
  - chunking equivalence would catch pre-stroke-mask bugs;
  - idempotence;
  - purity with frozen inputs;
  - `changed` against an independent scan;
  - locality;
  - per-mode write rules.

  The `picture` and `pic` helpers render both sides the same way (padStart 2, single space), so failures diff as grids and the comparison is not vacuous.
