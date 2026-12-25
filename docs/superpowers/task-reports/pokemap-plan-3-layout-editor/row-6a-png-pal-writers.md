# Plan 3 row 6a: writers for indexed PNG sheets and JASC palettes

Tier: High. These writers produce game art, and a wrong depth or palette still looks plausible.

## What changed

- `packages/core/src/write/indexedPng.ts`: `encodeIndexedPng`, plus the PNG chunk reader and writer moved from `blockEdit/gbcSheet.ts`.
- `packages/core/src/write/pal.ts`: `encodeJascPal`.
- `EXPECTED_SKIPPED` raised from 830 to 831 (the corpus test for the private GBA subject).
- No caller in the app uses the writers yet, so there is no UI change and no live check.

## Outside PNG reader

Pillow 12.3.0 decoded two written sheets from the subject's tilesets, each with one pixel and one colour changed:

| Sheet | Depth | Size | Pixels, size and palette match |
| --- | --- | --- | --- |
| `primary/building/tiles.png` | 8 | 128x320 | yes |
| `primary/frlg_building/tiles.png` | 4 | 128x320 | yes |

## Corpus

The corpus test covers every indexed (colour type 3) PNG under `data/tilesets`, whatever its name, including animation frames and `unused_tiles.png`.

| Project | Sheets | Of which not `tiles.png` | Palettes |
| --- | --- | --- | --- |
| game | 635 | 390 | 3724 |
| pokeemerald | 226 | 151 | 1200 |
| pokefirered | 106 | 39 | 1072 |
| pokeemerald-expansion | 328 | 190 | 2208 |
| modern-emerald | 226 | 151 | 1200 |
| pokeclassic | 320 | 187 | 2128 |

The subject repository was clean before and after the runs.

## Mutation checks

Run against the final code on the two new test files. Each mutant failed, and the source was restored afterwards.

| Mutant | Failed tests | One named failing test |
| --- | --- | --- |
| Depth 4 written as depth 8 | 12 | `corpus: ... game: identity, then exactly one change` |
| Extra chunks (`tEXt`, `tRNS`, `gAMA`) dropped | 16 | `depth 4, filter 0, odd width: changes only the edited pixel` |
| Palette chunk always rewritten | 1 | `replaces the palette chunk only when a colour changed` |
| Depth-4 pixels swapped | 12 | `corpus: ... pokeemerald: identity, then exactly one change` |
| Line endings changed to LF | 3 | `CRLF: only the changed lines differ` |

## Review

Separate spec-compliance and code-quality passes by Codex `gpt-6-astra`, read-only. The Antigravity Claude Opus hop failed first: it could not read the worktree.

Both passes found one issue: an unchanged source holding an index with no palette entry was returned instead of refused. The index check now runs before the identity return, and a test covers it. The mutation checks above were re-run after this fix.

## Gate

Gate on the reviewed code plus the fix (parent `9bf1d4af`): lint pass, typecheck pass, affected 1291 pass / 0 fail / 47 files over three shards, corpus ran with no skips.

Gate after widening the corpus test (test file only): lint pass, typecheck pass, affected 18 pass / 0 fail / 1 file, corpus ran with no skips. `EXPECTED_SKIPPED` is unchanged.
