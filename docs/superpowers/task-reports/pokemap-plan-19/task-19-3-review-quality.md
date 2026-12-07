# Task 19-3 quality review (code quality and parser robustness)

Reviewer: Opus 5.5, read-only. Range `2d09817..bbeecbc`. Files: `packages/core/src/trainers/gbcTrainers.ts`, `packages/core/test/trainers/gbcTrainers.test.ts`, `gbcTrainers.corpus.test.ts`, helper `packages/core/src/gbc/load/asm.ts`.
Method: I read the code myself and ran a throwaway probe of the readers with `npx tsx` (scratchpad `probe.ts`, no repo edits, no vitest). I checked the real PerfPlus `parties.asm` (6,451 lines) and `trainer_constants.asm` (706 lines) by grep.

## Verdict

**Approve with should-fix items. Nothing is blocking.** Both corpora parse correctly: the pinned counts match, the spans re-slice, CRLF works, and there is no quadratic behaviour (60,000 synthetic lines took 92 ms). Every robustness gap below is absent from the real corpora. Most fail safe through `checkPositions` (a count mismatch marks the class inconsistent and refuses it). Two do not fail safe (findings 1 and 2): there the reader reports a consistent, supported trainer while the assembled ROM disagrees. The 19-4 writer relies on that answer.

## Findings

### 1. should-fix: `db $fe` inside a supported (non-VARIABLE) trainer is silently skipped (gbcTrainers.ts:152-155)
The `$fe` skip sits inside the `trainer.kind !== null` branch. VARIABLE trainers have `kind === null`, so they never reach it. The skip therefore never serves the purpose its comment names (sub-party delimiters). It only fires in NORMAL, ITEM, MOVES and ITEM_MOVES trainers, where `$fe` is not a delimiter: the game reads it as a level byte.
Input: `XGroup:` / `db "A@", TRAINERTYPE_NORMAL` / `db 5, RATTATA` / `db $fe` / `db -1`.
Output: kind `NORMAL`, no `unsupported`, one member. It should be unsupported ("Invalid member").
No test covers this line, so deleting the `$fe` condition survives every unit and corpus test. Fix: remove the skip, so `db $fe` fails the field count and the trainer becomes unsupported. Or keep it and add a test proving it is reachable.

### 2. should-fix: content inside a group but outside any trainer is silently ignored; the group is not marked malformed (gbcTrainers.ts:147, the `else if (trainer)` fall-through)
After a `db -1`, `trainer` is undefined. Any non-header code line until the next header is dropped without a trace. That includes a stray member line or a duplicate `db -1`.
Input: `XGroup:` / `db "A@", TRAINERTYPE_NORMAL` / `db 5, RATTATA` / `db -1` / `db 6, PIDGEY` / `db -1`.
Output: one trainer, `malformed` undefined, `lastEnd` at the end of A's `db -1`. The game finds trainers by counting `$ff` terminators, so the orphan `db -1` makes an extra trainer. Every later ID in the class shifts by one, while `checkPositions` reports the class as `ok`.
The same happens with a member line between the label and the first header (probe case M).
Fix: inside a group with no open trainer, any non-blank code that is not a header sets `group.malformed`.

### 3. should-fix: tests leave `leadComment` and several branches unguarded (gbcTrainers.test.ts:209-214)
Every header in the unit fixture follows a comment line directly, and the corpus test never checks `leadComment`. Two mutations therefore survive:
- dropping the `previous?.lineIndex === line.lineIndex - 1` adjacency check (gbcTrainers.ts:144), because no fixture has a MACRO gap;
- dropping the `/^\s*;/` test, because no fixture has a header right after `db -1` or a blank line with an assertion that `leadComment` is undefined.

