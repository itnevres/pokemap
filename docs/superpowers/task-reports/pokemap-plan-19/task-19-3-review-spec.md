# Task 19-3 spec review (GBC trainer readers)

Range `2d09817..bbeecbc`. Read-only; no tests run (per brief). Sources: ledger "Short spec" and "Measured", plan Task 19-3, design spec N2-N4 and "Core: readers", `packages/core/src/trainers/gbcTrainers.ts`, both test files, `gbc/load/asm.ts` helpers, and the PerfPlus and pret corpora.

## Verdict

**Approve with should-fix items.** No blocking findings. The exported API matches the short spec field for field. I checked every corpus claim independently (see below), and on PerfPlus and pret data no trainer is misread. The gaps are tests that do not pin some spec rules, plus one leniency in the member parser.

## Independent re-derivation (corpus, by grep/awk, not via the code)

- PerfPlus and pret each have 68 `trainerclass` lines, 67 `...Group:` labels and 541 header lines. Each has 546 `const` lines, which is 541 plus the 5 consts in TRAINER_NONE. Matches the ledger.
- Header type counts. PerfPlus: NORMAL 394, MOVES 100, ITEM 23, ITEM_MOVES 3, VARIABLE 21. pret: 397/121/20/3. Both total 541 and match the `PINS` at corpus.test.ts:10-11.
- Pairing classes in order with consts against the group header counts: 67 pairs and 0 mismatches in both corpora. Group order in `parties.asm` equals the `TrainerGroups` order in `party_pointers.asm` in both corpora (diff is empty).
- 543 `db -1` lines against 541 headers. The extra 2 are the comment lines at parties.asm:12 and :19. A VARIABLE trainer ends with `db -1` after its last sub-party and has no `$fe` there (PerfPlus :282). Line 18 is the only `db $fe` outside a VARIABLE trainer, and it is a comment.
- PerfPlus has a member line with a trailing comma (parties.asm:277, `..., LIGHT_SCREEN, `). It sits inside a VARIABLE trainer, so it is span-only. If it were in a supported trainer, `splitArgs` would throw and the trainer would be marked unsupported. That is the safe direction.

## Spec compliance (item 1)

- Class blocks (gbcTrainers.ts:58-80) follow the spec. `start` is the trainerclass line. Each const is `{name,start,end}` with the terminator excluded (splitLines strips `\r`). `lastEnd` is the end of the last const line, or of the trainerclass line when the class has none. `irregular` is set on the first counter directive. MACRO bodies are skipped through `codeLines`. DEF lines, blank lines and comments are ignored.
- Groups (97-181) follow the spec. A group starts at a `...Group` label and ends at any label, a SECTION or EOF. `RandomPartyLists::` is excluded. `lastEnd` is the last trainer's end, or `labelEnd` when the group is empty. `typeText` is the first argument. `leadComment` is the physically adjacent `;` line, trimmed. `kind` and `unsupported` are checked in this order: VARIABLE, then RANDOM, then NICKNAME/DVS/STAT_EXP/HAPPINESS, then unknown. ITEM comes before MOVES (169-171). A member whose field count is wrong makes the trainer unsupported. A trainer with no `db -1` gets `terminated:false` and its group gets `malformed`.
- `checkPositions` (183-200) skips TRAINER_NONE by name and pairs the rest by index. It is not ok when the counts differ, the block is irregular, or the group is malformed. When the global class and group counts differ, every class is not ok. This matches the spec.

## Misread probes (item 2)

| Probe | Result |
|---|---|
| Header-like line inside a comment | Safe. `stripComment` runs before the header regex (114-116). Tested at test.ts:129. |
| VARIABLE sub-parties and `db $fe` | Safe. These are not headers, and the trainer is span-only (152). Tested. |
| Commas inside strings in members | Only possible in NICKNAME trainers, which are span-only. |
| Label or SECTION inside a trainer | Ends the trainer, which leaves it unterminated, so the group is malformed and checkPositions refuses the class. Safe. |
| CRLF | Safe. Spans exclude `\r`. Tested in unit and corpus tests. |
| Last line has no newline | Safe. Tested at test.ts:224. |
| Trailing spaces on a trainerclass line | Safe (`\s*$`). |
| `const NAME ; comment` | Safe (comment stripped). Tested at test.ts:30. |
| Other const syntax (`const A, B`, `const A + 1`) | Not counted. That produces a count mismatch, so the class is refused. Safe. |
| `;` inside a trainer-name string | `stripComment` is not string-aware, so the header is lost. The class count then mismatches and the class is refused. Safe, but see N3. |

## Findings

