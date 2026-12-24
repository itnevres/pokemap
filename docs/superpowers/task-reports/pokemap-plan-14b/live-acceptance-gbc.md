# 14B-7a: live acceptance of terrain painting on the GBC project

Tier: High. This report is the evidence that terrain painting writes correct game source.

The app ran from this worktree (hub server and Vite) in headless Playwright, on a scratch copy (`painted`) of the GBC
subject. A second copy (`untouched`) was never opened. Block coordinates are `(x, y)`, block ids are hex.
Screenshots are in `live-acceptance-gbc/`.

## Result

Terrain painting wrote exactly the painted cells, and both copies build. One UI defect was found (below).

Two maps were painted, not one. The water brush needs `johto` and the path brush needs a tileset with narrow blocks, so
each brush has its own map.

## Steps

| Step | Expected | Actual | Screenshot |
| --- | --- | --- | --- |
| Build the water brush in the brush editor | 9 roles: centre `$35`, shores `$31 $34 $36 $39`, corners `$30 $32 $38 $3A` | Passed, with a taller window (see Defect). 9 of 47 shapes mapped, erase block `$01`, saved to `pokemap/terrain-brushes.json` | `02-brush-editor`, `02a-palette-overlap`, `03-brush-saved` |
| Paint a 5x5 pond on `Route36`, blocks (2..6, 2..6), one drag | Corners, shores and centre by shape | Passed. Rows: `30 31 31 31 32`, three of `34 35 35 35 36`, `38 39 39 39 3A` | `04-pond` |
| Erase the middle block (4,4) | `$01` in the middle; the ring repairs | Passed. Middle rows: `34 35 39 35 36`, `34 36 01 34 36`, `34 35 31 35 36` | `05-erase-middle` |
| Inner corners | No block for them, so they fall back | The four diagonal neighbours of the hole, (3,3) (5,3) (3,5) (5,5), are inner corners. All four fell back to the **centre** role (`$35`), the nearest mapped shape | `05-erase-middle` |
| Undo | The full pond again | Passed. All 25 ids equal the pond step | `06-undo` |
| Redo | The erased pond again | Passed. All 25 ids equal the erase step | `07-redo` |
| Paint over an event: one block on (10,2), over the fruit tree | A notice that names the event | Passed. "Terrain painted over 1 event(s): object #5 SPRITE_FRUIT_TREE" | `08-event-notice` |
| The notice's Undo | The block returns, the notice goes away, the pond stays | Passed. (10,2) went `02` to `38` to `02`; the pond was unchanged | `09-notice-undo` |
| `Route36.asm` at the end | Byte-identical to the untouched copy | Passed. SHA-1 `98522adfbaa0c902179fe22e9ca0b8e4ca7df9d1` on both | n/a |
| Save `Route36` through the app | Only the `.blk` of this map | Passed. The dialog listed `maps/Route36.blk -- 25 blocks changed` | `10-save-dialog`, `11-saved` |
| Measure the path-like tileset | A recorded choice | `underground` (details below) | `12-rocket-base` |
| Build the path brush in the editor | Straights, corners, ends | Passed | `13-path-editor` |
| Paint a straight on `TeamRocketBaseB1F`, (5..9, 2) | `$09` on all five | Passed. `09 09 09 09 09` | `14-straight` |
| Paint a T, a corner and an end: (7,3) (7,4) (8,4) (9,4) | T falls back; corner `$10`; end `$09` | Passed. (7,2) became `08`, (7,3) `0C`, (7,4) `10`, (8,4) `09`, (9,4) `09` | `15-t-corner-end` |
| Save `TeamRocketBaseB1F` | Only the `.blk` of this map | Passed. `maps/TeamRocketBaseB1F.blk -- 9 blocks changed` | `16-path-saved` |
| Build check, untouched copy, then painted copy | Both pass | Passed (lines below) | n/a |

## Path tileset