These branches have no test at all:
- the `badArguments` path (gbcTrainers.ts:129-142; trailing comma `db "B@", TRAINERTYPE_NORMAL,`);
- the synthetic-last-line skip (gbcTrainers.ts:113; it only matters for an unterminated trainer before a final newline, and no test checks that trainer's `end`);
- finding 1's `$fe` line;
- the `const_def` / `const_next` / `shift_const` alternatives of the irregular regex (only `const_skip` is tested).

The mutation file covers M1-M5 only. Add the small cases above and record mutations for the adjacency check, the `;` check and `badArguments`.

### 4. nit: an unterminated trainer's `end` grows over trailing blank and comment lines, including the next trainer's lead comment (gbcTrainers.ts:148)
Input: `XGroup:` / `db "A@", TRAINERTYPE_NORMAL` / `db 5, RATTATA` / `` / `; X (2)` / `db "B@", TRAINERTYPE_NORMAL` / `db 6, PIDGEY` / `db -1`.
Output: A's span ends after `; X (2)`, and that same line is B's `leadComment`, so the two overlap. At EOF, real trailing blank and comment lines are absorbed the same way (probe case L), even though line 113 excludes the synthetic empty line. The group is `malformed`, so writes are refused and the impact is low. It is still a wrong span. Fix: set `end` only on non-blank code lines.

### 5. nit: confusing double `typeText` computation; `badArguments` reason can be masked (gbcTrainers.ts:127-142)
Line 128's slice-to-first-comma is only used when `splitArgs` throws. The `?? ""` at line 131 is unreachable for non-blank `rest`. When the header arguments are invalid and `classify` already produced a reason, `??=` keeps that reason: `db "A@", TRAINERTYPE_VARIABLE,` reports "variable-by-badge party", not "Invalid header arguments". Both are `kind: null`, so nothing is unsafe, but the code reads as two competing parses. Suggestion: one `try { args = splitArgs(rest) } catch { ... }`, with `typeText = args?.[0] ?? firstCommaSlice` and the argument error taking priority.

### 6. nit: an empty type gives an empty reason (gbcTrainers.ts:116, 90-91)
`db "A@",   ` (whitespace after the comma) matches the header regex, because `\s*` backtracks so that `(.+)` takes one space. `typeText` is then `""` and the reason is `"Unknown flag "`, with an empty flag name. Fail-safe, but the message is useless. Fix: special-case an empty `typeText`.

### 7. nit: an unsupported trainer keeps partial members (gbcTrainers.ts:164-166)
Input: `db "A@", TRAINERTYPE_NORMAL` / `db 5, RATTATA` / `db 6` / `db -1`.
Output: `kind: null`, `unsupported: "Invalid member..."`, `members: ["5/RATTATA"]`. VARIABLE trainers report `members: []`. A consumer that shows `members` without checking `kind` would display a truncated party. Clear `members` when marking a trainer unsupported, or document the behaviour.

### 8. nit: RGBDS shapes not recognized (all fail safe through the count check or refusal, none in the corpus)
- `;` inside a quoted name: `stripComment` cuts at the first `;`, so `db "A;B@", TRAINERTYPE_NORMAL` is silently not a header and the trainer vanishes (gbcTrainers.ts:114). `,` and `@` inside names are handled correctly.
- Upper-case directives (`DB "A@", ...`, `DB -1`): RGBDS directives are case-insensitive, but the regexes are case-sensitive (gbcTrainers.ts:116, 149).
- Labels: an indented label (`  YGroup:`), a label followed by code (`Other: db 1`) and a BOM before the first label are not seen as labels. The trainers below them are attributed to the previous group (gbcTrainers.ts:115).
- `if`/`else`/`endc` are not understood, so both branches are counted (probe case G).
- Bare flag names without the prefix are accepted (`db "A@", NORMAL` gives kind NORMAL), because `classify` strips an optional prefix (gbcTrainers.ts:83). In pokecrystal, `NORMAL` is the type constant.
- In `readGbcClassBlocks` a block never closes. A later enum after the last class (`const_def` / `const X`) is folded into the last class and marks it irregular (fail-safe). A `const X, 3` line is silently not a const (gbcTrainers.ts:70).

### 9. nit: types and naming (gbcTrainers.ts:26)
- `PartyKind` is part of the exported `GbcTrainer.kind`, but it is not exported. 19-4 will want it.
- Spans are UTF-16 code-unit indices into the decoded string, not byte offsets. PerfPlus `parties.asm` line 18 contains `Pokémon`, so a byte-based splice would be off by one after that line. Say "string offsets" in the interface doc.

### 10. nit: weak assertions in the tests
- gbcTrainers.corpus.test.ts:82: the second disjunct (`replace(/^\s+/, "").startsWith('db "NAME@"')`) makes the first one redundant, so `typeText` is never actually checked against the file.
- gbcTrainers.test.ts:319-320: `toMatch(/2/)` and `toMatch(/1/)` match almost any reason. Assert the exact "2 consts but 1 trainers".

## Checked and fine
- CRLF: spans exclude `\r` and are tested.
- EOF without a newline: tested (lastEnd equals text length).
- The synthetic empty last line is skipped correctly.
- `previous` is tracked across skipped MACRO lines by `lineIndex`.
- Group lifecycle: a non-Group label or SECTION closes the group and the open trainer.
- `RandomPartyLists::` is excluded.
- The ITEM_MOVES field order (item before moves) matches the real files.
- `checkPositions`: a global count mismatch marks every class inconsistent.
- Performance is linear.
- The comments at lines 75, 84, 112, 143 and 170 are accurate. Line 153 is accurate, but the `$fe` line under it contradicts it (finding 1).
