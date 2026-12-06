# Task 14A-2 review (combined spec and quality)

Reviewer: OpenCode `opencode/deepseek-v4.1-flash-free`, `--agent plan` (edits denied), over `git diff b2448cc..c93eb43 -- packages/core/src` (delegate section 5, Sonnet-tier chain, first hop). Brief: spec bullets + checklist. Reply below, verbatim; each finding was checked against the code by the conductor.

## Conductor verdicts
- Major (guard can throw on a pathologically deep or throwing-getter `split`): CONFIRMED by reading (`isJsonValue` recurses, `Object.values` runs getters). Fixed: whole guard body in `try/catch`, returns false. Pinned by two tests (50000-deep nested split; throwing getter).
- Minor (`split: null` accepted by the guard but never matches in `isPatternCompatible`): CONFIRMED. Fixed: guard rejects a null split. Pinned by a test.
- Minor (`new Date()` etc. count as JSON-plain): not reachable from `JSON.parse` (the only source of the file); left as is.
- Nit (GBC label "secondary tileset"; arity of `tilesetFiles` unconstrained; no trailing newline): label/arity left as is (GBC has one tileset today; arity is compared by `isPatternCompatible`); trailing newline fixed.

## Reply
I'll start by reading the diff and the relevant files.
Let me empirically confirm the guard's edge-case behavior by running the same logic in the sandbox.
Findings for `git diff b2448cc..HEAD -- packages/core/src`.

## Major

**`packages/core/src/world/patterns.ts:55`** — `isJsonValue` recurses with no depth/shape bound, so the *exported* guard can throw, contradicting "never throws".
- File-reachable input: `isPatternLibraryFile(JSON.parse('{"version":1,"patterns":[{ …valid GBA pattern…, "split":' + '['.repeat(12000) + ']'.repeat(12000) + '}]'))` — `JSON.parse` succeeds, then `isJsonValue` recurses on the nested array and throws `RangeError` (reproduced in the sandbox runtime at ~12k depth; threshold is stack-size dependent).
- API input: any throwing getter, e.g. `isPatternLibraryFile({version:1,patterns:[{…, split:{get x(){ throw new Error() }}}]})` — `Object.values` invokes the getter and throws.
- Same class: a Proxy or a cyclic `split` handed in directly. A `try/catch` around the guard body (return `false`) is the simple fix.

## Minor

**`patterns.ts:53-55`** — objects with no enumerable values pass as "JSON-plain": `isPatternLibraryFile(lib([gba({split: new Date()})]))` → `true` (also `new Map()`, `/re/`, `{a:new Date()}`). Verified. Not reachable via `JSON.parse`, but breaks the stated contract that `split` is JSON-plain.

**`patterns.ts:100` + `:167`** — guard accepts `split: null` for GBA (`isJsonValue(null)` is true), but `isPatternCompatible` returns incompatible when `openSplit === null` *before* the deep-equal, so such a pattern can never match — even against an identical null split: `isPatternCompatible(gba({split:null}), files, null)` → `{compatible:false}` although splits are deep-equal. Either reject null in the guard (require a non-null split) or drop the `=== null` pre-check.

## Nit

**`patterns.ts:159`** — label logic assumes GBA: a GBC pattern with two listed tileset files reports "The secondary tileset differs" (GBC has no primary/secondary); index ≥2 is 0-based (`tileset file 2` for the third file).

**`patterns.ts:92-93`** — `tilesetFiles` arity is unconstrained, so `gba({tilesetFiles: []})` and `gba({tilesetFiles:["a","b","c"]})` pass, though the field comment says `[primary, secondary]`. Not a spec violation as written, just loose.

**`patterns.ts:176`** — file ends without a trailing newline.

Checked clean: `__proto__` from `JSON.parse` is an own enumerable key and is rejected by `hasExactlyKeys` (verified: 4 keys vs 3); huge `width` with a small `cells` array returns false without looping (`length !== height`/`row.length === width` short-circuit); `jsonEqual` is correct for JSON values (order-insensitive keys, `Object.hasOwn`, order-sensitive arrays); no dead/unused code; no read/write helpers; `PATTERN_LIBRARY_PATH` is correct and outside `.pokemap/`.

## Mutation checks (each applied alone to the final-before-review source, `patterns.test.ts` only, then reverted)
| # | Mutation | Result |
|---|---|---|
| M1 | collision max 3 -> 4 | 1 fail |
| M2 | GBC cell: allow extra keys | 1 fail |
| M3 | open tileset paths not canonicalised | 2 fail |
| M4 | GBA split check skipped | 1 fail |
| M5 | row width not checked | 1 fail |
| M6 | elevation max 15 -> 16 | 1 fail |
| M7 | GBA pattern may omit split | 1 fail |
