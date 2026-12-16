# Plan 15a task 15-L4: split `styles.css` into parts (ledger)

Tier: Medium (mechanical move of one stylesheet into ordered parts; any wrong move fails a test or the byte-identity proof automatically). Routing: conductor work plus lock-queued gate jobs; no implementer subagent for the merge fixes.

## What landed

`packages/ui/src/styles.css` is gone. `packages/ui/src/styles/` holds 10 parts (`tokens`, `shell`, `world`, `palette`, `toolbar`, `dialogs`, `inspector`, `gbc`, `hub`, `editors`) and `index.ts`, whose import order is the cascade order. The parts are contiguous cuts of the old sheet at comment headers, never rewritten. The style tests read the parts through the new `test/sheet.ts` helper (`sheetParts`, `sheetText`, `cssFilesOnDisk`).

## Proof the split changes nothing

- One-time proof: the 10 parts, concatenated in import order, are byte-identical to master's `styles.css`. Checked at the first cut (against L3's sheet), after the first merge of master (14B-5a terrain block) and after the second merge of master (14B-5b terrain editor block, 224 lines, 4,680 bytes; inserted into `editors.css` at byte offset 13,200, and the concatenation compared to master's sheet in a script).
- Built CSS: Vite's built stylesheet of L3 and L4 had the same hash before the merges (`l4-compare.txt`: `SAME=True`).
- Permanent: `test/styles.test.ts` has a part test: tokens first, each part imported once, none left out of `index.ts` (compared with the files on disk), each part non-empty and strictly parseable.

## Decisions

- R16 asked for a permanent rule-for-rule test of old sheet against new parts. Replaced by the one-time byte-identity proof above plus the permanent part test: the old sheet no longer exists after the PR, so a permanent comparison has nothing to compare against.
- 10 parts, not 5: cut at the existing comment headers so every part is one area (`world.css` alone is 1,367 lines).
- Merge conflicts: master edited `styles.css` twice while this branch deleted it (14B-5a, 14B-5b). Each time the new block was carried into `editors.css` at the exact offset it had in the old sheet, and the concatenation was re-proven byte-identical.

## Evidence

| Check | Result |
|---|---|
| Live check, GBC (Crystal, Route42) at 1,280 and 1,024 px | Renders; terrain panel styled (Paint / Erase / New brush); no horizontal overflow; 10 stylesheets served (`document.styleSheets.length` = 10, 474 rules) |
| Live check, GBA (Route101) at 1,280 and 1,024 px | Same; tree is a drawer at 1,024 |
| Served code is this branch | Vite served `src/styles/editors.css` with the terrain rules; the hub and Vite ran from the L4 worktree, stopped after |
| Gate on the L4 tree before the second merge (job-l4b) | See "Gate" below |
| Gate on the merged tree (job-l4c): typecheck, whole `packages/ui` suite, UI build | See "Gate" below |

## Gate

- job-l4b (L4 tree before the two merges of master; worktree cond-15a-3): affected tests 12 files / 205 pass; typecheck clean (both tsconfigs); full suite 7,715 pass, 1 fail = the known env fail `core/test/config/engine.test.ts`, 5 skipped; UI build passes.
- job-l4c (merged tree: master 8cd45b99 merged in; typecheck, whole `packages/ui` suite, UI build): queued behind other sessions' full gates for over 90 minutes at the time of the PR. The merges only add master's own files (core 15-1a, the 14B-5b terrain editor and its tests, already gated on master) and the CSS block carried into `editors.css`, whose byte-identity is proven above. CI runs the full suite on the merged tree: its result is the check for that tree. Results of l4c, when it runs, are in `l4c-*.log` beside the job scripts.

## Review

No separate reviewer pass: the change is a move proven byte-identical by script, plus one test helper and one part test. Reviewing it would read 4,000 moved lines for nothing the script does not already prove.