The block sheets of these `gfx/tilesets` were rendered and looked at: `cave`, `dark_cave`, `elite_four_room`, `forest`,
`ice_path`, `johto`, `johto_modern`, `kanto`, `lighthouse`, `mansion`, `park`, `port`, `ruins_of_alph`, `tower`,
`underground`. The other tilesets were not looked at. This was a judgement by eye, not a computed measure. None of them
has a narrow path centred in its block. `underground` has the closest pieces: half-block wall strips and L corners. It
has no T block.

| Role (mask) | Block |
| --- | --- |
| centre (255) | `$01` |
| straight N-S (17), ends N and S (1, 16) | `$0C` |
| straight E-W (68), ends E and W (4, 64) | `$09` |
| corner E+S (20), S+W (80), N+E (5), N+W (65) | `$08`, `$0A`, `$10`, `$12` |
| erase | `$0D` |

The T at (7,2) has neighbours E, S and W (mask 84). It is equally near corner E+S (20), straight E-W (68) and corner
S+W (80). The lowest mask wins, so it became `$08`.

Brush membership is by block id. The room's existing walls use the same blocks, so next to a wall they count as path.
A first attempt at row 1, beside the north wall, gave `10 10 01 10 12` for that reason. This is the designed behaviour,
not a defect. The `.blk` in the scratch copy was restored from the untouched copy, the page was reloaded, and the steps
above ran on a wall-free area.

The water brush was also listed as unusable on the `underground` map ("The primary tileset differs"), as it should be.

## Changed files

`diff -rq untouched painted`:

- `maps/Route36.blk`
- `maps/TeamRocketBaseB1F.blk`
- `pokemap/terrain-brushes.json` (new)

`cmp -l untouched painted` prints a 1-based offset and octal values. `Route36` is 30 blocks wide,
`TeamRocketBaseB1F` 15.

`Route36.blk`: 25 bytes, every old value `5`.

| y | Offsets | New (octal) |
| --- | --- | --- |
| 2 | 63-67 | 60 61 61 61 62 |
| 3 | 93-97 | 64 65 71 65 66 |
| 4 | 123-127 | 64 66 1 64 66 |
| 5 | 153-157 | 64 65 61 65 66 |
| 6 | 183-187 | 70 71 71 71 72 |

`TeamRocketBaseB1F.blk`: 9 bytes.

| y | Offsets | Old (octal) | New (octal) |
| --- | --- | --- | --- |
| 2 | 36-40 | 37 35 35 35 35 | 11 11 10 11 11 |
| 3 | 53 | 15 | 14 |
| 4 | 68-70 | 35 35 36 | 20 11 11 |

These are the painted cells and no others. `maps/Route36.asm` and `maps/TeamRocketBaseB1F.asm` are byte-identical.

## Build check

- `Build check gbc at <scratch>/untouched: pass, pokecrystal.gbc 2097152, 3 s`
- `Build check gbc at <scratch>/painted: pass, pokecrystal.gbc 2097152, 3 s`

Both ran with `CLEAN=1`.

## Real subject

`git status --porcelain` in the real GBC subject printed nothing before and nothing after. The scratch copies and the
build work folder were deleted at the end.

## Defect (not fixed)

**The GBC block palette collapses in the right rail, so blocks cannot be picked.**

1. Use a 1500x950 window and open the GBC project.
2. Open `Route36`, choose Terrain, then New brush.
3. The palette's scroll area is 0 px high. The Patterns panel covers the palette cells, and a click on
   `metatile 0x38` is intercepted (`02a-palette-overlap`).

It also happens without the editor: on `TeamRocketBaseB1F` with one brush listed, the palette is about 40 px high
(`12-rocket-base`). A 1500x2200 window avoids it; both brushes were built that way. The GBA app was not checked.

The only console error was a missing `favicon.ico`.

## Gate

No code changed, so lint, typecheck and tests were not run.
