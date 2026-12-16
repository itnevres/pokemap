# 14C-4 code-quality review (Opus, adversarial, read-only)

Range: `e0d60362..HEAD` (7e3287c5, 761a87b7, c32721ff, f0f5d1a8). I read the source and tests myself. I did not run vitest, typecheck or builds, as the brief instructs. Every claim below comes from tracing the code by hand.

## Verdict: PASS WITH FINDINGS

Critical 0 / Important 1 / Minor 4.

## What I checked and found sound (no finding)

- **CRLF**: `lineStyle` takes `eol` from the target block's own `map_attributes` terminator. The "later" insertion (`attributesPatch.ts:206`) and `insertAfter` both use it. The flags splice changes only the trimmed arg span, so the terminators around it stay intact.
- **Index shifts**: every insertion offset is after the flags span, so `flagsArg.start/end` are still valid in `out` (`attributesPatch.ts:205-214`). That holds because the `later` line, the last connection and the `map_attributes` lineEnd all sit at or past `flagsArg.end`. One call per line means no connection can share the `map_attributes` line.
- **Comments**: a comment on the `map_attributes` line or a connection line falls outside every arg span (`scanCalls` strips comments before splitting). It survives, and the test at :231 covers it. Commented-out `connection` lines never reach `scanCalls`.
- **Blank lines and comments between or after connections**: the block range runs from one `map_attributes` lineStart to the next, and only real `connection` calls inside it count. New lines go before the first later-direction line or directly after the last connection, so trailing comments and blanks keep their position.
- **Macro bodies**: `codeLines` is the same MACRO..ENDM skipper the loader uses, so the patcher and the loader agree on block membership. The legacy recursive `connection \1, \2, \3, (\4) - (\5)` sits inside the macro body and is never seen.
- **Flag whitespace**: `NORTH|EAST`, tabs and `NORTH  |  EAST` all split and trim correctly. Lowercase or duplicate flag words, `0 | NORTH`, `(NORTH)` and `NORTH + SOUTH` are all refused, never rewritten.
- **3-argument pret shape**: refused as NEIGHBOUR_UNSUPPORTED at `attributesPatch.ts:110`, and the corpus test checks this for every pret block.
- **Injection**: after f0f5d1a8, names, consts and targets must match `^[A-Za-z_][A-Za-z0-9_]*$`, so commas, spaces, `;` and newlines are rejected. NaN and fractional offsets are rejected. Border must be 0..255 and an integer. `-0` prints as `0`.
- **`!` assertions**: `args[3]!` (lines 111 and 209) is safe because the length is checked first. `parseFlagWords(...)!` (line 210) is safe because the shape check has already passed. `world.placements.get(neighbour)!` (connections.ts:114) is safe because `buildGbcWorld` places every map. `/^\s*/.exec(...)!` always matches.
- **connections.ts**: the half-open span test `a.start < b.end && b.start < a.end` is correct, and C3 kills a touching-is-overlap mutant. `-0` is normalised in the GBA `reciprocal` and `offsetBetween`. PLACEMENT_OVERLAP and ONE_WAY now have killing tests (C5-C9 re-run).
- **Vacuous tests**: the corpus loops assert `patches > 300`, `entries.length > 300`, `refused > 0` and `subjects === 1`, so none of them can pass with zero iterations. The unit tests compare whole files byte for byte, not counts.

## Findings

### I1 (Important): the case-insensitive direction logic has no test, so the guard against a duplicate connection is unprotected

- `packages/core/src/gbc/write/attributesPatch.ts:120`, `:194` and `:202` all lowercase the existing connection's direction. No fixture in `attributesPatch.test.ts` and no corpus line uses a capitalised direction: every fixture line is `connection north|south|west|east`. The 14c-4-mutations table has no mutant for this logic either.
- **Failing scenario (a surviving mutant)**: drop `.toLowerCase()` at `:194` and run the patcher on a block `map_attributes Beta, BETA, $35, NORTH` / `connection North, Alpha, ALPHA, 5` with `addGbcConnection(text, "Beta", {direction:"north", ...})`.
  - `unsupportedReason` still accepts the block, because it lowercases at `:120`.
  - EDGE_TAKEN is skipped.
  - A second `connection north, ...` line is written. The flags stay `NORTH`, so the loader accepts the file and nothing flags the duplicate edge. The user's source is corrupted silently.
