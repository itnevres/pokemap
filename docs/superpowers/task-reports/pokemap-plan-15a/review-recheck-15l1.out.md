# Re-review: Plan 15a task 15-L1 fix round (HEAD 34ebeb5f, on top of 5ae163f4)

**Verdict: APPROVE.** There are no S1 or S2 findings. Every finding still in scope is fixed. The new Escape logic adds no regression compared with HEAD~1. Each new test fails when the logic it guards is broken (I derived this by hand and executed nothing). Four S3 notes follow. None of them blocks the merge.

Method: I read code only through `git show HEAD` and `git show HEAD:<path>`. I ran no tests or builds and made no edits. I traced every other Escape listener the drawer competes with: mapKeyboard `claimEscape`, useWorldContext, WorldContextMenu, the four document-listener dialogs, SignEditor, PokemonIndicatorDialog and PatternPanel.

## Status of earlier findings

| Finding | Status | Evidence |
|---|---|---|
| spec S2-1: regex backtracking | Fixed | `styles.test.ts:144` is now `display\s*:\s*(?!none\b)[a-z-]+`. On `display: none;` the trailing `\s*` can take the space, and then the lookahead fails on `none`. Or it can take nothing, and then `[a-z-]+` cannot match the space. `display:none` fails the lookahead too. The real rule, `display: inline-flex` (`styles.css:270`), still matches. Mutating the media block to `display: none` now leaves `showing` empty, so the length-1 check fails. |
| spec S2-2: no dungeon test | Dropped by decision | The close path itself is gone: `FamilyApp.tsx:308` is `onOpen={setOpenDungeonId}`. That matches quality S2-1. |
| spec S2-3: live-check record | Deferred to the conductor's ledger | I did not check this. |
| quality S2-1: dungeon open closes the drawer | Fixed | `FamilyApp.tsx:308` drops the wrapper. Create (`DungeonSidebar.tsx:84`) therefore no longer closes the drawer either. |
| quality S2-2: Escape vs dialogs | Fixed for every `aria-modal` dialog | `FamilyApp.tsx:124` returns while any `[aria-modal="true"]` exists. That covers SaveDialog, AddEventDialog, BlockEditorDialog (and its prompt), EncounterEditor, SignEditor, PokemonIndicatorDialog, SwitchPromptDialog, WarpPopup and ProjectSwitcher, all marked `aria-modal`. The query is synchronous in the drawer's listener, and that listener runs before the dialog's own listener (it was registered earlier), so the dialog is still in the DOM when it checks. React `onKeyDown` handlers run at the root before the document listener. A dialog they close is unmounted only when React re-renders, so the DOM is still intact when the document listener runs. The text-field guard (`:126`) covers the dungeon rename input. The comment (`:115-118`) now states the registration-order reason correctly. |
| quality S2-3: focus return | Fixed for Escape | `:127` moves focus to the toggle when `#app-sidebar` contains `activeElement`, before `setTreeOpen(false)`. The toggle is visible below the breakpoint, so `focus()` succeeds. Because the text-field guard returns first, the rename input never blurs on an Escape, which removes the blur-to-commit worry. Choosing a map still leaves focus to the canvas, as the earlier report allowed. |
| quality S3-3: test that could not fail | Fixed | The "Escape while closed" test is removed. |
| quality S3-4: exact class strings | Fixed | `isOpen()` uses `classList.contains` (`treeToggle.test.tsx:59`). |
| quality S3-6: CRLF | Fixed | `treeToggle.test.tsx` has 139 CRs in 139 lines. FamilyApp.tsx, DESIGN.md and styles.test.ts are also all CRLF. |
| quality S3-7: one breakpoint for every mode | Fixed | `DESIGN.md:247-248`. A cosmetic nit: line 247 runs past the paragraph's wrap width of about 78 columns. |
| S3-1, S3-2, S3-5, spec S3-3 | Accepted and deferred | Not re-checked. |

## Can each new test fail? (derived by hand)

- **Modal test (`treeToggle.test.tsx:106-120`).** Delete `FamilyApp.tsx:124` and the first Escape closes the drawer, so `expect(isOpen()).toBe(true)` at `:114` fails. The second half (`:118-119`) also checks that the guard does not stick once the modal is gone.
- **Text-field test (`:122-128`).** `aside().querySelector("input")` finds the MapTree filter (`MapTree.tsx:69`), which is inside `#app-sidebar`. The keydown bubbles to `document`. Delete `:126` and the drawer closes, so `:127` fails.
- **Focus test (`:130-138`).** jsdom loads no CSS, so the row stays focusable after the close. Delete `:127` and `activeElement` stays on the row, so `:137` fails. MapTree has no Escape handler that could call `preventDefault` first.
- **Existing "already claimed" test (`:97-104`).** Still valid: delete the `defaultPrevented` check and the drawer closes.
- **Not guarded.** The `contains(activeElement)` condition. If the code always focused the toggle, every test would still pass (see S3-3 below).

