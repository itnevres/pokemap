# Task 19-8: build check and live acceptance (Plan 19)

- Conductor spare-2, branch `claude/frosty-mirzakhani-45f2f1`, master `8d2d5962` merged in (19-1 to 19-7 all merged). **Tier:** evidence-only; defects are reported, not fixed silently.
- **Result: no defect found.** 49 of 49 live checks pass, both builds pass, and the new trainer is in the build output of both families.

## Setup (D29: the real subject repos were only read)
- Scratch clones (robocopy, no `.git`, `build`, ROMs): `gba-main` (from `Pokemon Game\game`, `TRAINERS_COUNT` 1396 / `MAX` 1408), `gba-nohead` (same, `TRAINERS_COUNT` edited to 1408), `gbc-main` (from `pokecrystal-PerfPlus`), under the session scratchpad `C:\Users\Serve\AppData\Local\Temp\claude\s\252731001764\scratchpad`. Subject `git status --porcelain`: empty before and after (both repos).
- One hub (`npx tsx packages/server/src/serve.ts`) and one Vite dev server, both started from this worktree; the served `AddEventDialog.tsx` contained "Trainer source". Headless Playwright (`task-19-8-shots/accept.mjs`), 1600x1000; the script switches the hub to each clone with `POST /api/hub/open`.
- Maps: GBA NewBarkTown, GBC OlivineCity. Run order: refusals, then undo/discard, then create last (so the saved clones are what get built). Raw log: `task-19-8-shots/run-log.txt`; per-scenario JSON next to the screenshots.
- A first set of runs left extra object events in the clones (the harness reset only the trainer files); the clones were mirrored back to the subjects and the whole suite rerun clean. The numbers below are the clean run.

## Live acceptance (accept.mjs; every check is PASS)

| Scenario | GBA | GBC |
|---|---|---|
| Create from a copy (first enabled source), edit name `PMTEST`, raise level 1 to 37, Add member (1 to 2), fill the Seen/Beaten/After texts, place at (16,16), Add enabled | pass (1,360 enabled sources) | pass (520 enabled sources) |
| Preview (Save Changes dialog) lists the trainer files | `opponents.h`, `trainers.h`, `trainer_parties.h`, map json, `scripts.inc` | `trainer_constants.asm`, `parties.asm` |
| Save, then the files on disk | new trainer, and every old line kept (insertions only) | same |
| Reload, new trainer in the Trainer select | pass (1,398 options) | pass (543 options) |
| Undo then Redo then Discard Changes (second run): Save disabled each time, trainer files byte-identical to before | pass | pass |
| Refusal: constant equal to an existing trainer (`TRAINER_NONE` / `FALKNER1`) | Add disabled, "TRAINER_NONE is already used", nothing written | Add disabled, "FALKNER1 is already used", nothing written |
| Refusal: `TRAINERS_COUNT == MAX` (`gba-nohead`) | "New trainer" option disabled, line "No trainer ids left: raise MAX_TRAINERS_COUNT by hand (it shifts every system and region flag)", nothing written | n/a (no headroom concept) |

Bytes written (diff against the untouched subject, GBA): `opponents.h` gets `#define TRAINER_PMTEST 1396` aligned to its neighbours, immediately before `TRAINERS_COUNT`, which becomes 1397; `trainers.h` gets one `[TRAINER_PMTEST]` row before the closing `};` copied from the source (`TRAINER_SAWYER_1`: Hiker class, pic and music, AI flags) with `.party = NO_ITEM_DEFAULT_MOVES(sParty_Pmtest)`; `trainer_parties.h` gets `sParty_Pmtest[]` with the two edited members after the last array. Nothing else differs. GBC: `const PMTEST` after the last RIVAL1 const (position 16 in the class), and `; RIVAL1 (16)` / `db "PMTEST@", TRAINERTYPE_NORMAL` / two `db 37, CHIKORITA` / `db -1 ; end` after the last RIVAL1 party; nothing else differs. The map events reference the new trainer (`trainerbattle_single TRAINER_PMTEST, ...` and `trainer RIVAL1, PMTEST, ...`).

## Build check (WSL, D29)
Baseline on the clean clones (before any save), then after the save:

| | Baseline | After the save |
|---|---|---|
| GBC `make` | `Build check gbc ... pass, pokecrystal.gbc 2097152 bytes, 0 s` | `pass, pokecrystal.gbc 2097152 bytes, 1 s` |
| GBA `make modern` | `Build check gba ... pass, pokemonHnS.gba 33554432 bytes, 9 s` | `pass, pokemonHnS.gba 33554432 bytes, 24 s` |

Both work copies are incremental (rsync without `--delete`), as in 14A-7. `task-19-8-shots/assert-build.py` then proves the trainer reached the build: GBA `arm-none-eabi-nm pokemonHnS.elf` lists `r sParty_Pmtest` (the linker `.map` holds no `static` symbols, so the plan's "in the map file" is satisfied through the ELF symbol table); GBC the built ROM's `Rival1Group` (address from `pokecrystal.sym`) holds 16 parties, walked byte by byte to exactly the next group's address, equal to the 16 RIVAL1 consts (it was 15 before the save). Output: `task-19-8-shots/build-check.txt`.

## Defects
None found.

## Observations (not defects)
1. The Save Changes preview names the `scripts.inc` append by its absolute path (`C:/Users/.../data/maps/NewBarkTown/scripts.inc -- append 13 lines`), while other rows use the file name only. It is the existing script-append row, not new in Plan 19; a project-relative path would read better.
2. The Trainer select lists the new `TRAINER_PMTEST` after reload, but its first non-empty option is `TRAINER_NONE`, which the collision check treats as taken (correct).
3. Both new trainers copy the first enabled source's class and music, so the object's default sprite (Youngster) does not match the trainer's class; the operator picks the sprite. Not specified by N1.

## Screenshots (`task-19-8-shots/`, `<family>-<scenario>-<n>-<step>.png`)
`1-form` the filled New trainer form, `2-placed`, `3-preview` the Save Changes dialog, `4-saved`, `5-reloaded` (create); `3-undone`, `4-discarded` (undo); `1-collision`, `1-nohead`.
