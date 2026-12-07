1. [S2] packages/core/src/trainers/gbaTrainers.ts:248 — Field expressions inside .items are accepted instead of making the row opaque. In an otherwise supported row, `.items = {ITEM_POTION + 1},` passes the brace-only check and returns parsed fields. The reader contract requires unsupported field expressions to produce a named opaque row. No test covers this case.

2. [S2] packages/core/src/trainers/gbaTrainers.ts:413 — Unsupported party initializer shapes are silently omitted. Input `static const struct TrainerMonNoItemDefaultMoves sParty_X[] = PARTY_DATA(X);` produces no party entry because discovery requires an opening brace. The contract requires unrecognised parties to remain listed by name with an opaque reason.

3. [S2] packages/core/src/trainers/gbaTrainers.ts:282 — The row scanner does not maintain array depth outside recognised TRAINER_* rows. Input `const struct Trainer gTrainers[] = { [0] = {}, [TRAINER_X] = {} };` stops at the first initializer’s closing brace, reports it as arrayCloseOffset, and drops TRAINER_X. This violates the requirement to return every TRAINER_* designator at array depth 1.

4. [S3] packages/core/src/trainers/gbaTrainers.ts:260 — trainerName returns escaped source text rather than the decoded string required by the API. An otherwise supported row containing `.trainerName = _("A\"B"),` returns a backslash followed by a quote in the name instead of `A"B`. The raw spelling belongs in trainerNameSpan; no escaped-name test distinguishes the two.

5. [S3] packages/core/test/trainers/gbaTrainers.corpus.test.ts:94 — The corpus does not independently verify that every party array was returned. It checks only the opaque count and parties referenced by parsed rows. Dropping an unreferenced array would pass. The span reconstruction at lines 109–115 also cannot establish correct endpoints: rebuilding slices plus their intervening gaps reproduces the original even if every party span ends immediately after `static`. Opponent spans are not checked in the corpus at all. These leave Task 19-1’s complete-party and per-file span requirements unverified.

Checked and fine:
- Three reader exports and public interface shapes exist.
- Unit fixtures cover both row layouts, TRAINER_NONE, both count defines, all four party kinds, unknown macros, field ordering, and ordinary string/comment braces.
- The three accepted real-data deviations are accommodated.
- Corpus access is read-only, missing roots have named skip reasons, and subject row/opaque counts are asserted.
- Implementation changes are confined to the requested trainer source/tests; current HEAD additionally contains API/report documentation outside those directories.