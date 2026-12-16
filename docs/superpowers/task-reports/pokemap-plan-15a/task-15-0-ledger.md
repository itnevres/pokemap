# Plan 15a task 15-0: residual checks (ledger)

Tier: Low (read-only measurement; spec text only). Routing: Haiku subagents for the asm reading and the scratch build (digest work, no free hop tried: needs tools), conductor wrote the spec edit.

Answers are in the spec, "15-0 residual checks": [2026-12-09-pokemap-plan-15a-town-map-view-design.md](../../specs/2026-12-09-pokemap-plan-15a-town-map-view-design.md).

| Check | Result |
|---|---|
| 1 Regenerate `region_map_entries.h` from the 115-entry JSON, `make modern` in a scratch clone | Build passes (clean, 19 s, `pokemonHnS.gba` 33,554,432 bytes). Header: 115 rows, array length 213, `doNotModifyHeader` marker present. `region_map.c` reads `gRegionMapEntries[214..216]`, out of bounds, unflagged by the compiler. |
| 2 Where GBC tile ids above $2F come from | None do: `johto.bin` and `kanto.bin` hold ids 0-43 and 0-47 (decimal, first read as hex). All are tiles of `town_map.png` (48 tiles). |
| 3 `PAL_TOWNMAP_*` colours | `gfx/pokegear/pokegear.pal` (male) and `pokegear_f.pal` (female), six palettes, 5-bit RGB; not a grey ramp. |

Subject folder check: `git -C "Pokemon Game/game" status --porcelain` was 0 lines before and after the build (scratch copy under the session scratchpad, no `.git`, no `build/`). No file in either subject was written.

Corrections to the spec made here: the "$43/$47" sentence (it said ids exceed the sheet), R10 (tile source and palette files are now named), and the three-item residual list (now answers).
