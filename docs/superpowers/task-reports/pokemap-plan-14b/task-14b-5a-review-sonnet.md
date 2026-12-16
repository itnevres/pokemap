# Review 14B-5a (combined spec + quality), commit 1116ccf6

Verdict: CHANGES NEEDED (2 S1, 1 S2, 9 S3). Nothing was run (read-only review). All 18 changed files are CRLF in index and worktree (checked with `git ls-files --eol`).

## Spec checklist (all implemented; two tests are wrong, see S1)
- terrainApi.ts: list/create/replace/rename/remove, URLs, methods, JSON header, encodeURIComponent, `error` text with `METHOD url -> status` fallback, non-array list error: met (terrainApi.ts:30-65). Test coverage met except S3-4.
- TerrainPanel props, heading, loading/empty/list-error (polite, no role) / action error (role=alert), thumbnail from roles["255"], reasons (family, unknown tilesets, incompatible, broken), disabled + aria-disabled, click/Enter, arrows with roving tabindex, delete confirm/cancel/Escape + data-escape-local, mode group + aria-pressed, New brush disabled + title, libraryRef guard: met (TerrainPanel.tsx:34-178).
- Toolbar: ToolKind/TOOLS/TOOL_LABEL/TOOL_KEY="" , key skip, title without hint, icon: met (Toolbar.tsx:6-15,86,107; toolIcons.tsx:24-27).
- adapter.ts: Capabilities.terrain true both, ALL_TOOLS last, toolsFor gate, EngineAdapter.terrain: met (adapter.ts:23-39,121-123). Both adapters export `terrain` (gba/adapter.tsx:230-235, gbc/adapter.tsx:233-238); GBC runtime passes `terrain` (gbc/adapter.tsx:105); the three GBA MapEditingWorkspace uses pass it (gba/adapter.tsx:138,140,161). All met.
- Workspaces: panel mounted after PatternPanel with guard, brush pick -> placement.clear() + tool "terrain", state reset on mapName, key on panel: met (MapEditingWorkspace.tsx:280, GbcMapEditing.tsx:285). activeTool for terrain stays null: met (useMapEditing.ts:245 comment + fall-through; GbcMapEditing.tsx:159 explicit null).
- Existing tests updated: adapter.test, Toolbar.test, ToolbarGbc.test, workspace mount tests: met.

## Findings

### S1 (blockers)
1. packages/ui/test/shared/TerrainPanel.test.tsx:240-241 fails as written. "mode buttons call onMode and show aria-pressed" mounts with fixed `mode="paint"` and a `vi.fn` onMode, so the controlled panel never re-renders after `fireEvent.click(erase)`. Paint stays `aria-pressed="true"` and Erase stays `"false"`, but the test expects the opposite. Failure scenario: the acceptance vitest run fails here. Fix: delete the two post-click aria-pressed assertions, or add a rerender with `mode="erase"` and assert then. (The GBC workspace test at GbcMapEditing.test.tsx covers real toggling.)
2. packages/ui/test/gbc/GbcMapEditing.test.tsx (new block, `mountWithTerrain(..., [brush.tilesetFiles[0]])`, 3 call sites) is a type error under noUncheckedIndexedAccess. `brush.tilesetFiles` is `string[]`, so `[0]` is `string | undefined`, giving `(string|undefined)[]`, which is not assignable to the `string[] | undefined` parameter. tsconfig.json of packages/ui includes `test/**`, so `npm run typecheck` fails. Fix: `brush.tilesetFiles` directly or `[...]!`.

### S2
3. TerrainPanel.tsx:108 blanket `event.stopPropagation()` for every key pressed on a focused row (target === currentTarget). The Toolbar shortcut listener is on `window` (Toolbar.tsx:94), and React's stopPropagation stops the native event at the root, so it never reaches it. Clicking a row (the main way to pick a brush) leaves focus on the row, so P/R/B/I/S/C/G/K and Ctrl+Z/Ctrl+Y do nothing until focus moves, and a plain Escape on a row is also swallowed. Keys on the Delete/Paint/Erase/New buttons are not stopped, so it is inconsistent. PatternPanel does NOT stop keys on rows (only in its name input, PatternPanel.tsx:236), and the brief said to copy that approach. The test at TerrainPanel.test.tsx:265 pins the swallow. Suggest: stop only handled keys (Arrow*, Enter, confirm-Escape), and change the test to assert that, e.g. "g" still reaches window.

### S3
4. terrainApi.test.ts:85 asserts only `/502/`. The spec'd fallback is `GET /api/terrain-brushes -> 502`; pin the full string. Header content-type is checked for POST only, not PUT/PATCH (:50-66). Line 78 uses `as any`.
5. Toolbar.test.tsx "pressing t selects nothing": it cannot fail if the `!== ""` guard (Toolbar.tsx:86) is removed, since `"".toLowerCase() === "t"` is false anyway. The guard is harmless (the brief asks for it) but the test is vacuous for it. Could dispatch `{ key: "" }`.
6. TerrainPanel.test.tsx:17-21 `gbc` fixture and `act` import (line 2) are unused, and there is no positive test that a GBC brush is enabled on family="gbc" (only covered indirectly in the GbcMapEditing test). terrainApi.test.ts:99 only asserts the GBC fixture with validateBrush, not the GBA one.
7. Not tested: map-change reset of terrainSel (MapEditingWorkspace.tsx:88-ish effect, GbcMapEditing.tsx:88-89), the stale-library guard (TerrainPanel.tsx:69), `data-escape-local` while confirming, and that canvas activeTool stays null for terrain (the GBC/GBA tests only check the toolbar press / the setActiveToolKind mock).
8. TerrainPanel.tsx:140 `aria-selected` on a plain `li` (no option/row role) is invalid ARIA, and `aria-disabled` on a listitem (:136) is the same, as in PatternPanel. Consider `aria-current="true"` for the selected row.
9. MapEditingWorkspace.tsx:280 and GbcMapEditing.tsx:285 build the next state from the render-time `terrainSel` (`{ brushId: id, mode: terrainSel.mode }`). Functional updates (`setTerrainSel((s) => ({ ...s, brushId: id }))`) avoid a stale-closure overwrite if onMode and onSelect fire in one batch. No observed bug today.
10. The reset is an effect on `mapName` (one render with the old selection after a switch). The panel is `key`-remounted, so it is harmless. Same shape in both workspaces, consistent with the brief.
11. toolIcons.tsx:24-27: the "3x3 grid" is a 2x2 of 4px squares plus an overlapping filled centre square, occupying only 2..11 of the 16 viewBox, so it is off-centre next to the other icons (2.5..14). Cosmetic.
12. commitDelete (TerrainPanel.tsx:65-80) takes `selectedId`/`brushes` from the click-time closure; fine for the single-user flow, same as PatternPanel.

No dead code found; noUncheckedIndexedAccess in src is handled (`brushes?.[..]` guarded, `roles["255"]` checked for undefined).
