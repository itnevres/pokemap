# Task 19-2 ledger: `addGbaTrainer` (GBA patchers)

**Tier: High.** Reason: parses and rewrites subject source text (opponents.h, trainers.h, trainer_parties.h); a wrong answer silently corrupts a game repo and would not be caught automatically; derived-offset splice arithmetic.

## Hop trail
- Tests: drafted by Haiku from the contract (48 cases), committed failing (`0c9ef9c`; fails because the module is missing).
- Implementation: `chain.py --tier opus` (attempt 1): `gpt-6.2-sol` no diff -> `gpt-6.1-sol` produced a correct 198-line module but verify failed (exit 2) because the DRAFT TESTS did not typecheck under `noUncheckedIndexedAccess` (40 errors) and one test fixture was wrong (`.replace` removed `.items` from the first row, not the ghost row). Conductor applied the stash, fixed the tests by hand (non-null assertions; remove the last `.items` line; no assertion weakened), typecheck green, 194 trainers tests green. Committed `1443965`.
- Fix round 1 (after reviews): 10 failing tests first (`a6f8c2f`), then chain: `gpt-6.2-sol` no diff, retry `gpt-6.1-sol` done (`c5d2bda`).
- Fix round 2: one more S2 (TRAINERS_COUNT preceded by a comment end on its line) done inline by the conductor (3 lines + test; test proven red by mutation first): Anthropic direct because under 10 minutes and a brief would cost more.

## Mutation checks
See `task-19-2-mutations.txt`. M1-M4 (plan Step 5) and M5-M10 all killed by named tests.

## Reviews
- Spec + quality: Codex `gpt-6-astra`, separate passes, read-only. Spec: 5 findings (1 S2, 4 S3). Quality: 6 findings (3 S2, 3 S5/S3). Verified against code; fixed: non-string `from` throw, opaque-define alignment, NO_TRAINER_SLOT message (MAX by hand), last row without comma and `}, };`, unmatched `*/` before designator, unsafe-integer counts, non-string paths. Dismissed: "mutations file outside allowed paths" (report file).
- Re-review (astra): 3 findings. Fixed: TRAINERS_COUNT preceded by `*/` on its line (now UNSUPPORTED_LAYOUT). Accepted as known limits: (a) a trailing comment between the last row's comma and `};` is refused UNSUPPORTED_LAYOUT (conservative false refusal; the real trainers.h passes); (b) alignment scan ignores `# define` with a space after `#` and may pick a `#define` inside a block comment (cosmetic padding only; real opponents.h aligns from TRAINER_SIDNEY_3).

## Gate
(filled in below after the gate run)
