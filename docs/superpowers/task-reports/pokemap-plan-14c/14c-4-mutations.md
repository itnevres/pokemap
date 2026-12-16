# 14C-4 mutation checks

Each mutant rewrites one expression in `attributesPatch.ts` or `connections.ts`, runs
`connections.test.ts` + `attributesPatch.test.ts` under the test lock, then restores the file.
KILLED = at least one test fails. 40 mutants, all KILLED in the end.

## Run 1 (29 mutants against the first implementation)

| Mutant | Result | First failing tests |
|---|---|---|
| A1 connection lines out of order | KILLED | × Beta: south goes after north and before the existing east line; flags in canonical order 7ms; × Beta: west goes between north and east 3ms |
| A2 direction set not updated | KILLED | × Alpha (flags 0): north becomes the only flag and the connection line follows the map line 24ms; × Alpha (flags 0): south with offset 0 7ms |
| A3 zero set gives `0 \| WEST` | KILLED | × Alpha (flags 0): north becomes the only flag and the connection line follows the map line 7ms; × Alpha (flags 0): south with offset 0 1ms |
| A4 existing direction not refused | KILLED | × EDGE_TAKEN when the block already has that direction, naming the map 4ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > addGbcConnection: refusals > EDGE_TAKEN when the block already has that direction, naming the ma |
| A5 unsupported shape not refused | KILLED | × NEIGHBOUR_UNSUPPORTED for a 6-argument legacy connection, naming the map 4ms; × NEIGHBOUR_UNSUPPORTED for flags NORTH + SOUTH, naming the map 1ms |
| A6 set/lines mismatch accepted | KILLED | × NEIGHBOUR_UNSUPPORTED for flags WEST with an east connection line, naming the map 4ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > addGbcConnection: refusals > NEIGHBOUR_UNSUPPORTED for flags WEST with an east conn |
| A7 CRLF ignored | KILLED | × CRLF: the new line and the flags line keep CRLF endings 16ms; × CRLF: the entry uses the anchor's CRLF endings 2ms |
| A8 indent dropped | KILLED | × Alpha (flags 0): north becomes the only flag and the connection line follows the map line 7ms; × Alpha (flags 0): south with offset 0 1ms |
| A9 unterminated file gains a newline | KILLED | × no final newline: appending after the last line leaves the file unterminated 10ms; × no final newline: appending at the end keeps the file unterminated 1ms |
| A10 entry placed right after map line | KILLED | × after Beta: out-of-order connections come out canonical, border $0A 10ms; × after Gamma: the blank separator stays between the new entry and Delta 2ms |
| A11 MAP_EXISTS not refused | KILLED | × MAP_EXISTS when the new name is already a block 3ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > addMapAttributes > MAP_EXISTS when the new name is already a block |
| A12 hex lowercase | KILLED | × after Alpha: flags 0, no connections, border $FF 9ms; × after Beta: out-of-order connections come out canonical, border $0A 3ms |
| A13 entry connections reversed | KILLED | × after Beta: out-of-order connections come out canonical, border $0A 7ms; × CRLF: the entry uses the anchor's CRLF endings 1ms |
| A14 duplicate entry direction accepted | KILLED | × EDGE_TAKEN when the entry repeats a direction 7ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > addMapAttributes > EDGE_TAKEN when the entry repeats a direction |
| A15 blank separator dropped | KILLED | × after Alpha: flags 0, no connections, border $FF 6ms; × after Beta: out-of-order connections come out canonical, border $0A 1ms |
| A16 null anchor is the first block | KILLED | × null means after the last block: same text as after Delta 15ms; × no final newline: appending at the end keeps the file unterminated 5ms |
| C1 west/east swapped | KILLED | × west offset 3 places the target at (7, 23) 9ms; × west offset 0 places the target at (7, 20) 1ms |
| C2 reciprocal north/south swapped | KILLED | × north 2 is reciprocated as south -2 11ms; × south -1 is reciprocated as north 1 1ms |
| C3 span touching counts as overlap | KILLED | × NO_EDGE_OVERLAP when north/south spans only touch (offset equal to neighbour width) 13ms; × NO_EDGE_OVERLAP when the south span only touches from the left (offset -3, width 3) 1ms |
| C4 EDGE_TAKEN dropped | KILLED | × EDGE_TAKEN when the neighbour already has a link in that direction 17ms; × reports NO_EDGE_OVERLAP before EDGE_TAKEN when both apply 2ms |
| C5 touching maps count as placement overlap | SURVIVED |  |
| C6 placement overlap ignores component | SURVIVED |  |
| C7 ONE_WAY ignores reciprocal offset | SURVIVED |  |
| C8 ONE_WAY ignores reciprocal target | SURVIVED |  |
| C9 world position of neighbour ignored | SURVIVED |  |
| C10 fractional offset accepted | KILLED | × throws RangeError for a fractional offset 13ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > throws RangeError for a fractional offset |
| C11 empty size accepted | KILLED | × throws RangeError for a size that is not whole blocks of at least 1x1 9ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > throws RangeError for a size that is not whole blocks of at least 1x1 |
| C12 non-GBC direction accepted | KILLED | × throws RangeError for non-GBC directions, naming the bad value 3ms; × gbcPlaceFromConnection throws RangeError for a non-GBC direction 4ms |
| C13 refusal order swapped | KILLED | × reports NO_EDGE_OVERLAP before EDGE_TAKEN when both apply 11ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > reports NO_EDGE_OVERLAP before EDGE_TAKEN when both apply |

