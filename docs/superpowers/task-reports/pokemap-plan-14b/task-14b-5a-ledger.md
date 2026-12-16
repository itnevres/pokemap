# Task 14B-5a ledger: terrain client, brush list panel, Terrain tool in the toolbar

Tier: **Medium** (UI components across connected files; every wrong answer fails a test or typecheck; no canvas-core, async-ordering or write-path logic: painting is 14B-6). One combined spec-and-quality review.

## Routing (no Codex per user directive 2026-12-14, reissued by master 10)

- Brief: `OVERNIGHT\h-14b-tools\brief-14b-5a.md` (tests described, implementer writes tests first).
- `chain.py --tier sonnet --no-codex`: free hops, then Claude Sonnet floor.

## Hop trail

- My `--verify "git diff --check"` was a mistake: it flags the CR of CRLF files as trailing whitespace, so every hop "failed verify" (deepseek-v4.1-flash-free: stashed; nemotron-3.5-super-vl-120b-a12b: work left in tree). I stopped the chain and judged the tree myself.
- The nemotron-3.5 work (tests + implementation, 14 files) was kept and corrected by the conductor, inline (about 25 lines, logged here):
  - `TerrainPanel`: removed a stray `TESTMARK` marker; `TerrainBrush` imported from `terrain/model` (TS2459); the Delete button no longer disabled for a broken or incompatible brush (it must stay deletable).
  - `GbcMapEditing`: brush selection and paint/erase mode were not kept (passed `selectedId={null}` and a no-op `onMode`); now `terrainSel` state like the GBA workspace.
  - New files were LF; converted to CRLF like the repo.
  - Tests added for those three defects.

## Review (combined spec and quality, Claude Sonnet `quality-reviewer`; DeepSeek free hop capped, skipped)

Report: `task-14b-5a-review-sonnet.md`. Round 1: CHANGES NEEDED (2 S1, 1 S2, 9 S3). All verified against the code, fixed inline (conductor, about 40 lines, commit "review round 1"):
- S1 mode test asserted aria-pressed flips on a controlled panel with fixed props: now asserts the calls plus a controlled rerender.
- S1 `[brush.tilesetFiles[0]]` type error under noUncheckedIndexedAccess: pass the array.
- S2 blanket `stopPropagation` on every key pressed on a focused row swallowed tool shortcuts and Ctrl+Z after a click: now only ArrowUp/Down and Enter are stopped; new test shows other keys reach the window.
- S3 applied: full 502 fallback string pinned; empty-key Toolbar test; `aria-selected` -> `aria-current`; functional `setTerrainSel` updates; unused imports removed; positive GBC-brush test.
- S3 left: icon geometry (cosmetic), `as any` in one fixture, tests for map-change reset and stale-library guard (same shape as PatternPanel, covered there), effect-based reset (harmless, panel is key-remounted).

## Evidence

- Affected vitest (terrainApi, TerrainPanel, shell/, Toolbar, ToolbarGbc, GbcMapEditing, MapEditingWorkspace): **362 pass, 0 fail** (17 files) after the duplicate-key fix. First runs found: GBC fixtures missing `extraMembers`, a nested-quote test title, a removed `within` import, and a real bug: `PatternPanel` and `TerrainPanel` shared `key={mapName}` as siblings, so `PatternPanel` remounted and refetched (kills the `switchPrompt` fetch-count test); fixed with `terrain:` keys and a regression test in both workspaces.
- `npm run typecheck`: pass (before merging origin/master; rerun on the merged tree queued).
- UI build: `vite build` cannot load its config in this worktree (junctioned node_modules, `@vitejs/plugin-react` unresolved from the main root); retry with `--configLoader runner` queued. CI builds the UI.
- Full `npm test` gate on the merged tree: queued on the test lock for over 90 minutes (the lock was taken by other sessions each time it freed). The PR is opened now so CI runs the full gate; the local result is added here if it lands.
- Live UI check: not done in 14B-5a (the Terrain tool paints nothing until 14B-6; the live check of panel + tool belongs to 14B-6/7).
