# Task 14B-1 ledger: mask model, role table and fallback

Tier: **High** (hand-derived oracle; CLAUDE.md trigger). Full workflow: tests first, mutation checks, separate spec and quality reviews, gate.

## Process

- Derivation B (`packages/core/test/terrain/fixtures/shapes.txt`): written by a Haiku subagent given only the equivalence rule, with no repo reading and no knowledge of derivation A or the implementation. 47 shapes.
- Derivation A (literals) and the fallback oracle: written by the conductor from the spec arithmetic; every fallback distance computed by hand and written beside the case.
- Tests committed red first (`ea99aadb`). Implementation through `delegate` chain (tier sonnet), brief with the three files named and the tests protected.
- Labels: the spec fixes names for the 13 core shapes only; the others are `open-<missing orthogonals N E S W>-<missing relevant diagonals NE SE SW NW>` (conductor ruling, see OVERNIGHT decisions-14b.md).

## Implementation hop trail (`chain.py --tier sonnet`)

`particle-1:free` failed (infra: the conductor's untracked ledger folder fell outside `--allow`) -> `nemotron-3.5-super-vl-120b-a12b` failed (verify exit 1, two tries) -> `z-ai/glm-5.3-flash` done (commit `fff0703d`). Conductor re-ran the verify: 3 files, 35 tests pass. Hop 1's stash held only the conductor's own ledger file (restored).

## Mutation checks (each applied to the committed source, test run, then restored)

| # | Mutation | Failing tests (named) |
|---|---|---|
| M1 | `canonicalMask` does not clear irrelevant diagonals (`return raw & 0xff`) | mask.test: "clears a diagonal whose side is missing (hand cases)", "equals the independent reference for all 256 raw masks...", "produces exactly 47 distinct values over 0..255", "CANONICAL_MASKS is that set, ascending" (4 failed) |
| M2 | swap orthogonal and diagonal weights in `roleDistance` | resolve.test: 12 failed, incl. "shape 17 resolves to 31", "shape 21 resolves to 31", "17 (N,S) to 31 ... = 6", "0 to 7 ... = 9" |
| M3 | ties go to the highest mask | resolve.test: 5 failed: "shape 0 resolves to 7", "shape 17 resolves to 31", "shape 68 resolves to 124", "shape 85 resolves to 127", "returns a mapped shape for every shape and every deterministic subset..." |
| M4 | `resolveRole` skips mapped `255` (fails when 255 is the only role) | resolve.test: 3 failed: "with only 255 mapped every one of the 47 shapes resolves to 255", "a mapped shape resolves to itself", "returns a mapped shape for every shape..." |

## Reviews (Codex `gpt-6-astra`; `gpt-6.2-astra` is not on this account; Opus-tier, separate passes)

- Spec review: FINDINGS, one should-fix: `browserSafe.test.ts` missed dynamic `import()`/`require()` and silently skipped unresolved relative imports. Fixed in `4901b940` (both now scanned or reported). All 47 masks, the A/B oracles, the fallback arithmetic and the 13 labels re-derived and confirmed. Report: `task-14b-1-review-spec-astra.md`.
- Quality review: APPROVED, no findings. Report: `task-14b-1-review-quality-astra.md`.

## Gate at `034da4d3` (origin/master merged in)

6667 pass / 3 fail / 5 skipped, 332 of 334 files passed; typecheck pass; UI build pass; subjects clean before the run.
Failures, none in 14B-1 code: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (known env fail, see the conductor brief); `server/test/gbcAddEventRoutes.test.ts` "commit rebuilds symbols after plan..." and "saving the header owner lets another map allocate a new flag" (11.5 s timeouts under load, the known flake; CI on a quiet runner is the arbiter). `EXPECTED_SKIPPED` unchanged (this task adds no skipping tests).
