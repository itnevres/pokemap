1. [S2] packages/core/src/trainers/gbaTrainers.ts:282 — Row scanning does not track array depth outside recognized designators. Input `const struct Trainer gTrainers[] = { [0] = {}, [TRAINER_A] = {}, };` stops at the closing brace of `[0]`, drops TRAINER_A, and reports the wrong arrayCloseOffset. Unsupported initializers must not hide subsequent trainers or move the insertion point inside another row.

2. [S2] packages/core/src/trainers/gbaTrainers.ts:53 — Skipping preprocessor lines bypasses comment-state tracking. Inside gTrainers, the text `#define NOTE /*\n[TRAINER_FAKE] = {},\n*/\n` exposes TRAINER_FAKE as a row even though it is inside a block comment. Conversely, line 50 unconditionally clears atLineStart after a block comment, so `/* note */ #define END }` is not skipped and its brace prematurely closes the array.

3. [S2] packages/core/src/trainers/gbaTrainers.ts:284 — The arbitrary 200-character designator window makes valid whitespace/comments change parsing. Input `[TRAINER_A] /*` followed by 210 spaces and then `*/ = {}, [TRAINER_B] = {},` causes the designator match to fail. Scanning then treats A’s closing brace as the array close, silently dropping both rows. A long comment after `=` instead produces a false opaque result because afterEq lands inside the masked comment.

4. [S2] packages/core/src/trainers/gbaTrainers.ts:386 — Digit-only validation accepts C octal literals but interprets them as decimal. A normal party member with `.lvl = 010` is returned with level 10 although its C value is 8. The same issue affects iv and opponent/count defines through line 164. Unsupported numeric notation must become opaque rather than silently changing values.

5. [S2] packages/core/src/trainers/gbaTrainers.ts:445 — Member separators are not validated: commas are treated as optional whitespace. Input `static const struct TrainerMonNoItemDefaultMoves sParty_A[] = {{.iv=0,.lvl=5,.species=SPECIES_A}{.iv=0,.lvl=6,.species=SPECIES_B}};` returns two parsed members with opaque null despite the missing comma. splitTop similarly discards empty entries, accepting doubled commas inside members or rows. These malformed shapes should be opaque.

6. [S3] packages/core/src/trainers/gbaTrainers.ts:419 — STRUCT_KINDS lookup includes inherited Object properties. Input `static const struct constructor sParty_A[] = {{.iv=0,.lvl=5,.species=SPECIES_A}};` returns the inherited constructor function as kind and accepts the party instead of reporting an unknown struct. Use an own-property lookup or a prototype-free mapping.

7. [S3] packages/core/test/trainers/gbaTrainers.corpus.test.ts:103 — Rebuilding spans plus untouched gaps cannot establish correct boundaries or completeness. For ordered spans, shortening every end to start+1 still reconstructs the original file; the start-prefix assertions also pass. The same weakness exists at line 112 and in the unit-test rebuild helper at gbaTrainers.test.ts:12. Consequently, omitted trailing commas/semicolons and dropped unreferenced parties can escape the advertised lossless checks.

8. [S3] packages/core/test/trainers/gbaTrainers.corpus.test.ts:90 — Reference-corpus referential-integrity failures suppress their own assertion. A reference trainer pointing to sParty_Missing makes missing nonempty, so the test executes no assertion and passes. Assert the relationship or explicitly report a documented exclusion instead of gating the assertion on success.

Checked and fine:
- Ordinary quoted strings, escaped quotes, character literals such as '}', and // inside strings preserve structural masking and offsets.
- Ordinary multiline block comments and CRLF opponent spans preserve offsets.
- Unknown macros, reordered row fields, duplicate member fields, and party-kind field mismatches become opaque.
- The three accepted real-data deviations are accommodated.