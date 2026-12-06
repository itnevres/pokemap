# Task 14A-5 ledger: GBC palette multi-block selection

- Branch `claude/plan-14a-5` from master `b2448cc`. Conductor pool-2.
- **Tier: Medium.** Reason: UI-only, one component, every wrong answer fails a test automatically; no High trigger (no canvas core, no async, no I/O).
- **Route:** tests written first as the oracle (5 of 11 failed before the change: drag, reverse/diagonals, 3x1, search filter, `selectedStamp`). Implementation inline, Anthropic direct: delegate section 9, "under ~10 minutes of tool calls, brief costs more than the edit" (about 45 lines modelled on GBA's `selectRect`).
- **Review:** combined spec-and-quality, Sonnet-tier chain, hop 1 DeepSeek V4.1 Flash (`opencode/deepseek-v4.1-flash-free`, `--agent plan`): replied with file:line refs, no medium or high findings; five low/nit findings, each checked against the code (see Findings).

## Changes
- `packages/ui/src/gbc/GbcMetatilePalette.tsx`: `dragStart` state; `selectRect` over the visible index (as GBA: search-filter aware, short last row skips holes); `sameColumn` guard (a drag across the folded columns selects nothing); primary button only; Enter/Space still gives a lone `click` (1x1). New optional prop `selectedStamp`: every covered cell `--picked`/`aria-pressed`, Selection figure shows the grid.
- `packages/ui/src/gbc/GbcMapEditing.tsx`: one line, `selectedStamp={stamp}` (decision logged in `decisions-14a-5.md`).
- `packages/ui/test/gbc/GbcMetatilePaletteSelect.test.tsx`: 8 new cases.

## Acceptance (plan step 1)
- drag A to B gives the row-major rectangle ids: covered (2x2, 3x1).
- reverse drag gives the same grid: covered (all four corner pairs).
- click gives a 1x1 stamp: existing test plus a press/release/click test (one call only).
- painted result on a GBC map equals the stamp: covered with the real GBC `paintCells`, every result block is exactly `{ metatileId }`.
- Not in the plan, added: cross-fold drag selects nothing, right button never drags, search filter follows visible cells.

## Findings (DeepSeek review) and disposition
1. stale `dragStart` if released off the palette: parity with GBA, not fixed; a later stray mouseup could fire a rect. Left as is (shared behaviour; fix both palettes together later).
2. `aria-current` on every covered cell: valid, fixed (only when exactly one cell is picked).
3. no test for the short-last-row hole: valid, test added.
4. class doc stale ("never selects"): valid, fixed.
5. per-cell drag closures: parity with GBA, left.
- Observation (not mine, for the parent): a Pencil click with a multi-cell stamp sends `targets: [cell]` (`gbc/mapSurface.tsx:220`), so only the stamp's first block lands; Rect tiles it. Same on GBA. Whole-stamp placement is 14A-4/14A-6 territory.

## Evidence
- Gate at `4294b00` (feature commit, before review fixes): 5665 pass / 1 fail / 305 files; typecheck pass, UI build pass; the one fail is the known `core/test/config/engine.test.ts` env fail (`parses the subject repo's real porymap.project.cfg`).
- After review fixes and `origin/master` merged (14A-2, core-only, no conflict): typecheck pass; `packages/ui/test/gbc` 636 pass / 30 files; UI build pass. Full suite not re-run (RULES 5: clean merge, task verify only).
- Mutation checks (one run, both applied): drop the `sameColumn` guard and use unsorted corners -> 3 tests fail (cross-fold selects nothing, reverse/diagonal drags, short-last-row grid). Source restored.
- Live check, GBC scratch copy of PerfPlus (hub from this worktree, Vite from this worktree; served source contained `selectRect`): Olivine City, real mouse drag from 0x1 to 0x6 gave Selection caption "2x2 from 0x1", picked cells 1,2,5,6, four thumbnails in the Selection figure, no `aria-current` on palette cells; a click on 0x3 gave a 1x1 stamp (caption "0x3"). Screenshot taken; nothing painted or saved; servers stopped after.
- Subjects: the real subject repos were not opened (the live check used a scratch copy in the session scratchpad).
