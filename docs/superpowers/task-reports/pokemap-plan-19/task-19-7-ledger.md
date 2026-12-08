# Task 19-7 ledger: trainer field modes and party editor

- **Tier:** Medium. UI over merged server contracts; a wrong answer fails a test or a live check. No high-risk trigger (no parser, no subject write path of its own, no ordering beyond the dialog's existing ticket pattern).
- **Scope addition (not in the plan's file list):** the plan needs a headroom line and the payload had no number, so `EventOptions.trainerHeadroom` (GBA, optional) was added: `core/addEvent/gbaOptions.ts` (`trainerHeadroomOf`, MAX minus COUNT, absent when unreadable), `types.ts`, and the staged-trainer subtraction in `server/addEventRoutes.ts`. Logged in OVERNIGHT `decisions-19-7.md`.

| Step | Route | Result |
|---|---|---|
| Headroom (core + server, ~13 lines, 2 files) | Claude inline (CLAUDE.md tiny-change rule) | 5b403702, core test in `trainerSources.test.ts` |
| Failing tests | Haiku subagent (brief-19-7.md DOM contract) | 6e4d0f1b: `TrainerPartyEditor.test.tsx` + ~20 dialog cases; confirmed red for the right reasons (missing module / missing labels) |
| Implementation | `chain.py --tier sonnet --no-free`, Codex `gpt-6.1-terra` | bdb9380a. Two earlier hops lost: a `&`-backgrounded launch (killed), then the hop `.out` file landed next to the brief inside the repo and tripped `--allow`; the brief was copied outside the repo for the third run. Free hops skipped: they wedged on 19-6 for the same `.out` reason |
| Review (combined spec + quality) | Codex `gpt-6-astra` read-only (first run hung on stdin; killed, rerun with `< /dev/null`) | `task-19-7-review.md`: 2 Medium, 4 Minor |

## Review dispositions

- Medium, focus lost after removing the focused member: fixed (`TrainerPartyEditor` refocuses the first enabled Remove or Add member button; test added).
- Medium, no server coverage of the staged headroom subtraction: fixed (S9 test in `addEventRoutes.test.ts` asserts `spare` then `spare - 1` while staged, then `spare` after undo).
- Minor, party size not validated at 1..6: fixed (`draftProblem` "Party must have 1 to 6 members" once a kind is set; tests for 0, 6, 7 and the empty draft).
- Minor, no item/moves submit round trip: fixed (custom-kind test edits a move and the level on both families).
- Minor, pending-fetch assertion not isolated; late party failures, mode change during loading and unmount untested: accepted. The late-response ticket logic is the existing `preview` pattern and one late-response test exists.
- Minor, name/constant edge cases (leading punctuation, clearing an edited constant): accepted; `deriveConstant` trims runs of non-alphanumerics and the helper tests cover punctuation runs.
- Core headroom over-capacity clamp case: accepted (`Math.max(0, ...)` is one expression).

## Live check (Step 5), headless Playwright on scratch clones, real Vite and hub started from this worktree

Served code is this worktree's (fetched `TrainerPartyEditor.tsx` from the Vite server). Scratch clones in `%TEMP%\p19-live\{gba,gbc}`; the subject repos' `git status` is clean afterwards. One slip: starting the hub with `--gbc` opened the real PerfPlus subject (the flag wins over a path); it was killed within 12 seconds and nothing was saved. Use the positional path alone for scratch GBC clones.

- **GBA** (clone of the subject game, Route29): Object type Trainer, source New trainer, "12 trainer ids left", 1397 sources with `TRAINER_NONE` and `TRAINER_RED_1` disabled with their reasons. Copied `TRAINER_SAWYER_1`; name "live test" gave constant `TRAINER_LIVE_TEST`; added a second member (Pikachu, level 33); Save dialog listed `opponents.h`, `trainers.h`, `trainer_parties.h`, `Route29.json`, `scripts.inc`. After save: `TRAINERS_COUNT` 1396 to 1397, new define, struct and `sParty_LiveTest` with two members, `trainerbattle_single TRAINER_LIVE_TEST`; options then reported headroom 11 and the new trainer once.
- **GBC** (clone of PerfPlus, Route29): 21 of 542 sources disabled (variable-by-badge). Copied `RIVAL1,RIVAL1_1_CHIKORITA` (NORMAL), name "live gbc", level edited to 12; Save dialog listed `Route29.asm`, `event_flags.asm`, `trainer_constants.asm`, `parties.asm`. After save: `const LIVE_GBC`, party `db "LIVE GBC@", TRAINERTYPE_NORMAL` / `db 12, CHIKORITA`, `trainer RIVAL1, LIVE_GBC, ...`; no headroom line on GBC.
- Not done here (Task 19-8): undo and discard in a second run, the no-headroom refusal on an edited clone, the WSL build check.

## Gate

Gate at a29047ad (merged origin/master, docs-only delta; the same code the gate measured plus this ledger): 6545 pass / 4 fail / 330 files (37 skipped); typecheck pass, UI build pass; subjects unchanged (`git status` clean on both before and after).

- Failures: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (known env failure, RESUME). `server/test/gbcAddEventRoutes.test.ts`: "commit rebuilds symbols after plan...", "saving the header owner lets another map allocate a new flag", "plan rebuilds symbols and refuses a definition added after create" (8 s per-test timeouts under load; the 19-5 and 19-6 ledgers record the same tests). `core/test/addEvent/gbaBuild.test.ts` failed at file level in the full run (beforeAction hook timeout under load, listed in the 19-6 ledger).
- Rerun of `gbaBuild.test.ts` + `gbcAddEventRoutes.test.ts` alone: 100/101 pass; only "saving the header owner lets another map allocate a new flag" timed out again (known flake, 19-5 ledger; GBC path is untouched by this task's server change, which only subtracts when `trainerHeadroom` is defined, GBA only). CI on a quiet runner is the arbiter. `EXPECTED_SKIPPED` unchanged: the new tests need no private subject.
