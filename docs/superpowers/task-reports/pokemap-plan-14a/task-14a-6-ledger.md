# Task 14A-6 ledger: Pattern panel and adapter data

- Branch `claude/plan-14a-6` from master `1b2cd87` (14A-1..14A-5 merged). Conductor pool-2.
- **Tier: Medium.** Reason: UI plus two small payload fields, every wrong answer fails a test automatically; no High trigger (placement uses the existing paint routes; no canvas-core, async-ordering or save-format change).

## Routing
- Tests first as the oracle (`PatternPanel.test.tsx` 31 cases, `patternApi.test.ts` 7), committed failing at `3071598`.
- Implementation of `PatternPanel.tsx`, `patternApi.ts` and the CSS through `chain.py --tier sonnet`: hop 1 `openrouter/baidu/ernie-5.5-flash-preview:free` failed (infra: verify exit 1), hop 2 `opencode/deepseek-v4.1-flash-free` done (`e34098d`, 36 tests green when re-run by the conductor).
- Wiring (adapter field, rail mount, `tilesetFiles` in both map payloads), the review-fix round and the `canonicalTilesetPath` change: Anthropic direct. Reason (delegate section 9): small edits that need the live context of the review and the live check; briefing a lane would cost more than the edits.
- Review: combined spec-and-quality, Sonnet-tier chain hop 1 DeepSeek V4.1 Flash (`--agent plan`). No high findings; 10 findings, disposition below.

## Review findings and disposition
1. medium, stale list error hid later action errors: fixed (action error wins), test added.
2. low, Save did not re-check the brush at commit: fixed, test added.
3. low, create/list race and state surviving a map switch: fixed by `key={mapName}` on the panel (a fresh panel, fresh list, per map); unmount guard not added (React 18 does not warn).
4. medium, roving focus: the claim "moves from a stale index" was wrong (each row passes its own index); the real gap was the tab stop not following focus: fixed (`onFocus`), test added.
5. medium, Escape from a row with an open confirmation reached the in-context world overlay's Escape exit: fixed (cancels the confirmation, `stopPropagation`, focus back to the row), test added.
6. medium, `listbox`/`option` rows holding buttons: changed to a plain list; tests moved from `option` to `listitem`, plus a test that no listbox/option role is present.
7. medium/low, focus lost on delete and rename: fixed (focus goes to the row, the next row, or the Save button), tests added.
8. low, type holes: partly accepted (`PatternBrush.metatileId` optional because the GBA `StampCell` is; `tilesetFiles` lives as an inline intersection on the server/UI payload types instead of core's wire type, because the UI resolves `@pokemap/core` from the main checkout and a core type change could not be typechecked from a worktree).
9. nit, `EngineAdapter.patterns` unread by the runtimes: kept; both runtimes use the same module-level instance the adapter object exposes; the adapter test pins it.
10. nit, row actions during a request: disabled while busy, test added.

## Found by the live check (not by any unit test)
- **The browser bundle broke.** `core/world/patterns.ts` imports `canonicalTilesetPath`, which imported `node:path`; the UI now imports `isPatternCompatible`, so Vite's browser build externalised `node:path` and the whole app rendered blank ("Module node:path has been externalized"). jsdom tests cannot see this. Fix: `canonicalTilesetPath` is now pure string work, pinned equal to `posix.normalize` by `core/test/blockEdit/canonicalTilesetPath.test.ts` (a 36-string corpus plus 4000 random strings), and `core/test/world/patternsBrowserSafe.test.ts` fails if anything reachable from `world/patterns.ts` imports a `node:` module.
- Pattern identity files: GBA `[primary metatiles.bin, secondary metatiles.bin]`, GBC `[metatilesPath]`, all canonical (the server adds `tilesetFiles` to `GET /api/map/:name` on both families).

## Live check (scratch copies, never the subject repos; hub and Vite served from this worktree, `@pokemap/core` aliased to this worktree's core)
- GBC (PerfPlus copy): Olivine City, palette drag 0x1 to 0x5 gave "1x2 from 0x1", Save as pattern "Test pillar" wrote `pokemap/patterns.json` (not `.pokemap/`; cells `{ metatileId }` only; `data/tilesets/johto_metatiles.bin`); after a page reload the pattern was listed; compatible on Olivine City and Route 39, disabled on Sprout Tower 1F with "The primary tileset differs: ... tower_metatiles.bin"; Enter on the row set the brush ("1x2 from 0x1"); Rect drag placed it (dirty), one Undo made the map clean; rename (focus returned to the row) and delete with confirmation (focus went to Save as pattern); the file on disk matched each step.
- GBA (Emerald-family copy): NewBarkTown, Dropper drag captured "3x2 from 0x8", saved as "GBA house": two tileset files, split `{ version: "hns", tiles: 640, metatiles: 640, pals: 7 }`, every cell with metatileId, collision and elevation; listed after reload; compatible on Route 29, disabled on Violet City ("The secondary tileset differs ... violet_city"); Rect placement made the map dirty and one Undo cleaned it; rename and delete persisted.
- Servers stopped, the temporary Vite config deleted.

## Gate
- Full suite at `7c2f59c`: 5955 pass / 13 fail / 5968 tests. 12 of the 13 were this task's own collisions with existing queries (the panel's load-failure banner was a second `role="alert"`; its "Save as pattern" button matched `/Save/` in `App.test.tsx`); the 13th is the known `core/test/config/engine.test.ts` env fail. Fixed in the next commit: a load failure is now `role="status"`, an action failure stays `role="alert"`, and the one `/Save/` query names "Save Changes".
- After the fix: the 7 affected files re-run (159 of 160 passed, the 1 left was the `/Save/` query), then `App.test.tsx` + `PatternPanel.test.tsx` 72 pass; typecheck pass; UI build pass. The full suite was not run a second time (a clean merge with nothing new on master; only the files above changed since).
- CI: this task adds no test that needs the private subjects, so `EXPECTED_SKIPPED` stays 501 (the two payload assertions sit inside tests that were already skipped without the subjects).
