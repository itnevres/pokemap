# Plan 16: Town-map minimap (#8)

A minimap in the lower-right of the world view, drawn from the town map art, highlighting the area in view. World coordinates map to region-map squares through map sections; the highlight follows pan and zoom; both families through the canvas core.

## Status

Open. Spec written: [2026-12-09-pokemap-plan-16-town-map-minimap-design.md](../specs/2026-12-09-pokemap-plan-16-town-map-minimap-design.md) (measurements, rulings M1-M15, verification, six questions with recommended defaults awaiting user confirmation). Not started.

## Depends on

- Plan 15a's loaders, read routes (`GET /api/region-map`, the page PNG) and `shared/useRegionMap.ts` (D13; D24b), not Plan 15b's tools.
- Plan 14C rows 14C-0 (warp fetch, encounter fetch and lens overlays extracted from `canvas/WorldSurface.tsx` as hooks, D24c) and 14C-8 (it edits the same adapter files).
- Risk: medium. The world-to-region mapping is approximate (the world layout is PokeMap's, the town map is the game's); the spec decides how a map with no section renders.

## Binding decisions

- D12, D13, D24b, D24c (text in [decisions.md](decisions.md)).

## Traps and pitfalls

1. **Never remount the world canvas to add the minimap** (LESSONS, React: "Never remount a heavy canvas to add chrome around it"). The minimap is mounted in every state and drawn on its own canvas from a view ref; a highlight held in React state re-renders the surface on every pan frame (an open lens list already re-renders with every pan frame).
2. **The two families map to the town map differently.** A GBA map names a section, and sections are cells; a Crystal map names a landmark (`data/maps/maps.asm`, fourth argument of `map`), and a landmark is a point. The GBA highlight is a set of cells; the GBC highlight is a set of points or a box around them.
3. **One view can span regions.** The GBA subject has three region layouts, and Kanto and Johto are separate world components in Crystal (RESUME, GBC facts). The spec says which art shows when the view spans two.
4. **It needs Plan 15a's loaders only,** not Plan 15b's tools.

## Questions

Open, with recommended defaults, in the spec's "Questions for the user": a map with no section or landmark; a view spanning pages or regions; whether a click moves the view; where it shows (Dungeon, in-context); its size and a toggle; what the highlight covers.

## Subtasks

| Id | What | Files | Tier | Verify | After |
|---|---|---|---|---|---|
| 16-1 | Map-to-town-map assignments per family and `GET /api/region-map/assignments` | `core/src/load/regionMap.ts`, `core/src/gbc/load/regionMap.ts`, `server/src/regionMapRoutes.ts`, tests | Medium | `npx vitest run --no-file-parallelism packages/core/test/regionMap packages/server/test` | Plan 15a |
| 16-2 | World-to-town-map mapping: one shared selection core, one pure function per family | new `packages/core/src/regionMap/highlight.ts`, `packages/core/src/world/regionView.ts`, `packages/core/src/gbc/world/regionView.ts` and tests | High (numeric oracle) | `npx vitest run --no-file-parallelism packages/core/test/world packages/core/test/gbc packages/core/test/regionMap` | Plan 15a |
| 16-3a | View store, adapter members and the always-mounted slot, no drawing | new `packages/ui/src/canvas/viewStore.ts`; `canvas/{WorldSurface.tsx,worldSurfaceAdapter.ts}`, `gba/worldSurface.tsx`, `gbc/worldSurface.tsx` | High (canvas core) | `npx vitest run --no-file-parallelism packages/ui/test/canvas` | Plan 14C rows 14C-0 and 14C-8, 16-1 |
| 16-3b | Minimap component: drawing, page override, click to pan, toggle | new `packages/ui/src/canvas/Minimap.tsx`, `shared/useRegionAssignments.ts`; the world stylesheet | High (a wrong highlight shows only on screen) | same | 16-2, 16-3a |
| 16-4 | Live acceptance, both families | report | - | live report | 16-3b |
| 16-5 | Final review | - | - | reviewer per the `delegate` skill | 16-4 |

## Acceptance

- The highlight follows pan and zoom in both families; the world canvas is never remounted to add the minimap, and a pan that keeps the same maps in view draws nothing on it (trap 1).
- A map with no town map spot, a view spanning pages, and an unreadable region map each render a defined state and never block the world.
- Live acceptance in both families (row 16-4).
