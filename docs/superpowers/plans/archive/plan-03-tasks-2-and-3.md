# Plan 3: Tasks 2 and 3, map header and wild encounter editing (merged)

Merged: rows 2a, 3a, 3b (#120); 3f, 3g, 3h (#122); 3c (#126, #128); 3d (#130); 2b (#131); 3e (#132); 3i (#135); 2c (#136); 2d (#146). Spec: [Plan 3 Tasks 2-3](../../specs/2026-12-09-pokemap-plan-3-tasks-2-3-data-editors-design.md). Reports, with the follow-ups left open: [task-reports/pokemap-plan-3-tasks-2-3](../../task-reports/pokemap-plan-3-tasks-2-3/). Text as it stood at `b2d9b69b`; its test commands are history, the `gate` skill has the current ones.

## Traps

2. **Task 2, GBA: the edit exists, the route does not.** `editJson` already replaces a top-level scalar such as `music`, and refuses a key that is absent (`core/src/write/jsonEdit.ts:16-37`, `:91`); only the event operations build paths today (`core/src/edit/events.ts:17-42`). The work is an operation, a route and the panel.
4. **Task 2, GBC: the header is one line in a file shared by every map.** `map NewBarkTown, TILESET_JOHTO, TOWN, LANDMARK_NEW_BARK_TOWN, MUSIC_NEW_BARK_TOWN, FALSE, PALETTE_AUTO, FISHGROUP_OCEAN` in `data/maps/maps.asm`, read once at project open (`core/src/gbc/load/map.ts:256`). There is no writer, the file needs the one-owner rule, and the project must be refreshed after the save (needs Plan H Task G and Plan 14C's project refresh).
5. **Task 2, dropdown lists.** Project constants are already parsed and cached per entry point (`core/src/addEvent/sources.ts:43` `cDefines`). Reuse it; do not add a second constants reader.
6. **Task 3, GBA: `wild_encounters.json` is a build input with a template,** the same arrangement that broke the region map on 2026-08-18 (`json_data_rules.mk:4-5`, `wild_encounters.json.txt`). Edits are spliced in place, never re-serialised. Slot weights come from the file's own `fields[].encounter_rates`, and 14 maps hold more `mons` than weights (RESUME, open items): the editor shows that and does not repair it.
7. **Task 3: one file, many maps, per-map sessions.** Two maps' sessions would both hold `wild_encounters.json`. It needs the one-owner rule (`server/src/blockEditOwnership.ts` holds it for tileset files). GBC is the same with `data/wild/*.asm`, and a fishing group (`maps.asm`, eighth argument) is shared by many maps, so editing one needs the "used by N maps" warning.
8. **Task 3: the caches outlive the save.** The project caches encounters (`core/src/project.ts:139,216-221`), the hub caches encounters, coverage and species, and the commit route clears none of them (`server/src/index.ts:1107-1124`); `core/src/analyse/coverage.ts:34` reads the file again on its own. "Immediately updates the atlas" needs Plan H Task G.
9. **Task 3: a linked sign can end up one save behind.** Species-linked signs are refreshed at save from the project (`server/src/signRefresh.ts:89`), and the project's encounters are the cached, pre-edit ones. The spec says the refresh reads the staged table.
10. **Task 3, GBC: three tables per map and a known defect.** Grass has morn, day and nite slot lists and three rates (`data/wild/johto_grass.asm:5-14`); `kanto_grass.asm` has no terminator and loads anyway (RESUME, GBC facts). The patcher preserves both.

## Rulings

- Tasks 2 and 3 run as one plan for both families, after Plan 14C.
- GBC Task 3 covers every encounter table under `data/wild/` (user, 2026-12-08).

## Subtasks

| Id | What | Files | Tier | Verify (`npx vitest run --no-file-parallelism …`) | After |
|---|---|---|---|---|---|
| 2a | Header option lists from project constants, both families | new `packages/core/src/header/{gbaOptions,gbcOptions}.ts` and tests, reusing `addEvent/sources.ts` | Medium | `packages/core/test/header` | - |
| 2b | GBA header edit: operation, route, undo snapshot | new `packages/core/src/edit/header.ts`; `packages/core/src/load/maps.ts` (a `header` record of the ten scalars); the GBA edit-route module Plan H Task I leaves; tests | High (session and save) | `packages/core/test/edit packages/server` | Plan H H3 |
| 2c | GBC header: lossless `maps.asm` line patcher, save entry under the owner rule, project refresh | new `packages/core/src/gbc/write/mapsPatch.ts`; `packages/core/src/gbc/write/{save,guards}.ts`, `packages/core/src/gbc/project.ts` (in-place header refresh), `packages/server/src/gbcEditRoutes.ts`; tests | High (subject writes) | `packages/core/test/gbc packages/server` | Plan 14C |
| 2d | Header panel, shared, with family field specs | new `packages/ui/src/shared/HeaderPanel.tsx`, `gba/headerFields.ts`, `gbc/headerFields.ts`; `shell/adapter.ts` | Medium | `packages/ui/test/shared` | 2b, 2c |
| 3a | GBA encounter edits as splices into `wild_encounters.json`, under the owner rule | new `packages/core/src/edit/encounters.ts`; `packages/core/src/write/{save,jsonEdit}.ts` (an `insertObjectKey` primitive for adding a method); tests | High (subject writes) | `packages/core/test/edit packages/core/test/write` | Plan H H2 |
| 3b | GBC grass, water and swarm-grass patchers, lossless | new `packages/core/src/gbc/write/wildPatch.ts`; `packages/core/src/gbc/write/{save,guards}.ts`; tests | High (subject writes) | `packages/core/test/gbc` | Plan H H2 |
| 3c | Routes, ownership and cache invalidation, both hubs, for every table in 3a, 3b, 3f, 3g and 3h | the two edit-route modules, `packages/server/src/blockEditOwnership.ts` or a sibling (one owner check for every shared file), `packages/core/src/project.ts` and `packages/core/src/gbc/project.ts` (cache forget methods); tests | High (save ownership) | `packages/server` | 3a, 3b, 3f, 3g, 3h |
| 3d | Linked signs and the Indicator read the staged table | `packages/server/src/signRefresh.ts`; tests | High (save ownership) | `packages/server` | 3c |
| 3e | Encounter editor, shared: variants, rods, live percentages from `speciesChances` and the GBC atlas | new `packages/ui/src/shared/EncounterEditor.tsx` with family specs; `shell/adapter.ts` | Medium | `packages/ui/test/shared` | 3c |
| 3f | GBC fishing: rod lists with cumulative thresholds, group chance and time-of-day fish in `data/wild/fish.asm`, lossless | new `packages/core/src/gbc/write/fishPatch.ts`; `packages/core/src/gbc/write/save.ts`; tests | High (subject writes) | `packages/core/test/gbc` | Plan H H2 |
| 3g | GBC headbutt trees: `treemons.asm` lists and each map's set in `treemon_maps.asm`, lossless | new `packages/core/src/gbc/write/treemonPatch.ts`; `packages/core/src/gbc/write/save.ts`; tests | High (subject writes) | `packages/core/test/gbc` | 3f |
| 3h | GBC roam graph (`roammon_maps.asm`) and bug-catching contest table (`bug_contest_mons.asm`), lossless; their readers | new `packages/core/src/gbc/write/miscWildPatch.ts`; `packages/core/src/gbc/load/encounters.ts`, `packages/core/src/gbc/model/types.ts`; tests | High (subject writes) | `packages/core/test/gbc` | 3g |
| 3i | GBC special-table dialog: fishing, headbutt, roam, contest, with "used by N" lines | new `packages/ui/src/shared/WildTablesDialog.tsx`; `shell/adapter.ts` | Medium | `packages/ui/test/shared` | 3e |

## New files

| File | Responsibility | Row |
|---|---|---|
| `packages/core/src/header/{gbaOptions,gbcOptions}.ts` | Header option lists from project constants, reusing `addEvent/sources.ts` | 2a |
| `packages/core/src/edit/header.ts` | GBA header edit operation and undo snapshot | 2b |
| `packages/core/src/gbc/write/mapsPatch.ts` | Lossless GBC `maps.asm` line patcher | 2c |
| `packages/ui/src/shared/HeaderPanel.tsx`, `packages/ui/src/gba/headerFields.ts`, `packages/ui/src/gbc/headerFields.ts` | Shared header panel and its family field specs | 2d |
| `packages/core/src/edit/encounters.ts` | GBA encounter edits as splices into `wild_encounters.json` | 3a |
| `packages/core/src/gbc/write/wildPatch.ts` | Lossless GBC grass, water and swarm-grass patchers | 3b |
| `packages/core/src/gbc/write/{fishPatch,treemonPatch,miscWildPatch}.ts` | Lossless GBC fishing, headbutt, roam-graph and contest patchers | 3f, 3g, 3h |
| `packages/ui/src/shared/WildTablesDialog.tsx` | GBC fishing, headbutt, roam and contest tabs | 3i |
| `packages/ui/src/shared/EncounterEditor.tsx` | Shared encounter editor with family specs | 3e |

### Task 2 requirements: map header editing

- Every scalar field in `map.json`: `music`, `weather`, `map_type`, `region_map_section`, `requires_flash`, `allow_cycling`, `allow_escaping`, `allow_running`, `show_map_name`, `battle_scene`. GBC: the header fields of the map's `maps.asm` line except the tileset, which the layout editor owns (row 8f; trap 4).
- Constant-valued fields become dropdowns populated by parsing the real constant headers (`include/constants/map_types.h`, `songs.h`, `weather.h`), so the list matches the project rather than a bundled guess. A hack that adds a new weather gets it in the dropdown for free.
- Engine-specific fields appear only where the profile supports them, and are **never added to a map that lacked them** — the `jsonEdit` refusal already enforces this, and there is a test that tries. `floor_number`, absent from the subject's maps, is therefore never offered.

### Task 3 requirements: wild encounter editing

- Edit species, min and max level per slot, and the `encounter_rate` per method. GBC: the grass, water and swarm tables, the fishing groups and time-of-day fish, the headbutt tree sets and each map's set, the roam map graph and the bug-catching contest table are all editable; a table other maps share names them before the first edit ("used by N maps"), and no table gains or loses rows.
- **Edit each variant separately.** A map may have several tables (day, night, two more; nine for `MAP_ALTERING_CAVE`), distinguished only by `base_label`. The editor selects among them explicitly and never merges them — writing a day edit into the night table would be silent data loss.
- **Fishing edits are scoped to a rod.** Its ten slots are three distributions (Old 2, Good 3, Super 5), each summing to 100. The editor shows rod boundaries and per-rod percentages, because a slot's number means nothing without knowing which rod it belongs to.
- **The percentage is shown live beside every slot**, from the same `speciesChances` used by the atlas. Editing slot 0 of `land_mons` should visibly say 20%, because slot position is the single most misunderstood part of this data. Slot 0 of `fishing_mons` says 70% *of Old Rod*, never 70% outright.
- Adding a method to a map that lacks one is an explicit action, using `insertArrayElement` — matching the "never invent keys" rule.
- A species field validates against the project's real species list; an unknown constant is a refusal with the closest matches listed.
- Editing here immediately updates the encounter atlas, and any wild signs whose species is now off-table get flagged in the sign list. The two features stay coherent (traps 8, 9).