## Findings

**S3-1: One Escape still triggers two actions in World mode, because two Escape consumers there are not `aria-modal`.** `FamilyApp.tsx:123-128`

- **In-context exit.** useWorldContext's listener (`useWorldContext.ts:118-125`) is a window capture listener. It calls `onExitRequest` without calling `preventDefault`. Below 1,032 px, the user is editing a map in context in World mode, opens the drawer, and presses Escape to close it. The capture listener exits in-context editing, and the drawer's document listener then closes the drawer as well.
- **World context menu.** WorldContextMenu's listener (`WorldContextMenu.tsx:56-59`) is on `window` in the bubble phase, so it runs after the drawer's `document` listener. The drawer closes before the menu calls `preventDefault`, so one Escape closes both the menu and the drawer.
- **PatternPanel inline confirm.** Same pattern: a `data-escape-local` row that FamilyApp does not skip, unlike useWorldContext.
- None of these is destructive, and all of them were already true in HEAD~1, so the fix introduced none of them. The fix's comment, however, implies that modals and text fields are the only competing owners.
- **Fix (optional, L3/15-4b).** Add `[data-escape-local="true"]` to the target guard. For in-context exit and the menu, decide which owner is topmost, for example skip while `.world-context-menu` exists, or have the drawer claim Escape through `claimEscape` with a capture listener and `preventDefault` so that useWorldContext skips it.

**S3-2: The text-field guard also blocks Escape in the map-tree filter, which has no Escape handling of its own.** `FamilyApp.tsx:126`, `MapTree.tsx:69-75`

- Scenario: the user opens the drawer, types in "Filter maps…", and presses Escape. Nothing happens. The drawer can then be closed only by clicking the toggle or choosing a map.
- The comment's reason (the rename input cancels its own edit) does not apply to this input. The new test at `treeToggle.test.tsx:122-128` actually exercises this filter input, not the rename input, so it pins the debatable case.
- The behaviour is consistent with the repo convention (`useWorldContext.ts:121`), so it is acceptable. A narrower option: skip only when the event is already claimed or the target is the rename input. Alternatively, let the filter clear itself and then close the drawer on Escape.

**S3-3: The focus-return condition is not guarded by a test.** `FamilyApp.tsx:127`

- Mutation: drop `document.getElementById("app-sidebar")?.contains(document.activeElement)` so the code always focuses the toggle. All tests still pass.
- Effect: an Escape pressed with focus on the canvas (with no `claimEscape` claim active) would move focus to the header toggle and take keyboard focus away from the canvas.
- A cheap test would focus something outside the aside (for example, the Map mode button), press Escape, and expect focus to stay on that element.

**S3-4: The text-field selector duplicates the existing helper and is narrower than it.** `FamilyApp.tsx:126` vs `shortcutGuard.ts:3`

- FamilyApp matches only `[contenteditable='true']`. It misses `contenteditable=""` and `plaintext-only`, which `shortcutGuard.ts:3` and `useWorldContext.ts:121` both handle.
- The `instanceof HTMLElement` check also skips SVG targets, where `Element` would catch them.
- There is no contenteditable element in `packages/ui/src` today, so this does nothing now. Reusing the `shortcutGuard` helper would keep the selectors from drifting apart.

## Checked and fine

- **Listener order inside the handler.** The `defaultPrevented` and key check comes first, then the modal check, then the target check, then the focus move, then the state change. Focus moves while the aside is still rendered, and the React re-render happens after the handler returns. The handler never calls `preventDefault`. That is correct for a lowest-priority consumer, and later bubble listeners still see the key as unclaimed.
- **Effect lifecycle.** The listener is attached only while `treeOpen`. Cleanup uses the same reference. `treeToggleRef` is stable.
- **mapKeyboard `claimEscape`.** It is a window capture listener that calls `preventDefault` and `stopImmediatePropagation`, so canvas-owned Escapes never reach the drawer. That is correct.
- **No other behaviour change** in the diff besides the dungeon `onOpen` revert and the DESIGN.md line.
