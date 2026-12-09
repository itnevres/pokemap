# Plan 17A design: walking preview

Design spec for [Plan 17A](../plans/plan-17a-walking-preview.md). Requirements come from the plan's traps, `plans/decisions.md` (D5, D18, D23, D24e, D25, D29, D33, D34), the Plan 14C spec ([2026-12-08-pokemap-plan-14c-adjacent-maps-design.md](2026-12-08-pokemap-plan-14c-adjacent-maps-design.md): its connection maths is referenced here, not repeated), the Plan 16 spec for the overlay-from-a-ref pattern, and the shape of the Plan 17 spec. Nobody was available to interview. The plan's five open questions and the ones measurement raised each carry a recommended default under "Open questions"; none is answered yet.

Measurements are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus`, and the code on master `35035bb7`. Nothing was written to a subject (D29). Engine facts were read from the engine source by file and line and cross-checked by a second read of the core functions (GetVanillaCollision, the elevation functions, the map-border functions, `DoPlayerMovement`); the gaps are listed at the end of "Measured facts" and are the first step of rows 17A-1 and 17A-4.

## Scope

In, phase one (rows 17A-1 to 17A-7):

1. A **Walk** mode on the Map view of both families: click a cell to place a player marker, move it with the arrow keys one step at a time, see the status line say why a step was refused.
2. Two **pure steppers** in core, one per family, that decide a step with the engine's own rules (collision, elevation, directional blocks, ledges, object events, Surf) over plain data, plus one shared result type and one **rule table** that lists every rule as supported or unsupported with its engine source citation.
3. **Connection crossing**: a step off an edge that the engine would carry into a connected map moves the preview into that map, with coordinates re-based by the connection's offset.
4. **Unsupported rules are shown**: cells whose engine behaviour the preview does not model (ice, currents, bikes and the rest of the list under R-G12 and R-C10) are marked, and a step that would touch one is refused with the rule named. The preview never invents an outcome.

Out:

- Bikes (Mach, Acro), running (no collision change), ice, spin and slide tiles, currents, waterfalls, whirlpools, Strength boulders, Cut, Rock Smash, Headbutt, rotating gates, followers, weather, and anything that reads a flag, var, party or bag (Surf is assumed available, Q1). NPC movement (objects are static at their event cell). Scripts, coord events, trainers and wild encounters do not run; they are shown as markers at most.
- Following a warp automatically (Q3), the world view (Q4), animation and a player sprite (Q8, Q9), 3D, game emulation and any claim that replaces in-game testing.
- Any write. Nothing in this plan writes a file; no step of it reads git (D33).
- A new overlay for collision or elevation: the existing collision and elevation overlays stay as they are.

## Measured facts

### What the step looks like in each engine

- **GBA, one cell is one block cell.** A block word is 10 bits of metatile id, 2 of collision, 4 of elevation (`include/global.fieldmap.h:7-11`). The metatile's behaviour is a separate byte from the metatile attributes (`METATILE_ATTR_BEHAVIOR_MASK` 0x00FF, `:19`), so the engine reads it with `MapGridGetMetatileBehaviorAt` (`src/fieldmap.c:395-399`).
- **GBC, one step is half a block.** Collision is four quadrant values per metatile from `data/tilesets/*_collision.asm`, so the player moves on a grid twice as fine as the block grid in each axis (LESSONS, GBA / Porymap Quirks: "GBC event steps divide by two into block units"). The collision byte is turned into land, water or wall by `TileCollisionTable` (`data/collision/collision_permissions.asm`, 256 rows, read already by `core/src/gbc/load/tileset.ts:287-307`).
- **The subject GBA engine is a fork with extras** (`GetCollisionAtCoords` takes a direction and handles sideways stairs, `src/event_object_movement.c:6510-6558`; followers, wheelie hop and rail collisions exist, `include/global.fieldmap.h:313-329`). PerfPlus adds diagonal ledges and directional wall and buoy values (`data/collision/collision_permissions.asm:164-203`). A rule list copied from stock Emerald or stock Crystal would be wrong for both subjects.

### GBA rules, as read in the subject engine

- **Order of checks** for one step (`GetVanillaCollision`, `src/event_object_movement.c:6458-6478`): outside the object's range; `MapGridGetCollisionAt` nonzero, or the cell's border id invalid, or the behaviour blocks this direction; camera cannot move that way (player only); elevation mismatch; an object on the cell. Then `CheckForObjectEventCollision` (`src/field_player_avatar.c:780-819`) turns an elevation mismatch into "stop surfing" when allowed, then a ledge into a jump, a boulder into a push.
- **Directional blocking** is two lookups (`event_object_movement.c:6601-6608`): the current cell's behaviour with the opposite direction, and the target cell's behaviour with the step direction. The behaviour sets are `metatile_behavior.c:1006-1050` (`MB_IMPASSABLE_*`, `MB_IMPASSABLE_WEST_AND_EAST`, `MB_IMPASSABLE_SOUTH_AND_NORTH`, the secret base breakable door).
- **Elevation.** A mismatch exists only when the mover's elevation is not 0, the target cell's elevation is not 0 or 15, and they differ (`event_object_movement.c:9950-9966`). After a step the mover's elevation becomes the cell's, except that a cell of elevation 15 (a bridge) on the current or previous cell leaves it unchanged, and the "previous elevation" keeps the last value that was not 0 or 15 (`:10012-10029`). Two objects only collide when their elevations are compatible, 0 matching anything (`:10053-10062`).
- **Surf is an elevation rule, not a water-behaviour rule.** Walking into water on foot is a mismatch (`:6472`). Leaving the water is allowed only when the target cell's elevation is exactly 3 and no object stands there (`CanStopSurfing`, `field_player_avatar.c:834-847`). Starting to Surf is an interaction, not a step: the faced cell must be one of five water behaviours or four current behaviours (`metatile_behavior.c:1235-1248`), the player's elevation must be 3 and the cell must mismatch (`field_player_avatar.c:1422-1435`), and the player must own the badge, the party move or the HM (`src/field_control_avatar.c:554-568`).
- **Ledges** fire when the step direction equals the jump direction of the target cell's behaviour, four directions only (`event_object_movement.c:9907-9931`, `ShouldJumpLedge` `field_player_avatar.c:849-854`). The ledge check does not read the collision result, so collision bits on a ledge cell do not stop the jump.
- **The map edge.** The backup grid is the map plus a margin (`MAP_OFFSET` 7, `include/fieldmap.h:51-53`), filled with an "undefined" block, then the connected maps' blocks are copied into the margin strips (`src/fieldmap.c:126-137,153-189`). An undefined or out-of-grid cell is impassable (`:375-383`, border blocks are OR-ed with the collision mask, `:79`), a margin cell on a side with no connection is invalid (`:627-664`). So the player can only step off the edge where a connection supplied real blocks.
- **Objects** block when the target equals an active object's current or previous cell and elevations are compatible; there is no invisibility or graphics exception (`:6610-6640`).
- **Warps** are walkable terrain. A warp fires after a step only when a warp event is at the cell (elevation equal or 0) and the cell's behaviour is a warp behaviour; doors and arrow warps need a facing press (`field_control_avatar.c:860-946,1025-1040`).

### GBC rules, as read in PerfPlus

- **Step.** `DoPlayerMovement` checks, for walking, `.CheckLandPerms` (the direction mask in `wTilePermissions` against the facing, then the target tile's category must be LAND) and `.CheckNPC`; for Surf, `.CheckSurfPerms` (target WATER, or LAND to leave the water) and `.CheckNPC` (`engine/overworld/player_movement.asm:260-371,636-671,709-792`). `.CheckWalkable` passes only category LAND (`:758-765`), so a WATER or WALL target blocks on foot. A movable Strength boulder counts as a bump (`:271-275`).
- **Directional walls** are the second half of the step test. `GetMovementPermissions` sets a facing bit when the neighbouring quadrant in that direction is a side wall or side buoy of the matching edge (`COLL_UP_WALL`, `COLL_UP_RIGHT_WALL`, ... `home/map.asm:1514-1668`), and, when the player's own quadrant is a side wall, the bits its own low three bits name (`:1529-1551`). The hi-nybble families are `HI_NYBBLE_SIDE_WALLS $b0` and `HI_NYBBLE_SIDE_BUOYS $c0` (`constants/collision_constants.asm:120-129`).
- **Ledges.** `.TryJump` reads the hop value in `wPlayerTile` (the tile the player stands on, set by `GetMovementPermissions`, `home/map.asm:1520-1525`), masks it with the `.ledge_table` facing masks (diagonals in PerfPlus) and runs only after the forward step bumped (`player_movement.asm:58-59,320-322,377-414`). Which tile carries the hop value in practice and where the player lands are measured in 17A-1.
- **Forced tiles** (waterfalls, currents, walk tiles, ice, whirlpools, door and stair warps) override input (`:117-229`); the preview marks them unsupported.
- **Edges.** `wOverworldMapBlocks` is zero-filled, the map is copied in, and the connected maps' strips are written three blocks deep (`home/map.asm:696-706,757-870`, `MAP_CONNECTION_PADDING_WIDTH` 3, `constants/gfx_constants.asm:24`). `GetCoordTile` returns `$FF` for block id 0 (`home/map.asm:1717-1719,1744-1746`) and `COLL_FF` is a wall (`collision_permissions.asm:259`), so padding no connection filled is a wall. The map switch fires when the player's coordinate steps one past the map size (`CheckMovingOffEdgeOfMap`, `engine/overworld/warp_connection.asm:333-388`; `EnterMapConnection` `:17-130`).
- **Quadrants and units.** A block is 32 px (`blockPx 32`, `core/src/gbc/wire.ts:81`) and holds four 16 px quadrants; the collision bytes are stored top-left, top-right, bottom-left, bottom-right (`gfx/tilesets.asm:1-4`) and a step reads index `(x & 1) + 2 * (y & 1)` of the block's four (`home/map.asm:1714-1742`). A walk step moves 16 px (`StepVectors`, eight frames of 2 px, `engine/overworld/map_objects.asm:373-376`), one coordinate unit; player and event coordinates are these units, 2 per block per axis (`core/src/gbc/render/overlays.ts:17-22`, `gbcStepInfo` `:242-275`). The player coordinate carries a +4 offset in the engine (`home/map.asm:250-258`); the map file's coordinates do not.

### Existing PokeMap pieces this plan uses

- **GBA map payload.** `GET /api/map/:name` sends, per block, `metatileId`, `collision`, `elevation` and the metatile `behavior` already resolved (`server/src/gbaReadRoutes.ts:57-106`, `behaviorFor` `:76-96`; client type `MapBlock`, `ui/src/hooks/useMapLayout.ts:26-31`; decoded by `core/src/load/blocks.ts:4-15`, behaviour from `core/src/load/tilesetData.ts:49-53,97`). Behaviour names come from the project's own constants (`core/src/addEvent/gbaOptions.ts:259`). Events: objects, warps, coord and bg events with x, y, elevation in 16 px cells (`core/src/load/maps.ts:9-45`); object events carry no size and no blocking flag.
- **GBC map payload.** `GET /api/map/:name` (`server/src/gbcRoutes.ts:157-196,428`; `GbcMapPayload`, `core/src/gbc/wire.ts:51-68`) sends raw block ids, per-metatile `collision` (tl, tr, bl, br) and `collisionInfo` (name, land, water or wall category, talk) for the values used, and `paddingWidth`. It has no elevation and no behaviour. Events are `GbcMapEvents` in 16 px steps (`core/src/gbc/model/types.ts:168-252`). The category table and `COLL_*` constants are read by `core/src/gbc/load/tileset.ts:202-210,267,287,373`.
- **The world's connection maths** for both families (GBA `core/src/world/connections.ts:22-26,88-91`; GBC `core/src/gbc/world/connections.ts:87-90,164-168`; types `core/src/load/maps.ts:1-7`, `core/src/gbc/model/types.ts:35-52`), which Plan 14C's round-trip oracle already checks against `buildWorld`. The UI has no connection helper (`WorldSurface.tsx:483-500` only draws lines).
- **The map surface.** `ui/src/canvas/MapSurface.tsx` draws a server PNG with raster overlays (`useRasterComposite.ts:98,121`) and a `decorate` callback for the cursor ring, selection and ghost (`MapSurface.tsx:172-212`); it takes arrows, Ctrl+arrows and Enter generically (`:433-459`; helpers in `canvas/mapKeyboard.ts:9-127`, including an Escape-claim registry and focus return); pointer handlers are `:281-400`. Tools are `ToolKind`s with hotkeys on `window` (`components/Toolbar.tsx:15,70-91`: P, R, B, I, S, C, G, K are taken); capabilities are `shell/adapter.ts:15-36`. There is no per-tool keymap and no sprite drawn anywhere (events are 16 px squares, `core/src/render/overlays.ts:55-62`).
- **Fixture patterns.** Hand-derived oracles with engine citations: `core/test/gbc/world/connections.test.ts:8-12`, `core/test/gbc/analyse/atlas.test.ts:34-40` and the `atlas.ts` citations (`:78,86,90,123,235,352`); corpus helpers `itWithCorpus` and `itWithGbcCorpus` (`core/test/helpers/corpus.ts:16`, `core/test/gbc/helpers/corpus.ts:10-17`).

### Gaps (not measured; the first step of the named row)

- The landing cell of a GBA ledge jump and whether the landing cell is collision-checked (`PlayerJumpLedge`, `field_player_avatar.c:1148`, not traced) (17A-1).
- Which GBA metatile behaviours the subject actually uses in each rule class, and how many cells (a loader scan; it picks the acceptance maps) (17A-1).
- Whether the East and West connection fills copy exactly `MAP_OFFSET` columns (`FillEastConnection`/`FillWestConnection`, `fieldmap.c:249-370`) and the `GetMapBorderIdAt` east test uses `MAP_OFFSET + 1` (`:632`) (17A-4).
- GBC: which tile carries a ledge hop value (the standing or the faced quadrant) and the landing (`.TryJump`, `GetMovementPermissions`, `InitStep`, `StepFunction_PlayerJump` `map_objects.asm:1164-1211`); which `SPRITEMOVEDATA_*` types still block (`IsNPCAtCoord`, `engine/overworld/npc_movement.asm:316-365`); how pret's `.TryJump` differs, if it does (17A-1, 17A-3).
- The engine files of the other reference engines that differ from the subject (`refs\`), for the profile flags of R-G14 (17A-1).

## Rulings

Settled by the plan: the preview is a mode that owns the arrow keys (trap 5), draws on its own overlay canvas from a ref (trap 4), cites every rule to the engine source and lists each as supported or unsupported (traps 2, 3), needs no code from Plan 17 (trap 6). Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

### The model

- **W1. One shared result, two pure steppers.** `core/src/walk/types.ts` defines `WalkState { map, x, y, facing, mode: "walk" | "surf", elevation }` (`elevation` GBA only), `WalkEvent` (`moved`, `blocked`, `ledge`, `crossed`, `surfStart`, `surfEnd`, `warpHere`, `unsupported`) and `StepResult { state, events[], rule }`. `core/src/walk/gbaStep.ts` and `core/src/gbc/walk/step.ts` export `step(world, state, dir)` and `useSurf(world, state)`. Both are pure functions of plain data: no `Project`, no filesystem, no clock. The unified-UI rule holds because the UI sees only `WalkWorld`, `WalkState` and `StepResult`.
- **W2. The step grid is a capability.** `WalkWorld.stepsPerBlock` is 1 (GBA) or 2 (GBC) and is read by the UI, never hard-coded there. Cell `(x, y)` is in steps; block coordinates are `floor(x / stepsPerBlock)`. GBC event and warp coordinates are already steps; the shared step-to-block helper is `gbcStepInfo` (`core/src/gbc/render/overlays.ts:242-275`), moved or re-exported, not copied.
- **W3. The rule table is data and the contract.** `core/src/walk/rules.ts` exports `WALK_RULES`: one row per rule, `{ id, family, status: "supported" | "unsupported", summary, cite }`, where `cite` is one or more `path:line` strings. A test fails when a stepper returns a rule id that is not in the table, when a supported row has no fixture, and when a `cite` names a file the checked-in engine list does not contain. The status line shows the row's `summary` for any refused step, and the Walk panel lists every unsupported row. This is the "supported or shown as unsupported" list of plan trap 3; the table is not a second document.
- **W4. Rules are resolved by name from the project, never by number.** GBA behaviour classes (ledge east, impassable north, the five surfable waters, and so on) are looked up by the `MB_*` names in the project's own `include/constants/metatile_behaviors.h`; a name the project lacks matches nothing. GBC: the land, water and wall categories come from the project's `TileCollisionTable` and `COLL_*` constants, ledge and wall classes by `COLL_*` name. This is what makes a fork's extra or renumbered values harmless (the subject and PerfPlus both differ from stock). A project whose engine lacks a function the rule relies on is detected by a missing name, and that rule is then listed unsupported for that project (Q10).
- **W5. Unsupported means refused and named.** A step whose source or target cell is in an unsupported class returns `unsupported` with the rule id and leaves the state alone. Unsupported classes are computed once per map from the behaviour or collision names and drawn as a hatch in Walk mode. Clicking a cell to place the marker on an unsupported cell is refused the same way (Q7).

### GBA rules

- **R-G1. Cells.** The target cell comes from the map's blocks (collision, elevation) and the metatile behaviour. A cell with nonzero collision is blocked (`event_object_movement.c:6468`).
- **R-G2. Directional blocks.** Blocked when the current cell's behaviour blocks the opposite direction or the target's blocks the step direction (`:6601-6608`; sets at `metatile_behavior.c:1006-1050`).
- **R-G3. Elevation** exactly as under "Measured facts": mismatch test, the update with the 0 and 15 special cases, previous elevation kept. The marker's start cell sets elevation from the cell; a start on elevation 0 or 15 begins at 0 ("matches anything"), a preview choice because a placement has no "previous elevation", and the status line says so.
- **R-G4. Objects.** Static at their event cell with their elevation; block per `:6610-6640`; a toggle turns them off (Q2). Objects hidden by a flag in the game still block here, and the panel says so once.
- **R-G5. Ledge.** The target cell's behaviour is one of the four `MB_JUMP_*` names and equals the step direction; the player moves two cells in that direction (to be confirmed by 17A-1 against `PlayerJumpLedge`); a landing cell that is not walkable refuses the jump as `unsupported` rather than guessing.
- **R-G6. Surf.** On foot, water is blocked by R-G3. `useSurf` moves one cell onto the faced cell when the five-plus-four behaviour set, the elevation-3 condition and the mismatch condition hold; the party, bag and badge are assumed (Q1). While surfing, leaving water is a step onto a cell of elevation exactly 3 with no object (`CanStopSurfing`). A surfing step onto a cell with elevation 1 water is an ordinary step; any other mismatch blocks.
- **R-G7. Warps.** A warp event at the cell with elevation equal to the player's or 0 raises `warpHere` with its destination (map constant, warp number); door and arrow behaviours add "needs a facing press" to the message. It never moves the player (Q3).
- **R-G8. Edge and connections.** The walk grid is the map plus the connection strips as the engine builds them, within `MAP_OFFSET` of the edge; every other cell outside is blocked. A step onto a strip cell raises `crossed` (W8). `dive` and `emerge` connections are not planar and are never crossed.
- **R-G9. Sideways stairs** (the subject's extension) and every other extra behaviour of the subject engine: unsupported until a row adds them with fixtures.
- **R-G10. Forced movement** (ice, currents, slides, waterfall, spin, muddy slope, secret base mats, trick house floor): unsupported (`field_player_avatar.c:179-199`).
- **R-G11. Bikes, boulders, rotating gates, acro rails, wheelie hops, Cut, Rock Smash, followers, weather and flag-dependent cells**: unsupported.
- **R-G12. The unsupported list is the table's rows R-G9 to R-G11**, each with a cite.
- **R-G13. Door and arrow-warp facing, `tookStep` timing and camera-tracking rules** are not modelled; the player moves one cell per accepted key press.
- **R-G14. Engine profile.** The rules above are checked against the subject engine. The reference engines in `refs\` are compared in 17A-1; a difference that changes a rule becomes a profile flag read from the project (W4), and a project the rules cannot be verified for opens Walk with a one-line banner "rules checked against the subject engine only" (D25's tone: open it, say what is unchecked; Q10).

### GBC rules

- **R-C1. Step grid and cells.** A step is a quadrant. The block id picks four collision bytes; the cell picks index `(x & 1) + 2 * (y & 1)` (`home/map.asm:1714-1742`). Block id 0 reads as `$FF`, a wall. Land, water and wall come from `TileCollisionTable` masked with `& 0xf` (`home/map_objects.asm:107-108`, as `loadGbcWaterCollisionValues` does); the table is read from the project (W4).
- **R-C2. Walking.** Allowed when no facing bit is set by the side-wall rule (`GetMovementPermissions`, `home/map.asm:1514-1668`, both the neighbour test and the standing-quadrant test) and the target category is LAND (`player_movement.asm:709-728`).
- **R-C3. Ledge.** Supported only after 17A-1 has read which quadrant carries the hop value and the landing (gap above); until then every `COLL_HOP_*` cell is listed unsupported. When confirmed: the facing masks of `.ledge_table` (`:406-414`), diagonals as PerfPlus defines them.
- **R-C4. Objects.** Static at their event cell. An object with a sprite at the target, or at its previous cell, blocks, including a Strength boulder (the push is runtime); objects with no sprite and objects in an emote state do not (`IsNPCAtCoord`, `npc_movement.asm:316-365`; `player_movement.asm:636-671`). Toggle as R-G4.
- **R-C5. Surf.** `useSurf` onto a faced WATER cell (`TrySurfOW`, `engine/events/overworld.asm:591-605`; the badge, party and bag are assumed, Q1); while surfing, WATER to WATER is a step, WATER to LAND exits the water, anything else is blocked (`:343-371,730-792`). The side-wall rule applies to both.
- **R-C6. Warps.** A `warp_event` at the cell whose collision is a warp value (`HI_NYBBLE_WARPS` or a pit, `engine/overworld/tile_events.asm:1-16`) raises `warpHere` (map constant, 1-based warp number); the four warp carpets fire only on a press toward the edge (`tile_events.asm:18-35`, `player_movement.asm:416-457`) and the message says so. The engine has no "show only" mode; that is the preview's own choice (Q3).
- **R-C7. Edge and connections.** The walk grid is the map plus three blocks of padding (`MAP_CONNECTION_PADDING_WIDTH`, read from the project) filled as `FillMapConnections` does; padding no connection filled is block 0, a wall (R-C1). A step onto the first cell beyond the map size raises `crossed` when that cell, from the neighbour's strip, is walkable.
- **R-C8. Forced tiles** (waterfall, current, walk tiles, brake, ice, whirlpool, warp stairs and doors that move the player): unsupported.
- **R-C9. Cut and Headbutt trees** (`WALL | TALK`): blocked, with "needs a field move" in the message (not unsupported: the engine also blocks them).
- **R-C10. Bikes, running, Strength pushes, event-flag cells**: unsupported or ignored as stated under Out.

### Crossing, data and surface

- **W8. Crossing.** `crossed` carries the neighbouring map name and the re-based step cell. The offset formulas are Plan 14C's (a `right` neighbour is at `(x + w, y + offset)` and so on), taken from the existing connection modules, not re-derived. GBC re-bases in half-block units (offset in blocks times `stepsPerBlock`). A crossing whose target cell is blocked in the neighbour is a blocked step. After `crossed`, stepping back across returns to the start cell (oracle).
- **W9. What a crossing does in the UI (Q5).** The shell opens the neighbouring map through its normal map switch (D1's save-or-discard prompt applies if the map has edits) and Walk stays on, with the marker at the re-based cell. If the user cancels the prompt, the marker stays on the edge cell.
- **W10. The walk data.** The stepper's inputs for the open map come from the data the surface already holds (blocks, events, tileset behaviours or collision) so unsaved paint is walkable (Q6); the neighbours' strips and the project's rule names come from one read-only route, `GET /api/walk/<map>`, in a family-injected route module mounted by both handlers (D23a), with the path segment through the guarded decoder (D23b). The route holds no cache that survives a changed source.
- **W11. The Walk mode.** A new tool kind `walk` ("Walk", icon plus label, D5), hotkey `W` (P, R, B, I, S, C, G, K are taken, `Toolbar.tsx:15`), in `ALL_TOOLS` and enabled by a capability `walkPreview` in both families (`shell/adapter.ts:15-36`). While it is the active tool the surface sends arrow keys to the stepper, not to the 14A cell cursor (`MapSurface.tsx:433-459` branches on `activeTool.kind`, as the dropper does at `:441`); Ctrl+arrow still pans. Escape and choosing another tool leave it, through the existing Escape-claim registry and focus return (`mapKeyboard.ts:42-127`). A click places the marker on a walkable cell; placing it on a surfable cell starts it in Surf, as a warp-in on water does in GBA (`src/overworld.c:1298-1314`; a preview choice in GBC, flagged in the panel). Enter is "use" (Surf toward the faced water) and a panel button does the same. The mode never changes the map, the paint session or the dirty state, and painting is unavailable while it is on.
- **W12. Redraw cost (trap 4).** The marker, the unsupported hatch and the warp chips draw on their own `<canvas>` sibling of the viewport, aligned to the stage transform (the alignment and resize lessons, `LESSONS.md:159,161`; a hidden pane stops `requestAnimationFrame`, `:129`), from a store ref in the style of Plan 16's `viewStore`; a key press writes the ref and schedules one `requestAnimationFrame`. React state changes only when the status text, the mode or the placed flag changes, never per step (`LESSONS.md:115,149`). A test counts renders of the surface across 200 steps. The existing `decorate` callback is not used: it re-runs with surface state.
- **W13. One shell.** `shared/WalkOverlay.tsx`, `shared/WalkPanel.tsx` and `shared/useWalk.ts` serve both families; `gba/walkWorld.ts` and `gbc/walkWorld.ts` only build `WalkWorld` from the family's map payload (W10). A feature added once shows up in both (the unified-UI goal).
- **W14. Never git (D33); never a write (D29).** No route or step writes; no step reads git state.

## Design

### Core

- New: `core/src/walk/types.ts`, `core/src/walk/rules.ts`, `core/src/walk/gbaStep.ts`, `core/src/walk/gbaWorld.ts` (cells, behaviour classes, strips), `core/src/walk/cross.ts` (the shared offset use), `core/src/gbc/walk/step.ts`, `core/src/gbc/walk/world.ts`. All pure functions on plain data.
- Modified: none expected beyond exports in `core/src/index.ts`.

### Server

- New: `server/src/walkRoutes.ts` (W10), mounted by `server/src/index.ts` and `server/src/gbcRoutes.ts` (two-line edits each).

### UI

- New: `shared/WalkOverlay.tsx`, `shared/WalkPanel.tsx`, `shared/useWalk.ts`, `canvas/walkStore.ts`, `gba/walkWorld.ts`, `gbc/walkWorld.ts`.
- Modified: `canvas/MapSurface.tsx` (mount the overlay, route keys and clicks while the `walk` tool is active), `shell/adapter.ts` (tool kind and capability `walkPreview`), `components/Toolbar.tsx` (`TOOL_KEY`, label), `components/MapEditingWorkspace.tsx` and `gbc/GbcMapEditing.tsx` (the capability, the map-switch hook of W9), `styles/*.css` (the hatch, the marker, the chips).

### Family differences behind one mode

| | GBA | GBC |
|---|---|---|
| Step | one block cell | half a block |
| Cell data | block collision, elevation, metatile behaviour | quadrant collision byte, category table |
| Water | elevation 1 versus 3 and behaviour set | WATER category |
| Ledge | four `MB_JUMP_*` behaviours | `COLL_HOP_*` masks (diagonals in PerfPlus) |
| Edge | 7-cell margin, undefined is blocked | 3-block padding, border block collision |
| Elevation | a rule | none |

## Risk tier and process

**High overall.** CLAUDE.md triggers: independently derived numeric fixtures, parsing of decomp source (behaviour and collision names, the category table), canvas-core change (17A-5), and a wrong answer that no automatic check would catch (a plausible stepper). The panel and toolbar row (17A-5c) is Medium. Full workflow per High row, Opus-tier reviews per `delegate` (Astra first when Codex is back, Claude Opus as fallback), mutation checks recorded in `docs/superpowers/task-reports/pokemap-plan-17a/`.

| Row | Tier | What | Files | Verify |
|---|---|---|---|---|
| 17A-1 | High | rule table with citations, the gaps measured, hand-derived fixtures per family, acceptance maps chosen by a loader scan | `core/src/walk/{types,rules}.ts`, `core/test/walk/`, ledger | `npx vitest run --no-file-parallelism packages/core/test/walk` |
| 17A-2 | High | GBA stepper and world builder (R-G1 to R-G8) | `core/src/walk/gbaStep.ts`, `gbaWorld.ts`, tests | same |
| 17A-3 | High | GBC stepper and world builder (R-C1 to R-C9) | `core/src/gbc/walk/*`, tests | `.../packages/core/test/walk packages/core/test/gbc` |
| 17A-4 | High | crossing, both families (W8, R-G8, R-C7) | `core/src/walk/cross.ts`, tests | core tests |
| 17A-5a | High | `GET /api/walk/<map>` | `server/src/walkRoutes.ts`, tests | `npx vitest run --no-file-parallelism packages/server/test` |
| 17A-5b | High | Walk mode on the map surface: key ownership, overlay from a ref, click to place, crossing hand-off (W9, W11, W12) | `canvas/{MapSurface.tsx,walkStore.ts}`, `shared/{WalkOverlay,useWalk}.tsx`, tests | `npx vitest run --no-file-parallelism packages/ui/test/canvas packages/ui/test/shared` |
| 17A-5c | Medium | toolbar button, panel, status line, adapter capability, both families | `shared/WalkPanel.tsx`, `shell/adapter.ts`, `gba/walkWorld.ts`, `gbc/walkWorld.ts`, css | `.../packages/ui/test` |
| 17A-6 | Low | live acceptance, both families | ledger | live report |
| 17A-7 | - | final review | - | reviewer per `delegate` (the user chooses) |
| 17A-8 | High | later: cliffs painted by Plan 14B's later phase hop correctly (only when that phase has merged) | tests, live | after 14B's cliff phase |

Order: 17A-1 starts once Plan 14C has merged (D24e); 17A-2 and 17A-3 beside each other after 17A-1 (no common files); 17A-4 after both; 17A-5a beside 17A-2 and 17A-3; 17A-5b after 17A-2 to 17A-5a and never beside another plan's edit of `MapSurface.tsx`; 17A-5c after 17A-5b; 17A-6 after 17A-5c. **Handoff points after 17A-3 and after 17A-5a.** The plan's place after Plan 17 is D18's order, not a dependency; nothing here touches Plan 17's files.

## Verification

1. **Hand-derived fixtures (17A-1, the oracle).** Written by hand from the engine source, each case naming the rule id and the `file:line` it was derived from, not by running the stepper: GBA, a 5x5 grid per rule (collision bit; each of the four directional blocks and the two double-blocks; elevation 3 to 3, 3 to 1, 0 to anything, anything to 0, and to 15; a bridge crossing with the previous elevation kept; each ledge direction entered from every side; surf start and exit including the object-on-the-shore case); GBC, a 4x4 block map with chosen quadrant values per rule (wall, land, water, each hop value in its allowed and refused facings, a movable boulder, the padding with and without a connection).
2. **Table consistency.** Every rule id returned by a stepper exists in `WALK_RULES`; every supported row has at least one fixture; every `cite` resolves to a file in a checked-in list of the engine files read; every unsupported row is drawn by the overlay for a fixture map that contains it.
3. **Crossing.** For every planar connection of the GBA subject (374) and of PerfPlus, step from the last cell of the edge to the first cell of the neighbour and back; compare the re-based cell with Plan 14C's forward formula and with `buildWorld`'s placement for connections not in a conflict (the untouched data is the oracle). Negative offsets, a span of one block, and a step beside the span that must be blocked.
4. **Property checks over the corpus.** Random walks (fixed seed) of 500 steps on every map of each subject: the player never stands on a cell with GBA collision bits or a GBC WALL category; every move is one cell; a step and its reverse return to the start when neither is a ledge, surf start or exit, or crossing; a ledge is never reversible.
5. **Surface tests.** The marker is drawn on the overlay canvas, not by React state; 200 steps render the surface zero times beyond the first and update status text only when it changes; the surface canvas node is the same node before and after Walk toggles (the `LESSONS.md:149` pattern); arrow keys reach the cell cursor when Walk is off and the stepper when on; Escape restores focus.
6. **Rule-edge tests.** A map with unsaved paint that adds a wall: the next step into it is blocked (Q6); a refused step names its rule; an unsupported cell refuses with its row's summary; a crossing cancelled at the save-or-discard prompt leaves the marker on the edge.
7. **Mutation checks (High), recorded in the ledger.** At least: elevation 0 or 15 treated as a mismatch; previous elevation overwritten by 15; the opposite-direction block read on the target; ledge fires from any side; landing cell not checked; surf exit allowed at elevation not 3; object check dropped; connection offset sign flipped or span dimension swapped; GBC step grid treated as one per block; the category table masked without `& 0xf`; border block collision ignored; a stepper that reads the subject's numbers instead of the project's names; unsupported cell stepped through; the surface re-rendered per step; arrow keys going to both the cursor and the stepper.
8. **Live acceptance (17A-6).** Headless Playwright, both families on the subjects (read-only: the mode writes nothing, so the subjects are opened as they are; their `git status`, developer tooling, is recorded identical before and after). For each supported rule, the map named by 17A-1's scan: walk it, hit the wall, the ledge, the water, a bridge or elevation step (GBA), the shore, a warp, and a connection crossing both ways; open an unsupported cell and read the refusal. Screenshots go in the ledger.
9. **No build check.** Nothing is written, so D29's build check is not needed; the recorded identical `git status` stands in.
10. **Gate.** The full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim.

## Acceptance

- In both families, walkable and blocked terrain, directional blocks, supported ledges and elevation, Surf start and exit, object blocking and connection crossings agree with the hand-derived, cited fixtures, and each supported rule has a named map in each subject that exercises it (chosen by 17A-1, run in 17A-6).
- Every unsupported rule is listed, drawn and refused by name; no step ever returns an outcome the table does not cover.
- The walk never writes a file, never changes the dirty state of a map and never touches git; the arrow keys belong to the preview only while it is on; the surface does not re-render per step.
- Painted but unsaved changes are what the preview walks on (Q6), and a crossing uses the normal map switch with its save-or-discard prompt.
- The later cliff phase (17A-8) is accepted only after Plan 14B's cliff phase has merged.
- Live acceptance (17A-6) and the final review (17A-7).

## Risks

1. **A plausible stepper that is wrong.** The oracle is hand-derived and cited; the table forbids an uncited rule; the property tests catch impossible positions but not a wrong-yet-possible one, which is why the live check names a map per rule. The preview says it does not replace in-game testing.
2. **The subject engine is a fork.** Rules resolved by name keep a renumbered or extended project honest; an engine function the preview does not model is a table row, not a silent difference. A second GBA project on another fork may differ in ways only R-G14's banner admits.
3. **GBC quadrant choice** (which of the four collision values a step reads) is the easiest thing to get plausibly wrong; it is the first fixture of 17A-1 and the first mutation check.
4. **Connection edge cases**: GBA's margin is seven deep, GBC's three; connected maps of a different width, the 9 subject maps with two connections on one side, and the 6 one-way connections (14C). Each is a fixture or a property case.
5. **Keyboard and focus** collisions with Plan 14A's cell cursor and Plan 14C's edge handles; the mode owns the keys and gives them back, tested both ways.
6. **Unsaved paint changes mid-walk.** The stepper reads a snapshot per step; a paint during Walk is blocked while Walk is on (W11), so a step never reads a half-applied stroke.
7. **Ledge landing and surf-start details** are measured in 17A-1, not assumed; until then a rule that cannot be confirmed is listed unsupported.

## Open questions

None answered yet. Each carries a recommended default; reversing one changes only the rows it names. **HIGH** marks the ones that change scope, shared state or cost enough to need the user.

1. **Player states (plan Q1). Not high-impact.** Options: (a) walking and Surf, with the Surf requirement assumed met; (b) also running and bikes; (c) walking only. **Recommended: (a)** (running changes no collision; bikes add rail and trick rules that need their own fixtures and a runtime-state model; Surf is the one state that changes terrain rules). Touches 17A-2, 17A-3.
2. **Do object events block (plan Q2). Not high-impact.** Options: (a) yes, with a toggle; (b) yes, no toggle; (c) no. **Recommended: (a)** (objects hidden by flags would otherwise block unseen; the toggle lets the user walk past them). Touches 17A-2, 17A-3, 17A-5c.
3. **Warps (plan Q3). Not high-impact.** Options: (a) shown with a button "Open destination" that uses the normal map switch, never followed on its own; (b) followed automatically; (c) shown only. **Recommended: (a)** (the plan's recommendation plus a one-click way to follow it on purpose). Touches 17A-5b, 17A-5c.
4. **Where it runs (plan Q4). HIGH.** Options: (a) the Map view only; (b) also the world view, walking across placed maps. **Recommended: (a)** (the world surface has a different camera and draws many maps; crossing inside it needs the world's placement as the walk grid and a second overlay; the plan recommends Map view only). Touches 17A-5b, and would add a row for the world surface.
5. **What a connection crossing does. HIGH.** Options: (a) switch the open map through the normal map switch with save-or-discard, keeping Walk on; (b) stop at the edge and show "crosses into MAP_X", with a button to open it; (c) render the neighbour's strip in place without switching. **Recommended: (a)** (it is what the plan's 17A-4 asks for and reuses the shell's switch and D1; (b) is the cheaper fallback if the switch cannot keep the mode on). Touches 17A-4, 17A-5b.
6. **Which data the preview walks on. HIGH.** Options: (a) the map as the surface holds it, including unsaved paint, with the neighbours' saved strips; (b) the saved files only. **Recommended: (a)** (testing a collision edit before saving is the use; (b) is simpler and makes the preview lag the editor). Touches 17A-5a, 17A-5b.
7. **An unsupported cell. HIGH.** Options: (a) refuse the step and name the rule; (b) allow the step as ordinary terrain and mark it; (c) stop the preview. **Recommended: (a)** (an invented outcome on ice or a current is the failure the plan names; the user can place the marker past it). Touches 17A-2, 17A-3, 17A-5b.
8. **Motion (plan Q5). Not high-impact.** Options: (a) instant, one cell per key press, the OS key repeat for held keys; (b) an animated step. **Recommended: (a)** (the plan's recommendation; animation is a later row on the same overlay). Touches 17A-5b.
9. **The marker. Not high-impact.** Options: (a) a facing arrow; (b) the player sprite from the project. **Recommended: (a)** (no sprite rendering path is shared today and the engines draw the player from different tables). Touches 17A-5b.
10. **Engines the rules cannot be checked against. Not high-impact.** Options: (a) open Walk with a banner naming what is unchecked and mark the rules the project lacks as unsupported; (b) refuse to open Walk. **Recommended: (a)** (D25: do not refuse over one broken part). Touches 17A-1, 17A-5c.
11. **Cliffs (plan, "later phase"). Not high-impact.** Options: (a) ledge support is data-driven from the start, and a row 17A-8 checks cliffs painted by Plan 14B once that phase has merged; (b) hold 17A until then. **Recommended: (a)** (nothing here depends on 14B's code). Touches 17A-8.
