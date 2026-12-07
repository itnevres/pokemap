# Task 19-1 ledger: GBA readers

**Tier: High.** Parsing of decomp source with a string-, comment- and brace-aware scanner; a wrong answer (a row ending early, a silent mis-parse) would not be caught by a type or test failure alone, so the plan (Task tiers table) and CLAUDE.md both put it at High: full workflow, separate spec and quality reviews at Opus tier, mutation checks.

## Hop trail

| Step | Who | Result |
|---|---|---|
| Tests (28 cases + corpus test) | Claude Haiku subagent, from the API contract `19-1-api.md` | `17ec618` (failed for the right reason before the implementation) |
| Implementation `packages/core/src/trainers/gbaTrainers.ts` | Claude Sonnet helper | `89d8481`. `chain.py --tier opus` returned `RESULT parked` (Codex usage limit), so per OVERNIGHT/RULES sec 2 the implementer was a Claude subagent |
| Corpus test fix | conductor | `573715f`: subject ids are a unique set 0..COUNT-1, not file-ordered/contiguous |
| Mutation checks | conductor, script `mut191.py` | see below |
| Reviews | Codex `gpt-6-astra`, read-only, separate spec and quality passes | see `task-19-1-review-spec.md`, `task-19-1-review-quality.md` and the findings section below |

## Mutation checks (plan Step 6; raw output in `task-19-1-mutations.txt`)

Re-run on the FINAL source after both fix rounds. Each mutation applied to `gbaTrainers.ts`, run against `gbaTrainers.test.ts` through the lock, file restored after each (`git status` clean).

| Mutation | Result | Failing test that catches it |
|---|---|---|
| M1: end a row at the first `}` (`matchBrace` returns at the first `}`) | 48 failed / 16 passed (final source, 64 cases) | many, e.g. `readGbaParties > keeps member order in a multi-member array; member and party spans slice correctly`, `parses one array per kind with the right optional fields` |
| M2: ignore string literals (`maskCode` skips quote handling) | 4 failed / 60 passed | `readGbaTrainerRows > does not end a row early on a '}' or '};' inside a string literal` |
| M3: drop `heldItem` from the member parse | 1 failed / 63 passed | `readGbaParties > parses one array per kind with the right optional fields` |

All three mutations are caught; none survived.

## Corpus facts (read-only, `gbaTrainers.corpus.test.ts`)

- Subject (`itnevres/pokemon-three-region`, local): 1366 rows, 1 opaque (`TRAINER_NONE`, its own shape), 0 opaque of 1822 parties; spans re-slice each of the three files byte for byte.
- Real data differs from the first API sketch in two ways, both handled: `.encounterMusic_gender` may be a `|` union (173 rows); `.heldItem` may be missing on an `ITEM_*` party member (3 rival parties; reader gives `heldItem: null`).
- `opponents.h` ids are unique and cover exactly 0..1395 (`TRAINERS_COUNT` 1396) but the defines are not in id order (`TRAINER_KANTO_ARTHUR` 908 sits after id 1208), so the corpus test checks a set, not a sequence. 19-2 must not assume file order.
- Local run: 54 pass / 5 skipped / 0 fail for `packages/core/test/trainers`. The 5 skips are one reference repo whose root lacks the trainer files (the whole `describe.skipIf` block for that candidate: 5 cases).
- CI `EXPECTED_SKIPPED`: with the private subject absent the subject block skips 6 cases and the reference repo without trainer files skips 5, so the pin goes up by 11 (660 to 671 against the base this branch was cut from).

## Review findings and fixes

Reviewer: Codex `gpt-6-astra`, read-only, separate passes (reports `task-19-1-review-spec.md`, `task-19-1-review-quality.md`, re-review `task-19-1-review-round2.md`). Every finding came with a concrete input; the conductor judged each plausible from the input and the implementation, and every one got a failing test before the fix.

- Round 1 (spec 5 findings, quality 8): array depth outside recognised rows (arrayCloseOffset could land inside a row), comment state lost across preprocessor lines and `/* */ #define`, the 200-char designator window, octal `010` read as 10, missing/doubled commas accepted, prototype keys (`constructor`) accepted as struct kinds, `.items` expressions accepted, party with a non-brace initializer silently dropped, escaped name text instead of decoded, corpus span checks too weak (a shortened span still rebuilt the file), a reference-corpus assertion hidden behind its own success. Fixed in `0dee5eb` (chain.py opus tier, Codex `gpt-6.1-sol`); 11 of 13 confirmed FIXED by the re-review, 2 partly.
- Round 2 (re-review: 2 regressions, 1 test gap): a string with backslash-newline hiding a later `/*`; an unbalanced `PARTY_DATA(X;` swallowing following parties; span-boundary tests that accept a span missing its trailing comma. Fixed in `b60b7b9` (first Codex attempt failed only because the helper's new corpus regex `^#define\s+\S+\s+\d+$` was stricter than real defines with trailing comments; conductor loosened it by hand to `^#define[ \t]+\S+[ \t]+\d+` plus a value-token check). No re-review of round 2: the source diff is 13 lines and read by the conductor; all new inputs have tests.
- Final trainers run: 90 passed / 5 skipped / 0 failed.

## Gate

Gate at 3486437 (before the typecheck fix): 6144 pass / 3 fail / 321 files (5 skipped); UI build pass; typecheck FAIL (148 `noUncheckedIndexedAccess` errors, all in the three 19-1 files); subjects unchanged (porcelain identical before and after).
- Failures: `core/test/config/engine.test.ts > parses the subject repo's real porymap.project.cfg` (the known environment failure in OVERNIGHT/RULES sec 10); `ui/test/WorldCanvas.test.tsx > redraws and updates hit actions...` and `ui/test/WorldCanvasContext.test.tsx > a plain double-click on a map body...` (not in RESUME/LESSONS flake lists; both pass when run alone: 141 passed, so timing flakes under the full serial run; none touches trainer code).
- Typecheck fix `d3589c0` (chain.py, DeepSeek free hop): `!` assertions and one `?? null`, no behaviour change (conductor read the diff); the chain's own verify ran typecheck (pass) and the trainers tests (pass). Trainers: 90 passed / 5 skipped.
- CI pin: `EXPECTED_SKIPPED` 660 to 671 is an estimate (11 new skips when the private subject is absent); confirm on the first CI run.
