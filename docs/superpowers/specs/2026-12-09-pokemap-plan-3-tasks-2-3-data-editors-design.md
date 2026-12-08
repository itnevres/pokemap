# Plan 3 Tasks 2-3 design: map header and wild encounter editors

Design spec for Tasks 2 and 3 of [Plan 3](../plans/plan-03-data-editors.md) (rows 2a-2d and 3a-3e), both families. Requirements come from the plan's traps 1-10 and Task 2 and 3 requirements, `plans/decisions.md` (D17, D22, D23, D24f, D25, D27, D29, D33, D34, standing rule) and the shape of the Plan 14B and 14C specs ([14B](2026-12-08-pokemap-plan-14b-terrain-painting-design.md), [14C](2026-12-08-pokemap-plan-14c-adjacent-maps-design.md)). Tasks 6, 7 and 8 (rows 6a-8h) are not in this spec. Nobody was available to interview. The plan's one open question that belongs here (Q1) and five more are answered with recommended defaults and listed under "Questions for the user" (Q1-Q6, **recommended, awaiting user confirmation**).

Measurements are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus` and the code at master `8d2d5962`. Nothing was written to a subject (D29).

## Scope

In:

1. **Header editor** (Task 2): every scalar header field of a map, in both families, through the map's own save. GBA: the ten `map.json` scalars. GBC: the fields of the map's `maps.asm` line except the tileset (H3).
2. **Encounter editor** (Task 3): species, min and max level per slot and the encounter rate per method, one variant at a time; adding a method a map lacks. GBA: `src/data/wild_encounters.json`. GBC: grass and water in `data/wild/{johto,kanto}_{grass,water}.asm`.
3. Live percentages beside every slot, shown from the same chance functions the atlas uses; the atlas, coverage, species lists and linked signs reflect a save without a restart (traps 8, 9).
4. Dropdowns built from the project's own constants (trap 5); the shared dialogs exist once with family field specs (trap 1).

Out:

- Switching a map's `layout`, resize, border, tilesets, delete layout (Task 8; the GBC tileset argument is row 8f's, which reuses row 2c's patcher).
- GBC fishing groups, swarms, headbutt trees, roamers, bug-catching contest: shown read-only with "shared by N maps" (Q1). Editing `data/wild/fish.asm`, `treemons.asm`.
- New variant tables (a new `base_label`), deleting a method, changing the slot count of an existing method, repairing methods that hold more `mons` than weights (trap 6).
- New constants (a new weather, species, song). The editor only picks what the project defines.
- Script editing, sign composition (Plan 10a). Signs are flagged, not rewritten (Q5).

## Measured facts

### Header, GBA

- All 1,209 `map.json` files carry the 18 base keys, correctly typed: strings for `music`, `weather`, `map_type`, `region_map_section`, `battle_scene`; booleans for `requires_flash`, `allow_cycling`, `allow_escaping`, `allow_running`, `show_map_name`. `floor_number` is absent from every file though core reads it (`core/src/load/maps.ts:96`). Distinct values: weather 10, map_type 9, battle_scene 8, music 136, region_map_section 248.
- Constants live in `include/constants/weather.h` (`WEATHER_*`), `map_types.h` (`MAP_TYPE_*` and `MAP_BATTLE_SCENE_*`), `songs.h` (580 `MUS_*`/`SE_*` defines) and `region_map_sections.h` (280 `MAPSEC_*`).
- `MapData` (`core/src/load/maps.ts:49-57`) carries music, region section, map type and weather only. `requires_flash`, the three `allow_*`, `show_map_name` and `battle_scene` are read by nothing in core.
- `editJson(src, edits)` (`core/src/write/jsonEdit.ts:16`) splices existing keys and refuses an absent one (`:91`); the corpus test already uses it for a top-level scalar (`core/test/write/corpus.test.ts:184`). `EditSession.jsonEdits` is applied in `commitSave` at `core/src/write/save.ts:357`; undo snapshots capture it (`server/src/editSessions.ts:98-111`). No route edits a header scalar today.
- `addEvent/sources.ts` exports helpers only (`textFiles :22`, `read :38`, `cDefines :46`); `addEvent/gbaOptions.ts` walks `include/constants/*.h` with them.

### Header, GBC

- A header is one `map` call with 8 arguments in `data/maps/maps.asm`: name, tileset, environment, landmark, music, phone flag, palette (time of day), fishing group. There is no weather or map-type argument; environment is the nearest analogue. 391 map lines. `GbcMap` (`core/src/gbc/model/types.ts:63`) holds them as trimmed source text, which may be compound (`RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY`).
- `asmSplice.ts` has `spliceArg(text, call, argIndex, value)` and `locateCall(text, "map", name)` (`:21`, `:47`). `GbcEditSession.constEdits` carries whole-file before/after per path, checked and written at `gbc/write/save.ts:259-270`. `guardGbcSave` checks each const edit against disk but no guard names `maps.asm`.
- `loadGbcMaps` reads `maps.asm`, `map_constants.asm`, `attributes.asm` and `blocks.asm` once at open; `GbcProject` has no `forgetMap` and `onCommit` (`gbcRoutes.ts:355-373`) clears only render, warp and coverage caches.

### Encounters, GBA

- `wild_encounters.json`: three groups. Group 0 `gWildMonHeaders` has 497 entries over 227 real maps and the `fields` array; groups 1 and 2 (Battle Pyramid, Battle Pike; 7 and 4 entries) have no `fields` and 11 `land_mons`. Fields: `land_mons` rates `[20,20,10,10,10,10,5,5,4,4,1,1]`, `water_mons` and `rock_smash_mons` `[60,30,5,4,1]`, `fishing_mons` `[70,30,60,20,20,40,40,15,4,1]` with `groups` old `[0,1]`, good `[2,3,4]`, super `[5..9]`.
- Entry keys: `map` (absent on the 11 group 1-2 entries), unique `base_label`, and any of the four methods. Method = `{encounter_rate, mons:[{min_level,max_level,species}]}`. 125 maps have more than one entry (max 9, `MAP_ALTERING_CAVE`). Every method has `encounter_rate`; no empty `mons`.
- 26 method tables hold more `mons` than weights (24 `water_mons` with 12 against 5, 2 `fishing_mons` with 12 against 10). The plan's "14 maps" counts maps; 3a re-measures both counts and pins them in a test.
- Format: 2-space indent, LF, one array value per line. `wild_encounters.json.txt` is an Inja template; `json_data_rules.mk:4-8` builds the header from both. Neither is written (trap 6).
- Caches: `project.encounters()` parses once (`core/src/project.ts:238`); the hub holds `encountersCache` (`server/src/index.ts:148`), `coverageCache` (`:160`) and `speciesCache` (`:167`). The GBA commit clears none of them and says so (`gbaEditRoutes.ts:323-328`). `analyse/coverage.ts:34` re-parses on every call. Linked signs: `signRefresh.ts:77` re-opens the project at save.
- `speciesChances(enc, mapId, method, {entry?, rod?}, group)` (`core/src/load/encounters.ts:105`) gives per-slot percentages; `rankIndicatorSpecies` (`signs/suggest.ts:33`) reads `proj.encounters()`. Species list: `include/constants/species.h` via `addEvent/gbaOptions.ts:104`.

### Encounters, GBC

- `johto_grass.asm` 61 maps, `kanto_grass.asm` 33, `johto_water.asm` 38, `kanto_water.asm` 24 (156 blocks). A grass block is `def_grass_wildmons MAP`, a rates line (`db 2 percent, 2 percent, 2 percent ; morn/day/nite`), 21 rows `db level, SPECIES` (7 per time of day), `end_grass_wildmons`; a water block has one rate and flat rows. The `end_*` macros assert the byte length (`macros/asserts.asm:41-62`), so a block's row count cannot change. A file ends `db -1 ; end`; `kanto_grass.asm` has none and loads (a recorded defect, kept as is).
- Reader: `parseGrassFile :176`, `parseWaterFile :223`, `loadGbcWildData :652`, `wildForMap :753` in `core/src/gbc/load/encounters.ts`; cached once by `GbcProject.wild()` (`gbc/project.ts:137`). Percentages: `gbcEncounterSources` (`analyse/atlas.ts:416`); a percent is conditional on the roll, not multiplied by the rate (`:59-63`).
- Fishing: `maps.asm` argument 8 selects one of 13 `FISHGROUP_*` (315 maps `SHORE`, 24 `LAKE`, 15 `POND`, 11 `OCEAN`, 8 `WHIRL_ISLANDS`), table in `data/wild/fish.asm:9`. Swarm, treemon, roam and contest tables are separate files.

### Ownership and UI

- Tileset-file ownership is `ownedTilesetPaths`/`requireTilesetOwnership` (`server/src/blockEditOwnership.ts:99,110`); shared-header-file ownership is `requireHeaderOwnership` (`addEventRoutes.ts:81`: refuses when another map's session edits target the same resolved path). Neither covers encounter files or `maps.asm`. Sessions are keyed by map (`sessionStore.ts:39`).
- UI: `EngineAdapter` (`ui/src/shell/adapter.ts:113`) with `FieldSpec` (`:94`), `headerExtras` (`:87`), `modals` (`:91`) and `AddEventDialog.tsx` over `gba|gbc/addEventFields.ts` are the patterns. No map-header UI exists; no per-map encounter table exists (only the border/lens overlay); no off-table flag exists in the sign list.

## Rulings

Settled by the plan: reuse `cDefines`, never add a key (`jsonEdit` refusal), splice in place, per-variant editing, per-rod percentages, one-owner rule, explicit add of a missing method, species validated against the project list. Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

**Header**

- **H1. GBA operation.** `setHeaderField(session, key, value)` in `core/src/edit/header.ts` writes one `JsonEdit` `{path:[key], value}` into `session.jsonEdits`, replacing an earlier edit on the same path; setting the original value removes the edit. Allowed keys are the ten scalars; a key absent from the map's file is refused `KEY_ABSENT` (never added; `floor_number` is not offered). No new session field, no new save step: `commitSave` already applies `jsonEdits`.
- **H2. Reading and display.** `MapData` gains `header`: the ten values read from the same parsed JSON (typed, `undefined` when absent). The session's staged map reflects pending edits so the panel shows the pending value, a "changed" mark, and Discard works. The panel offers only keys that are present.
- **H3. GBC fields.** Editable: environment, landmark, music, phone flag, palette, fishing group. **The tileset argument is not edited here**; row 8f owns it through the same patcher. The patcher is `gbc/write/mapsPatch.ts`: `patchMapHeader(text, mapName, fields)` locates the one `map` call by its first argument and replaces only the named arguments through `spliceArg`; every other byte, comments and the macro line included, stays. A call with other than 8 arguments, or a name that matches twice, is refused `HEADER_UNSUPPORTED`.
- **H4. GBC staging and ownership.** The edit lives in the session as a `constEdits` entry for `data/maps/maps.asm` (whole-file before/after, the existing mechanism). `maps.asm` is a file shared by every map, so a `requireSharedFileOwnership(store, mapName, path)` generalises `requireHeaderOwnership` and is the single owner check for this plan's files (`maps.asm`, the `data/wild/*.asm` files, `wild_encounters.json`): a second map's session edit to the same file is refused `NOT_OWNER` naming the owner, the same words as the tileset rule. `guardGbcSave` gains a `file-changed-on-disk` check for each of these paths (a stale `before` refuses; the save never overwrites an outside edit).
- **H5. GBC refresh after save.** Header-only fields (everything in H3) are refreshed in place: after the commit, `GbcProject.refreshHeaders()` re-reads `maps.asm` and updates the six fields on the existing `GbcMap` objects (identity kept, so no cache holds a stale copy); `onCommit` also clears the render and warp caches it clears today plus the coverage cache. If the in-place refresh cannot keep one of `proj.maps`'s identities (measured by 2c's first test), the hub reload that Plan 14C adds (`reloadCurrent`, its dirty-maps rule) is the fallback and the plan's dependency on 14C stays. The standing rule's cache list for this task is: `GbcProject.maps` headers, render, warp, coverage, symbol index. For GBA: `forgetMap(name)` (already in the commit `finally`, `gbaEditRoutes.ts:329`); the world, encounter, coverage and species caches do not read the header scalars.
- **H6. Options.** `header/gbaOptions.ts` builds `weather`, `map_type`, `battle_scene`, `music`, `region_map_section` lists with `cDefines` over the five headers above, prefix-filtered (`WEATHER_`, `MAP_TYPE_`, `MAP_BATTLE_SCENE_`, `MUS_`, `MAPSEC_`; `SE_` is not music). `header/gbcOptions.ts` reads the environment constants (`TOWN`, `ROUTE`, `INDOOR`, ...), `LANDMARK_*`, `MUSIC_*`, `PALETTE_*` and `FISHGROUP_*` from the constants files `addEvent/gbcOptions.ts` already opens. A map whose current value is not in the list (a compound GBC music expression, a hack constant) shows that value as a "current" first entry and keeps it unless changed. An entered value not in the list is refused `UNKNOWN_CONSTANT` with the closest matches.
- **H7. UI.** `shared/HeaderPanel.tsx` with `gba/headerFields.ts` and `gbc/headerFields.ts` returning `FieldSpec[]`; mounted through the adapter's existing slot (Q4). Each change is one undoable command (`snapshotCommand`), so Undo/Redo and the save dialog's change list cover it.

**Encounters**

- **E1. One staged edit type, in the map's session.** A session gains `encounterEdits`: GBA `{ edits: JsonEdit[]; inserts: ObjectKeyInsert[] }` against a stored `originalEncountersJson`; GBC `{ files: FileReplace[] }` (whole-file before/after, like `constEdits`). Save writes the encounter file in the same atomic set as the map's other files (Q6), and the save dialog lists it with a diff.
- **E2. GBA splices.** Paths are `["wild_encounter_groups", g, "encounters", e, method, "mons", slot, "species"|"min_level"|"max_level"]` and `[..., method, "encounter_rate"]`; the entry is addressed by `base_label`, never by index alone, and the path is rebuilt from the label on every operation (a label that resolves to two entries or none refuses `VARIANT_NOT_FOUND`). Adding a missing method needs one new primitive, `insertObjectKey(src, path, key, value)` in `jsonEdit.ts` (the plan's `insertArrayElement` adds array items only): it inserts a pretty-printed member after the object's last member with the file's own indent, and refuses a key that already exists. The new method's `mons` has exactly the weight count of the field's `encounter_rate` list, every slot a copy of the chosen first species and level, and `encounter_rate` a user value. Slot counts of existing methods never change.
- **E3. GBA validation.** `species` must be a `SPECIES_*` constant from the project list (`UNKNOWN_SPECIES`, closest matches); levels integers 1 to 100 with min at most max (`BAD_LEVEL_RANGE`); `encounter_rate` an integer 0 to 255 (`BAD_RATE`). Groups 1 and 2 (no `fields`) are editable for slot values and rate; the percentage column is blank for them. A method with more `mons` than weights shows the surplus slots as "unreachable (no weight)" and allows edits to them; nothing is trimmed (trap 6).
- **E4. GBC patchers.** `gbc/write/wildPatch.ts`: `patchGrassBlock(text, mapId, {rates?, rows?})` and `patchWaterBlock(...)` locate the block by its `def_*_wildmons` map id and replace the numbers on the `db N percent...` line and the `db level, SPECIES` rows in place, keeping comments, spacing, tabs and the `; morn`/`; day`/`; nite` labels. A block whose rate line, row count (21 grass, the file's own count for water) or row shape (`db level, SPECIES` with a literal level) the patcher does not recognise is refused `WILD_UNSUPPORTED` naming the block. The patcher never adds or removes a terminator, so `kanto_grass.asm` stays as it is (trap 10).
- **E5. GBC validation.** Species from `pokemon_constants.asm`; level 1 to 100; a rate is an integer 0 to 100 written back as `N percent` (a rate line using another form is `WILD_UNSUPPORTED`). Per-time-of-day lists (morn, day, nite) are edited as three tabs of one block, never merged.
- **E6. Variants.** The editor selects among a map's tables explicitly (GBA by `base_label`, shown with its suffix such as `_Night`, `_DayC`; GBC by time of day). The unselected variants are not editable from the same view. Opening a map with more than one variant selects none until the user picks one.
- **E7. Fishing, GBA.** Slots are grouped by `fields[fishing_mons].groups` (Old, Good, Super), with per-rod percentages from `speciesChances({rod})`; boundaries drawn; "70% of Old Rod" wording.
- **E8. Percentages.** The GBA editor calls `speciesChances` on the staged table (a pure function of the staged parse); GBC calls `gbcEncounterSources` on the staged data. The staged table is the session's parse of the edited text, so no extra file read is needed and the numbers update on each keystroke. Duplicate species in one method are merged in the summary (what the function already does) and each slot still shows its own percent.
- **E9. Ownership, both families.** `requireSharedFileOwnership` (H4) on `wild_encounters.json` for GBA; on the grass or water file the map lives in for GBC. Only one map at a time has unsaved encounter edits per file. The refusal names the owner and says to save or discard there (trap 7). A GBC fishing group is displayed with "used by N maps" from the `maps.asm` fishing-group counts; it is read-only (Q1).
- **E10. Cache invalidation (traps 8, 9).** The commit hook clears: GBA `encountersCache`, `coverageCache`, `speciesCache` (hub, `index.ts:148,160,167`) and the project's `encountersCache` through a new `Project.forgetEncounters()`; GBC `coverageCache` and the wild cache (`GbcProject.wild()` gets `forgetWild()`). Both hubs register these in the commit hook through one shared list so the family hook lists stop drifting; the standing rule's cache list for Task 3 is exactly those. A test asserts that after a commit the atlas, coverage and species endpoints return the new data without a restart.
- **E11. Linked signs.** The sign refresh runs after the encounter file is written, so it reads the new table: GBA `signRefresh.ts:77` already re-opens the project; the spec requires its test to assert it sees the committed edit. GBC reads fresh each call once E10 clears the wild cache. In the dialog's save preview, signs that would end off-table are listed (Q5).
- **E12. Dry parse.** Before a plan is shown, the edited text is parsed with the project's own reader (`parseEncounters`; `parseGrassFile`, `parseWaterFile`) and compared to the intent (changed slots equal the requested values, nothing else changed); a mismatch refuses `GENERATED_UNREADABLE` and stages nothing (same defence as 14C C12).
- **E13. Never git (D33).** No step reads git state.

## Design

### Core

- New: `header/{gbaOptions,gbcOptions}.ts`, `edit/header.ts`, `gbc/write/mapsPatch.ts`, `edit/encounters.ts`, `gbc/write/wildPatch.ts` (the plan's file list), plus `insertObjectKey` and one small shared `encounters` staging helper inside `edit/encounters.ts`.
- Modified: `write/jsonEdit.ts` (`insertObjectKey`), `write/save.ts` (session field, commit applies encounter edits and writes `wild_encounters.json` in the atomic set), `gbc/write/save.ts` and `gbc/write/guards.ts` (`maps.asm` and wild files in the file-changed check), `load/maps.ts` (`header`), `project.ts` (`forgetEncounters`), `gbc/project.ts` (`refreshHeaders`, `forgetWild`).
- Family-neutral: the validators (E3, E5) and the staged-percentage call sit behind one `EncounterEditModel` interface so the dialog does not branch on family.

### Server

- `server/src/headerRoutes.ts` and `encounterRoutes.ts`, one module each with family-injected operations, mounted by both handlers (D23a); path segments through the guarded decoder, bodies through the shared JSON helper (D23b). Routes: `POST /api/edit/:name/header`, `GET/POST /api/edit/:name/encounters` (read staged, apply one change, add method). Writes go through the existing commit and `writeFilesAtomically` (D23c); there is no new commit route.
- `blockEditOwnership.ts` (or a sibling `sharedFileOwnership.ts`) gains `requireSharedFileOwnership`; `addEventRoutes.ts` switches `requireHeaderOwnership` to it with its three codes kept. `signRefresh.ts` unchanged apart from tests.

### UI

- `shared/HeaderPanel.tsx` + `gba|gbc/headerFields.ts`; `shared/EncounterEditor.tsx` + `gba|gbc/encounterFields.ts` over the `EncounterEditModel`; both attach through `shell/adapter.ts` (`header?`, `encounters?` capability flags, on in both families). Keyboard parity: every field is a native input or select; Undo/Redo and the save dialog unchanged.

## Risk tier and process

**High** for 2b, 2c, 3a, 3b, 3c, 3d (CLAUDE.md triggers: session and save ownership, writes to subject source files, parsing and error boundaries on decomp source, independently derived oracles). **Medium** for 2a, 2d, 3e. Full Superpowers workflow per High task with separate spec and quality reviews, Opus-tier per `delegate` (GPT Astra first, Claude Opus fallback); a Medium task gets one combined review. Every verify command carries `--no-file-parallelism` and runs through the lock.

## Tasks

| Row | Tier | Steps (one line each) | Mutation checks |
|---|---|---|---|
| 2a | Medium | Option builders read the five GBA headers and the GBC constants; "current value" entry; closest-match helper. Oracle: counts equal the constants files (580 songs, 280 sections, 10 weather) | An off-by-one prefix filter must fail the counts |
| 2b | High | `MapData.header`; `setHeaderField`; `/header` route; undo snapshot; replace-on-same-path; `KEY_ABSENT` refusal | Edit not de-duplicated by path; key added when absent; undo snapshot misses `jsonEdits` |
| 2c | High | `patchMapHeader` with hand-written before/after fixtures from real lines (plain, compound music, comment tail); `HEADER_UNSUPPORTED`; `constEdits` entry; `maps.asm` file-changed guard; `refreshHeaders`; `requireSharedFileOwnership` | Wrong argument index; comment or macro line touched; guard dropped; refresh creates new `GbcMap` objects |
| 2d | Medium | Panel and field specs both families; pending mark; Discard; refusal text shown | - |
| 3a | High | `insertObjectKey`; staged GBA edits by `base_label`; E3 validation; save writes `wild_encounters.json` atomically with the map; `originalEncountersJson` stale check | Edit addressed by index; label collision ignored; mons count of an added method wrong; stale `before` ignored |
| 3b | High | Grass and water patchers; no terminator change; E5 validation; whole-file `FileReplace` | Row count changed; `; morn` label lost; terminator added to `kanto_grass.asm`; wrong block when two share a prefix |
| 3c | High | Routes both hubs; `requireSharedFileOwnership` on encounter files; commit hook list (E10); atlas, coverage and species endpoints fresh after commit | A cache left uncleared; owner check skipped on one family; second map allowed to stage |
| 3d | High | Sign refresh reads the committed table (GBA re-open, GBC wild cache); off-table list in the save preview | Refresh reads the pre-edit table |
| 3e | Medium | Editor dialog: variant picker, slots with live percent, rod boundaries, add-method action, validation errors with closest matches, off-table warnings; `EncounterEditModel` per family | - |

Order: 2a beside 3a, 3b (different files); 2b after 2a; 2c after 2a and Plan 14C (D24f); 2d after 2b, 2c; 3c after 3a, 3b; 3d, 3e after 3c. Handoff after 3b and after 3d (the plan has more than eight rows).

## Verification

1. **Hand-derived text oracles.** Per family, fixtures copied from real files and expected `after` text written by hand from the format: a GBA `map.json` with each scalar; `wild_encounters.json` excerpts (a map with one variant, one with `_Night`, `_DayC`; a method added to a map that lacks it); a GBC `map` line (plain, compound music) and a grass block and a water block; a `maps.asm` fixture with two lines of the same prefix.
2. **Percentage oracle.** Independent of `speciesChances`: slot 0 of `land_mons` is 20, slots 10 and 11 are 1; the Old Rod slots are 70 and 30 of its rod; Good `[60,20,20]`; Super `[40,40,15,4,1]` (each rod sums to 100), checked by hand arithmetic from the rates above, plus the real `MAP_ROUTE101` day table.
3. **Property checks.** After any edit every byte outside the edited values is unchanged; re-reading yields the old data plus exactly the requested change; unrelated variants and maps equal their originals; the 26 over-weight tables are unchanged by an edit elsewhere.
4. **Refusal tests (each stages or writes nothing).** `KEY_ABSENT`, `UNKNOWN_CONSTANT`, `UNKNOWN_SPECIES`, `BAD_LEVEL_RANGE`, `BAD_RATE`, `VARIANT_NOT_FOUND`, `HEADER_UNSUPPORTED`, `WILD_UNSUPPORTED`, `NOT_OWNER` (per file kind, both families), `GENERATED_UNREADABLE`, file changed on disk between plan and commit.
5. **Cache tests.** After a commit: a header edit shows in the map list and visibility filter (GBA `map_type`), GBC world/lens still render; an encounter edit shows in the atlas, coverage, species list and Pokémon Indicator; each cache in E10 is asserted cleared by a test that fails when the clear is removed.
6. **Write corpus.** `core/test/write/corpus.test.ts` is extended for the three new file kinds: unchanged round trip of `map.json`, `wild_encounters.json`, `maps.asm` and the four wild files in every reference engine at zero bytes changed; GBA `wild_encounters.json` in the engines that have it.
7. **Mutation checks (High), recorded in the ledger,** as in the table plus: header value written to the wrong key; encounter edit written into the wrong variant (day into night); rod boundary off by one; owner check keyed by map instead of by file.
8. **Build check in WSL (D29).** On scratch clones (never the subject): change a header field and an encounter table in both families through the app's save, then `build-check`: GBA `make modern`, GBC `make`. Assert the new music and species appear in the built data: GBA `wild_encounters.h` regenerated with the new value; GBC the `end_*` assertions still pass. A baseline that already fails is recorded as pre-existing.
9. **Live check.** Headless Playwright on both families (scratch clones): edit weather or music, save, reload, see it; edit one variant's slot, see the live percentage change and the other variant untouched, save, reload, see the atlas and a linked sign update; try a second map's edit of the same file and read the refusal.
10. **Gate.** Full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim.

## Acceptance

- In both families a header field and an encounter value edited through the app save, reload and show everywhere they are read, with every other byte of every touched file unchanged.
- Variants never merge; rod and per-slot percentages match the oracle; refusals list the owner or the closest matches and write nothing.
- The atlas, coverage, species lists and linked signs update without a restart.
- The game still builds on a scratch clone of each subject (D29).
- The corpus gate covers `map.json`, `wild_encounters.json`, `maps.asm` and the wild files at zero bytes changed.
- No new code uses git (D33).

## Questions for the user

None blocks starting. Each has a recommended default; reversing one changes only the task it names.

1. **GBC encounter scope (plan Q1).** Options: (a) grass and water only; fishing, swarm, headbutt, roamers and the contest shown read-only, fishing with "shared by N maps"; (b) also fishing groups (one shared table edits 8 to 315 maps); (c) everything. **Recommended: (a).** Touches 3b, 3c, 3e.
2. **New variants and slot counts.** Options: (a) edit existing tables and add a missing method only; (b) also add a new variant table (new `base_label`, which the template and the symbol names depend on); (c) also change slot counts. **Recommended: (a).** Touches 3a, 3e (E2).
3. **GBC tileset in the header panel.** Options: (a) not in the panel; the layout editor (row 8f) owns it because it changes the map's graphics; (b) in both. **Recommended: (a).** Also confirm the GBC field list (environment, landmark, music, phone flag, palette, fishing group) and that GBA gets the ten scalars. Touches 2c, 2d.
4. **Where the editors live.** Options: (a) header as a collapsible section of the right rail, encounters as a dialog opened by a toolbar button and from the atlas/Indicator; (b) both dialogs; (c) both in the rail. **Recommended: (a)**: the header is small and benefits from staying visible while you paint; the encounter table is large. Touches 2d, 3e.
5. **Signs that end off-table.** Options: (a) list them in the save preview and flag them in the sign list, never rewrite them; (b) block the save; (c) offer to retarget them. **Recommended: (a).** There is no off-table flag in the sign list today, so this adds one. Touches 3d, 3e.
6. **Save coupling.** Options: (a) header and encounter edits stage in the map's session and save with the map's Save, with the one-owner rule per shared file; (b) a separate project-level "Save data" action. **Recommended: (a)**: one Save, one preview, existing undo and discard; the cost is that two maps cannot edit the same encounter file at once. Touches 2b, 3a, 3c.
