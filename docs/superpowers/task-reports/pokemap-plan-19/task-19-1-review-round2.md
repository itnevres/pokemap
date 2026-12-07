1. **[S2] packages/core/src/trainers/gbaTrainers.ts:44 — New regression: continued directive strings can hide the entire file.** Comments are now scanned before directives are removed, but string scanning does not handle backslash-newline. This valid input opens a fictitious block comment at `/*`, masking `gTrainers` through EOF and returning no rows. Previously the continued directive was skipped intact.

   ```c
   #define LABEL "a\
   /*"
   const struct Trainer gTrainers[] = {
       [TRAINER_X] = {},
   };
   ```

2. **[S2] packages/core/src/trainers/gbaTrainers.ts:437 — New non-brace recovery can swallow subsequent parties.** An unmatched delimiter keeps `depth` nonzero through every following declaration; line 442 then advances discovery to EOF. The malformed party should remain opaque without silently losing subsequent named parties. Concrete input:

   ```c
   static const struct TrainerMonNoItemDefaultMoves sParty_Bad[] = PARTY_DATA(X;
   static const struct TrainerMonNoItemDefaultMoves sParty_Good[] = {
       {.iv=0,.lvl=5,.species=SPECIES_A}
   };
   ```

   `sParty_Bad` receives a span covering both declarations; `sParty_Good` disappears. The new regression test covers only balanced macro arguments.

3. **[S3] packages/core/test/trainers/gbaTrainers.corpus.test.ts:117 — S5/Q7 boundary verification remains incomplete.** `/},?$/` accepts a span ending before a required trailing comma; reconstruction restores that comma from the gap. Concrete counterexample: for `[TRAINER_X] = {},`, return a span containing only `[TRAINER_X] = {}`. All new row-boundary assertions still pass, including the unit test at `gbaTrainers.test.ts:695`. Likewise, the opponent check at corpus line 70 accepts a define span containing only `#define`. Party completeness and semicolon checks improved, but these endpoints remain unverified.

FIXED below means supported by static inspection of the implementation and named tests; no tests were executed. Test references are under `packages/core/test/trainers/`.

| Prior finding | Verdict | Evidence |
|---|---|---|
| S1 | FIXED | `gbaTrainers.test.ts:645`, “rejects unsupported .items value”; positive identifier-list cases at 651. |
| S2 | FIXED | Original balanced `PARTY_DATA(X);` case: test at 656 checks retention, exact span and following party. New malformed-input defect is finding 2 above. |
| S3 | FIXED | Test at 572 checks unrecognised/nested elements and the actual array closing offset. |
| S4 | FIXED | Test at 667 distinguishes decoded name from raw span; unsupported escapes covered at 676. |
| S5 | NOT FIXED | Independent party count added at corpus line 126; span counterexamples in finding 3 still pass. |
| Q1 | FIXED | Test at 572. |
| Q2 | FIXED | Both original comment/directive cases covered at 579; continuation case at 588. New string-continuation regression is finding 1. |
| Q3 | FIXED | Parameterized test at 595 checks long comments before and after `=` and both rows remaining parseable. |
| Q4 | FIXED | Opponent/count octal and hex cases at 604; both member numeric fields at 613. |
| Q5 | FIXED | Missing/doubled member separators at 622; empty member/row fields at 630; missing row-field comma at 637. |
| Q6 | FIXED | Test at 641 covers `constructor`, `toString`, `__proto__`; lookup now checks own properties. |
| Q7 | NOT FIXED | Finding 3: omitted row commas and truncated opponent spans remain undetected. |
| Q8 | FIXED | Corpus line 104 unconditionally asserts missing references against the explicit exclusion map. |

Checked and fine:

- No existing assertion was removed or weakened.
- Subject text contains **1,366 row designators and 1,822 party declarations**. Its item lists fit the tightened grammar; trainer names contain no backslashes; member numeric literals are decimal. No continued directives occur in its row/party files. No mass-opacity regression identified by static inspection.
- Read-only review of `5b073c4..0dee5eb`; no edits, tests, typecheck or builds.