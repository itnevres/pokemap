# Plan 17: Copy maps between games (#10)

Copy a map from one loaded game to another of the same family (D15). Everything travels: layout, blocks, border, events, warps, scripts, encounters; a tileset missing in the destination is copied too. Warps whose targets do not exist in the destination are flagged. Multi-map copy (a whole dungeon) is a spec question, not assumed. The copy fills a map created by Plan 14C's planner.

## Status

Open. Spec written: [2026-12-09-pokemap-plan-17-copy-maps-design.md](../specs/2026-12-09-pokemap-plan-17-copy-maps-design.md) (measurements, rulings K1-K22, verification, every question answered). Not started.

## Depends on

- Plan 16 in the execution order; Plan 14C's reusable destination-map creation machinery (D17). The full D15 copy scope is kept.
- Risk: high. Writes many files into a second project (GBA: map/layout JSON, `scripts.inc`, encounters JSON, tileset directories and their C headers; GBC: `.blk`, `.asm`, constants, attributes, tilesets). Name and constant collisions, save safety across two corpora; never test against the real subject without a scratch copy.

## Binding decisions

- D15, D17, D23, D29, D31 (text in [decisions.md](decisions.md)).

## Requirements

**GBA tileset copy (D31).** PokeMap writes the copy (trap 2). A tileset whose header has an animation callback is copied with the callback linked when the destination has the function, otherwise the user is told where the source function lives and chooses strip or cancel; PokeMap never copies the routine. It refuses one case with its reason: a secondary tileset whose paired primary is neither in the destination nor copied with it (its metatiles index the primary's tiles and palettes). The build check (D29) is its acceptance. Phase 17-5 is in scope for both families.

## Traps and pitfalls

1. **The hub holds one project.** `createHub` (`server/src/hub.ts`) keeps a single `current` handler; `POST /api/hub/open` replaces it through `swapTo` and refuses while maps are dirty. "One loaded game to another" needs a second, read-only project opened beside it. Make the open project the destination, so every write stays under the root that Plan H Task F checks.
2. **A GBA tileset is defined in C.** Copying a missing one means adding entries to `src/data/tilesets/headers.h` and the graphics and metatile tables beside it, and PokeMap can only splice `#define` lines (`core/src/addEvent/gbaBuild.ts:38,112-129`). D15 says the tileset is copied; this is the largest unknown in the plan and the interview takes it first.
3. **Scripts name things the destination may lack.** Flags, vars, trainers, items, species, texts, movement labels and other maps. The symbol index (`server/src/projectSymbols.ts`, which serves the defect checks C7-C9) can list what is undefined in the destination; the spec decides what is flagged and what is created (Add Event has free-slot rules for flags and vars only, `specs/2026-11-02-pokemap-plan-14-1-add-event-design.md`).
4. **"Same family" is not "same engine".** The reference GBA engines differ in attribute width and fields, and split detection has an open gap on `pokeemerald-expansion` (RESUME, open items). The subject is a three-region project with per-layout `layout_version`, so a copied GBA map needs a version chosen and its metatile ids read under the destination's split (invariant I1).
5. **Encounters live in shared files.** GBA: one entry in `wild_encounters.json`, a build input with a template (`json_data_rules.mk:4-5`). GBC: blocks in `data/wild/*.asm` plus a fishing group shared with other maps. Each needs a writer, built by this plan or Plan 3 Task 3, whichever comes first.
6. **GBC map tables are positional,** as in Plan 14C trap 4; this plan fills a map created by Plan 14C's planner and adds no second way to register one.
7. **Two corpora, two scratch copies.** Every test and the live check run on scratch copies of both projects (LESSONS, Testing: "Test roots are scratch copies"); a GBC warp's `destWarp` is a 1-based position (RESUME, GBC facts), so warps into maps that were not copied are flagged, never renumbered.

## Questions

**Rulings.** GBA tilesets are copied, with the refusal and the animation flow above (D31 as amended). The build check (D29) is the acceptance test.

**Settled with the user (2026-12-09).** Missing symbols are flagged, listed and need an explicit acknowledgement. One map first; several maps are row 17-9. A GBC tileset with an animation links to the destination's routine when it exists; otherwise the user is told the source file and label, can copy it by hand first, and chooses strip or cancel (never silent). The other questions proceed on the spec's defaults.

**Also settled (2026-12-09):** a GBA tileset callback follows the same flow as a GBC animation (link if present, else warn, then strip or cancel); D31 is amended in `decisions.md`.

## Subtasks

Tiers and files are in the spec's table. Handoff points after 17-3 and after 17-5b.

- 17-1 second read-only project in the hub, source routes (High, hub I/O).
- 17-2 what a map depends on, per family: the bundle reader, rename, engine-profile compare (High, parsing).
- 17-3 the missing-and-colliding report against the destination, warp resolution, metatile range check (High, oracle).
- 17-4a GBA and 17-4b GBC: fill a Plan 14C created map with copied content (High, subject writes).
- 17-4c GBA and 17-4d GBC: encounter inserters (High, subject writes).
- 17-4e plan and commit routes with the acknowledgement gate and source digest (High, hub I/O).
- 17-5a GBA and 17-5b GBC: tileset copy, per the ruling; animation link, strip or cancel in both (High).
- 17-6 the copy dialog, shared (Medium).
- 17-7 build check and live acceptance on two scratch pairs per family.
- 17-8 final review.
- 17-9 several maps at once (High; starts after phase one).

## Acceptance

- A copied map, with its tileset where one is missing, builds in the destination on a scratch copy (D29, D31).
- Warps into maps that were not copied are flagged, never renumbered (trap 7).
- Live acceptance on two scratch corpora per family (17-7).
