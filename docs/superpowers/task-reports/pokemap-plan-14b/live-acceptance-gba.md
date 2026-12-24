# Plan 14B-7b: live acceptance of terrain painting, GBA half

Tier: High (the result is the evidence that terrain painting writes correct game source).

Date: 2026-12-24. Branch: `card/14b-7b-gba-acceptance`. No code changed.

**Result: every step passed, and no defect was found.** The survey for the path tileset was done by looking at
rendered metatiles (see "Path tileset").

## How it was run

- Two copies of the GBA subject in a fresh temp folder: `untouched` and a painted copy.
- The real app, served from the worktree (`serve.ts <copy>` and the Vite UI), driven by headless Playwright.
- The machine froze during the first run. Its copies survived, but its console output did not. The whole flow was
  therefore run again on a new copy (`rerun`) with output logged. All results and screenshots below come from the
  rerun. The rerun's `map.bin` is byte-identical
  to the first run's.
- Map: `SafariZone_Northwest` (40x40, primary `gTileset_General`, secondary `gTileset_Lilycove`).

## Steps

Screenshots are in `live-acceptance-gba/`. `14-saved.png` is byte-identical to `10-t.png`, so it does not show the
saved state. The `cmp -l` output under "Changed files" is what proves the save.

| Step | Expected | Actual | Screenshot |
| --- | --- | --- | --- |
| Build the water brush in the brush editor | 8 roles and an erase block, each with collision and elevation | Passed. 8 of 47 shapes mapped, collision 0, elevation 1; erase `0x001`, collision 0, elevation 3 | `01-water-editor` |
| Build the path brush in the brush editor | Saved with its roles | Passed. 11 roles, collision 1, elevation 0; same erase block | `02-path-editor`, `03-brushes-saved` |
| Paint a 5x5 pond | Each cell takes its role or the nearest mapped one | Passed. See "Shapes without a role". The bottom edge has no shore | `04-pond` |
| Erase its middle cell (20,17) | The cell takes the erase block, neighbours reshape | Passed. (20,17) is `0x001` 0/3 again; (19,17), (21,17) and the row below took edge and inner-corner roles | `05-erase-middle` |
| Undo | The full pond returns | Passed. All 25 cells equal the painted pond | `06-undo` |
| Redo | The erase returns | Passed. All 25 cells equal the erased pond | `07-redo` |
| Survey and choose the path metatiles | Tileset and ids recorded | Passed. All 242 tilesets rendered and compared by eye. Fence pieces of `gTileset_General`; no T piece seen in any tileset | n/a (read from files) |
| Path straight, (10,22) to (14,22) | Straight blocks | Passed. `0x149` | `08-straight` |
| Path corner and end, down from (14,22) to (14,24) | Corner, straight, end | Passed. `0x13A`, `0x142`, `0x142` | `09-corner-end` |
| Path T, down from (12,22) to (12,24) | No T role, so the nearest | Passed. (12,22) is `0x138`; the fence shows a visible gap on its west side | `10-t` |
| Paint over an event | A notice names it | Passed. Painting (33,7): "Terrain painted over 1 event(s): object #1 OBJ_EVENT_GFX_ITEM_BALL" | `11-event-notice`, `11b-notice-text` |
| Undo from the notice | The cell is restored, the notice goes | Passed. (33,7) is `0x001` 0/3 again | `12-notice-undo` |
| `map.json` at the end | Byte-identical to the untouched copy | Passed. Both SHA-256 `e40fc2da8e11e6bf46d9d5146152bab5e2ba2e3f5cb6a165edf65a6fc291ff7b` | n/a |
| Save through the app | Only this map's `map.bin` | Passed. `data/layouts/SafariZone_Northwest/map.bin -- 33 blocks changed` | `13-save-dialog`, `14-saved` |
| Compare the painted copy with the untouched one | Only painted cells differ | Passed. `map.bin` (33 cells) and the new brush file, see "Changed files" | n/a (command output below) |
| Decode three painted cells by hand | Metatile, collision, elevation match the role | Passed, see the table below | n/a (command output below) |
| Build check, untouched copy, then painted copy | Both pass | Passed (lines below) | n/a |

