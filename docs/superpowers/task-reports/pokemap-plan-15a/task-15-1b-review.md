# Task 15-1b review: combined spec and quality pass (High, parsing boundary)

Reviewer: Opus, independent. Range: `origin/master...claude/15a-1b` (HEAD 78a9da94). Read in full: `regionMap/gridParse.ts`, `regionMap/compose.ts`, the 15-1b part of `load/regionMap.ts` (126-581), the `types.ts` and `testRoots.ts` diffs, and the five test files. I checked the contract, the ledger, and spec R1, R3, R5-R8 and R11 against the code. No source file was changed. I ran mutations on a copy in the session scratchpad, using the worktree's vitest with `--no-file-parallelism`. The baseline was 39/39 across gridParse, compose, gbaRegionMap and real1b. I could not run corpus1b in the copy: `assertScratchRoots` refuses non-scratch roots, and I did not bypass that guard. Instead I ran the loader read-only against the real subject and the references with a tsx probe.

## Verdict

The contract is implemented faithfully. The fixtures I re-derived by hand all hold: the A2 bounding boxes, the projA rects with origin (1,2), the Alt page at 40x40, palBase 112 for indices 113..140 with a 32-colour `.pal`, and C8's 112..119 with 16 colours. The recorded deviations are consistent with the measured files: map.bin is 4,096 bytes with max byte 244, and the 128x128 PNG holds 256 tiles, so the u8 affine reading fits. The probe confirms the corpus pins, including cross findings 12/47/135 and pages Main 92 / Hoenn 54 / Johto 56. No S1. The gaps are a few robustness holes and a group of contract branches that no test exercises (16 of 27 mutations survive the synthetic suite).

Observation, not a defect: on the subject, all 56 Johto items raise `FOOTPRINT_MISMATCH` (path `src/region_map.c`). The entry table uses a different coordinate set (for example, LAKE_OF_RAGE has grid (15,0) but entry (9,1)). The loader reports the data accurately. 15-4b will draw 56 dashed rectangles on that page, and no test pins this count.

## S1

None.

## S2

**S2-1. The "never throws" promise breaks on deeply nested input.** `gridParse.ts:2` promises "never throws". But `parseInit` recurses once per `{` (`gridParse.ts:202`), and `evalIntExpr` recurses once per `(` or unary `-` (`gridParse.ts:112`, `:133`).
- Scenario: a header containing `u16 a[1][1] = ` followed by 30,000 `{` throws `RangeError: Maximum call stack size exceeded`. So does `#define X` with 30,000 nested parentheses. Both measured. `readHeaders` (`load/regionMap.ts:199-218`) and `readCFiles` (`:170-187`) call the parsers without a guard, so `loadGbaRegionMap` throws. That contradicts contract item 13 ("Never throws on a bad file"). Real decomp files never nest this deep, which limits the reach.
- Fix: cap the depth. Have `parseInit` take a `depth` parameter and return null past about 16. Have `evalIntExpr` fail past a depth of about 64. Also wrap each file's parse in `readHeaders`/`readCFiles` in try/catch that emits a `GRID_SHAPE` defect for the file.

**S2-2. Unreadable headers and `.c` files vanish without a finding.** `load/regionMap.ts:203` (`if (bytes === null) continue;`) and `:174` do this.
- Scenario: `region_map_layout.h` is a dangling symlink or has no read permission. Its page, grid source and cross findings disappear, and nothing tells the user why. Spec R11 says "A defect (... an unreadable file) names the component and what to change". The contract is silent on this, so the gap is real but narrow.
- Fix: push a defect for each unreadable `src/data/region_map/*.h`. Add a code such as `HEADER_UNREADABLE` to `FindingCode`, or reuse `GRID_SHAPE` with a clear message. Record it in the contract.

**S2-3. Tile-row addressing in compose is untested.** `compose.ts:80` computes `srcY = floor(tile / tilesAcross) * 8`. Every synthetic PNG is 24x8 or 16x8, one tile row (`compose.test.ts:73-229`, `gbaRegionMap.test.ts:51-55`). real1b checks only pixel (0,0) and the raster size (`real1b.test.ts:83-87`).
- Mutation M7: replacing the line with `srcY = 0` survives all 39 tests. On the real 16x16-tile `map.png` that renders the wrong art without any error. This is the contract's "tile row floor(t / (png.width/8))" rule, and nothing guards it.
- Fix: add a compose case with a 16x16 PNG (2x2 tiles) where tile 3 has a distinct index. Assert a pixel taken from tile 3. In real1b, also assert one pixel whose `bin` byte is ≥ 16, using the hand-derived PNG index.

