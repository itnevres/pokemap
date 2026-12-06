# Task 14A-4 ledger: Dropper capture drag, marquee, brush ghost on the map surface

- **Tier:** High. Reason: canvas-core behaviour (shared `MapSurface` for both families), pointer-capture / release ordering (async event order), and a wrong answer (stale or double pick, lost capture) would not be caught by an existing test.
- **Base:** master `b2448cc`; merged `origin/master` (`22bffd4`, PR #87) before the gate. Branch `claude/plan-14a-4`.
- **Spec:** S5, S12, S13, S14, B5, B11; Review Focus 4.

## What changed
- `canvas/cells.ts`: `CellRect`, `clampedRect`, `captureRectStamp`, `clipFootprint`, `footprintTargets` (pure, unit-tested).
- `canvas/mapSurfaceAdapter.ts`: `captureStamp(rect)` and `brushSize(tool)`.
- `canvas/MapSurface.tsx`: Dropper capture gesture (ref + local state, never shell state: S13); marquee and brush ghost drawn through `decorate`/`decorateDeps` (stage canvas only redraws); commit once on primary-button release (1 cell -> `dropperStamp`, else `captureStamp`); abandon on leave without capture, pointercancel, lostpointercapture, map switch, tool change away from Dropper, session loss.
- `gba/mapSurface.tsx`, `gbc/mapSurface.tsx`: `captureStamp` (GBA cells carry exactly `metatileId`, `collision`, `elevation`; GBC only `metatileId`), `brushSize`, and the pencil now places the whole clipped brush footprint.
- Only edit to a pre-existing test: `MapSurface.test.tsx` fake adapter gained the two new adapter methods (typecheck).

## Hop trail
- Tests first (conductor): `5cbf4cd`, failing.
- Implementer: `chain.py`, Codex hop 2 (free hop failed); the chain's verify hop timed out waiting on the test lock (exit 124), so the Codex working-tree diff was kept and verified by the conductor through the lock: 47 files / 1008 tests passed. Commit `e14e244`.
- Reviews (Opus tier, Codex `gpt-6-astra`; `gpt-6.2-astra` refused for this account): spec `task-14a-4-spec-review.md`, quality `task-14a-4-quality-review.md`, delta `task-14a-4-delta-review.md`.
- Review fixes (conductor inline, each a few lines pinned by a new test): `8e9cbdf` (capture ends with tool change/session loss, primary-button-only release, live hover during capture, ghost follows the view), `41a346b` (a non-primary release must not drop pointer capture). Delta review minor 1 fixed; minor 2 accepted (below).

## Accepted gap
No capture -> brush -> pencil integration test: the shell state that holds the brush is outside this task's file scope; each half is pinned separately (capture emits the stamp; pencil places a given stamp's footprint). S12 ("Dropper then Pencil gave no stamp") was tested live on master `b2448cc` against a scratch GBA clone and does not reproduce, so no fresh-brush path was added. Pencil now places the whole footprint (decision logged in `decisions-14a-4.md`).

## Mutation checks (each applied alone to the final source, capture tests, then reverted): `task-14a-4-mutations.txt`
| # | Mutation | Result |
|---|---|---|
| M0 | none (baseline) | 48 pass |
| M1 | marquee change calls `onViewChange` (leaks to shell) | 1 fails |
| M2 | unsorted rectangle corners | 7 fail |
| M3 | no edge clipping of footprint | 6 fail |
| M4 | GBC capture carries a `collision` key | 2 fail |
| M5 | GBA capture drops `elevation` | 2 fail |
| M6 | any button's release commits (guard removed) | 2 fail |
| M7 | no tool-switch / session-loss cleanup | 2 fail |
| M8 | GBA pencil places one cell | 2 fail |
| M9 | hover frozen during capture drag | 1 fails |

## Live check (headless Playwright, real app, scratch clones of both subjects; servers on 5173/5174 stopped after)
GBA and GBC: Dropper drag draws the marquee, release sets the brush, Pencil ghost follows the pointer, clipped at the right and bottom edge, no ghost outside the map. Screenshots: `task-14a-4-shots/marquee.png`, `task-14a-4-shots/ghost.png`. Subject repos unchanged (checked with `git status --porcelain`).

## Gate
`Gate at df62e6e: 5745 pass / 1 fail / 310 files; typecheck pass, UI build pass; subjects unchanged.`
The one failure is the known unrelated `packages/core/test/config/engine.test.ts > engineProfile > parses the subject repo's real porymap.project.cfg` (environment: subject repo cfg; fails on master too). `blockEditRoutes` 11b.2/11b.3 passed this run.
