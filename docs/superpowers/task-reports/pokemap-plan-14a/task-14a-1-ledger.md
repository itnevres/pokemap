# Task 14A-1 ledger: generic paintCells / floodFill

- **Tier:** High. Reason: shared engine (`core/src/edit/paint.ts` feeds GBA and GBC paint, CLI, server routes and the UI palette) and a wrong merge on an input class the existing tests do not hit would not fail any check.
- **Process:** tests first (conductor wrote the oracle, committed failing: `04a97f8`); implementation through `delegate`; separate Opus-tier spec and quality reviews (Codex GPT Astra); fix rounds; mutation checks; gate.
- **Base:** master `e9aefda`. Branch `claude/plan-14a-1`.

## Design (D1; also in `decisions-14a-1.md`)
One generic `paintCells`/`floodFill` in `core/src/edit/paint.ts`.
- No `keys` argument: a painted block keeps the block's OWN keys, each overwritten by the stamp cell's value when that is non-null (`overlayOwn`). A key the block lacks is never added (GBC blocks never gain `collision`/`elevation`). Untouched blocks are copied as they are.
- Optional last argument `keys` (overloads, so the return type is `Pick<B, K>[]` and stays honest): every output block, painted or not, has exactly those keys (`pickMerge`). Foreign fields on input blocks are dropped. A target index past a short array is still written (the old GBC behaviour).
- The GBC file keeps `GbcStamp`, the `readBlock`/`shiftGrid` re-exports, `paintCells(…, GbcStamp, …)` and `floodFill(…, metatileId: number)` as thin wrappers with `keys = ["metatileId"]`. A bare re-export was not possible: two existing GBC tests need the number call shape and the foreign-field drop.
- Plan said "same call shapes"; GBA call shapes are unchanged. No caller (cli, server, ui) was edited.

## Hop trail
- Implementer: `chain.py --tier sonnet`, `RESULT done task=14A-1 base=04a97f8 head=9c3964d`: `openrouter/baidu/ernie-5.5-flash-preview:free` failed (its try touched files outside `--allow`: the conductor's own untracked report folder, created while the hop ran) -> `opencode/deepseek-v4.1-flash-free` done.
- Reviews: Codex `gpt-6-astra` (read-only). The slug `gpt-6.2-astra` was refused for this ChatGPT account (`model_not_in_accessible_catalog`); the first review attempt produced nothing and was rerun on `gpt-6-astra`.
- Fix rounds: written by the conductor inline (each fix was a few lines in one file, implementing the reviewer's own suggestion and pinned by a new test; writing a chain brief would have cost more).
- Round-2 delta findings were fixed and pinned by tests but not re-reviewed a third time; the mutation checks cover them (M7, M8, M9).

## Reviews (reports in this folder)
- `task-14a-1-review-spec-astra.md`: Major (floodFill with a key list that leaves out `metatileId` read connectivity from the projected copy) and Minor (GBC paint on a short block array skipped the write the old code made). Both fixed in `801d89f`.
- `task-14a-1-review-quality-astra.md`: Major (key projection typed as full `B`) and Minor (per-cell `Object.keys` allocation). Both fixed in `801d89f`.
- `task-14a-1-review-delta-astra.md` (fix-round re-review): P2 prototype key admitted by `key in existing`; P2 explicit `<B>` still unsound; P2 non-enumerable stamp values stop painting. Fixed in `b6a7ba9` (own-key overlay walking the block's keys, overloads instead of a defaulted `K`). Items 1, 2, 4 of round 1 confirmed fixed.

## Mutation checks (each applied alone to the final source, existing + new tests, then reverted)
| # | Mutation | Result |
|---|---|---|
| M1 | drop `elevation` from the copy (GBA) | 12 fail |
| M2 | add `collision` to the GBC key list | 7 fail |
| M3 | clip bound shifted (`x >= w` -> `x > w`) | 7 fail |
| M3b | clip lower bound shifted (`y < 0` -> `y < -1`) | killed in the GBC path (top-edge test, after adding a "no stray property" assertion); equivalent in the GBA path, which skips a missing target |
| M4 | untouched blocks not narrowed to `keys` | 5 fail |
| M5 | floodFill 5th (diagonal) neighbour | 4 fail |
| M6 | tiling ignores `originX` | 18 fail |
| M7 | overlay walks the cell's keys with `in` | 2 fail (prototype key, getter) |
| M8 | floodFill connectivity from the projected copy | 1 fail |
| M9 | keyed paint skips an absent target | 1 fail |

## Gate
Gate at `a56ba07` (branch head; `origin/master` already merged, "Already up to date" at `e9aefda`): 5653 pass / 4 fail / 305 files (3 failed files); typecheck pass, UI build pass; subjects unchanged (checked by hand after the run: both subject repos `git status --porcelain` empty; the gate script's own snapshot lines were broken by a relative `require`, so the opening snapshot was taken mid-run, also empty).

The 4 failures, none touching paint code:
- `core/test/config/engine.test.ts > parses the subject repo's real porymap.project.cfg`: the known env failure named in the task brief.
- `server/test/blockEditRoutes.test.ts` 11b.2 (`check.confirm follows the other maps that draw the block`) and 11b.3 (`check surfaces the planner's cross-half warning`): fail identically on the untouched master checkout (`e9aefda`) run alone, so they predate this branch. Neither is listed in RESUME.md or LESSONS.md (grep found nothing); reported to the master as a pre-existing failure, not fixed here.
- `server/test/hub.test.ts > an unreadable --port value is refused by serve.ts`: a worktree artifact. My worktree's root `node_modules` junction was dangling (`C:\C:\...`), so `serve.ts` could not find `tsx`. After recreating the junction the whole file passes (44/44).
