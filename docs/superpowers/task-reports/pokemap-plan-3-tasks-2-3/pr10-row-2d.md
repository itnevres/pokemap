# PR 10: row 2d (map header panel, both families)

Tier: Medium (UI only, no server or core change; every wrong answer fails a typed test).

## Delegate trail
- Free chain (`chain.py --tier sonnet --no-codex`): every hop failed (verify exit 1/2, no diff, dead or capped pools). No Codex per the master's override.
- Claude floor: one Sonnet subagent implemented it (51 tool calls, commit 8e500f3a). One Sonnet `quality-reviewer` ran the combined spec-and-quality pass: 0 S1, 2 S2.
- S2-1 fixed: the panel read the header on every reloadKey move even when collapsed (a paint drag would send one GET per stroke). Now it reads once on mount and again only while open (opening also reads).
- S2-2 fixed: new tests for the blur commit, a reply that differs from the pick (vacuous-test rule), and the read count collapsed vs open.

## What changed
- `shared/HeaderPanel.tsx`, `shared/headerModel.ts`: a collapsible rail section over `HeaderFields`. Select per field (a "(current)" first option when the value is not in the list), plain text input when the option list is empty (commit on Enter or blur), in-flight lock, 400/409 text verbatim with closest-match retry buttons, pending mark with per-field Discard, re-GET after undo/redo/save/discard.
- `gba/headerFields.ts` (ten scalars, booleans POST as booleans), `gbc/headerFields.ts` (six fields, no tileset, phone flag as TRUE/FALSE text).
- Mounted through a new optional `headerPanel` prop on `MapEditingWorkspace` / `GbcMapEditing` (the brief named the `headerExtras` slot; that is a toolbar slot gated by `caps.timeOfDay`, so it was not used). No `Capabilities` flag added.
- `styles.css`: `.header-panel*` rules; open, the section scrolls inside at most 40% of the rail.
- One existing test changed: `GbcAppContext.test.tsx` asserted that no `/api/edit/` call other than `/session` happens; the panel's read-only `GET .../header` now counts as allowed.

## Gate (merged with origin/master 24314065 before the full run)
- eslint: pass. typecheck: pass. UI build: pass.
- Full suite (lockrun, --no-file-parallelism): 7894 pass, 5 skipped, 2 fail: `engine.test.ts` (known, subject cfg 96 vs 98) and `GbcAppContext.test.tsx` (the no-mutation assertion above, fixed in the last commit; re-run of packages/ui/test/gba, gbc and shared/HeaderPanel: 39 files, 753 tests pass; typecheck and eslint on changed files re-run clean after a second merge of origin/master).
- Skips: no new ones (GBC corpus is public).

## Live check (headless Playwright, temp copies of both subjects, nothing saved)
- GBA (LittlerootTown): ten comboboxes with the file's values; weather SUNNY -> RAIN showed "changed (was WEATHER_SUNNY)" and "1 changed", Undo enabled; Undo returned the panel to SUNNY with no mark.
- GBC (Route30): six fields, no tileset; environment ROUTE -> CAVE showed the mark; the per-field Discard returned it to ROUTE.
- Console: only a favicon 404 and "two children with the same key" warnings keyed on the map name `LittlerootTown`, raised when the map opens (before the panel is opened; the panel has no map-name keys). Not checked on master.

## S3 follow-ups (not fixed)
- The panel collapses again on every map switch (`key` = map name).
- `HeaderFieldSpec.label` and `HeaderModel.mapName` are unused.
- `headerFixtures.ts` comment about the default GBC music is wrong.
- The adapters' `useChangeCount` wiring and the `headerPanel` mount through the workspace have no direct test.
- The collapsed bar's "N changed" is stale after an undo while collapsed until the panel is opened.
- An outside `map.json` edit after the session opened is overwritten after re-confirm (carried from 2c).
- The off-table sign flag needs a new route (carried).
