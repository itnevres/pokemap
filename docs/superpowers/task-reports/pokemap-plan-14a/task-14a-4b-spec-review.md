- **Major — `packages/ui/src/canvas/mapKeyboard.ts:83`:** Add Event dialogs return focus to the toolbar, violating S8. In either family, activate Add Event, focus the canvas, press Enter, then Cancel. Both real workspaces explicitly focus the Add Event button (`MapEditingWorkspace.tsx:288`, `GbcMapEditing.tsx:297`); the observer restores canvas focus only when focus is on `body` or null. Successful creation also explicitly targets the toolbar.

- **Major — `packages/ui/src/canvas/MapSurface.tsx:427`:** The modal guard disables keyboard editing inside the warp destination workspace. `FamilyApp.tsx:299–310` renders the map workspace inside `WarpPopup`, which has `aria-modal="true"`. Open a warp destination, Tab to its canvas, then press ArrowRight, Ctrl+Arrow, or Enter: every operation returns immediately, violating S8.

- **Major — `packages/ui/src/canvas/MapSurface.tsx:247`:** Escape ignores an active mouse-created Dropper selection. Focus the canvas, drag a Dropper rectangle, press Escape while holding the mouse button, then release. Mouse-down cleared `anchorRef`; this guard therefore declines the Escape, leaves `captureDrag` intact, and mouse-up captures the rectangle. The required cancellation must also cover this active selection.

- **Minor — `packages/ui/test/canvas/mapKeyboardFamilies.test.tsx:119`:** The family panning test never asserts that the view pans. Replacing the Ctrl+Arrow branch with an immediate return still passes its sole assertion that the cursor label stays unchanged.

- **Minor — `packages/ui/test/canvas/mapKeyboard.test.tsx:307`:** The purported dialog Escape test installs no dialog Escape handler and checks only `fireEvent`’s return value. Stopping propagation without preventing default would still pass, even though the dialog never received Escape. It also combines an off-canvas target with an open modal, so it does not independently pin the modal guard.

- No additional discrepancies found in tab stop/name, clamping, scroll-to-cursor, tool activation, keyboard anchors/capture, B1/B2, Space, protected shortcuts, or S13 state isolation. The isolated B6 remount test exercises replacement-canvas restoration. Review was static; tests were not run.

Verdict: **FAIL — spec-compliance changes required.**