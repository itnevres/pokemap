# Task 19-9: final review of the whole Plan 19 diff, findings and outcomes

Reviewers: two separate Codex `gpt-6-astra` passes (spec and quality; `task-19-9-review-spec.md`, `task-19-9-review-quality.md`, reviewed head `64485838`), triaged in `task-19-9-triage.md`. Every finding was confirmed against the code by a failing test before it was fixed (fixlog: `task-19-9-fixlog.md`). Fixes: commits `da9faeb1` and the F05 test repair after it, High tier. Implementation route: Codex ran brief 1 (core patchers); Codex then hit its usage limit (reset 2026-12-08 17:44), the free hops failed, and briefs 2 and 3 went to Claude Sonnet subagents (decision logged in `decisions-19-9.md`). Re-review: Codex was parked, so Claude Opus `high-risk-reviewer` (`task-19-9-rereview.md`): no S1 or S2 problems, three S3 (below). Mutation checks: `task-19-9-mutations.txt`.

| ID | Sev | Outcome | Test / note |
|---|---|---|---|
| F01 / Q3 | S1 | REPORT, plan-accepted | Map B can save an existing-trainer object that references trainer T staged only in map A; discarding A leaves B's script naming a missing constant. User-visible consequence: the build check (or the next save preview) refuses with an undefined trainer constant; nothing is silently corrupted. Recorded as a known accepted risk in the plan and the 19-6 ledger. Fix only if the user asks. |
| F02 / Q4 | S1 | FIXED | GBA and GBC builders use `taken()` for the new constant (and GBA party array): "F02 ..." tests; mutation-checked. |
| F03 / Q7 | S1 | FIXED | party name avoids every identifier in `trainer_parties.h`: "reserves identifiers in non-trainer arrays and comments"; mutation-checked. |
| F04 | S2 | REPORT | undo and discard drop the staged trainer edits and ownership (existing S7/S8 tests); only deleting the pending object keeps them, which the 19-6 ledger records as deliberate. A gap against N11 wording only. |
| F05 | S2 | FIXED | row macro vs party array struct kind mismatch: not copyable in options, `SOURCE_UNSUPPORTED` in the patcher. |
| F06 / Q8 | S2 | FIXED | missing `.heldItem` normalised to `ITEM_NONE`, short move lists padded with `MOVE_NONE`. |
| F07 | S2 | FIXED | `newTrainerBlocked` reason in the options payload; the dialog disables "New trainer" with it. |
| F08 / Q5 | S2 | FIXED | `checkPartyValues` at the request boundary: species, items, moves against the project lists, `BAD_PARTY`. |
| F09 / Q6 | S2 | PARTLY FIXED | GBA name upper case and no `$`; GBC `_NEW` accepted by the patcher. REPORT: charmap encoding is not checked (the build check is the net, N7); the UI name whitelist still rejects encodable non-ASCII names such as `ÉVA`; the UI constant field still requires a leading A-Z (stricter than the patcher, harmless); the GBC patcher accepts a leading digit (`2NEW`, the literal N7 pattern) that rgbds would reject, so the build check refuses it. |
| F10 | S2 | FIXED | a broken species/moves file gives empty lists plus a named `newTrainerBlocked`; NPC and warp dialogs keep working. |
| F11 | S2 | FIXED | `nameRefusalCode`: trainer-file names give `NAME_TAKEN`; script and text labels stay `LABEL_TAKEN`; two integration tests updated. |
| F12 | S2 | FIXED | N6 message tightened ("all spare trainer ids are used (TRAINERS_COUNT is X, MAX_TRAINERS_COUNT is Y); raising MAX_TRAINERS_COUNT shifts every system and region flag, so do it by hand"; the tool cannot know the original spare count, so no N). |
| F13 | S2 | FIXED | `partyName` override removed from the patcher, the server and the tests. |
| F14 | S3 | FIXED | `checkGbaPostconditions` re-reads the candidate; failure refuses `UNSUPPORTED_LAYOUT`. |
| F15 | S3 | FIXED | GBC corpus whole-file reconstruction test. |
| Q9 | S2 | FIXED | `trainerIds.ts` constants shared by the patchers and the party route. |
| Q1 | S1 | REPORT | a trainer row inside `#if 0` ahead of an active alternative can be copied instead of the active one (`maskCode` keeps both branches). Rare, not present in the subject; follow-up if a project needs it. |
| Q2 | S1 | REPORT | `writeFilesAtomically` checks lexical containment only; a directory junction inside the project redirects writes. Pre-existing shared-writer weakness (D23c), not Plan 19. Proposed follow-up issue. |

Re-review S3 problems, all REPORT: (1) GBC `taken()` word-tests staged `db "NAME@"` text, so a second staged trainer whose constant equals a first staged trainer's display name is refused `NAME_TAKEN` (conservative false refusal, nothing written). (2) the F09 leading-digit and UI whitelist points above. (3) the server does not read `newTrainerBlocked`: with unreadable lists a create fails `BAD_PARTY` ("unknown species X") instead of naming the file; still refused, nothing written.

Rematch sets (R2) and git use (D33): none found. N9 and R2 MET.

## Gate

Gate at 46d07d47: 6633 pass / 2 fail / 331 files (5 skipped); typecheck pass (the UI tsc run through this worktree's node_modules junction resolved main's older core types and showed `newTrainerBlocked` errors; clean when the UI is compiled against this worktree's core, and CI resolves the real tree); UI build pass; subjects unchanged.

- Failures: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (known env failure) and `server/test/hub.test.ts` "an unreadable --port value is refused by serve.ts": a worktree setup fault (my root `node_modules` junction had a broken target, so `node_modules/tsx/dist/cli.mjs` was missing); passes (44/44) after recreating the junction. Not a code failure.
- The 19-8 live and build checks were not redone: the fixes change refusals, name collisions and previously uncopyable sources, not the bytes written for the 49 accepted flows.
- CI `EXPECTED_SKIPPED` stays 672: no new test skips without a private subject.