Survivors C5-C9 had no pinning test. Fixed by new tests in commit f0f5d1a8 (touching maps, neighbour world position, other component, reciprocal offset, reciprocal target).

## Run 2 (C5-C9 re-run after the pin tests)

| Mutant | Result | First failing tests |
|---|---|---|
| C5 touching maps count as placement overlap | KILLED | × maps that merely touch the new map are not a PLACEMENT_OVERLAP 7ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > maps that merely touch the new map are not a PLACEMENT_OVERLAP |
| C6 placement overlap ignores component | KILLED | × ignores maps of other components, even where the shelf-pack put one under the new map 22ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > ignores maps of other components, even where the shelf-pack |
| C7 ONE_WAY ignores reciprocal offset | KILLED | × ONE_WAY when the reverse link has the wrong offset 6ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > ONE_WAY when the reverse link has the wrong offset |
| C8 ONE_WAY ignores reciprocal target | KILLED | × ONE_WAY when the reverse link points at a different map 28ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > ONE_WAY when the reverse link points at a different map |
| C9 world position of neighbour ignored | KILLED | × places the new map from the neighbour's world position, not from the origin 9ms; FAIL  /node/ packages/core/test/gbc/edit/connections.test.ts > checkNewGbcConnection > places the new map from the neighbour's world position, not from the o |

## Run 3 (new logic after the review fixes: 3-argument shape, case, lone CR, const, safe offset, guards)

A5 and A6 are re-run because their code changed. `C14` (dangling-const `continue`) is not run: the branch is unreachable, `buildGbcWorld` throws first, and a test pins that throw.

| Mutant | Result | First failing tests |
|---|---|---|
| A5 unsupported shape not refused | KILLED | × NEIGHBOUR_UNSUPPORTED for a 6-argument legacy connection, naming the map 5ms; × NEIGHBOUR_UNSUPPORTED for flags NORTH + SOUTH, naming the map 1ms |
| A6 set/lines mismatch accepted | KILLED | × NEIGHBOUR_UNSUPPORTED for flags WEST with an east connection line, naming the map 11ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > addGbcConnection: refusals > NEIGHBOUR_UNSUPPORTED for flags WEST with an east con |
| A17 unsupported anchor accepted by addMapAttributes | KILLED | × a map_attributes line with 2 or 5 arguments is NEIGHBOUR_UNSUPPORTED, as neighbour and as anchor 8ms; × an unrecognised anchor is NEIGHBOUR_UNSUPPORTED for addMapAttributes too 1ms |
| A18 3-argument block refused | KILLED | × a block with no connections: the line goes right after map_attributes and nothing else changes 5ms; × a middle direction goes between the existing lines, with no flags to splice 1ms |
| A19 3-argument anchor gets a flags argument | KILLED | × addMapAttributes copies the anchor's 3-argument shape 6ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > vanilla pret 3-argument map_attributes > addMapAttributes copies the anchor's 3-argument shape |
| A20 3-argument neighbour gets flags spliced | KILLED | × a block with no connections: the line goes right after map_attributes and nothing else changes 6ms; × a middle direction goes between the existing lines, with no flags to splice 3ms |
| A21 taken check is case-sensitive | KILLED | × a capitalised existing direction still counts as taken 11ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > source spelling the loader tolerates > a capitalised existing direction still counts as taken |
| A22 ordering ignores case | KILLED | × a capitalised later direction still sorts after the new one 13ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > source spelling the loader tolerates > a capitalised later direction still sorts after the new one |
| A23 lone trailing CR dropped | KILLED | × a lone trailing CR at end of file is kept when inserting after the last line 9ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > source spelling the loader tolerates > a lone trailing CR at end of file is kept when in |
| A24 offset beyond safe integer accepted | KILLED | × offset too large to print as an integer 5ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > input guards (RangeError, nothing written) > offset too large to print as an integer |
| A25 duplicate const accepted | KILLED | × MAP_EXISTS when the new const is already used by a block 5ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > source spelling the loader tolerates > MAP_EXISTS when the new const is already used by a block |
| A26 border above 255 accepted | KILLED | × border above 255 17ms; FAIL  /node/ packages/core/test/gbc/write/attributesPatch.test.ts > input guards (RangeError, nothing written) > border above 255 |
| A27 non-identifier accepted | KILLED | × connection target name with a comma 5ms; × connection target const with a newline 1ms |