- The same gap applies to `:202`: drop the lowercase there and a `connection East` line ranks -1, so a new `south` lands after it instead of before it.
- **Fix**: add a fixture block with `connection North, ...` that asserts EDGE_TAKEN for `north`, plus a canonical-placement assertion for a new direction next to a capitalised line. Then record the mutant result.

### M1 (Minor): a lone trailing `\r` at EOF is dropped when inserting after the last line

- `packages/core/src/gbc/write/attributesPatch.ts:149` (with `:131-135`).
- `splitLines` in asm.ts:39 deliberately trims a final unterminated `\r`, so `lineEnd = text.length - 1`. `terminatorAt` then returns null, because there is no `\n` after the `\r`. `insertAfter` rebuilds the text as `text.slice(0, anchor.lineEnd) + eol + ...` and discards `text.slice(anchor.lineEnd)`, which is that `\r`.
- **Failing input**: `HEAD + "\tmap_attributes Delta, DELTA, $15, WEST\r\n\tconnection west, Gamma, GAMMA, -1\r"` (a CRLF file whose final newline was truncated), then `addGbcConnection(text, "Delta", conn("east", ...))`. The output loses the final `\r`, and the new line is joined with that line's `eol` instead. That breaks the "byte-identical outside the edit" promise in the doc comment at :181-182. `addMapAttributes(..., null, ...)` behaves the same way.
- **Fix**: append `+ text.slice(anchor.lineEnd)` in the unterminated branch, or treat a trailing lone `\r` as the anchor's terminator.

### M2 (Minor): a very large integer offset is written in exponent notation

- `packages/core/src/gbc/write/attributesPatch.ts:173` (guard) and `:199`/`:261` (template).
- `Number.isInteger(1e21)` is true, and `` `${1e21}` `` is `"1e+21"`. **Failing input**: `addGbcConnection(FIXTURE, "Alpha", conn("north","Zed","ZED",1e21))` writes `connection north, Zed, ZED, 1e+21`. RGBDS rejects that line, and `parseNum` in the loader throws on reload.
- Even within the safe-integer range, an offset of `±2^31` or more is meaningless for the macro (its `_len`/`_x` arithmetic is byte-sized).
- **Fix**: also require `Number.isSafeInteger(offset)`, and preferably a sane bound such as `|offset| <= 255`, matching the border guard.

### M3 (Minor): `addMapAttributes` does not refuse a duplicate `constName`

- `packages/core/src/gbc/write/attributesPatch.ts:243`. Only `entry.name` is checked against existing blocks.
- **Failing input**: `addMapAttributes(FIXTURE, "Alpha", entry("Iota", "BETA", 0))` succeeds and writes a second block keyed `BETA`. Connections resolve by `targetConst` (`buildGbcWorld` and the ONE_WAY loop in `checkNewGbcConnection` both build `new Map(maps.map(m => [m.constName, m.name]))`). Whichever map comes last silently takes over every `BETA` link, and the world layout and the one-way checks point at the wrong map.
- **Fix**: also refuse with MAP_EXISTS when `analyze(text).some(b => b.ma.args[1]?.text === entry.constName)`.

### M4 (Minor): the dangling-const tolerance in `checkNewGbcConnection` is unreachable, and an unrelated map can make the check throw

- `packages/core/src/gbc/edit/connections.ts:113` and `:129`. `buildGbcWorld(proj)` throws a plain `Error` for any map in the project whose connection names an unknown const (`world/connections.ts:159-161`). So the `if (!targetName) continue; // a dangling const ...` branch at :129 can never run: by then the world build has already thrown for that same const.
- **Failing input**: a project where some map X has `connection north, Foo, NO_SUCH_CONST, 0`. A `checkNewGbcConnection(proj, "Hub", "south", 0, {1,1})` call for an unrelated `Hub` throws `X: connection north names unknown target const NO_SUCH_CONST` instead of returning refusals and warnings.
- The loader does not validate `targetConst`. The corpus has 0 misses, but a hand-edited subject repo could hit this. The dead branch also misleads readers. No test covers either side.
- **Fix**: either drop the `continue` and document that the call propagates `buildGbcWorld`'s throw, or catch it and return a refusal. Add a test either way.

## Notes (not defects)

- `buildGbcWorld` runs a full BFS and shelf-pack on every check, at O(maps + connections). That is fine for a save-time check. If the UI ever calls this per drag frame, cache the world per project revision.
- `lineStyle` takes the indent for new `connection` lines from the `map_attributes` line, not from existing connection lines. The corpus indents both identically, so the output is cosmetic-only either way.
