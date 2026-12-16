# Spec review: Plan 15a task 15-L1 (commit 5ae163f4)

**Verdict: APPROVE.** There are no S1 findings. Two S2 findings should be fixed before merge: one test can pass when the logic is wrong, and one requirement has no test.

I read the code only through `git show HEAD`. I ran no tests or builds, as the brief required. The mutation analysis below is reasoned by hand. I did not execute it.

## Checks against the brief

1. **Breakpoint (R15a, Q6): met.**
   - `styles.css:268` has `@media (max-width: 1031px)` and nothing else changes the toggle.
   - I re-derived the value by hand: 280 + 480 + 272 = 1,032, and 1,032 - 1 = 1,031.
   - The test reads all three numbers from the sheet: `.app__sidebar` width and `.app__canvas` min-width through `ruleBody` (both are the first top-level rules), and `.edit-rail` width. It never hard-codes 1031.
   - `* { box-sizing: border-box }` (`styles.css:190`), so the 1 px right border sits inside the 280 px and the sum holds.
   - `ruleBody(".app__sidebar")` cannot match `.app__sidebar--open`, because the regex needs `{` right after the selector. It also cannot match the copy inside the media block: that copy is not preceded by `}`, and the top-level rule comes first anyway.
2. **Drawer: met.**
   - The drawer is 280 px wide because it inherits the top-level width. It is positioned `absolute` inside `.app__body`, which is `position: relative`, at `z-index: 12`.
   - Escape closes it: `FamilyApp.tsx:115-125`.
   - Choosing a map in the map tree closes it: `onTreeSelect`, `FamilyApp.tsx:163-166`, which is still a stable `useCallback`.
   - Opening a dungeon closes it: `FamilyApp.tsx:301`.
   - The canvas keeps `flex: 1 1 auto` and its 480 px minimum.
3. **DESIGN.md: met.**
   - "260px fixed / resizable 240–420px" and "resizable-with-limits" are gone.
   - The page now says "280px fixed" and has the 1,024 / 1,032 rule paragraph.
   - The "a later task" collapse bullet is updated.
   - No light-theme text changed: lines 33, 42, 76, 85, 97-98 and 129ff are intact.
4. **No change at 1,032 px and wider: met.**
   - The toggle is `display: none` outside the media block. Neither `.map-canvas__btn` (`styles.css:584`) nor `button, input` (`:209`) sets `display`, so nothing overrides it.
   - Calling `setTreeOpen(false)` when the state is already false is a bail-out.
   - Wrapping `DungeonSidebar` in a new inline `onOpen` arrow changes nothing, because `DungeonSidebar` is not memoised.
   - The `--open` class has no rule outside the media block.
5. **Tests: mostly pinned.** Two gaps are listed below as S2-1 and S2-2.
6. **Remaining L1 scope:**
   - The conductor's screenshots show the GBC toolbar fitting at 1,024 px: it wraps to two rows with no horizontal scroll. They also show the GBA drawer open at 1,024 px.
   - Verification 9 also asks for checks at 1,023 px, a GBC drawer, and the Add Event dialog, palette rail and encounter lens opened once each. This commit has no ledger entry recording those checks (S2-3).

## Findings

**S2-1: The breakpoint test passes even if the media block hides the toggle.** `packages/ui/test/styles.test.ts:144`

- The filter `/\.app__tree-toggle\s*\{[^}]*display\s*:\s*(?!none)/` can be beaten by backtracking. On `display: none`, `\s*` gives back the space, and the lookahead then sees ` none`, which is not `none`, so the match succeeds.
- Failure scenario (mutation): change the media block's toggle rule to `display: none;`. The toggle never appears at any width, so a user at 1,024 px has no way to open the tree. Yet `showing` still has length 1 with `maxWidth` 1031, and the test passes. That is the exact logic the test exists to pin.
- Fix: use `display\s*:\s*(?!\s*none\b)` or `display\s*:\s*(?!none\b)[a-z-]+`.

**S2-2: Nothing tests that opening a dungeon closes the drawer.** `packages/ui/src/shell/FamilyApp.tsx:301`, `packages/ui/test/shell/treeToggle.test.tsx`

- Failure scenario (mutation): revert line 301 to `onOpen={setOpenDungeonId}`. All six tests still pass.
- The brief named the dungeon list as a required close path. Add one test: switch to Dungeon mode, open the drawer, click a dungeon, and expect the drawer to be closed.

**S2-3: The live-check record is incomplete for Verification 9.** `docs/superpowers/task-reports/pokemap-plan-15a/`

