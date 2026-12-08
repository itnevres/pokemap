# Plan 16 design: town-map minimap in the world view

Design spec for [Plan 16](../plans/plan-16-town-map-minimap.md) (issue #8). Requirements come from the plan's requirements and traps, `plans/decisions.md` (D12, D13, D17, D23, D24b, D24c, D25, D29, D33, D34), the Plan 15a spec ([2026-12-09-pokemap-plan-15a-town-map-view-design.md](2026-12-09-pokemap-plan-15a-town-map-view-design.md): its model, routes and view hook are referenced here, not repeated) and the shape of the Plan 14B and 14C specs. Nobody was available to interview. The plan's open questions and the ones measurement raised were settled on 2026-12-08 by accepting each recommended default (Q1-Q6, listed under "Questions for the user").

Measurements are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus`, and the code in this worktree (master `483250bf`). Nothing was written to a subject (D29). Counts marked *derived* came from a one-off script with a regex over the grid files, not from a loader; 16-1's corpus test replaces them with the loader's numbers.

## Scope

In:

1. **A minimap** in the lower-right of the world view, in both families: the town map page as art, with the area in view highlighted. It follows pan and zoom, never remounts the world canvas, and costs nothing per pan frame while the set of maps in view is unchanged.
2. **A map-to-town-map assignment** per family (GBA: region map section; Crystal: landmark), served read-only next to Plan 15a's region map routes.
3. **Two pure mapping functions** (world view to highlight), one per family, over one shared selection core.
4. **Click on the minimap pans the world view** to a placed map of that area (Q3). A toggle shows and hides it (Q5).

Out:

- Any write. Nothing in this plan writes a file; it adds no cache that survives a changed source (R12 of the 15a spec), and Plan 15b's writers must invalidate the assignments result as well as the region map result.
- Editing sections, landmarks or art (Plan 15b). Evaluating which GBA page the game shows at run time (15a R5). Drawing the Pokédex area art (15a Q5).
- Showing the minimap in Dungeon mode or in in-context editing (Q4).
- Any geographic claim. The world layout is PokeMap's (connections plus an auto-layout); the town map is the game's. The highlight says "these map sections are in view", never "this rectangle is where you are".

## Measured facts

### What the world surface offers

- Camera is React state, not a ref: `useStage.ts:17` `useState({ zoom: 1, pan: { x: 0, y: 0 } })`; `WorldSurface` is uncontrolled and reads `view = ownView`. Zoom is screen px per native unit (16 px tile in GBA, 32 px block in Crystal, `worldSurfaceAdapter.nativePx`); pan is screen px; placement `x, y, width, height` are native units (`core/src/world/connections.ts:4`). `screenToSource` and `sourceToScreen` are in `canvas/view.ts`.
- There is no `requestAnimationFrame` in `packages/ui/src/canvas`. The tile draw is a `useEffect` at `WorldSurface.tsx:267-310`, keyed on `view`, `visible` and others; `visible` (the drawn maps inside the view, `:247-254`) is already memoised and is empty until `view.fitted`. A pan frame therefore already re-renders the whole surface; a child that takes the view as a prop re-renders with it (the plan's trap 1 and the lens list observation).
- Overlays are siblings of the canvas inside one container (`:909-921`); chrome that is always mounted today: `WorldLensControl`, `WorldLensLegend`, the conflict legend, `EncounterBorder`, `WorldContextMenu`. `LESSONS.md:149`: never remount a heavy canvas to add chrome; render the wrapper in every state and gate its pieces.
- **Dungeon mode is the same component.** A second `WorldSurface` instance with `mapFilter !== null` (`gba/adapter.tsx:159`, `gbc/adapter.tsx:165`); the existing discriminator is `!mapFilter` (`WorldSurface.tsx:824`). In-context editing is `worldContext.inContext`.
- The hooks of Plan 14C row 14C-0 (`useWorldWarps`, `useWorldEncounters`, `useLensOverlays`) do not exist yet; the surface is 942 lines. 16-3a edits `WorldSurface.tsx`, `worldSurfaceAdapter.ts` and both `worldSurface.tsx` adapters, as 14C-0 and 14C-8 do, so it runs after both.
- One world instance per mode per family; no component picker. The world draws every drawn map of every component at once, so one view can span components.

### The assignment data

- GBA: `MapData.regionMapSection` (`core/src/load/maps.ts:52,93`), a `MAPSEC_*` string. All 1,209 maps of the subject carry one; none is missing and none is `MAPSEC_NONE`. Against the three grids the game includes (`region_map_layout.h`, `_hoenn.h`, `_johto.h`; their union holds 150 distinct sections), **750 maps** have a section that is drawn on at least one page (combined 480, Hoenn 310, Johto 264; a map can be on several) and **459 maps** have a section no grid draws (98 sections; the largest: `MAPSEC_NAVEL_ROCK` 41 maps, `MAPSEC_DYNAMIC` 36, `MAPSEC_S_S_ANNE` 26, `MAPSEC_SECRET_BASE` 24, `MAPSEC_ABANDONED_SHIP` 16). *Derived.* 15a's footprint rule (bounding box of grid cells, entry rectangle only when the grid has none) decides whether a section has a footprint; a section with neither is unmapped.
- Crystal: `GbcMap.landmark` (`gbc/load/map.ts:131-142,318`, `gbc/model/types.ts:74`), a `LANDMARK_*` constant. PerfPlus has 391 `map` lines naming 96 distinct landmarks; **6 maps carry `LANDMARK_SPECIAL`** (Pokecenter2F, TradeCenter, Colosseum and three more), whose table row is the sentinel source point (-8, -16), off the 160 x 144 page. The region of a landmark is its position against `KANTO_LANDMARK` (`landmark_constants.asm:51`), resolved by 15a R9.
- **Landmarks are points; sections are cells.** The highlight is a set of cell rectangles in GBA and a set of rings in Crystal (plan trap 2).
- The 15a routes this plan consumes: `GET /api/region-map` (the model: pages, items with page pixel rects or points, findings) and `GET /api/region-map/page/<id>.png`; the hook `shared/useRegionMap.ts`. No route returns "which map belongs to which item".

## Rulings

Settled by the plan: the highlight follows pan and zoom, the minimap is mounted in every state and drawn on its own canvas from a view ref, both families map differently, one view can span regions, only 15a's loaders and routes are needed (not 15b), the minimap is in the lower right. Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

- **M1. Highlight meaning.** From the maps drawn in the view (`visible`, not every placement: hidden interiors stay hidden) take each map's item (GBA section, Crystal landmark). Each item's **weight** is the summed area of its maps clipped to the view rectangle. GBA draws every in-view item's footprint as a translucent fill with an outline; Crystal draws a ring at every in-view landmark point. The **focus** item (largest weight; ties go to the lowest item order of the page) is drawn with a heavier outline and is the item the accessible label and the tooltip name first (Q6).
- **M2. Pages.** Candidate pages are the pages that draw at least one in-view item. The page shown is the one with the greatest summed weight; ties go to the page shown on the previous frame, then to the model's page order. A user choice (M10) overrides. In-view items that are on no shown page are counted per other page as `elsewhere` entries, not drawn (plan trap 3, Q2).
- **M3. A map with no item.** A map whose item is on no page (GBA: 459 of the subject's 1,209; Crystal: `LANDMARK_SPECIAL`) draws nothing and adds to a caption count ("3 maps have no town map spot"). Nothing is inferred from neighbours (Q1). If every in-view map is unmapped the minimap shows the page dimmed with the caption and no highlight; it never hides, so the layout does not jump while panning.
- **M4. One shared selection, two thin family adapters.** `core/src/regionMap/highlight.ts` holds the family-neutral selection (M1, M2): input `candidates: { map, itemId, pageIds[], weight }[]`, the model's page order, the previous page and the manual page; output `{ pageId, items: [{ itemId, weight, focus }], unmapped, elsewhere: [{ pageId, count }] }`. `core/src/world/regionView.ts` (GBA) and `core/src/gbc/world/regionView.ts` (Crystal) only turn a view rectangle, the drawn placements and the assignments into candidates (section to pages through the grid footprints; landmark to its one page). The plan's "one pure function per family" is kept as the exported entry point of each file; the selection is written once (the user's unified-UI rule). All three are pure and take no `Project`.
- **M5. The view rectangle.** Computed once in the surface from the camera and the viewport size with `screenToSource` (native units), then intersected with each drawn placement. Orphans with a 0 x 0 wire size use the surface's `SizeOf`. Before `view.fitted` the rectangle is empty and nothing is highlighted.
- **M6. Assignments route (16-1).** `GET /api/region-map/assignments` is added to 15a's `regionMapRoutes.ts` (family loader injected, D23a): `{ maps: { [mapName]: itemId | null }, source: { size, mtime } }`, read from `Project` maps (GBA) or `GbcMap.landmark` (Crystal), the Crystal ids resolved to the 15a landmark item ids. Same freshness rule as 15a R12: keyed on the sources' size and mtime, no body read, no cache that survives a changed file. It is an object keyed by map name, not an array, so the surface looks maps up in O(1).
- **M7. The view store.** `canvas/viewStore.ts` is a plain object (no React) holding `{ view, viewport, drawn: [{ map, x, y, width, height }] }` in a ref and a subscriber set. `WorldSurface` writes it in a `useLayoutEffect` keyed on `view`, `viewport` and `visible`, and calls `notify()`. The Minimap subscribes once, coalesces notifications with one `requestAnimationFrame`, computes the candidate key (the sorted in-view map names plus page override) and **redraws only when that key changed**; a pan frame that keeps the same maps in view does no drawing and no state update. The Minimap is `React.memo` with only stable props (the store, the model, the assignments, callbacks held in refs), so the surface's per-frame re-render does not re-render it. This answers trap 1 for the surface's own frame cost as well as for the highlight.
- **M8. Never remount (trap 1).** The Minimap is mounted by `WorldSurface` as a sibling after `EncounterBorder`, in every state: loading, fetch error, no pages, unfitted view, toggled off (a hidden container with the toggle button only), Dungeon and in-context (rendered empty). Only its inner pieces are gated. A test captures the world canvas DOM node before and after the data loads and after each toggle and asserts it is the same node and that `/api/world` was called once (the `LESSONS.md:149` test pattern).
- **M9. Drawing.** Own `<canvas>`, sized `cssSize x devicePixelRatio`, `image-rendering: pixelated`, an integer scale of the page art (2x when it fits, else 1x; Q5). The page PNG (15a route) is fetched once per page and decoded to an `ImageBitmap`, kept in a ref; the highlight is drawn over it each time the candidate key changes. Colours are read from the existing accent and text tokens with `getComputedStyle` at draw time (a canvas cannot use `var()`); none is hard-coded. Failures (a page PNG that does not load, a model with no pages, a 15a defect on every page) show a one-line muted message in the same slot and never raise a toast or block the world (D25).
- **M10. Page override.** A native `<select>` in the minimap header, "Auto" first, then the model's pages; each `elsewhere` entry is also a native button ("Kanto (3)") that sets the override to that page. Choosing "Auto" clears it. The override lives in the store of the surface instance and survives mode switches within the session; it is not saved.
- **M11. Click pans the view (Q3).** A click maps the pixel to an item (GBA: the smallest footprint containing it; Crystal: the nearest landmark within 6 page px), then to the **placed maps carrying that item**. The view pans (zoom unchanged) so the centre of the chosen map sits at the centre of the viewport; the chosen map is the placed one nearest to the current view centre that is not already centred; repeated clicks on the same item cycle through its maps by distance. An item with no placed map does nothing and sets a one-line caption. Implemented with the surface's existing view setter (no new camera API) passed to the Minimap as a callback, and gated by the surface's own unfitted guard. Hover shows the item name (`title` on the canvas, updated on pointer move, no per-frame React state).
- **M12. Keyboard and accessibility.** The canvas is not focusable and is `role="img"` with an `aria-label` naming the page and up to five in-view items, focus first ("Town map, Hoenn page: Rustboro City, Route 104, 2 more"); it updates only when the candidate key changes. Everything the click does is also reachable from the existing map list jump, so the pointer is never the only way (the minimap is a convenience). The toggle and the page select are native controls.
- **M13. Where it shows.** World mode only: `mapFilter === null` and `!worldContext.inContext` (Q4); otherwise the container renders empty (M8). The toggle button sits in the world bar next to the lens control (D5: icon plus label), default on, state held in the surface instance's store.
- **M14. Data and refresh.** The model, assignments and the active page PNG are fetched on first mount of the surface (not at project open) through 15a's `useRegionMap()` plus one `useRegionAssignments()` hook, and refetched when the surface reloads its placements (its existing reload path), so a later Plan 15b write is seen through the same freshness keys. No polling.
- **M15. Never git (D33); never write to a subject (D29).** The route reads only; no step reads git state.

## Design

### Core

- `core/src/regionMap/highlight.ts` (M4), `core/src/world/regionView.ts` (GBA), `core/src/gbc/world/regionView.ts` (Crystal). Pure functions on plain data; no imports from the loaders beyond the 15a model types.
- `core/src/load/regionMap.ts` and `core/src/gbc/load/regionMap.ts` (15a files) each gain `mapAssignments(project, model)` (M6), one function per family, tested with the loaders. Modified: none else.

### Server

- `server/src/regionMapRoutes.ts` (15a file): one more route, `GET /api/region-map/assignments`. `index.ts` and `gbcRoutes.ts` already mount the module; nothing else changes.

### UI

- New: `canvas/viewStore.ts` (M7), `canvas/Minimap.tsx` (M8-M13), `shared/useRegionAssignments.ts` (M14).
- Modified: `canvas/WorldSurface.tsx` (publish to the store, mount the Minimap, the toggle button), `canvas/worldSurfaceAdapter.ts` (adds `useMinimap(): { model, assignments, family } | null` and `minimapLabels`), `gba/worldSurface.tsx`, `gbc/worldSurface.tsx` (each supplies the family's `regionView` function and labels), `styles/world.css` (the container, 15a's split sheet; before that split, `styles.css`).
- 15a's `shared/useRegionMap.ts` is reused as is.

## Risk tier and process

**High overall** (CLAUDE.md triggers: canvas-core change in `WorldSurface.tsx`, independently derived numeric oracles in 16-2, a wrong highlight that no automatic check would catch). Per task below. Opus-tier reviews per `delegate` for the High rows (Codex Astra first, Claude Opus as fallback), spec and quality reviews separate; mutation checks recorded in the ledger `docs/superpowers/task-reports/pokemap-plan-16/`.

| Task | Tier | Reason | Files | Verify |
|---|---|---|---|---|
| 16-1 assignments: `mapAssignments` per family, the route | Medium | reads fields the loaders already hold; a wrong answer fails the corpus counts | `core/src/{load,gbc/load}/regionMap.ts`, `server/src/regionMapRoutes.ts`, tests | `npx vitest run --no-file-parallelism packages/core/test/regionMap packages/server/test` |
| 16-2 selection core and the two mapping functions | High | numeric oracle derived by hand; page choice and tie rules | `core/src/regionMap/highlight.ts`, `core/src/world/regionView.ts`, `core/src/gbc/world/regionView.ts`, tests | `npx vitest run --no-file-parallelism packages/core/test/world packages/core/test/gbc packages/core/test/regionMap` |
| 16-3a view store, adapter members, the always-mounted slot (no drawing) | High | canvas core; the remount trap | `canvas/{viewStore.ts,WorldSurface.tsx,worldSurfaceAdapter.ts}`, `gba/worldSurface.tsx`, `gbc/worldSurface.tsx`, tests | `npx vitest run --no-file-parallelism packages/ui/test/canvas` |
| 16-3b the Minimap: drawing, page override, click pan, toggle | High | a wrong highlight is visible only on screen; click pans the shared camera | `canvas/Minimap.tsx`, `shared/useRegionAssignments.ts`, `styles/world.css`, tests | same, plus live |
| 16-4 live acceptance, both families | Low | evidence only | ledger | live report |
| 16-5 final review | - | - | - | reviewer per `delegate` (the user chooses at the end) |

Order: 16-1 and 16-2 start after Plan 15a merges (16-2 only needs the 15a model types, so it may start once 15-1b and 15-2b have merged), beside each other (no common files). 16-3a after Plan 14C-0 and 14C-8 (same four canvas files) and after 16-1. 16-3b after 16-2 and 16-3a. 16-4 after 16-3b. **Handoff point after 16-2.** 16-3a and 16-3b never run beside another plan's edit of `WorldSurface.tsx`.

## Verification

1. **Hand-derived oracles (16-2).** Fixtures written by hand, not by the code: a view rectangle over three placements (one half-clipped), a section table with footprints, and the expected weights, focus and page; a tie between two pages that goes to the previous page, then to page order; an `elsewhere` count; an unmapped map; the empty view (not fitted); a Crystal landmark at the real source point `140, 100` (page point as 15a R9 defines it) with Kanto and Johto landmarks in one view; `LANDMARK_SPECIAL`.
2. **Corpus (16-1).** The GBA subject: all 1,209 maps resolve to an item; the count with a footprint on some page is asserted from the loader (the derived figure above is 750 / 459 and must be reconciled by the test, the reason for any difference recorded). PerfPlus: 391 maps, 96 distinct landmarks, the 6 `LANDMARK_SPECIAL` maps unmapped; pret `pokecrystal` the same shape. Trimmed fixtures when the checkouts are absent (`-text` in `.gitattributes`).
3. **Route tests.** `GET /api/region-map/assignments` for both families; after a touched source the second call recomputes; an unreadable region map gives the 15a defect and an empty `maps`, not an exception.
4. **Never remount (trap 1, M8).** The test of M8, run for loading, error, toggled off, Dungeon and in-context states in both adapters; plus a render-count test: panning 100 frames with a constant in-view set renders the Minimap zero times and draws zero times; a pan that adds a map to the view draws once.
5. **Drawing.** With a fake 2D context: the page image drawn once per page change, the highlight rectangles at `footprint x scale`, rings at the landmark points, the focus outline heavier; `devicePixelRatio` 1 and 2.
6. **Click.** A click on an item pans so the nearest placed map's centre is the viewport centre with zoom unchanged; a second click cycles; an item with no placed map changes nothing; before `view.fitted` nothing happens.
7. **Mutation checks (High), recorded in the ledger.** At least: weights from the whole map instead of the clipped area; the focus choice inverted; tie-break ignoring the previous page; hidden maps counted (`visible` replaced by all placements); a section with no footprint treated as drawn; the Minimap mounted conditionally (remount returns); the store notified without the key check (draws every frame); the page override ignored; the click pans by the wrong sign or changes zoom; Crystal's `LANDMARK_SPECIAL` drawn at its sentinel point; the Minimap shown with `mapFilter` set.
8. **Live checks (headless Playwright, started from this worktree; RULES section 3b).** Both families: pan and zoom the world and watch the highlight change page and item; a view over the border of two sections; the GBA subject's unmapped maps (a Navel Rock or Secret Base map in view: caption, dimmed page); PerfPlus across the Johto and Kanto components with the `elsewhere` button; click a section and land on a placed map; toggle off and on; Dungeon mode and an in-context edit show no minimap; the world canvas element is the same node before and after load. Screenshots go in the ledger.
9. **Build check (D29).** Nothing writes, so the game cannot change; the subject folders' `git status` (developer tooling, not product) is recorded identical before and after.
10. **Gate.** Full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim.

## Acceptance

- In both families the minimap shows the town map page with the sections (GBA) or landmarks (Crystal) of the maps in view highlighted, and the highlight follows pan and zoom.
- The world canvas is the same DOM node before and after the minimap loads, toggles or hides, and a pan frame that keeps the same maps in view draws nothing on the minimap.
- A map with no town map spot, a view that spans pages, and a project whose region map cannot be read each render a defined state with no thrown error and no blocked world (verification 1, 2, 4, 8).
- A click on the minimap pans the world view to a placed map of the clicked area; Dungeon mode and in-context editing show no minimap.
- Live acceptance in both families (row 16-4). No subject file changed; no new code uses git (D33).

## Questions for the user

All six are settled as of 2026-12-08: the recommended defaults were accepted. Reversing one changes only the task it names.

1. **A map with no section or landmark (plan open question).** The GBA subject has 459 of 1,209 maps whose section no grid draws (Navel Rock, dynamic, S.S. Anne, Secret Base) and Crystal has 6 `LANDMARK_SPECIAL` maps. Options: (a) draw nothing for them, count them in a caption, dim the page when all are unmapped; (b) borrow the item of the nearest connected map that has one; (c) hide the minimap while no mapped map is in view. **Settled (default accepted 2026-12-08: (a)).** (an invented position would look like game data; (c) makes the layout jump while panning). Touches 16-2, 16-3b.
2. **A view that spans pages or regions (plan open question).** Options: (a) show the page with the most visible area, list the others as "Kanto (3)" buttons, and a page select to override; (b) one fixed page per family; (c) two minimaps. **Settled (default accepted 2026-12-08: (a)).** (the GBA subject has three pages that share sections, and Crystal's two regions are separate components that can sit side by side on the canvas). Touches 16-2, 16-3b.
3. **Does a click move the view (plan open question).** Options: (a) yes: pan to the nearest placed map of that area, keep zoom, repeated clicks cycle; (b) yes, and zoom to fit that map; (c) no, display only. **Settled (default accepted 2026-12-08: (a)).** (the plan's own recommendation; zoom stays under the user's control). Touches 16-3b.
4. **Where it shows (plan open question).** Options: (a) world mode only, hidden in Dungeon and in in-context editing; (b) everywhere the world surface runs; (c) also in Dungeon, showing the sections of the filtered maps. **Settled (default accepted 2026-12-08: (a)).** (the plan's recommendation; the in-context canvas is small). Touches 16-3a, 16-3b.
5. **Size and toggle (plan open question).** Options: (a) fixed integer scale (2x when it fits, else 1x), a toggle in the world bar, default on, remembered for the session only (the app persists no other view setting); (b) the same, with the choice saved between sessions; (c) user-resizable. **Settled (default accepted 2026-12-08: (a)).** Touches 16-3b.
6. **What the highlight covers.** Options: (a) every in-view section footprint (GBA) and landmark ring (Crystal), with the dominant item emphasised; (b) only the dominant item. **Settled (default accepted 2026-12-08: (a)).** (a view of three towns should show three places; the emphasis answers "where am I"). Touches 16-2, 16-3b.
