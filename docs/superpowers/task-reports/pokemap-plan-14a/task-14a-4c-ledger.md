# Task 14A-4c ledger: focus returns to the canvas after the Add Event dialog closes

- **Tier:** Low. Reason: isolated focus-target change in two shell files plus one canvas argument, fully specified by spec S8; any wrong answer fails a unit test.
- **Base:** master `0433760` (#92), later merged with `153d6ce` (#93, CI pin EXPECTED_SKIPPED 660; my tests add no skips). Branch `claude/plan-14a-4c`.
- **Hop trail:** implemented inline by the conductor. Reason (CLAUDE.md "tiny changes"): about 20 source lines in 4 files, a brief would have cost more than the edit. No review dispatched (Low tier, one combined self-review against spec S8 and the mutation check).

## What changed
- `canvas/MapSurface.tsx`: an Add Event pick (mouse click or keyboard Enter while placing) calls `onEventPick(x, y, anchor, canvas)`; the canvas is the new optional 4th argument `returnTo`. Sign picks still get 3 arguments.
- `shared/AddEventBar.tsx`: `useEventPlacement` keeps `returnTo` in `pick`; new `focusCanvas(el)` helper (skips a canvas that is no longer in the document).
- `components/MapEditingWorkspace.tsx` and `gbc/GbcMapEditing.tsx`: cancel and create now call `focusCanvas(pick.returnTo)` instead of focusing the toolbar "Add <kind>" button. The Add buttons are untouched, so they stay in the tab order.
- 14A-4b's deviation (decisions-14a-4b.md, "Focus after the Add Event dialog closes") is closed.

## Tests (test-first order admitted)
- New, in `test/shared/AddEventDialog.test.tsx` (both families via the existing real-workspace harness): Escape, the Cancel button and a successful create each leave `document.activeElement` on the canvas and not in `.add-event-bar`; Add buttons keep `tabIndex 0`; a map switch closes the dialog without throwing. 5 tests x 2 families.
- Changed deliberately: the two canvas stubs in that file now pass `event.currentTarget` as `returnTo`; `placement.test.tsx` asserts the picked canvas is the 4th argument for both families; `MapSurface.test.tsx` "event placement takes precedence" now expects the 4th argument (the old exact-3-argument assertion encoded the old contract). No existing test pinned focus on the Add button.
- Process note: the tests and fix were written in the same sitting and the first full run happened after both existed (the queue for the test lock was about 40 minutes), so there is no separate failing-first run. The mutation check below stands in for it. First full run found 8 failures of mine (a test query matching two buttons; sign picks wrongly receiving a 4th argument); both fixed.
- Mutation check (`task-14a-4c-mutations.txt`): 5 mutations applied together, 11 tests fail; reverted.

## Live check (headless Playwright, real app served from this worktree, scratch clones of both subjects)
GBA (NewBarkTown) and GBC (OlivineCity): Add Warp by mouse then Escape; by mouse then Cancel; by keyboard (Enter on the canvas) then Escape: focus is on the canvas ("Map canvas, cell X,Y") in every case on both families; the Add Warp button is still focusable. Not driven live: the create path (Add stays disabled until fields are filled; covered by unit tests). Servers on 5173/5174 stopped; subjects unchanged. Script and results: `task-14a-4c-shots/`.

## Gate
Gate at `cc15c22` (merged with master `153d6ce`): 5,879 pass / 2 fail / 313 files; typecheck pass, UI build pass; subjects unchanged (both clean).
- `core/test/config/engine.test.ts > parses the subject repo's real porymap.project.cfg`: the known env fail (RESUME.md).
- `ui/test/shared/BlockEditorDialog.test.tsx > keeps invalid numeric text visible without sending it`: load flake in a file this task does not touch; passes alone (56/56 on re-run through the lock).
An earlier full run (pre-merge) and a 551-test targeted re-run of the files this change touches were green apart from the engine fail.
After master moved again (PR #94, 14A-6) the merge had one import conflict in `MapEditingWorkspace.tsx` (kept both sides). Re-verified on the merged tree `1c8d852`: typecheck pass, UI build pass, targeted vitest of canvas, shared, gbc and workspace tests green ( Test Files  82 passed (82);       Tests  1757 passed (1757)).
