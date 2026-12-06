- **Major — `packages/ui/src/canvas/MapSurface.tsx:427`:** The document-wide modal guard disables keyboard input inside the warp-destination workspace itself. `WarpPopup.tsx:31` marks that workspace `aria-modal="true"`, and `FamilyApp.tsx:299` renders it. Open a warp destination, Tab to its map canvas, then press ArrowRight, Ctrl+Arrow, or Enter: every action returns immediately.

- **Major — `packages/ui/src/canvas/MapSurface.tsx:418`:** Rect/Shift creates an anchor before checking whether a mouse stroke is open. Hold a Rect mouse drag, press Enter, then release the mouse: the mouse rectangle commits, but the keyboard anchor remains. Move the cursor and press Enter again: an additional rectangle commits instead of starting a fresh keyboard gesture. Check mouse-gesture ownership before changing the anchor.

- **Minor — `packages/ui/src/canvas/mapKeyboard.ts:49`:** The anonymous import-time listener has no disposal or shared-instance protection. Reloading this module leaves the old listener installed and registers the replacement behind existing capture listeners. An in-memory module-reload probe confirmed that an intervening world listener executes before the replacement claim. Cold-start ordering works, but HMR/module re-evaluation can let Escape exit the workspace before cancelling its anchor.

- No additional verified findings in focus-return cleanup, StrictMode effects, stale closures, cursor/state synchronization, protected-key handling, accessibility labeling/focus styling, redraw dependencies, type safety, or dead/duplicated code.
- Review was read-only; the full test suite and live UI were not run.

Verdict: **FAIL — address the two major correctness findings and the listener lifecycle hazard.**