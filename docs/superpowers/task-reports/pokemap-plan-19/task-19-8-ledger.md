# Task 19-8 ledger (build check and live acceptance)

Tier: none (evidence-only report; defects are reported, not silently fixed). Conductor: spare-2, branch `claude/frosty-mirzakhani-45f2f1`, cut from master `6ad4fc76` (19-1..19-6 merged; 19-7 not yet).

## Prep done before 19-7 merges
- Scratch clones (D29), outside the repo, no `.git`/`build`/ROMs: `<scratchpad>\gba-main` (from `Pokemon Game\game`, TRAINERS_COUNT 1396 / MAX 1408), `<scratchpad>\gba-nohead` (same, TRAINERS_COUNT edited to 1408), `<scratchpad>\gbc-main` (from `pokecrystal-PerfPlus`). `<scratchpad>` = `C:\Users\Serve\AppData\Local\Temp\claude\s\252731001764\scratchpad`. Subject repos: `git status --porcelain` empty before.
- Baseline build check, clean clones, WSL (incremental work copies):
  - `Build check gbc at gbc-main: pass, pokecrystal.gbc 2097152, 0 s`
  - `Build check gba at gba-main: pass, pokemonHnS.gba 33554432, 9 s`
- Harness: `task-19-8-shots/accept.mjs` (scenarios create, undo, collide, nohead). Harness proven on master code up to Add Object dialog + Save Changes dialog (NPC). The trainer-specific labels (`L` block in the script) are the 19-7 plan's wording and must be confirmed after 19-7 merges.

## Still to do (after 19-7 merges)
Rebase onto master; run all scenarios on both families; build-check the saved clones; assert the new party symbol (GBA map file) and the class trainer count (GBC `.sym`); report.
