# 14B-6 part 1: sparse ghost on the map surface

Tier: High, because it changes the shared canvas core that both families draw through.

## Change

- `MapSurfaceAdapter` has an optional `ghostCells(tool, cell)` slot that returns `{ cells, outlined }` or `null`.
- `sparseCells` in `cells.ts` drops cells outside the map, non-integer cells and duplicates, and sorts in row order.
- `MapSurface` draws one ghost per cell and a solid 4 px outline on outlined cells. A `null` answer or a missing slot keeps the `brushSize` footprint. A marquee still replaces either ghost.
- The slot's answer is memoised on map, cell, tool, `adapter.blocks` and map size.

## Notes for the Terrain card

- The slot is keyed by `adapter.blocks` as the staged grid. A change to events alone does not call it again until the cell, tool or grid changes.
- The tool must keep its identity between renders, or the slot runs on every render. Both families memoise `activeTool` today.

## Mutation checks

All in `packages/ui/test/canvas/sparseGhost.test.tsx`. Run in two lock holds, because each run spends about two minutes in global setup and one command is limited to 10 minutes.

| Mutant | Failed tests (one named) |
|---|---|
| Draw the bounding box | 4, including "draws each cell on its own, not the footprint or the bounding box" |
| Skip the clip | 1, "does not draw outside, fractional or duplicate cells" |
| Leave the cells out of `decorateDeps` | 6, including "redraws for another set of cells, and only then" |
| Ignore `outlined` | 2, including "adds a solid, wider outline on outlined cells only, over every ghost" |
| Draw during placement | 1, "is hidden during Add Event placement" |

## Gate (on the working tree based on 9fe57e19)

- eslint on the four changed files: pass.
- `npm run typecheck`: pass.
- `vitest related`: 50 files, 1178 passed, 0 failed, 0 skipped.
- Both subject repositories were clean after the run.

## Live check

GBC app (`serve.ts --gbc` with Vite), NewBarkTown: a block picked with the Dropper, then hovered with the Pencil, draws the dashed one-block footprint as before. No family implements the slot, so no sparse ghost is visible. The GBA app was not opened; it uses the same surface code.

## Reviews

`agy` was not installed, so both passes ran on Codex `gpt-6-astra` (read-only).

- Spec compliance: approve, no findings.
- Code quality: changes. Neither finding was applied.
  - P2, the memo ignores `ghostCells` inputs other than `blocks`, so event outlines can go stale under a still cursor. The card sets the key to cell, tool and staged grid. The Terrain card has to handle this if events can change while its tool is active.
  - P3, the test canvas mock treats `save` and `restore` as no-ops, so leaked style state would not be caught. Every `save` in the diff is paired with a `restore`.

## Review fixes (PR #157)

- P2 fixed: the adapter has a new `ghostDeps` list, which the sparse memo depends on. An adapter whose `ghostCells` reads event data or other captured values lists them there, with a fixed length. This replaces the P2 note above.
- P3 fixed: the test canvas mock now keeps a `save`/`restore` state stack.
- New tests: "redraws under a still pointer when a preview dependency changes" and "leaves no dash, alpha or line width behind".
- Mutants, one lock hold: removing `ghostDeps` from the memo fails the first test; removing the ghost's `restore` fails the second.
- Gate on the working tree based on 095e5011: lint pass, typecheck pass, affected 1161 passed, 0 failed, 48 files; corpus n/a. Both subject repositories were clean before and after.