The browser logged no errors.

## Where the role values come from

Collision and elevation were copied from cells of existing maps that already use these metatiles.

Water brush (all collision 0, elevation 1):

| Role (mask) | Metatile | Source cell |
| --- | --- | --- |
| centre (255) | `0x170` | `SlateportCity` (37,1) |
| 124 | `0x12C` | `SlateportCity` (6,58) |
| 241 | `0x123` | `Route104` (3,40) |
| 31 | `0x125` | `DewfordTown` (11,1) |
| 112 | `0x145` | `SlateportCity` (7,58) |
| 28 | `0x146` | `Route105` (17,57) |
| 253 | `0x12B` | `Route104` (3,41) |
| 127 | `0x12D` | `Route105` (18,57) |

Path brush (all collision 1, elevation 0):

| Role (mask) | Metatile | Source cell |
| --- | --- | --- |
| 4 | `0x149` | `SlateportCity` (13,8) |
| 64 | `0x149` | `SlateportCity` (7,8) |
| 68 | `0x149` | `SlateportCity` (4,8) |
| 255 | `0x149` | no cell of its own, see below |
| 1 | `0x142` | no cell of its own, see below |
| 17 | `0x142` | `SlateportCity` (15,4) |
| 16 | `0x139` | `SlateportCity` (21,3) |
| 20 | `0x138` | `Route110` (18,2) |
| 80 | `0x13A` | `SlateportCity` (14,32) |
| 5 | `0x148` | `SlateportCity` (21,8) |
| 65 | `0x14A` | `SlateportCity` (15,8) |

Each path source cell was read again: its fence neighbours (north, east, south, west) give exactly the mask of the
role it is listed for. Two roles have no such cell. Role 1 (north only) took the value of (15,4), which has the same
metatile. Role 255 (all neighbours) took the value of the three `0x149` cells, which are all collision 1, elevation 0;
no map cell of shape 255 was used.

Among the path ends (roles 1, 4, 16 and 64), only role 16 (`0x139`) uses a piece that differs from a straight.
Role 1 uses the straight `0x142`, and roles 4 and 64 use the straight `0x149`. `0x139` was not painted in this run.

The erase block `0x001` with collision 0 and elevation 3 is the plain ground at the pond. It is not the plain
ground everywhere on the painted map: the old bytes under the fence are `0x5001` (the same metatile at elevation 5).
Erasing there was not exercised.

## Shapes without a role

The nearest mapped role wins (an edge neighbour counts 4, a diagonal 1); a tie goes to the lowest mask
(`packages/core/src/terrain/resolve.ts`).

| Where | Shape (mask) | Fell back to |
| --- | --- | --- |
| Pond bottom-left corner | 7 | 31 (`0x125`) |
| Pond bottom edge | 199 | 255 (`0x170`) |
| Pond bottom-right corner | 193 | 241 (`0x123`) |
| Cell directly above the erased cell, (20,16) | 199 | 255 (`0x170`) |
| Cells diagonally above the erased cell | 247, 223 | 255 (`0x170`) |
| Single water cell (the event test) | 0 | 28 (`0x146`) |
| Fence T at (12,22) | 84 | 20 (`0x138`) |

The bottom edge, and the top side of the erased hole at (20,16), therefore have no shore. In the maps surveyed, the most common block for shape 199 is plain ocean
`0x170`, so no bottom-shore metatile was assigned.

## Path tileset

Chosen: the fence pieces of the primary tileset `gTileset_General`, ids `0x132`-`0x134`, `0x138`-`0x13A`,
`0x140`-`0x142` and `0x148`-`0x14A`. The brush uses `0x138`, `0x139`, `0x13A`, `0x142`, `0x148`, `0x149`, `0x14A`.

Measured: the neighbour shape of every use of these ids in maps with this primary tileset. `0x149` sits in an E-W run
(89 uses with both sides) and `0x142` in a N-S run (78 uses).

### Comparison of the subject's tilesets

All 242 tileset symbols of the subject were rendered read-only with the project's own renderer (`renderMetatile`,
none skipped) into contact sheets, and the sheets were looked at. Likely candidates were enlarged.