- The commit has only two screenshots, both at 1,024 px: the GBA drawer open, and GBC with the drawer closed.
- Missing:
  - 1,023 px in both families.
  - The GBC drawer open.
  - 1,032 px showing the tree in the row with no toggle, which is the boundary on the other side.
  - The Add Event dialog, palette rail and encounter lens, each opened once.
- There is also no ledger line giving the result.
- If the conductor already ran these checks, record them. Otherwise run them.

**S3-1: The guard against Escape that another handler already claimed rarely works in practice, and the code comment overstates it.** `packages/ui/src/shell/FamilyApp.tsx:115-117`

- The dialogs (`SaveDialog.tsx:73-78`, `AddEventDialog.tsx`, `BlockEditorDialog.tsx`, `EncounterEditor.tsx`) do call `preventDefault`. But they are also document listeners, and document listeners run in the order they were registered.
- The realistic order is: open the drawer, then open a dialog from the uncovered canvas area. The drawer has no outside-click close. The drawer's listener was registered first, so it runs first, sees `defaultPrevented === false`, and closes the drawer. One Escape then closes both the dialog and the drawer.
- React `onKeyDown` handlers that do not call `preventDefault` have the same effect. These include `SignEditor.tsx:87` and `PokemonIndicatorDialog.tsx:149`.
- Worse, Escape in the dungeon rename input inside the drawer (`DungeonSidebar.tsx:199`) cancels the rename and also closes the drawer.
- The test at `treeToggle.test.tsx:105-112` covers a pre-claimed event, which does not reflect the real registration order.
- Possible fixes: ignore the key while any `[aria-modal="true"]` exists, or while `event.target` is an input. At minimum, correct the comment.

**S3-2: The drawer closes before the switch guard runs.** `FamilyApp.tsx:164`, and `DungeonSidebar.tsx:84`

- A map click on a dirty session closes the drawer even when the user then cancels the "discard and switch" prompt. The user stays on the old map with the tree gone.
- Creating a dungeon calls `onOpen(created.id)`, so the drawer closes right after a create. The add-map input the user needs next is inside the drawer.
- This is minor UX, but it could fairly be called the opposite of "choosing a map".

**S3-3: Nothing pins the drawer's hide/show CSS.**

- Deleting the media block's `.app__sidebar { display: none; position: absolute; ... }` or its `.app__sidebar--open { display: block }` fails no test. Only the live check catches it.
- The spec only requires the breakpoint test, so this is optional. A `ruleBody`-style assertion on the media block's body would be cheap.

**S3-4: Focus is not managed.** When Escape or a map choice closes the drawer, the focused element becomes `display: none` and focus drops to `<body>`. Opening the drawer does not move focus into it. The spec does not require this, so it is noted for a keyboard pass, for example in 15-4b.

**S3-5: The drawer and the world context menu share the same z-index.** `styles.css:283`

- The drawer's `z-index: 12` equals `.world-context-menu` (`:993`). The menu comes later in the DOM and creates no intervening stacking context, so it paints over the drawer. This only matters if both are open at once.
- L3's z-index scale should give the drawer a named slot (`--z-overlay`).

**S3-6: The drawer has a horizontal scrollbar.**

- The GBA drawer screenshot shows a horizontal scrollbar at the bottom of the drawer. `overflow-y: auto` makes `overflow-x` compute to `auto`, so content just over 280 px scrolls.
- This is probably already true of the in-row sidebar, which would make it not an L1 regression. It is worth one look at 1,280 px.

## Mutation map (reasoned, not executed)

| Mutation | Caught by |
|---|---|
| Breakpoint 1031 changed to 1032 or 1030 | styles.test (`maxWidth` vs `sum - 1`) |
| Sidebar width changed to 300 px, breakpoint left alone | styles.test |
| Toggle `display: none` removed outside the media block | styles.test (`ruleBody(".app__tree-toggle")`) |
| Media block toggle set to `display: none` | **not caught** (S2-1) |
| `onTreeSelect` stops calling `setTreeOpen(false)` | "choosing a map in the tree closes the drawer" |
| Dungeon `onOpen` stops closing the drawer | **not caught** (S2-2) |
| `defaultPrevented` check removed | "an Escape another handler already claimed" |
| Toggle `onClick` always opens | "a second click closes it" |
| `if (!treeOpen) return` removed | not caught, but the behaviour is equivalent (closing a closed drawer is a no-op) |
| Media block sidebar hide/absolute rules removed | **not caught** (S3-3; live only) |
