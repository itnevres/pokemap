# Plan 17 design: copy maps between games

Design spec for [Plan 17](../plans/plan-17-copy-maps.md) (issue #10). Requirements come from the plan's requirements and traps, `plans/decisions.md` (D15, D17, D23, D25, D29, D31, D33, D34), the Plan 14C spec ([2026-12-08-pokemap-plan-14c-adjacent-maps-design.md](2026-12-08-pokemap-plan-14c-adjacent-maps-design.md): its planner, atomic-writer, reload and route rulings are referenced here, not repeated), the Plan 3 Tasks 2-3 spec (encounter patchers) and the shape of the Plan 16 spec. Nobody was available to interview. The plan's five open questions and the ones measurement raised are answered with recommended defaults and listed under "Open questions"; three are high-impact and need the user (marked **HIGH**).

Measurements are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus`, and the code on master `fc0e0974`. Nothing was written to a subject (D29). The tileset and wild-data counts below came from a read-only sweep (Grep and Read, no scripts); the gaps are listed at the end of "Measured facts" and are the first step of rows 17-2 and 17-5.

## Scope

In, phase one (rows 17-1 to 17-8):

1. Pick a second project of the same family as the open one, pick one map in it, and copy that map into the open project: header fields, layout (blocks and border), events, warps, scripts, wild encounters, and the tilesets the destination lacks (D15, D31). Both families, one dialog.
2. A dependency report before anything is written: for every name the map uses, whether the destination has it, lacks it or collides with it; every warp's target resolved; every tileset's verdict.
3. The write is the Plan 14C planner with a third content source, committed all-or-nothing under the destination's root.

In, phase two (row 17-9, only after Q4 is answered): several maps at once, with warps between them resolved to the new names.

Out:

- Any write under the source project (D29, K1). Writes outside the destination's own save path.
- Cross-family copy (D15) and copy between two different engine profiles (K3).
- Creating anything the destination lacks except tilesets: flags, vars, trainers, items, species, music, sections, maps, shared script libraries (`data/scripts/*.inc`). They are named and flagged (K5, K12).
- Connections of the source map (K8), the editor-only world placement, GBC swarm, headbutt, roamer and contest tables (K14), a tileset with an animation callback (D31, K16), git of any kind (D33).
- Writing build output (GBA `header.inc`, `events.inc`, generated `map_groups.h`, `layouts.h`; 14C traps 1, 2).

## Measured facts

### GBA subject

- **Tilesets.** `src/data/tilesets/headers.h` (2,692 lines) defines 242 `gTileset_*` structs: 24 primary, 218 secondary. **48 carry an `InitTilesetAnim_*` callback** (31 distinct names, for example `HoennGeneral`, `JohtoGeneral`, `Building` ×11, `Cave`); 194 have `NULL`. Every struct has `isCompressed`, `isSecondary`, `tiles`, `palettes`, `metatiles`, `metatileAttributes`, `callback`; `swapPalettes` is optional. A struct names four symbols: `gTilesetTiles_X`, `gTilesetPalettes_X` (defined in `src/data/tilesets/graphics.h`, for Petalburg lines 1 and 3) and `gMetatiles_X`, `gMetatileAttributes_X` (`src/data/tilesets/metatiles.h`, Petalburg lines 10-11). `config/paths.ts:28` records that `gTileset_General` and its two Frontier siblings INCBIN their palettes elsewhere in `graphics.h`.
- **A tileset's files** are `data/tilesets/{primary|secondary}/<name>/`: `tiles.png`, `metatiles.bin`, `metatile_attributes.bin`, a `palettes` folder, and the build output `tiles.4bpp`, `tiles.4bpp.lz` (built from the PNG; not source).
- **Split.** `include/fieldmap.h:33-38`: `NUM_TILES_IN_PRIMARY` 640, `NUM_METATILES_IN_PRIMARY` 640, `NUM_PALS_IN_PRIMARY` 7; the `_EMERALD` set is 512 / 512 / 6. A secondary metatile id is offset by `NUM_METATILES_IN_PRIMARY` (`src/shop.c:1237-1240`, `trainer_hill.c:680`). So a layout's `layout_version` decides how its blocks read (invariant I1; trap 4). `EngineProfile` (`core/src/config/engine.ts`) already holds the masks, the attribute size and `supportsLayoutVersion`.
- **Layouts.** `layouts.json` has 1,020 entries, all with `gTileset_*` names. `layout_version` is `emerald`, `frlg` or `hns` (14C spec).
- **Encounters.** `src/data/wild_encounters.json` has one key, `wild_encounter_groups`: three groups, 508 entries (`map`, unique `base_label` such as `gRoute101` with `_Night`, `_DayC`, `_NightC` variants, then up to four method objects `{ encounter_rate, mons: [{ min_level, max_level, species }] }`). It has a template `wild_encounters.json.txt`; `json_data_rules.mk:4-8` builds the header from both. Plan 3 (rows 3a, 3c) already adds the slot patchers, the shared-file ownership and the cache invalidation for this file.
- **Scripts.** `data/maps/Route101/scripts.inc` defines its own `Route101_Text_*`, `Route101_Movement_*` and `Route101_EventScript_*` labels (34 label lines) and `.set LOCALID_*`; it uses `FLAG_*`, `VAR_*`, `MAP_*`, `OBJ_EVENT_ID_PLAYER`, `MAP_SCRIPT_*` constants and labels defined elsewhere (`ProfBirch_EventScript_UpdateLocation` in `data/scripts/prof_birch.inc`, `Common_Movement_*` in `data/scripts/movement.inc`). Object events name `OBJ_EVENT_GFX_*` (270 defined in `include/constants/event_objects.h`; an expression such as `OBJ_EVENT_GFX_MON_BASE+SPECIES_X` also occurs).
- **map.json variants.** 1,159 maps carry 18 keys, 39 add `shared_scripts_map`, 11 drop the event arrays for `shared_events_map` (14C spec).

### PerfPlus (GBC)

- **Tilesets.** 36 `const TILESET_*` lines in `constants/tileset_constants.asm` (the id is the position). A tileset is registered in `data/tilesets.asm` (the `tileset GFX, Meta, Coll, Anim, PalMap` macro, table `Tilesets::`, `TilesetJohto` at line 17), its art and data in `gfx/tilesets.asm` (`INCBIN "gfx/tilesets/johto.2bpp.lz"`, `johto_metatiles.bin`, `INCLUDE "data/tilesets/johto_collision.asm"`), its palette map in `gfx/tileset_palette_maps.asm`, its art source in `gfx/tilesets/johto.png` with compression flags in `gfx/lz.mk:58-59`, and its animation (when it has one) in `engine/tilesets/tileset_anims.asm`.
- **Wild data.** `data/wild/` holds 15 files. `johto_grass.asm` has 61 `def_grass_wildmons <MAP>` ... `end_grass_wildmons` blocks, `kanto_grass.asm` 33 (and no `db -1` terminator, RESUME); `johto_water.asm`, `kanto_water.asm` the same for water. A map's fishing group is the eighth argument of its `maps.asm` line (`FISHGROUP_*`, 14 constants, 13 groups in `fish.asm`). Swarm, headbutt (`treemon_maps.asm`), roamer and contest tables name maps but are tables of their own.
- **Scripts.** `maps/Route29.asm` uses `EVENT_*`, `ENGINE_*`, `SPRITE_*`, `itemball POTION`, `loadwildmon RATTATA` and has **labels that are not prefixed by the map name** (`CatchingTutorialIntroText`). A GBC label without a leading dot is global to the whole game.
- **Warps.** `warp_event x, y, <MAP_CONSTANT>, n` with `n` 1-based (`macros/scripts/maps.asm:55-63`; RESUME, GBC facts).

### Existing PokeMap pieces this plan uses

- `EngineProfile` (`core/src/config/engine.ts:1-20`); `SymbolIndex { labels, constants }` built per root by `buildGbaSymbolIndex` and `buildGbcSymbolIndex` (`core/src/defects/symbols.ts:5,18,32`) and cached per handler by `createSymbolIndexCache(root, family)` (`server/src/projectSymbols.ts:10`). Both take a root, so one can be built for the source.
- `openProject(root)` and `openGbcProject(root)` (`core/src/project.ts:110`, `core/src/gbc/project.ts:85`) are pure per root; `detectEngineFamily(root)` (`core/src/family.ts:34`).
- `AtomicEntry { path, before: Buffer | null, after: Buffer }` (`core/src/write/atomic.ts:6`): binary-safe, so a tileset PNG or `.bin` is copied as bytes with no decode.
- The hub holds one `current` handler; `POST /api/hub/open` refuses on dirty maps and swaps (`server/src/hub.ts:222,313-332`).
- Plan 14C (open at the time of writing) delivers directory creation with rollback (14C-1), the handler reload (14C-2), `planNewMap` with a `source` and an optional connection (14C-5, 14C-6) and the project-level plan and commit routes (14C-7). Plan 3 delivers the wild-table patchers, `requireSharedFileOwnership` and the cache clears.

### Gaps (not measured; the first step of the named row)

Where `gTilesetTiles_General` and its palettes are defined; the folder sizes of the largest and smallest GBA tileset; how many layouts name a tileset with no struct; the field set of `struct Tileset` in each reference engine (`include/global.fieldmap.h`); every file in each engine that names one tileset (a file beyond `headers.h`, `graphics.h`, `metatiles.h` extends K15); whether a GBC tileset's `lz.mk` flags are per tileset or generic; where GBC attribute bytes live; the animation contents (row 17-5); `hidden_mons` in `wild_encounters.json`.

## Rulings

Settled by the plan and the decisions: D15 everything travels, same family only; D31 GBA tilesets are copied with two refusals; D29 build check is the acceptance; D17 reuse 14C's creation machinery; D33 no git. Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

### Sides and the second project

- **K1. The open project is the destination; the source is read-only.** The hub gains a second slot beside `current`: `source`, opened by `POST /api/hub/source { path }`, closed by `DELETE`, reported in `GET /api/hub`. It holds `{ root, family, project, symbols }` behind a read-only facade (getters only; it exposes no path to the writer). It is not pushed to the recent list, not pre-warmed, dropped when another project is opened, and refused when its real path equals the destination's (`SOURCE_SAME_PROJECT`; copy inside one project is Duplicate) or its family differs (`FAMILY_MISMATCH`). Every write goes through `writeFilesAtomically(entries, destinationRoot)` (D23c), which already refuses a path outside that root, so a source path can never be written (trap 1). Q1.
- **K2. Source reads are contained.** Every file the bundle reader opens passes the project's path guard against the source root (D25's rule: a path that leaves the project names the broken component and blocks the copy of that map, not the dialog).
- **K3. Same engine profile only.** Copy needs equal profiles: `blockMetatileIdMask`, collision and elevation masks and shifts, `metatileAttributesSize`, the attribute masks, `supportsLayoutVersion`, the `layout_version` split constants (`NUM_*_IN_PRIMARY` per version) and the field list of `struct Tileset` (GBA); the `maps.asm` header argument count, the `map_attributes` and `connection` shapes and the event macro set that the destination's readers and 14C's patchers recognise (GBC). A difference refuses `PROFILE_MISMATCH` listing the fields. Two projects of one fork pass; the three-region subject against a stock pokeemerald does not (trap 4; Q3).

### One planner, three sources

- **K4. The bundle.** `readCopyBundle(source, mapName)` (core, per family, pure over the read-only project) returns everything the map owns as data: header fields, layout (size, `layout_version`, tileset names, blocks bytes, border bytes), events as text spans, the map's script file text, the encounter entries (GBA: the `wild_encounters.json` entries whose `map` is this map, with variants; GBC: the grass and water blocks of this map), the tileset descriptors it needs (files as bytes, C or asm registrations as text slices) and the list of names it references. It reads only; it never reaches the destination.
- **K5. Missing, present and colliding are differences of two indexes.** A name is **missing** when the source's symbol index defines it and the destination's does not; **present** when both define it; **ignored** when the source's does not define it either (an engine macro or a name already broken in the source). So no hand-written prefix table decides what counts; prefixes (`FLAG_`, `VAR_`, `TRAINER_`, `ITEM_`, `SPECIES_`, `MAP_`, `OBJ_EVENT_GFX_`, `MUS_`, `MAPSEC_`, `LANDMARK_`, `EVENT_`, `SPRITE_`) only group the report. Same name does not mean same thing; the report says so once (risk 3).
- **K6. Content source `bundle` on 14C's planner.** `planNewMap` (14C C1) gains `form.source = { kind: "bundle", bundle, options }` next to `blank` and `copy`. It reuses 14C's name rules (C6, `NAME_TAKEN`), file lists, registration in the map list (GBA group entry, `layouts.json`, `event_scripts.s` include; GBC the five shared files), directory creation and the dry parse (C12). Plan 17 adds no second way to register a map. `form.connection` is absent (K8).
- **K7. Names, labels and constants are renamed, never refused.** The destination map name defaults to the source's and must be free (`NAME_TAKEN`). Inside the copied script text and event fields: every identifier `<SrcName>_…` becomes `<DestName>_…` and the map's own `MAP_<SRC>` becomes `MAP_<DEST>` (GBA); every label defined in the copied file that is also defined anywhere in the destination (or does not start with the old map name and collides) becomes `<DestName>_<label>` (GBC labels are global and PerfPlus has unprefixed ones). Rewriting is token-based: identifier boundaries, never inside string literals or comments. A label defined elsewhere in the source (a shared script) is not renamed; it is a reference (K5). Every rename is listed in the report as information. Q9.
- **K8. Connections are not copied.** A copied map is unconnected. The source's connections are listed as not copied (information). Adding one afterwards is Plan 14C's world work. Q7.
- **K9. GBA group and layout.** The copy always makes a new layout (14C Q2) with the source layout's size, tileset names and blocks; the group is chosen from the destination's `map_groups.json` (default: the group of the same name when it exists, else a required choice, never guessed). `layout_version` is preselected from the source layout and must be confirmed; it is refused if the destination's layouts and profile do not accept that value (`LAYOUT_VERSION_REQUIRED` names the fix, as 14C C8).
- **K10. Header fields.** Copied from the source, editable in the dialog (14C Q3). Constants the destination lacks (music, section, landmark, fishing group, environment) are flagged inline with a dropdown of the destination's values. GBA `map.json` takes the destination group's key set (14C C5) with the source's values; `shared_scripts_map` and `shared_events_map` maps are refused (`SHARED_MAP_UNSUPPORTED`, naming the key; 50 of 1,209 subject maps).
- **K11. Bytes verbatim, ranges checked.** `map.bin`, `border.bin`, `.blk` and tileset files are copied byte for byte. Before the plan is shown, the largest metatile or block id of the copied layout must be below the metatile count of the tilesets it will use in the destination (GBA: primary count, and secondary count past `NUM_METATILES_IN_PRIMARY`; GBC: `buf.length / 16`); otherwise `METATILE_OUT_OF_RANGE` names the first cell. This is the guard for K15's "same name, different content".

### The report and the gate

- **K12. Three classes, one gate.** **Blocking** (the destination will not build): a missing symbol of any kind in scripts, events, encounters or the header (flag, var, trainer, item, species, movement or text label, music, section, `OBJ_EVENT_GFX`, a fishing group), and a warp whose target map is not in the destination. **Visual**: a tileset present under the same name with different bytes (K15), a missing sprite that renders blank. **Information**: renames (K7), connections (K8), tables not copied (K14). The plan response lists each with counts and the first 20 names. With blocking items the commit needs `acknowledged: true` (`ACK_REQUIRED` otherwise); the dialog says "the game will not build until you define these" and names them. Never silently created, dropped or retargeted (D25's tone: open it, name what to change). Q2 **HIGH**, Q5.
- **K13. Warps.** Copied as written. `dest_map` (GBA) or the target constant (GBC) is present, missing (blocking) or points at the copied map itself (renamed by K7). A GBA `dest_warp_id` or GBC 1-based `destWarp` is never renumbered; a warp into a map that exists in the destination under the same name is kept and listed ("check it is the map you mean"). Trap 7.
- **K14. Encounters.** A switch "Copy wild encounters" (default on). GBA: the map's entries, with `map` renamed to the new constant and `base_label` renamed `g<DestName>[_variant]` (unique check; `NAME_TAKEN`), inserted as new elements of group `gWildMonHeaders` through `insertArrayElement`, text taken from the source's own bytes, indentation matched. GBC: the map's `def_grass_wildmons` and `def_water_wildmons` blocks, inserted after the last block of the same file as the source (johto or kanto, grass or water) and before a `db -1` terminator when there is one; a file with no recognisable tail is refused `WILD_UNSUPPORTED` naming it. Species the destination lacks are missing symbols (K12); switching encounters off is the user's way out. Swarm, headbutt, roamer and contest tables that name the source map are listed as not copied. Q5.
- **K15. Tilesets (GBA, D31).** For each of the layout's two tilesets: **present** when `gTileset_X` is in the destination's `headers.h`; otherwise **copy**. Copy writes, appended and order-free: the struct block from the source's `headers.h` (from `const struct Tileset gTileset_X =` to its `};`, verbatim), the four data definitions (verbatim) in the destination's `graphics.h` and `metatiles.h`, and the files of `data/tilesets/<role>/<name>/` byte for byte from an allowlist (`tiles.png`, `metatiles.bin`, `metatile_attributes.bin`, `palettes/*.pal`); any other file in the folder refuses `TILESET_UNKNOWN_FILE` naming it, and build output (`*.4bpp`, `*.lz`, `*.gbapal`) is never copied. Refused, each with its reason (D31): a header with a non-`NULL` `.callback` (`TILESET_ANIMATED`: engine code, not data); a secondary tileset whose primary is neither in the destination nor copied with it (`TILESET_PRIMARY_MISSING`: its metatiles index the primary's tiles and palettes). A struct with a field the destination's `struct Tileset` lacks refuses `TILESET_STRUCT_FIELDS`. A same-name tileset with different bytes is **visual** (K12): kept as the destination has it, listed, and K11 still range-checks. No pixels are decoded or written, so this row does not depend on the PNG writers of Plan 15b. The build check is the acceptance (trap 2). Q10.
- **K16. Tilesets (GBC).** Same verdicts. Copy appends: `const TILESET_X` at the end of `tileset_constants.asm` (the id is the position; `NUM_TILESETS` or an `assert` is updated if the file has one), the `tileset` row at the end of `Tilesets::` in `data/tilesets.asm`, the `INCBIN`/`INCLUDE` lines in `gfx/tilesets.asm` and `gfx/tileset_palette_maps.asm`, the per-tileset flags in `gfx/lz.mk` if they are per tileset, and the files (`gfx/tilesets/<n>.png`, `<n>_palette_map.asm`, `data/tilesets/<n>_metatiles.bin`, `<n>_collision.asm`) byte for byte. A tileset whose `Anim` is not `NULL` is refused `TILESET_ANIMATED`, the same reason as D31 (the animation is a routine in `tileset_anims.asm`, not data). Q6 **HIGH**.
- **K17. Source drift.** The plan's fingerprint covers the destination `before`/`after` bytes (14C C14) and a digest of every source byte the bundle read; the commit re-reads, re-plans and refuses `409 PLAN_CHANGED` when either changed. A source that disappears mid-copy refuses the plan and writes nothing.

### Commit, caches and UI

- **K18. Plan and commit.** `POST /api/map-copy/plan { form }` and `POST /api/map-copy/commit { form, fingerprint, acknowledged }` in `server/src/mapCopyRoutes.ts`, one module with family-injected bundle readers and planners, mounted by both handlers (D23a), body through the shared JSON helper, path segments through the guarded decoder (D23b). Dirty rule, handler swap and cache clearing are 14C C15 unchanged: copy refuses `409 DIRTY_MAPS` while any map has unsaved changes, writes, rebuilds the handler through the hub's reload hook, then responds. The rebuild clears every cache the standing rule names (map groups, layouts, tileset headers, encounters, coverage, species, GBC wild and map tables, the symbol index).
- **K19. Source browsing is read-only.** `GET /api/map-copy/source/maps` (tree with names and groups), `GET /api/map-copy/source/map/<name>/render.png` (the source map drawn by the same renderer with the source's own tilesets, for the dialog's preview) and `GET /api/map-copy/source/report?map=<name>` (the K12 report for that map against the current destination, no files). Pure reads of the `source` slot.
- **K20. One dialog, both families.** `shared/CopyMapDialog.tsx` with `gba/copyMapFields.ts` and `gbc/copyMapFields.ts`, attached through an `EngineAdapter` capability `copyMap` (both families). Entry: a button "Copy map from project" (D5: icon and label) next to 14C's "Add adjacent map". Steps: choose the source project (the hub's browse list), choose a map (tree, search, preview), name and header fields and options, review (report and file list), Create. Every control is a native input, select or button.
- **K21. Never git (D33); never a write to a subject outside the save path (D29).** No step reads git state.
- **K22. Phase two, several maps.** The same dialog multi-selects; the bundle becomes a list; the planner runs once; warps between the copied maps resolve to the new names and are no longer missing; the K12 gate applies to the whole set; all maps and their files are one commit. Needs Q4.

## Design

### Core

- New `core/src/copyMap/bundle.ts` (family-neutral types, the K5 differential, K7 rename function), `core/src/copyMap/gbaBundle.ts`, `core/src/gbc/copyMap/bundle.ts` (K4), `core/src/copyMap/profile.ts` (K3), `core/src/copyMap/report.ts` (K12), `core/src/copyMap/gbaTileset.ts` and `core/src/gbc/copyMap/tileset.ts` (K15, K16), `core/src/copyMap/gbaWild.ts` and `core/src/gbc/copyMap/wild.ts` (K14 inserters). All pure functions of file text and bytes.
- Modified (14C files): `core/src/edit/newMap.ts` and `core/src/gbc/edit/newMap.ts` (the `bundle` source, K6).

### Server

- New `server/src/sourceProject.ts` (K1, K2), `server/src/mapCopyRoutes.ts` (K18, K19).
- Modified: `server/src/hub.ts` (the `source` slot, `GET /api/hub`, drop on open), `server/src/index.ts` and `server/src/gbcRoutes.ts` (mount, inject the source getter).

### UI

- New `shared/CopyMapDialog.tsx`, `gba/copyMapFields.ts`, `gbc/copyMapFields.ts`, `shared/useCopySource.ts`.
- Modified: `shell/adapter.ts` (capability `copyMap`), the world bar slot that holds 14C's button, `core/src/hub/wire.ts` and `ui/src/hub/guards.ts` (the `source` field of `HubState`), `styles/*.css` (14C's dialog styles).

### Family differences behind one dialog

| | GBA | GBC |
|---|---|---|
| Registration | group in `map_groups.json`, layout, include line | five positional or label files (14C C10) |
| Tileset | C struct plus two data files plus a folder | constants, table row, two includes, files |
| Encounters | JSON entry (+ variants) | asm block(s) in grass and water files |
| Rename | `<Src>_` prefix, `MAP_`, `g<Src>` | collision-driven prefixing (global labels) |
| Range check | primary / secondary split | `metatiles.bin` size |
| Warp targets | `MAP_*` + `dest_warp_id` | map constant + 1-based index |

## Risk tier and process

**High overall.** CLAUDE.md triggers: writes to a subject (many files in a second corpus), parsing and error boundaries on decomp source (C structs, asm, JSON text), hub I/O (a second project), independently derived numeric oracles (metatile ranges, the split), and a wrong answer that no automatic check would catch except the build. The dialog (17-6) is Medium. Full workflow per High row, Opus-tier reviews per `delegate` (Astra first when Codex is back, Claude Opus as fallback), mutation checks recorded in `docs/superpowers/task-reports/pokemap-plan-17/`.

| Row | Tier | What | Files | Verify |
|---|---|---|---|---|
| 17-1 | High | the `source` slot, read-only facade, source routes, containment | `server/src/{sourceProject,hub,index,gbcRoutes}.ts`, tests | `npx vitest run --no-file-parallelism packages/server/test` |
| 17-2 | High | bundle reader per family (K4, K5, K7 rename), `profile.ts` (K3) | `core/src/copyMap/*`, `core/src/gbc/copyMap/bundle.ts`, tests | `.../packages/core/test/copyMap packages/core/test/gbc` |
| 17-3 | High | the report (K12, K13), warp resolution, range check (K11) | `core/src/copyMap/report.ts` and tests | same |
| 17-4a | High | GBA content into 14C's planner: map.json, scripts.inc, layout, group (K6, K9, K10) | `core/src/edit/newMap.ts`, tests | core tests |
| 17-4b | High | GBC content into 14C's planner (K6, K10) | `core/src/gbc/edit/newMap.ts`, tests | core tests |
| 17-4c | High | GBA encounter entry insert (K14) | `core/src/copyMap/gbaWild.ts`, tests | core tests |
| 17-4d | High | GBC wild block insert (K14) | `core/src/gbc/copyMap/wild.ts`, tests | core tests |
| 17-4e | High | plan and commit routes, fingerprint with source digest, gate (K17, K18) | `server/src/mapCopyRoutes.ts`, tests | server tests |
| 17-5a | High | GBA tileset copy and refusals (K15) | `core/src/copyMap/gbaTileset.ts`, tests | core tests |
| 17-5b | High | GBC tileset copy and refusals (K16) | `core/src/gbc/copyMap/tileset.ts`, tests | core tests |
| 17-6 | Medium | the dialog (K19, K20) | `ui/src/shared/CopyMapDialog.tsx`, field specs, adapter | `npx vitest run --no-file-parallelism packages/ui/test` |
| 17-7 | evidence | build check and live acceptance, two scratch pairs per family | ledger | report |
| 17-8 | - | final review | - | reviewer per `delegate` (the user chooses) |
| 17-9 | High | phase two, several maps (K22) | planner, route, dialog | after Q4 |

Order: 17-1 to 17-3 start once Plan 16 has merged and Plan 14C's rows 14C-1, 14C-2 and 14C-5 to 14C-7 are in (17-2 and 17-3 touch only new files and may start earlier). 17-4a to 17-4d after 17-3, beside each other (different files, except that 17-4a and 17-4b each need their 14C planner file free). 17-4e after 17-4a and 17-4b. 17-5a and 17-5b after 17-3, beside 17-4. 17-6 after 17-4e. 17-7 after 17-5 and 17-6. **Handoff points after 17-3 and after 17-5b** (more than eight rows). Each of 17-4 and 17-5 starts with the measurements named under "Gaps".

## Verification

1. **Hand-derived oracles.** Written by hand from the formats, not by the code: the K7 rename over a script with the old name in a label, a string literal, a comment, a longer identifier that merely starts with it, and the map's own constant; the K5 differential over two small index fixtures (missing, present, ignored); the K3 profile compare (one field differs each time); a GBA struct slice and its four data definitions; a GBC tileset registration set; the K11 range check at the boundary (`NUM_METATILES_IN_PRIMARY` - 1, and + 1 for a secondary id).
2. **Round-trip oracle (the strong one).** From a scratch clone of each subject build a destination that lacks one map (and one tileset only that map uses) with a fixture script written for the test, copy the map back from the untouched scratch clone through the app's routes, and compare every file: the result equals the original except the ordering and renames the rulings allow (appended entries; K7). It checks the whole write set against an oracle the code did not produce.
3. **Property checks.** Every pre-existing byte of every destination file is unchanged except the intended insertions; re-reading the destination yields the old data plus exactly the copied map; the source tree's file hashes (developer tooling, not product) are identical before and after, and a spy on the filesystem write functions sees no call under the source root during a whole copy.
4. **Refusal tests (each writes nothing).** `SOURCE_SAME_PROJECT`, `FAMILY_MISMATCH`, `PROFILE_MISMATCH`, `SHARED_MAP_UNSUPPORTED`, `NAME_TAKEN` (map, layout, label, `base_label`), `TILESET_ANIMATED` (both families), `TILESET_PRIMARY_MISSING`, `TILESET_UNKNOWN_FILE`, `TILESET_STRUCT_FIELDS`, `METATILE_OUT_OF_RANGE`, `LAYOUT_VERSION_REQUIRED`, `WILD_UNSUPPORTED`, `GENERATED_UNREADABLE`, `ACK_REQUIRED`, `DIRTY_MAPS`, `PLAN_CHANGED` (destination changed; source changed), a path that leaves the source root, an injected failure on any entry leaves no file and no directory.
5. **Report tests.** A map that uses a flag, a var, a trainer, an item, a species, a text label and a warp target absent in the destination lists each under blocking with the right kind; a warp to a map present under the same name is kept and listed; a warp to a map not copied is never renumbered.
6. **Reload test.** After a commit the hub's map list, world, symbol index and tileset list contain the new map and tileset and the old handler is disposed; the source slot survives the reload.
7. **Mutation checks (High), recorded in the ledger.** At least: a rename that touches string literals or comments; a prefix match instead of an identifier match; missing and present swapped; the profile compare ignoring one mask; a tileset callback not refused; build output copied; the secondary-primary check skipped; the range check off by one; a source path written; the source digest left out of the fingerprint; the acknowledge gate dropped; `base_label` not renamed; an encounter inserted after the terminator; a warp renumbered.
8. **Build check in WSL (D29).** On scratch pairs only (the subjects are never written): GBA `make modern`, GBC `make`, through the `build-check` skill. Assert the map reached the build (GBA: `<Name>_MapScripts` in the linked map and the layout in the built table; GBC: `<Name>_MapScripts` and `<Name>_Blocks` in `.sym`) and, for a copied tileset, that its symbol is linked. Plus the negative case: a copy acknowledged with a missing flag fails the build with exactly the flagged name. A build that already fails on the clean baseline is recorded as pre-existing.
9. **Live check.** Headless Playwright on both families (scratch pairs): open the source, browse, preview, set a name, read the report, copy, reload, open the new map and paint, check its warps, attempt each gate (dirty map, name taken, a refused tileset), confirm the source folder is untouched.
10. **Gate.** The full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim.

## Acceptance

- In both families, a map copied from a second project of the same family previews, saves and reloads in the destination with its header, layout, events, warps, scripts and (when chosen) encounters, and every pre-existing byte of every touched destination file is unchanged except the insertions.
- A tileset the destination lacks is copied with its registrations and files, with the two D31 refusals (and the GBC analogue, Q6); the copied map and tileset build on a scratch copy (D29, D31).
- Warps into maps that were not copied are flagged and never renumbered; every name the map uses is reported as present, missing or renamed before anything is written; a copy with blocking items needs an explicit acknowledgement.
- Nothing is written under the source project; a failure leaves no partial map, no directory and no half-copied tileset.
- The round trip of verification 2 passes; live acceptance on two scratch pairs per family (17-7); no new code uses git (D33).

## Risks

1. **The GBA tileset set is the largest unknown (trap 2).** Which files register a tileset is measured per engine at the start of 17-5; a file beyond the three headers widens K15, or makes a refusal. The build check is the only complete oracle.
2. **A tileset with an animation callback is common** (48 of 242 GBA tilesets; most outdoor Crystal tilesets). The refusal is correct (engine code) but means many maps are copyable only into a destination that already has their tilesets. Q6.
3. **Same name is not same thing.** `FLAG_X`, `ITEM_X`, a map constant or a tileset can exist in both projects and mean different things. The differential cannot see that; the report says so and the live check eyeballs one case.
4. **Cross-fork engine drift** (the `pokeemerald-expansion` `_FRLG` split gap, RESUME) can pass the profile compare yet read blocks differently. K3 compares the split constants, not names; a mismatch the compare cannot see is caught by K11 or the build.
5. **Large copies write many files**; the all-or-nothing writer, the directory rollback and the fingerprint are 14C's and are re-tested here with tileset-sized entries.

## Open questions

Each carries a recommended default; reversing one changes only the rows it names. **HIGH** means the user should answer; the rest proceed on the default.

1. **Which side is open (plan Q1). Not high-impact.** Options: (a) the open project is the destination and the source is a second, read-only project picked in the dialog; (b) copy out of the open project into a second one. **Recommended: (a)** (every write stays under the root that Plan H Task F checks; (b) would write under a root the hub does not own). Touches 17-1.
2. **Missing symbols (plan Q2). HIGH.** Options: (a) flag them, list every one, and require an explicit acknowledgement to copy anyway; (b) refuse the copy while any is missing; (c) create flags and vars through Add Event's free-slot rules and flag the rest. **Recommended: (a)** (the copy stays useful, the cost is named before it is paid, nothing is invented; (c) invents numbers the other game's scripts then depend on). Touches 17-3, 17-4e, 17-6.
3. **Two different engines of one family (plan Q3). Not high-impact.** Options: (a) same engine profile only; (b) allow GBA to GBA across profiles with a block re-encode. **Recommended: (a)** (K3; (b) re-reads every metatile id under the other split and is a project of its own). Touches 17-2.
4. **Several maps at once (plan Q4). HIGH.** Options: (a) one map first, several as phase two (row 17-9); (b) several in phase one; (c) one map only, ever. **Recommended: (a)** (a dungeon is the real use, but cross-map warps and shared tilesets double the test surface; phase one's bundle and report are already list-shaped). Touches 17-9 only.
5. **Encounters whose species the destination lacks (plan Q5). Not high-impact.** Options: (a) a "Copy wild encounters" switch; a missing species is a blocking item under Q2; (b) silently drop them; (c) refuse. **Recommended: (a)** (never a silent loss; it follows the answer to Q2). Touches 17-4c, 17-4d.
6. **GBC tilesets with an animation. HIGH.** D31 names two refusals for GBA only. Options: (a) refuse a GBC tileset whose `Anim` is not `NULL`, same reason as the GBA callback; (b) copy it with `Anim` set to `NULL` and say the animation is lost; (c) also copy the animation routine from `tileset_anims.asm`. **Recommended: (a)** (consistent with D31; (b) loses a visible behaviour; (c) is engine code). It makes most Crystal outdoor tilesets copy-only-if-present. Touches 17-5b.
7. **A connection for the copy. Not high-impact.** Options: (a) none; connections are listed as not copied; (b) an optional "connect to" in the dialog through 14C's `form.connection`. **Recommended: (a)** (interiors and dungeons are the main use; add (b) later at low cost). Touches 17-6.
8. **Maps that share another map's events or scripts. Not high-impact.** Options: (a) refuse `SHARED_MAP_UNSUPPORTED`; (b) copy and keep the reference as a symbol. **Recommended: (a)** (50 subject maps; the reference would point at a map the destination may lack). Touches 17-2.
9. **A label that already exists in the destination. Not high-impact.** Options: (a) rename it `<DestName>_<label>` and list it; (b) refuse. **Recommended: (a)** (two forks of one base game always collide on unprefixed GBC labels). Touches 17-2, 17-4b.
10. **A tileset that exists in both with different bytes. Not high-impact.** Options: (a) keep the destination's, mark the copy visual, range-check; (b) refuse; (c) copy it under a new name. **Recommended: (a)** (never overwrite, never refuse a plausible copy). Touches 17-5a, 17-5b.