1. **Should-fix: `typeText` ("first argument as written") is not pinned for multi-argument headers.** The only unit assertion is the single-argument FALKNER header (test.ts:172). The corpus check at corpus.test.ts:82 is `startsWith(..typeText) || replace(..).startsWith('db "NAME@"')`. Its second branch passes whenever the name is right, so the typeText half proves nothing. Failure scenario: a mutation sets `typeText = rest` (the whole argument tail) at gbcTrainers.ts:131. The RANDOM header `TRAINERTYPE_RANDOM | TRAINERTYPE_ITEM, 3, RANDOM_LIST_A` then gets typeText `"... , 3, RANDOM_LIST_A"`, and the suite stays green. Fix: assert `typeText` on the RANDOM test (test.ts:255) and drop the `||` fallback in the corpus test.

2. **Should-fix: several spec rules have no test that fails when the rule breaks.** I checked each mutation by hand against the fixtures:
   - (a) **SECTION ends a group** (gbcTrainers.ts:117). Every SECTION in the fixtures and both corpora is followed by a label before the next header, so deleting `|| /^\s*SECTION\b/` passes. The plan's step 1 asks for "a group before a SECTION". Add a case with an unterminated trainer, or a header, between a SECTION and the next label.
   - (b) **Skipping the synthetic EOF line** (gbcTrainers.ts:113). Delete it, and an unterminated trainer at EOF with a final newline gets `end === text.length`, which breaks the terminator-excluded rule. test.ts:277 does not assert `C.end`.
   - (c) **Irregular directives other than `const_skip`.** Narrow the regex at gbcTrainers.ts:76 to `const_skip` alone and the tests still pass (test.ts:82, :335). `const_next`, `const_def` and `shift_const` are untested.
   - (d) **Groups outnumbering classes** (gbcTrainers.ts:191). Only fewer groups is tested (test.ts:328). Change the check to `classes.length > groups.length` and it still passes.

3. **Should-fix: `db $fe` is silently skipped inside supported trainers** (gbcTrainers.ts:155). Kind-null trainers never reach this branch (152), so the special case only affects NORMAL, MOVES, ITEM and ITEM_MOVES parties. In those parties `$fe` is a real byte. Failure scenario: a NORMAL trainer contains a stray `db $fe`. The reader reports a clean, copyable party, but the assembled data differs, because the game reads `$fe` as a level. Without the special case the line would split into 1 field and be flagged "Invalid member". Neither corpus has such a line (checked), so the practical impact is low. Fix: drop the `$fe` exemption.

4. **Nit: unsupported-flag priority is untested.** gbcTrainers.ts:84 says to preserve it, but no test ORs two unsupported flags together, for example `VARIABLE | NICKNAME`, or `WEIRD | DVS` expecting DVS.

5. **Nit: no test that a blank line between a comment and a header gives no `leadComment`.** The `lineIndex` adjacency guard at gbcTrainers.ts:144 is unpinned, though it only matters after skipped MACRO lines.

6. **Nit: an unterminated trainer's span runs through trailing blank and comment lines** (gbcTrainers.ts:148), including the next trainer's lead comment. The group is malformed and refused anyway, so nothing is written through it.

7. **Nit: a supported trainer with 0 members or more than 6 is not flagged.** The corpus checks 1 to 6 (corpus.test.ts:59-64), but the reader does not mark it. 19-4's BAD_PARTY check on the request covers the new party. A copy source with an out-of-range party is still reported as supported.

8. **Nit: labels are column-0 `\w+` only** (gbcTrainers.ts:115). An indented label, a `.local:` label, or a BOM-prefixed first-line label does not end a group. A `.local:` line inside a trainer marks it "Invalid member". Between trainers it is ignored. Neither corpus has these.

9. **Nit: `PartyKind` is not exported** (gbcTrainers.ts:26). 19-4 and 19-5 can use `GbcTrainer["kind"]`, but exporting the type is cleaner.

## Task 19-4 readiness (item 4)

- Everything 19-4 needs is in place:
  - `block.lastEnd` and `group.lastEnd` exclude the terminator. Insert `EOL + text` at them, and the EOF-without-newline case works (lastEnd = text.length).
  - An empty group gives `labelEnd`, which covers POKEMON_PROF.
  - `consts[i]` pairs with `trainers[i]`, which gives the source lookup by `CLASS,NAME`.
  - `consts.length + 1` gives the `; CLASS (n+1)` comment number.
  - The `ok` and `reason` fields give INCONSISTENT_CLASS, and `unsupported` gives SOURCE_UNSUPPORTED.
- The readers do not report the file's line ending or the member indentation. 19-4 must detect `\r\n` against `\n` from the text itself; the plan's 19-4 tests should include a CRLF subject.
- Pairing is positional only. It is correct on both corpora (checked against `party_pointers.asm`), but if a fork reordered groups and the counts happened to match, nothing would catch it, and 19-4 would write a party into the wrong group. Optional hardening for 19-4: read `TrainerGroups` from `party_pointers.asm` and require the label order to match.

## Mutation evidence

The recorded mutations M1-M5 (`task-19-3-mutations.txt`) each fail a named test and cover the two the plan requires (`$fe` as a trainer end, a blank line ending a group). The mutations I derived by hand in findings 1 and 2a-2d all survive.
