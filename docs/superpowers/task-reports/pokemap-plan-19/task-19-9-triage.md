# Task 19-9 triage of the two Astra reviews (gpt-6-astra, `task-19-9-review-spec.md`, `task-19-9-review-quality.md`)

Reviewer routing: `gpt-6.2-astra` was refused by the account ("not supported with a ChatGPT account"), so both ran on `gpt-6-astra` (one 429 retry). The reviewed head was `64485838` (master `8d2d5962` plus 19-8 docs); the diff reviewed was `195b9ec..HEAD -- packages` plus the spec.
Status of every row below: **NOT YET VERIFIED against the code** (the first line of the fix round is to open the cited `file:line` and reproduce). The "Proposed" column is the conductor's first judgement from reading the reports, not a verdict.

| ID (spec / quality) | Sev | What | Proposed |
|---|---|---|---|
| F01 / Q3 | S1 | Map B can save an existing-trainer object that references trainer T staged only in map A; discard of A leaves B's script pointing at a missing constant. | REPORT as accepted: the plan and the 19-6 ledger already record this ("Known accepted risk"). Make sure the 19-9 report says so, with the user-visible consequence; fix only if the user asks. |
| F02 / Q4 | S1/S2 | `gbaBuild.ts:266` and `gbcBuild.ts:223` check the new trainer constant only against this invocation's `newNames`, not earlier staged additions of the same map (e.g. an NPC script `TRAINER_DUP`); duplicates can reach save. | FIX (test first): reuse the builders' existing `taken()` check for trainer names. |
| F03 / Q7 | S1/S2 | `addGbaTrainer.ts:125`: a pre-existing non-struct declaration `static const u8 sParty_New[]` in `trainer_parties.h` is not reserved, so `sParty_New` is emitted twice. | FIX (test first): reserve every `sParty_\w+` identifier in the party file when choosing the array name. |
| F04 | S2 | Deleting the pending object keeps the staged trainer edits and the file ownership. | VERIFY: the 19-6 ledger says trainer names deliberately stay after an object delete (a review fix). If so it is a ruling-N11 gap to REPORT, not a regression; if undo/discard leak ownership, FIX. |
| F05 | S2 | GBA kind taken from the party array struct, not the row's party macro; a mismatch is not refused. | FIX: derive kind from `row.fields.partyMacro`, refuse a mismatch `SOURCE_UNSUPPORTED` in options and patcher. |
| F06 / Q8 | S2 | A valid `ITEM_*` member without `.heldItem` (or a moves list shorter than four) makes the source uncopyable (reader returns null, source loader drops the field). | FIX if small (normalize to the project's no-item / `MOVE_NONE`); conservative failure, no corruption. |
| F07 | S2 | N3: only zero headroom disables "New trainer". Missing `TRAINERS_COUNT`/`MAX`, a FireRed-style header, `trainers.party` leave the mode enabled (the save then refuses by name). | FIX if small: publish a named capability reason in the options payload and disable the mode with it; otherwise REPORT. |
| F08 / Q5 | S2 | Server/patcher validate identifier syntax only: `SPECIES_DOES_NOT_EXIST`, `SPECIES_NONE`, unknown item/move save uncompilable source. | FIX (test first): validate species, items, moves against the option lists at the request boundary. |
| F09 / Q6 | S2 | Names: GBA API accepts lower case and `$`; no charmap check; UI ASCII whitelist rejects encodable `ÉVA`; GBC `_NEW` rejected though N7 allows; GBC constant equal to a species is not caught. | PARTLY FIX (cheap parts: case, `$`, `_NEW`); charmap encoding REPORT (the build check is the net, N7). |
| F10 | S2 | D25: a broken species/moves list fails the whole options payload, so NPC/warp dialogs break too. | FIX if small (catch and expose as a named new-trainer refusal), else REPORT. |
| F11 | S2 | Collision at save/commit returns `LABEL_TAKEN` instead of `NAME_TAKEN`; two new integration tests pin the wrong code. | FIX if small; otherwise REPORT (user-visible text is the same). |
| F12 | S2 | N6 message is not the specified "all N spare trainer ids are used; raising MAX_TRAINERS_COUNT shifts every system and region flag, so do it by hand". | FIX (trivial; tighten the test). |
| F13 | S2 | `partyName` override accepted from callers (scope creep, tested). | FIX if trivial (drop the override, keep derivation); else REPORT. |
| F14 | S3 | `addGbaTrainer` does not assert its postconditions (define equals old count, new count equals old+1) as the spec's Design says. | FIX (cheap). |
| F15 | S3 | GBC corpus test lacks whole-file reconstruction. | FIX if cheap, else REPORT. |
| Q9 | S2 | Constant length limits differ between creation (accepts a 61-char GBC / 121-char GBA suffix) and the party route (400), so a saved trainer is advertised copyable then 400s. | FIX (test first): one identifier-length contract. |
| Q1 | S1 | A trainer row inside `#if 0` ahead of an active alternative can be copied instead of the active one (`maskCode` keeps both branches; `.find()` takes the first). | REPORT, or refuse sources with conditional definitions if cheap. Rare in the corpus (check the corpus for `#if` inside `trainers.h`). |
| Q2 | S1 | `writeFilesAtomically` checks lexical containment only; a directory junction/symlink inside the project redirects writes outside it. | REPORT: pre-existing shared-writer weakness (D23c), not Plan 19; propose a follow-up issue. |

Rematch sets (R2) and git use (D33): the reviewers found none. Checklist verdict rows N9, R2 MET.
Fix order suggestion: F12, F14, Q9, F02, F03, F08, F05, F06, F13, F11, then F07, F10, F09 cheap parts, F15. Each fix: failing test first, then code, gate through the lock.
