# 14C-8: edge handles and new-map ghost

Tier: High, because it changes the canvas core and a wrong offset sign looks right on screen.

## What changed

- `packages/ui/src/canvas/EdgeGhost.tsx` holds the edge handles and the outline.
- `WorldSurfaceAdapter` has two optional slots, `edgeHandles` and `ghost`. GBA offers four sides. GBC offers only the sides without a connection.
- The pure connection maths moved to `packages/core/src/edit/connectionMaths.ts`. `connections.ts` re-exports it, so no caller changed.
- Nothing in the app sets the new `newMap` prop yet, so users see no change.

## Mutation checks

Each ran against `packages/ui/test/canvas/edgeGhost.test.tsx` (27 tests) in one lock hold. The source was restored afterwards.

| Mutation | Result | A named test that failed |
|---|---|---|
| Ghost snaps to pixels instead of blocks | 9 failed | "moves only in whole blocks, from the offset the drag started at" |
| Reported offset has the wrong sign | 9 failed | "reports the down edge offset for a drag of (16, -40) as 3, staying flush" |
| Handles show for a map that is not selected | 1 failed | "shows handles for exactly one selected map, each named" |

## Live check

- Screenshots of all four sides at two zoom levels, for both families, are in `14c-8-shots/`. They were taken with a temporary local change that set the ghost, which is not committed. Some were taken before the final outline contrast change in `world.css`.
- Regression check in the real app, GBA (`Route9`) and GBC (`MountMortar2FInside`): a click selects one map, Shift-drag sends one placement request, a Ctrl-drag marquee selects many maps, and no handle or outline appears. The placement requests were intercepted in the browser, so neither subject was written.

## Gate

See the pull request description.