| Tileset | Path-like narrow pieces seen | T piece |
| --- | --- | --- |
| `gTileset_General` (and its Frontier variants) | Post and white fences: straights, corners, ends | No |
| `gTileset_Johto_General` | Post and white fences | None seen |
| `gTileset_Route38_Farmland` | White fences; a water channel with straights (`0x328`), an end (`0x32A`) and a junction (`0x329`) | No. `0x329` is open on all four sides, a cross |
| `gTileset_BattleFactory` | Wall pipes with bends, drawn as larger pictures | None seen |

**No tileset with a real T piece was found.** The choice of the `gTileset_General` fences stands: they give ends,
corners and straights on a tileset that many maps use.

Limits: this is a judgement by eye, mostly at 1x scale, so a small piece could have been missed. A secondary tileset
was drawn with the primary of one layout that uses it (an unused one with `gTileset_General`), and some sheets show
broken graphics where that pairing is wrong. The subject's `git status --porcelain` printed nothing after the survey.

## Changed files

`diff -rq untouched rerun`:

- `data/layouts/SafariZone_Northwest/map.bin`
- `pokemap/terrain-brushes.json` (new; the diff prints it as `Only in rerun: pokemap`)

`cmp -l` on `map.bin` prints 66 lines: 33 cells of 2 bytes. Offsets are 1-based and byte values octal. The 33 cells are:

- the 5x5 pond, x 18-22, y 15-19, without (20,17), which is back to its original value (24 cells);
- the fence, (10,22) to (14,22), (12,23), (12,24), (14,23), (14,24) (9 cells).

No other cell differs. The full output, four lines per row (offset, untouched byte, painted byte):

```text
1237   1 106   1238  60  21   1239   1  54   1240  60  21
1241   1  54   1242  60  21   1243   1  54   1244  60  21
1245   1 105   1246  60  21   1317   1  45   1318  60  21
1319   1 160   1320  60  21   1321   1 160   1322  60  21
1323   1 160   1324  60  21   1325   1  43   1326  60  21
1397  15  45   1398  60  21   1399   1  43   1400  60  21
1403   1  45   1404  60  21   1405   1  43   1406  60  21
1477  15  45   1478  60  21   1479  15  53   1480  60  21
1481  15  54   1482  60  21   1483  15  55   1484  60  21
1485   1  43   1486  60  21   1557  15  45   1558  60  21
1559  15 160   1560  60  21   1561  15 160   1562  60  21
1563  15 160   1564  60  21   1565   1  43   1566  60  21
1781   1 111   1782 120   5   1783   1 111   1784 120   5
1785   1  70   1786 120   5   1787   1 111   1788 120   5
1789   1  72   1790 120   5   1865   1 102   1866 120   5
1869   1 102   1870 120   5   1945   1 102   1946 120   5
1949   1 102   1950 120   5
```

Three cells decoded by hand (little-endian; bits 0-9 metatile, 10-11 collision, 12-15
elevation):

| Cell | Offset | Old bytes (octal) | New bytes (octal) | New value | Metatile | Collision | Elevation | Role |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| (18,15) | 1237 | `001 060` | `106 021` | `0x1146` | `0x146` | 0 | 1 | water 28 |
| (21,18) | 1483 | `015 060` | `055 021` | `0x112D` | `0x12D` | 0 | 1 | water 127 |
| (12,22) | 1785 | `001 120` | `070 005` | `0x0538` | `0x138` | 1 | 0 | path 20 |

All three match their role.

## Build check

- `Build check gba at untouched: pass, pokemonHnS.gba 33554432, 16 s`
- `Build check gba at rerun: pass, pokemonHnS.gba 33554432, 30 s`

Both were clean builds (`CLEAN=1`). The two ROMs have different SHA-256 values (`d6b00739...` and `102a9af8...`).
This is consistent with the painted data reaching the build. It does not prove it: the ROM was not inspected.

## Real subject

`git status --porcelain` in the real GBA subject printed nothing before the rerun and nothing after the builds. The
"before" check was made before the rerun, not before the first run that the machine freeze interrupted. All writes
went to the temp copies, which were deleted at the end.
