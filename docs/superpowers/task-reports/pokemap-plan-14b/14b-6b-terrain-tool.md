# 14B-6b: the Terrain tool on the map

Tier: High. It changes the canvas core, stroke order and undo.

## What changed
- `canvas/terrain.ts`: the terrain tool type and the adapter slots both families share (ghost cells, stroke replay).
- `canvas/useTerrainNotice.ts`: replays each applied body on a local copy of the grid and owns the event notice.
- `TerrainPanel` reports the selected brush only while it is usable; both workspaces build the tool from it.

## Choices beyond the card
- The notice goes away on any later change to the undo stack (undo, redo, event, header, encounter or block edit,
  Discard, Save), because its Undo would then remove that edit instead of the terrain. The session core counts these in
  `revision()`. Opening the encounter or wild-table dialog also clears it, since its first read applies session flags.
- A refused request adds nothing to the notice. If an earlier request in the same stroke covered an event, the notice
  still appears, because that part is applied and is one undo step.

## Gate
lint pass, typecheck pass, affected 1228 pass / 0 fail / 51 files (no skips; the private corpus is present on this machine).
Subject repositories: clean before and after.

## Mutation checks
| Mutant | Failing test |
| --- | --- |
| Notice on every stroke | "no notice when the stroke covers no event" |
| Repaired cells left out of the event check | "an event under a repaired neighbour raises one notice naming it" |
| Ghost drawn from the targets only | "hover draws exactly the changed cells, the repaired neighbour included" |
| Ghost computed on the grid from before a staged apply | "previews on the staged grid as it is after an apply" |
| Apply on mouse-up only | "a drag over three cells queues three bodies between one begin and one end" |
| Clip skipped (`sparseCells`) | `sparseGhost.test.tsx` "drops cells outside the map, fractional cells and duplicates" |

`applyTerrain` itself returns only in-bounds cells, so the clip mutant is caught by the sparse-ghost tests.

## Live check
Real app, headless Playwright, `NewBarkTown` in both families, on throwaway copies of the game projects. The water brush was
built through `POST /api/terrain-brushes` from the map's own water blocks, not through the brush editor. Its shapes are not
a full autotile set, so the pond looks patchy.

| Step | GBA | GBC |
| --- | --- | --- |
| Paint a 3x3 pond by dragging | 9 blocks changed | 9 blocks changed |
| Erase the middle | erase block written | erase block written |
| Undo, then redo | water back, then erased | water back, then erased |
| Paint over an event | notice named `OBJ_EVENT_GFX_LASS` | notice named `SPRITE_TEACHER` |
| Notice Undo | 0 blocks differ, notice gone | 0 blocks differ, notice gone |

No console errors during either run. Screenshots are in `14b-6b-screens/`.

## Review fixes (PR #160)
- The notice now follows the session core's `revision()`, and its Undo does nothing when `canUndo` is false.
- A map switch drops the grid carried between strokes, and a late reply cannot set it again.
- Added tests: Save, Discard, header or encounter edit, block apply and undo against the real session hooks; the three
  other steps of a GBC block; event outlines in both families.

| Mutant | Result |
| --- | --- |
| Notice ignores `revision` | 10 tests fail |
| Externally applied edits not counted | "the notice goes away on a header or encounter edit" |
| GBC checks one step only | "an event on step (x,y) of the painted block counts" |
| `outlined: []` | "outlines the changed cells that hold an event" |
| Carried grid survives a map switch | "a map switch drops the grid carried from a stroke ..." (4) |
| Late reply sets the carried grid | the `applyPaint` case of the same test (2) |
| Undo sent without `canUndo` | "with nothing to undo, the notice's Undo sends nothing" |

Gate: lint pass, typecheck pass, affected 1456 pass / 0 fail / 63 files; subject repositories unchanged by the run.

Live check of the fixes (headless Playwright, scratch copies): GBC `NewBarkTown`, the notice appeared over
`SPRITE_TEACHER` and Save removed it. GBA `LittlerootTown`, the notice appeared over `OBJ_EVENT_GFX_TWIN` and a header
music change removed it. The only console error seen in the first run was a missing `favicon.ico`.


## Follow-up: non-terrain bodies

`terrain.apply` now returns null unless the queued body's own `tool` is `terrain`, and `useTerrainNotice` skips a null
result. The test "a queued body of another tool is not replayed as terrain" fails without the guard. No live check:
the terrain tool only builds `terrain` bodies, so the app behaves the same.

Gate: lint pass, typecheck pass, affected 1211 pass / 0 fail / 49 files.
