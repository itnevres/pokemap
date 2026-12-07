# Task 19-3: GBC readers (class blocks, party groups, position check)

- Conductor: h-19-3 (standby-b), branch `claude/plan-19-3` from master `2d09817`. Plan: [plan-19-new-trainers.md](../../plans/plan-19-new-trainers.md) Task 19-3; spec: [2026-12-06-pokemap-plan-19-new-trainers-design.md](../../specs/2026-12-06-pokemap-plan-19-new-trainers-design.md). Decisions: `OVERNIGHT\decisions-19-gbc.md`.
- **Tier: High.** Reason: parsing of decomp asm (a wrong answer is not caught by tests that do not assemble the output, plan trap 7) and it feeds the 19-4 subject writer. Full workflow: tests first (hand-derived oracles), implementation through the `delegate` chain, separate spec and quality reviews, mutation checks.

## Short spec

Pure functions of file text in `packages/core/src/trainers/gbcTrainers.ts`; they never write. Line terminators `\n` and `\r\n` both work; every span is `[start, end)` in the input text with the terminator excluded.

- `readGbcClassBlocks(constantsText): GbcClassBlock[]`: one block per `trainerclass NAME` line (TRAINER_NONE included, first), in file order. Block: `className`, `start` (start of the `trainerclass` line), `consts: {name,start,end}[]` (each `const NAME` line, comment allowed), `lastEnd` (end of the last const line, or of the `trainerclass` line when the class has none: the place a new const line goes after), `irregular?` (reason) when the block holds a line that moves the const counter (`const_skip`, `const_next`, `const_def`, `shift_const`). MACRO bodies are skipped (`codeLines`); `DEF` lines, blank lines and comments are neither consts nor block ends.
- `readGbcGroups(partiesText): GbcGroup[]`: a group starts at a label ending in `Group` (`FalknerGroup:`) and ends at the next label of any name, a `SECTION`, or end of file; `RandomPartyLists::` is not a group. Group: `label`, `start` (label line start), `labelEnd`, `trainers`, `lastEnd` (end of the last trainer's span, or `labelEnd` when empty), `malformed?`. Trainer: a header line `db "NAME@", TYPE[, …]` (comments are ignored, so a commented-out header is not a trainer) through its `db -1` line: `name`, `typeText` (first argument as written), `start`/`end`, `terminated`, `leadComment` (the comment line directly above the header, trimmed), `kind` (`NORMAL | MOVES | ITEM | ITEM_MOVES`, else null), `members` (`level`, `species`, `item?`, `moves?`, line span), `unsupported?` (reason). Sub-party lines (`db TRAINERTYPE_*`) and `db $fe` are not trainers. Unsupported, with the reason naming the cause and still counted: `VARIABLE`, `RANDOM`, any of `NICKNAME`, `DVS`, `STAT_EXP`, `HAPPINESS`, an unknown `TRAINERTYPE_*`, a member line whose field count does not fit the kind. Member form (measured): `db level, SPECIES` + `, ITEM` (ITEM) + `, MOVE x4` (MOVES); ITEM_MOVES is `db level, SPECIES, ITEM, MOVE x4` (**item before moves**, as in the real files; the spec text "[, MOVE x4][, ITEM]" had the order reversed). A trainer with no `db -1` before the next header, label, section or end of file is `terminated: false` and its group is `malformed`.
- `checkPositions(blocks, groups): GbcClassCheck[]`: the classes after TRAINER_NONE are paired with the groups in order (groups follow class order; verified against `party_pointers.asm` on PerfPlus, 0 mismatches). Entry: `className`, `consts`, `trainers`, `group?`, `ok`, `reason?`. `ok` is false when the counts differ, the block is irregular or the group is malformed; when the group count differs from the class count the pairing is unreliable and every class is not ok.

## Measured (read-only, 2026-12-06)

- Both PerfPlus and pret/pokecrystal: 68 `trainerclass` lines (67 after TRAINER_NONE), 67 `…Group` labels, 541 header lines (spec said 537 for PerfPlus; it is 541), 541 consts after TRAINER_NONE (5 phone contacts in TRAINER_NONE), 0 inconsistent classes. POKEMON_PROF has no consts and an empty group in both.
- PerfPlus kinds: NORMAL 394, MOVES 100, ITEM 23, ITEM_MOVES 3, VARIABLE 21 (no RANDOM, NICKNAME, DVS, STAT_EXP or HAPPINESS header exists). pret: NORMAL 397, MOVES 121, ITEM 20, ITEM_MOVES 3.

## Implementation route

- Tests (hand-derived oracles, corpus pins) written first and committed red. Implementation through `chain.py --tier opus` (Codex only): run 1 failed on a too-narrow `--allow` glob (the new directory is untracked), run 2 `gpt-6.1-sol` produced `gbcTrainers.ts` but the chain's verify failed because of a regex-escape bug in MY corpus test (`\s` lost inside a template literal), and the next hop hit Codex's usage limit (parked). The conductor took the `gpt-6.1-sol` file from the chain's stash, found the bug in the test with the first run (39/41), fixed the test, and verified 41/41. The code is the Codex file plus the review fixes below.

## Reviews (Codex was at its usage limit until 7:18 PM, so the Claude Opus fallback ran both passes)

Separate spec and quality passes by the `high-risk-reviewer` agent (Opus), read-only: [task-19-3-review-spec.md](task-19-3-review-spec.md), [task-19-3-review-quality.md](task-19-3-review-quality.md). Verdicts: approve with should-fix items, nothing blocking. Fixed in one round (every item below has a test that fails when it is reverted, see `task-19-3-mutations.txt`):

1. Quality 1 + spec 3: `db $fe` was skipped inside supported trainers (where it is a level byte). Now it is a one-field member line, so the trainer is unsupported.
2. Quality 2: code between trainers (orphan member line, second `db -1`) was dropped silently while the game counts it. Now the group is `malformed`, so the class is inconsistent and the writer refuses it.
3. Spec 7: a supported trainer with 0 or more than 6 members is unsupported.
4. Quality 4/spec 6: an unterminated trainer's span no longer runs over trailing blank and comment lines or to end of text.
5. Quality 5/6/7, spec 9: header parse simplified (one `typeText` computation), a missing type has its own reason, an unsupported trainer has `members: []`, `GbcPartyKind` exported, a comment says spans are string indices (not byte offsets).
6. Quality 3, spec 1/2/4/5 (test gaps): tests added for the leadComment adjacency (including across a skipped MACRO body), `const_def`/`const_next`/`shift_const`, more groups than classes, SECTION ending a group, flag priority, a bad header argument, the trailing newline, `typeText` pinned for RANDOM, the corpus first-line assertion without its tautological fallback, and the exact count-mismatch reason.

Not changed (fail safe, none occur in either corpus; recorded as known limits): RGBDS shapes the reader does not model: a `;` inside a quoted name (the trainer is dropped, so the class count mismatches and the class is refused), upper-case `DB`, indented or `.local` labels or a BOM before the first label, `IF/ENDC` branches counted both, a bare `NORMAL` without the `TRAINERTYPE_` prefix, a class block that never ends (a later enum folds into the last class and marks it irregular).

## Notes for Task 19-4 (from the reviews)

- `block.lastEnd` and `group.lastEnd` exclude the line terminator: insert the file's line ending plus the new text at them; the readers do not report the line ending, so 19-4 detects CRLF itself.
- Pairing is by position only; a fork that reordered groups with equal counts would pass. 19-4 may also check the order against `party_pointers.asm` (PerfPlus `dba`, pret `dw`).
- Spans are string indices: splice strings, never Buffers.

## Gate

Gate at `3dd16a1` (origin/master `2d09817`, already merged): 6024 pass / 1 fail / 32 skipped / 319 files; typecheck pass, UI build pass; subjects unchanged (both repos' `git status --porcelain` empty before and after).
- The 1 fail is the known `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (RESUME.md). The 32 skips and the second failed file are `core/test/addEvent/gbaBuild.test.ts`, whose `beforeAll` hit the 10 s hook timeout under machine load (other sessions running); re-run alone: 32/32 pass. This task touches nothing in that file's paths.
- This branch adds tests only to `packages/core/test/trainers/` (55 + corpus). CI `EXPECTED_SKIPPED` stays 660 (this change adds no skips).