**S2-4. Block comments are untested.** `gridParse.ts:16-26` handles `/* */`, but no test anywhere contains `/*`.
- Mutation M1: disabling the branch survives. A grid commented out with `/* ... */` would then become a phantom page, and a `{` inside a block comment would unbalance a real grid.
- Fix: in gridParse A4, add a commented-out declaration (expect it absent) and a `/* { */` inside a body (expect `error: null`).

**S2-5. Several contract branches have no test that can fail.** Mutations surviving the synthetic suite:
- M13: header liveness `unknown` when no `.c` is readable (`load/regionMap.ts:206`).
- M30: art liveness `unknown` (`:293`).
- M14: `SUFFIX_RUN` replaced by `/.*/` (`:277`). An unreferenced `map` stem would then be marked live because a `map_hoenn.bin` literal exists.
- M15: art and table source groups swapped (`:565`). Contract item 13's group order is unchecked, and corpus1b filters by kind, so it cannot catch this either.
- M10: case-insensitive table-name match removed (`:358`, `:361`).
- M33/M34: the pokedex `region_map` filter removed, or pokedex sets attached to pages (`:264`, `:550-559`).
- M35: `ART_PAL_UNREADABLE` swallowed (`:318`). `ART_PNG_UNREADABLE` (`:324`) and `ART_PAL_RANGE` from `derivePalBase` (`:333`) are also never triggered through the loader.
- M11: the `renderGbaRegionMapPage` catch rethrows (`:578-580`). The "never throws on bad input" test (`gbaRegionMap.test.ts:397-400`) passes `art: null`, so it never reaches the catch.
- M32: `ENTRY_TABLE_SHAPE` names the last bad line instead of the first. The test only checks `/line/` (`gbaRegionMap.test.ts:327`).
- M27: `SECTION_NO_GRID` limited to included headers. This decision is recorded in the ledger, but the ghost id `MAPSEC_G` is not in the JSON, so the test cannot tell the two behaviours apart.

Fix: one synthetic project per branch. (a) No `src/*.c` at all: headers and art are `unknown`. (b) An extra `map_hoenn` stem with only `map_hoenn` referenced: `map` is `unreferenced`. (c) A full `sources.map(s => s.kind)` order assertion. (d) A table named `gRegionMapEntries_alt` against label `Alt`. (e) `graphics/pokedex/region_map.{png,bin}` plus `graphics/pokedex/other.{png,bin}`: one art source, never on a page. (f) A bad `.pal` header, a garbage `.png`, and indices 200..250 with a 16-colour `.pal`. (g) Rendering a page whose `art.png` was deleted after load: expect `{ok:false}`. (h) Assert `toContain("line 7")`. (i) Add `MAPSEC_G` to the projB JSON and expect no `SECTION_NO_GRID` for it.

## S3

