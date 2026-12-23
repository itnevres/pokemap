# Task report: 14C-6a, pure patchers for Crystal's shared map lists

Tier: High, because the patchers edit decomp source text whose order the game depends on.

## What was built

- `packages/core/src/gbc/write/mapListPatch.ts`: `addMapConstant`, `addMapHeader`, `addMapBlocks`, `addMapScript`, `pickAnchorMap` and `MapListPatchError`.
- Tests: `mapListPatch.test.ts` (hand-written expected texts) and `mapListPatch.corpus.test.ts` (both GBC roots, every group, in memory).

## Choices made

- A group is named by its 1-based number, as the existing readers report it.
- For `blocks.asm` and `scripts.asm`, "the end of the file" means after the last entry. pret's files close with `ENDSECTION`, and data appended below it would leave the section.
- `map` header arguments may be expressions. The corpus has `RADIO_TOWER_MUSIC | MUSIC_GOLDENROD_CITY`.

Implemented inline, not through the delegate chain: the module is small and the brief would have cost about as much as the edit.

## Mutation checks

Run against `mapListPatch.test.ts`, all in one lock hold. Each mutant failed named tests.

| Mutation | Failed tests (count; first names) |
|---|---|
| `map_const` in another group | 9; "appends to a middle group", "appends to the last group" |
| `map_const` after `endgroup` | 5; "appends to a middle group", "keeps CRLF line endings" |
| `maps.asm` line first in its group | 5; "appends to a middle group", "keeps a missing final newline" |
| Id comment off by one | 5; "appends to a middle group", "appends to the last group" |
| Force LF on a CRLF file | 1; "keeps CRLF line endings" |

## Review

`agy` is not installed on this machine, so the reviews went to Codex `gpt-6.3-astra` (read-only): separate spec and quality passes, then two re-reviews. All findings were fixed, each with a test. The last findings (data continuing after a `blocks.asm` entry) were fixed after the final re-review and checked by the new tests only.

## Skips in CI

CI fetches the public GBC subject, so the corpus test runs there. `EXPECTED_SKIPPED` is unchanged.

## Final round

- The `_Blocks` boundary guard answers the finding in `14c-6a-rereview3.md`. Loosening it to any label fails "another label inside an entry".
- A Codex `gpt-6.3-astra` confirmation review found it fixed and raised two more findings. Both are fixed: a group with 255 maps is refused, and an insertion point inside `IF ... ENDC` is refused. Each has a test. A second Codex pass asked for the same 255 cap in `addMapHeader`; added with a test.

Gate before the last two fixes: `related` over the three shards passed (49 tests). After them: lint and typecheck passed, and both test files passed (52 tests after the last cap, corpus included).

## One-line `_Blocks` duplicate (review nit)

`addMapBlocks` now refuses `X_Blocks: INCBIN "..."` on one line with `MAP_EXISTS`. The new test failed before the fix.

Gate at dc5a87a9: lint pass, typecheck pass, affected 53 pass / 0 fail / 2 files (includes the corpus test), CI on PR #159, subjects unchanged.
