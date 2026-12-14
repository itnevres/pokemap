FAIL

### 1. Invalid numeric inputs can pass connection validation

- **File:line:** `packages/core/src/edit/connections.ts:134` (also `:69-72`, `:112-117`, `:149`).
- **Severity:** High.
- **Concrete failing scenario:** Let the project contain only A, a valid 10x10 map with no connections. `checkNewConnection(proj, "A", "right", 0.5, { width: 1, height: 1 })` returns `{ refusals: [], warnings: [] }`, accepting a fractional block offset contrary to C2. With offset 5 and size `{ width: 1, height: 0 }`, it also returns the same clean result: the empty span `[5,5)` incorrectly passes the overlap predicate against `[0,10)`. With offset 0 and size `{ width: NaN, height: 1 }`, it again returns a clean result because the right-edge placement and edge-span check never inspect the width. Separately, `offsetBetween({ x: 0, y: 0, width: 10, height: 10 }, { width: 1, height: 1 }, "right", 10, NaN)` returns `NaN` rather than rejecting it. The exported numeric types provide no finite/integer/positive invariant, and the tests exercise only valid numeric inputs.
- **One-line fix:** Validate finite integer coordinates/offsets and positive integer dimensions before geometry calculations, reject invalid inputs explicitly, and add regressions for fractional offsets, NaN and empty spans.

### 2. An unrelated broken layout aborts a valid local connection check

- **File:line:** `packages/core/src/edit/connections.ts:173`.
- **Severity:** Medium.
- **Concrete failing scenario:** A is a valid, isolated 10x10 map; unrelated isolated Z has a valid map record whose layout id is absent from the layout table. `checkNewConnection(proj, "A", "right", 0, { width: 1, height: 1 })` passes all local checks but throws when `buildWorld` seeds Z and its `sizeOf` fails. No geometry involving Z is needed: Z would be excluded by the component filter anyway. Even a locally refused candidate loses its refusal result to this unrelated exception. The unconditional call also rebuilds all placements and shelf-packs every component on every invocation; on the 1,209-map project, this repeatedly visits unrelated layouts in addition to rebuilding a second map-id index inside `buildWorld`.
- **One-line fix:** Compute/reuse validated placement data for the relevant component without requiring unrelated layouts to resolve, preserving local refusal results and reporting any unavailable advisory geometry explicitly.

### 3. The inverse leaks negative zero despite the normalization contract

- **File:line:** `packages/core/src/edit/connections.ts:66-72`.
- **Severity:** Low.
- **Concrete failing scenario:** `offsetBetween({ x: 0, y: 0, width: 10, height: 10 }, { width: 1, height: 1 }, "right", 10, -0)` returns `-0`: JavaScript evaluates `-0 - 0` as `-0`, contradicting the comment that equal coordinates always subtract to positive zero. `offsetFromPlacement` exposes the same result for a 10x10 source map. `reciprocal("right", -0)` normalizes to positive zero, so double reciprocity does not preserve this inverse's result under `Object.is`/Vitest `toBe`. Existing zero cases use positive coordinates and do not exercise this path.
- **One-line fix:** Normalize each computed inverse offset with `offset === 0 ? 0 : offset` and cover signed-zero coordinates in inverse and reciprocal tests.
