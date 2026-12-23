# 14B-6b: the Terrain tool on the map

Tier: High. It changes the canvas core, stroke order and undo.

## What changed
- `canvas/terrain.ts`: the terrain tool type and the adapter slots both families share (ghost cells, stroke replay).
- `canvas/useTerrainNotice.ts`: replays each applied body on a local copy of the grid and owns the event notice.
- `TerrainPanel` reports the selected brush only while it is usable; both workspaces build the tool from it.

## Choices beyond the card
- The notice also goes away when any event changes. After another edit, its Undo would remove that edit, not the terrain.
- A stroke with a refused request shows no notice, for the same reason.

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
