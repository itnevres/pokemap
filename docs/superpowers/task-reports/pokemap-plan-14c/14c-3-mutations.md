# 14C-3 mutation checks

| Mutant | Result | First failing tests |
|---|---|---|
| M1 flip sign in left | KILLED | × placing B by forward placement and reading it back with offsetFromPlacement recovers the stored offset 5ms; × agrees with buildWorld's placements for every edge whose target is not in a conflict 14m |
| M2 height for left/right | KILLED | × placing B by forward placement and reading it back with offsetFromPlacement recovers the stored offset 6ms; × agrees with buildWorld's placements for every edge whose target is not in a conflict 15m |
| M3 reciprocal offset not negated | KILLED | × has 368 connections with a reciprocal, and exactly 6 one-way 7ms; × warns ONE_WAY for every map with a one-way outgoing connection, and not for a map with only reciprocal ones 1ms; × left 3 -> right |
| M4 dive treated as planar | KILLED | × placeFromConnection throws NonPlanarDirectionError for "dive" 4ms; × offsetBetween throws NonPlanarDirectionError for "dive" 0ms; × offsetFromPlacement throws NonPlanarDirectionError for "dive" 1ms |
| M5 skip NO_EDGE_OVERLAP span check | KILLED | × case 3: A right offset 10 {4,4} is past A's edge -> NO_EDGE_OVERLAP 7ms; × case 4: A right offset -4 {4,4} only touches A's edge at a boundary -> NO_EDGE_OVERLAP 1ms; × refuses NO_EDGE_OVERLAP for a |
| M6 skip EDGE_OVERLAP check | KILLED | × refuses EDGE_OVERLAP for a 1x1 map placed mid-edge on an existing right or down connection 9ms; × case 2: A right offset 5 {4,4} overlaps B's edge and rectangle 8ms; FAIL  /node/ packages/core/test/ |
| M7 reciprocal zero gives -0 | KILLED | × up 0 -> down 0, and the offset is +0 not -0 5ms; FAIL  /node/ packages/core/test/edit/connections.test.ts > reciprocal > up 0 -> down 0, and the offset is +0 not -0 |
| M8 span overlap uses <= | KILLED | × case 1: A right offset 6 {4,4} touches B only at the edge -> ONE_WAY 6ms; × case 3: A right offset 10 {4,4} is past A's edge -> NO_EDGE_OVERLAP 1ms; × case 4: A right offset -4 {4,4} only touches A' |
| M9 area overlap counts touching | KILLED | × case 1: A right offset 6 {4,4} touches B only at the edge -> ONE_WAY 9ms; × case 7: B down offset 0 {2,2} is clear, and B's only outgoing link is reciprocal -> nothing 2ms; × a map in a different wo |
| M10 placement overlap ignores component | SURVIVED |  |
| M11 drop ONE_WAY | KILLED | × warns ONE_WAY for every map with a one-way outgoing connection, and not for a map with only reciprocal ones 37ms; × case 1: A right offset 6 {4,4} touches B only at the edge -> ONE_WAY 6ms; × case 2 |
| M12 offsetBetween ignores flush (left) | KILLED | × returns null when left is not flush (toX = 6) 6ms; FAIL  /node/ packages/core/test/edit/connections.test.ts > offsetBetween > returns null when left is not flush (toX = 6) |
| M13 edgeSpan axes swapped | KILLED | × left and right span the y axis: [20, 60) 7ms; × up and down span the x axis: [10, 40) 1ms; × case 1: A right offset 6 {4,4} touches B only at the edge -> ONE_WAY 3ms |
| M14 ONE_WAY ignores reciprocal offset | KILLED | × warns ONE_WAY for every map with a one-way outgoing connection, and not for a map with only reciprocal ones 18ms; FAIL  /node/ packages/core/test/edit/connections.corpus.test.ts > planar connections |
| M15 right uses here.x not width | KILLED | × placing B by forward placement and reading it back with offsetFromPlacement recovers the stored offset 5ms; × agrees with buildWorld's placements for every edge whose target is not in a conflict 27m |
| M16 down uses wrong sign on offset | KILLED | × placing B by forward placement and reading it back with offsetFromPlacement recovers the stored offset 7ms; × agrees with buildWorld's placements for every edge whose target is not in a conflict 26m |