1. **Comment stripping ignores string literals** (`gridParse.ts:5-33`). Measured: in `const char *s = "/*";` followed by a grid, the grid is lost. I grepped every corpus `src/*.c` and found no real instance. Fix: skip `"..."` and `'...'` (with escapes) in `stripComments`.
2. **Designated row initialisers are placed in source order** (`gridParse.ts:233-242`). `{[1] = {B}, [0] = {A}}` yields rows `[B],[A]`, which silently swaps the orientation. Fix: return an error when a row designator differs from its position.
3. **`nameRef` is cut at the first comma** (`gridParse.ts:424,430`). `COMPOUND_STRING("A, B")` becomes `COMPOUND_STRING("A`. Fix: re-join `fields.slice(4)`, or split only at depth 0 outside strings.
4. **Some entry tables are skipped with no badRow and no finding.** Positional rows `{1,2,3,4,n}` (`ENTRY_ROW_RE`, `gridParse.ts:420`) and sized tables `RegionMapLocation g[MAPSEC_COUNT]` (`:419`) both fall through. This follows the contract, but the drop is silent. Fix: count non-designated `{...}` groups as badRows, and accept any bracket text in `ENTRY_TABLE_RE`.
5. **`u16 const sX[..][..]`** gives `elementType: "const"` (`gridParse.ts:255`), and octal `010` reads as 10 (`:55`). Fix: skip qualifiers in the type capture, and parse a leading `0` as octal or reject it.
6. **Entry lookup can fall back to an unreferenced header table** (`load/regionMap.ts:555-558`, `:360-367`). When the built `.c` table lacks a row, a same-named table from an unreferenced header supplies it. It does not happen on the subject today (all 56 rows come from `region_map.c`). Fix: try only `built` and `included` tables, or record the table's liveness in `detail`.
7. **Art that will fail at render time passes the load.** `validateArt` (`load/regionMap.ts:306-343`) does not check `bin` tile indices against the PNG tile count, or 4-bit bank overflow. Such a page gets non-null `art`, and `renderGbaRegionMapPage` then returns `ART_SHAPE` or `ART_PAL_RANGE` with no finding in the model. Fix: run `composeTilemapArt` once in `validateArt`, or do a cheap max-tile check.
8. **Render failures are mislabelled** (`load/regionMap.ts:579`). A `.pal` or `.bin` read failure comes back as `ART_PNG_UNREADABLE`. The contract allows this ("-style"), but the code misleads users. Fix: map the code to the file that failed.
9. **Unreadable art gets a real-looking hash** (`load/regionMap.ts:294`). An unreadable `.bin` gets the SHA-256 of an empty buffer, which looks like real content to a future 15b conflict check. Fix: use `rawSha256: ""` plus a finding.
10. **`#include` detection reads raw text** (`load/regionMap.ts:176`). An include inside `/* */` or `#if 0` marks a header `included`. Fix: match on `stripComments(text)`. Leave `#if 0` as a known limit.
11. **Page ids can collide** (`load/regionMap.ts:519`). Two included headers declaring the same grid name produce duplicate page ids, which makes the 15-3 `/page/<id>.png` route ambiguous. Fix: emit a finding and suffix the id.
12. **Quadratic cost on large inputs.** `lineOf` rescans from offset 0 for every row (`gridParse.ts:35-39`, `:459`), and `GRID_DECL_RE`/`ONE_DIM_RE` backtrack on long identifier runs. A 20,000-character run took 171 ms (measured), so 200,000 characters would take about 17 s. Fix: precompute line starts once, and use a sticky or word-boundary-anchored scan.
13. **The A7 exclusion check cannot fail** (`gridParse.test.ts:231`). `gRegionMapEntries[]` is filtered by the name rule anyway, so the `RegionMapLocation` exclusion check has no effect (M19 survives). Fix: use `sRegionMapEntries[]`.
14. **`ART_PAL_MISSING` path is unchecked.** No test asserts the path (M29 survives).
15. **15-1a comments were deleted** (`load/regionMap.ts` around lines 70-77 of the diff): two explanatory comments in `loadGbaRegionMapSources` ("code-unit order", "unreadable ... reported first"). The contract says to keep that function as it is. Fix: restore them. The `types.ts` reflow of `RegionMapFinding`/`RegionMapSources` is harmless.

## Mutation evidence (scratch copy; 39 synthetic tests)

| Killed (11) | Survived (16) |
|---|---|
| M2 `"0"`-as-none, M3 layer-count check, M4 last define wins, M5 hex, M6 row line, M9 palBase ignores 0, M12 GRID_ID included-only, M17 mismatch always, M22 10-line marker, M26 includer fallback, M28 map-section dedupe (flip and bank logic covered by B2/B6, checked by reading) | M1 block comments, M7 tile row, M10 case-insensitive table, M11 render catch, M13/M30 `unknown` liveness, M14 suffix run, M15 source group order, M19 RML exclusion, M27 SECTION_NO_GRID scope, M29 pal-missing path, M31 Main falls back to `sets[0]`, M32 first bad line, M33/M34 pokedex filter/attach, M35 pal-unreadable |

Corpus1b may catch M31 (Main falling back to `sets[0]`, which on the subject is `frame`) and possibly M34 (only the subject's Johto). It cannot catch the other survivors, because its summary omits art liveness, the cross-kind order and pixels.
