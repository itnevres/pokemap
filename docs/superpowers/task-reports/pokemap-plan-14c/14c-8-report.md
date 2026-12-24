# 14C-8: edge handles and new-map ghost

Tier: High, because it changes the canvas core and a wrong offset sign looks right on screen.

## What changed

- `packages/ui/src/canvas/EdgeGhost.tsx` holds the edge handles and the outline.
- `WorldSurfaceAdapter` has two optional slots, `edgeHandles` and `ghost`. GBA offers four sides. GBC offers only the sides without a connection.
- The pure connection maths moved to `packages/core/src/edit/connectionMaths.ts`. `connections.ts` re-exports it, so no caller changed.
- Nothing in the app sets the new `newMap` prop yet, so users see no change.

## Mutation checks

Each ran against `packages/ui/test/canvas/edgeGhost.test.tsx` (27 tests at the time) in one lock hold. The source was restored afterwards.

| Mutation | Result | A named test that failed |
|---|---|---|
| Ghost snaps to pixels instead of blocks | 9 failed | "moves only in whole blocks, from the offset the drag started at" |
| Reported offset has the wrong sign | 9 failed | "reports the down edge offset for a drag of (16, -40) as 3, staying flush" |
| Handles show for a map that is not selected | 1 failed | "shows handles for exactly one selected map, each named" |

## Live check

- Screenshots of all four sides at two zoom levels, for both families, are in `14c-8-shots/`. They were taken with a temporary local change that set the ghost, which is not committed. Some were taken before the final outline contrast change in `world.css`.
- Regression check in the real app, GBA (`Route9`) and GBC (`MountMortar2FInside`): a click selects one map, Shift-drag sends one placement request, a Ctrl-drag marquee selects many maps, and no handle or outline appears. The placement requests were intercepted in the browser, so neither subject was written.

Wheel zoom mid-drag (PR feedback): the outline slipped from the pointer because the whole travel was divided by the new zoom. Travel now accumulates per pointer move. Live check (GBC, temporary uncommitted wiring): the grabbed block stayed at 5.00 of 10 before and after a mid-drag zoom, and the offset went 4, 4, 6. The new test fails without the change.

## Review

Two separate Codex `gpt-6.3-astra` passes (spec and quality). The agy Claude pool was out of quota.

Fixed, each with a test except the `ghost` gate:

- A drag survived a side change by the host (including a switch away and back, found on re-review), and a second pointer could take it over.
- The wheel over the overlay also scrolled or zoomed the page. The listener is now non-passive.
- A synchronous throw from `edgeHandles` skipped the error alert.
- Sides were fetched for an adapter without `ghost`, which shows no handles.

Kept as is:

- GBC reads `GET /api/map/:name` to learn the taken sides. The client holds no connection data, and nothing sets the ghost yet. The card's "not any request to the server" is read as not asking the server to create or plan anything.
- Handles need `ghost`, because the pick is reported through it.

Live Enter check (GBC, `MountMortar2FInside`, temporary uncommitted wiring): Enter on a handle picks the side, an arrow key moves one block, the wheel over the outline zooms the view, and Escape cancels.

Later review nits: an arrow press during a pointer drag was undone by the next pointer step, and a keyboard pan moved the outline off the pointer. The drag now keeps the grabbed block, not a start offset. Both new tests fail on the previous `EdgeGhost.tsx`. No new live check: nothing in the app sets the ghost.

## Gate

See the pull request description.
