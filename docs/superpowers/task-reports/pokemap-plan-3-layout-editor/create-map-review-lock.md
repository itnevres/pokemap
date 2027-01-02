# Card create-map-review-lock: closing the create-map panel during a review releases its lock

Tier: High, because the lock guards the panel that writes new map files.

## Bug

Switching views during a pending review closed the panel, but `committing` in `FamilyApp.tsx` stayed `"review"` until the request settled. "Add adjacent map" and the edge handles ignored clicks until then. Reproduced with a failing test before the fix.

## Fix (`packages/ui/src/shared/CreateMapDialog.tsx`)

- The panel records whether it holds the host lock (`holdsHost`).
- On unmount it releases the lock if its request is a review. A create keeps the lock.
- The `finally` in `run` clears the host lock only if this panel still holds it, so a late answer leaves a newer panel's lock alone.

`FamilyApp.tsx`, the request bodies, the server and the panel's content are unchanged.

## Tests (`packages/ui/test/shared/CreateMapDialog.test.tsx`)

- `opens the panel again after the view change closed it during a review`
- `keeps a newer review's lock when an abandoned review settles`

The remounted World view in jsdom has no selection, so the tests click Town again before "Add adjacent map". `openWorld` now shares that step through `selectTown`.

## Red and mutation check (one lock hold, panel test file, 25 tests)

| Source | Result | Failing |
|---|---|---|
| Old code (`HEAD` before the fix) | 2 failed, 23 passed | both new tests |
| Release on close removed | 2 failed, 23 passed | both new tests |
| `finally` clears any lock | 1 failed, 24 passed | `keeps a newer review's lock ...` |
| Fixed code | 25 passed | none |

## Gate

- eslint on the two changed files: pass.
- `npm run typecheck`: pass.
- `npx vitest related` on the two changed files: 715 passed, 33 files, 0 skipped.
- No change to the number of CI skips.
- `git status --porcelain` on both subjects was empty after the runs and the live check.

## Live check

Real app (GBA project, headless Playwright). The plan request was intercepted and never answered. Started a review on MtChimney, switched to Map (panel closed), returned to World, clicked "Add adjacent map": the panel opened.
