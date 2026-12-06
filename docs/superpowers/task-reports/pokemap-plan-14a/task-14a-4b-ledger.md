# Task 14A-4b ledger: map-canvas keyboard model and focus restore

- **Tier:** High. Reason: canvas-core keyboard behaviour (shared `MapSurface` for both families), event ordering against capture-phase Escape listeners and dialog focus return, and a wrong answer (stolen Escape, lost focus, keys eaten) would not be caught by any existing test.
- **Base:** master `76e8ac5` (PR #88); merged `origin/master` (PRs 89, 90, 91) before the gate. Branch `claude/plan-14a-4b`.
- **Spec:** S8, "Keyboard model", B1, B2, B3, B6, S13; Review Focus 5.

## What changed
- `canvas/mapKeyboard.ts` (new): arrow/clamp/reveal/pan helpers; ONE import-time window capture listener for Escape with a claim registry on `globalThis` (shared across HMR re-evaluation); focus-return state machine (arm, observe, adopt across a remount, release).
- `canvas/MapSurface.tsx`: `tabIndex=0` and `aria-label="Map canvas, cell X,Y"` (via `MapCanvasViewport`); clamped cell cursor and anchor in refs + local state (never shell state, S13); Arrow, `Ctrl+Arrow` (pan, cursor untouched), `Shift+Arrow` (Dropper only, B2), Enter per tool (Pencil/Collision/Bucket stroke at the cursor; Rect/Shift anchor then commit; Dropper bare pick or captured rectangle; Sign, Add Event and Edit block at the cursor cell), Escape claim; cursor ring and brush ghost follow the keyboard cursor; tool/session/placing/map switch clear the anchor (B1); mouse press clears it; context menu close and dialog close return focus.
- `canvas/WorldSurface.tsx`: `Ctrl+Arrow` pans (same step and direction as the map canvas).
- `shared/MapCanvasViewport.tsx`: `ariaLabel`, `onKeyDown`, `onFocus`, `onBlur` props. `shared/MapContextMenu.tsx` (outside the three named files, one option): `onClose` so the menu hands focus back.
- Tests: `test/canvas/mapKeyboard.test.tsx` (surface behaviour, fake adapter), `mapKeyboardFamilies.test.tsx` (real GBA and GBC canvases, including the capture -> brush -> pencil test that 14A-4 left as an accepted gap: closed here), one test in `WorldSurfaceInteraction.test.tsx`.

## Hop trail
- Implementation and tests: conductor inline (about 600 lines across two coupled concerns, event ordering and focus; the design was the work, a brief would have restated it). Reason logged per the delegate skill, section 9 ("needs conversation context that cannot be handed over in a brief").
- Process note: tests and implementation were written together and first run once both existed; there is no separate failing-first commit.
- Reviews (Opus tier; Codex `gpt-6-astra`, read-only): `task-14a-4b-spec-review.md`, `task-14a-4b-quality-review.md`, `task-14a-4b-delta-review.md`. Claude Opus fallback not needed.

## Findings and fixes
- Spec review (FAIL, 3 major, 2 minor) and quality review (FAIL, 2 major, 1 minor): modal guard disabled the canvas inside the aria-modal warp popup (fixed: `modalAbove` ignores a modal that contains the canvas); Escape ignored a mouse Dropper drag (fixed); Rect Enter anchored while a mouse stroke was open (fixed: `chain.isOpen()` first); import-time listener duplicated on HMR (fixed: registry on `globalThis`); two weak tests (strengthened).
- Delta review (FAIL, 2 medium): Escape left a hidden keyboard anchor after a mouse drag, and cancellation tests missed the visible marquee, the modal-popup Escape and StrictMode (fixed: Escape clears drag and anchor together, keys ignored under a mouse drag, tests added). Fix rounds were written inline (each a few lines pinned by a new test). The second fix round was not re-reviewed a third time; mutation checks K11 and K14 cover it.
- **Accepted deviation (needs a shell change, not done here):** after the Add Event dialog closes, focus goes to the toolbar "Add <kind>" button, not the canvas (S8 says canvas). `MapEditingWorkspace.tsx:288` and `GbcMapEditing.tsx:297` focus that button explicitly and are outside this task's files. Edit block, the context menu and a remounted canvas (B6) do return to the canvas. Suggested for 14A-7.

## Mutation checks (each applied alone to the final source, new keyboard tests + WorldSurfaceInteraction, then reverted): `task-14a-4b-mutations.txt`
| # | Mutation | Result |
|---|---|---|
| K0 | none (baseline) | 111 pass |
| K1 | Escape never claimed | 4 fail |
| K2 | cursor not clamped | 1 fails |
| K3 | context menu close does not refocus | 1 fails |
| K4 | dialog open does not arm focus return (B6) | 2 fail |
| K5 | Escape claimed with nothing to cancel | 3 fail |
| K6 | tool switch keeps the anchor (B1) | 3 fail |
| K7 | Shift+Arrow acts outside the Dropper (B2) | 1 fails |
| K8 | Ctrl+Arrow also moves the cursor | 2 fail |
| K9 | modal guard blocks a canvas inside a modal workspace | 3 fail |
| K10 | Enter ignores an open mouse stroke | 1 fails |
| K11 | Escape ignores a mouse Dropper drag | 2 fail |
| K12 | world canvas Ctrl+Arrow does not pan | 1 fails |
| K13 | second module copy installs a second Escape listener | 1 fails |
| K14 | keyboard selection starts under a mouse drag | 1 fails |

## Live check (headless Playwright, real app, scratch clones of both subjects; ports 5173/5174 freed after; subject repos unchanged)
GBA (NewBarkTown) and GBC (OlivineCity): the canvas is a tab stop named `Map canvas, cell X,Y` following the cursor; Arrow keys move the cursor and the ring; Dropper `Shift+Arrow` draws the marquee and `Enter` sets a 3x2 brush; the Pencil then places that footprint at the keyboard cursor (Undo enabled, paint verified on both); `Ctrl+Arrow` pans the map and the world canvas (key claimed, image changed); Edit block by Enter, and from the right-click menu, close with Escape and focus lands on the canvas; menu closed by Escape returns focus to the canvas; Escape with the Add Event bar placing and no anchor still cancels the placement; tool key `i` still switches tool. Screenshots in `task-14a-4b-shots/`. Not live-checked: Add Event dialog focus (known deviation), a remounting map switch with a dialog open (unit test only), the warp popup.

## Gate
`Gate at 7b7b102 (plus two type-only test fixes, committed after): 5870 pass / 1 fail / 313 files; typecheck pass (re-run after the fixes), UI build pass; subjects unchanged.`
The one failure is the known unrelated `packages/core/test/config/engine.test.ts > engineProfile > parses the subject repo's real porymap.project.cfg`. The first typecheck of the gate run failed on two type errors in my own new tests (`noUncheckedIndexedAccess` on a destructure, a `vi.fn(() => null)` return type); fixed, typecheck and the 111 keyboard and world-surface tests re-run green.
