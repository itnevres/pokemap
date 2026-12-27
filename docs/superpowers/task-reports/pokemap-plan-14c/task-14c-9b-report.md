# Task 14C-9b: the "add adjacent map" dialog, both families

Tier: High. Create writes several game source files, and the dialog decides what is sent.

Plan status: pokemap-plan-14c 14C-9 (part 2) done

## What was built
- One shared dialog (`shared/CreateMapDialog.tsx`) with family field specs in `gba/createMapFields.ts` and `gbc/createMapFields.ts`.
- A world-bar button "Add adjacent map", and the edge handles and ghost wired to the dialog.
- After a success the project reloads as after an open, and a result dialog lists the written files.

The unfinished work from an earlier run had a leftover mutant that sent the connection offset negated. It is restored in both families.

## Review
One adversarial spec-and-quality review by Codex (`gpt-6.3-astra`), in place of two separate reviews. The first choice,
Claude Opus through `agy`, ran out of quota. Verdict: changes, with eight findings. All eight were addressed:

1. GBC copy: the dialog now shows the copy source's border, and sends a typed border that differs from it.
2. A project switch during a commit no longer remounts the previous project (`Root.tsx`).
3. Escape, a handle pick and a ghost move are ignored while a request runs.
4. Review is disabled until the copy source's size is known.
5. Every field edit clears the review, including one that leaves the sent form unchanged.
6. A map picked in the tree is now selected on the world canvas, so the button works from the keyboard.
7. The result dialog uses the modal backdrop class.
8. The panel takes focus on opening, so Escape works while it loads. The panel stays non-modal, so Tab is not trapped.

Findings 2 and 3 have no dedicated test. The fixes were not re-reviewed.

## Mutation checks
Run on `CreateMapDialog.test.tsx` before the review fixes; each failed a named test (1 failed, 12 passed):

| Mutant | Failing test |
|---|---|
| default `layout_version` | GBA: shows its spec's fields, with layout_version empty and blocking |
| Create enabled without a review | GBA: shows its spec's fields, with layout_version empty and blocking |
| offset sent with the wrong sign | GBA: sends the exact blank form, then commits the reviewed form and fingerprint |
| no reload after a success | the app: opens from the handle and the button, ... and reloads after a create |

## Live check
Headless Chromium against the dev servers, on scratch copies of `refs/pokeemerald` and `refs/pokecrystal`, before the
review fixes. In both families a map was created from the button and one from an edge handle. Both appeared in the tree,
and their world positions equalled the ghost's (GBA 100,264 and 140,264 next to Route101 at 120,262; GBC 177,260 and
177,242 next to NewBarkTown at 175,251). `NAME_TAKEN` and `DIRTY_MAPS` were shown. The GBA copy has no
`layout_version` values, so that field was absent; the tests cover it.

After the fixes, on GBC: Enter on a tree entry enabled the button, Enter opened the dialog with focus on Side, and
Escape closed it and returned focus to the button.

Screenshots are in `14c-9b-screenshots/`.

## Checks
- ESLint on the changed files and `npm run typecheck`: pass.
- `vitest related`: 1433 tests in 49 files, 1432 passed. The one failure was a test that reviewed a copy before its
  size had loaded; the test now waits, and `CreateMapDialog.test.tsx` passes 14 of 14.
- `npm run build --workspace=@pokemap/ui`: passed before the review fixes.
- Private corpus tests: not applicable (UI only).

The first CI run failed one test, `styles.test.ts` (the panel used a raw `z-index`). It now uses `var(--z-popover)`, and
that file passes 24 of 24.

Gate at b73aca9b: lint p, typecheck p, affected 1432 pass / 1 fail / 49 files (fixed as above), corpus n/a; CI
https://github.com/itnevres/pokemap/actions/runs/51736357689 green.

## Second round: PR 178 review fixes

1. Escape stopped working after "Review files" or a failed "Create map", because the disabled button dropped focus to
   the page. The panel now takes focus when a request starts.
2. Escape on a dialog button also reached the world context's window listener. The panel now carries
   `data-escape-local="true"`.

Both have tests in `CreateMapDialog.test.tsx` (17 of 17 pass).

Mutation checks against the final code (`bd72f71d`), each on the same test file:

| Mutant | Result | Failing test |
|---|---|---|
| default `layout_version` | 1 failed | GBA: shows its spec's fields, with layout_version empty and blocking |
| Create enabled without a review | 2 failed | the test above, and: clears the review on any edit, and refusals block Create |
| offset sent with the wrong sign | 1 failed | GBA: sends the exact blank form, then commits the reviewed form and fingerprint |
| no reload after a success | 1 failed | the app: opens from the handle and the button, ... and reloads after a create |
| no focus on a request | 2 failed | Escape still closes after "Review files" / "Create map" |
| no `data-escape-local` | 1 failed | marks its buttons as using Escape locally |

Live check on the final code, headless Chromium, fresh scratch copies of `refs/pokeemerald` and `refs/pokecrystal`, both
families: a create from the button and one from an edge handle, each placed next to its neighbour on the chosen side;
`NAME_TAKEN` and `DIRTY_MAPS` shown; Escape closed the panel after a review, after a refused review and after a failed
create; in in-context editing, Escape on Cancel closed the panel and the context stayed open. Screenshots are
`14c-9b-screenshots/final-*.png`.

Seen during the live check and not caused by this change: on an unmodified copy of `refs/pokecrystal`,
`GET /api/coverage` answers 500 (`data/wild/treemons.asm: treemon list: ran out of lines before a "db -1" terminator`).

Gate at bd72f71d: lint p, typecheck p, affected 707 pass / 0 fail / 33 files, corpus n/a.

## PR 178 review fixes (3e28675c, 2026-12-26)

The three fixes are: a cleared header field now blocks the review with a message, the options and plan requests show the server's error text, and the create panel closes when the view changes. Each fix has a test in `CreateMapDialog.test.tsx`.

Gate at 3e28675c: lint pass, typecheck pass, affected tests 2128 passed and 0 failed in 92 files.

Mutation checks, all killed:

- Removing `cleared.length === 0 &&` fails the cleared header field test.
- Dropping the server's reason in `fetchGuarded` fails both server message tests.
- Removing the close on a mode change fails the view change test.

These three fixes were not rechecked live in the browser.

## PR 178 second review fixes (2026-12-26)

- The create panel now closes at once when the view changes during "Review files". Only a create in flight keeps it, so that its answer can be shown. After a failed create the panel stays with the answer until it is closed or the view changes again.
- The flaky GBC forms test had the suspected cause. The effect that retires a review ran after the commit, so a "Review files" click in that gap had its answer dropped. It is now a layout effect.

Each fix has a new test, and both tests failed before their fix. `CreateMapDialog.test.tsx` then passed 10 runs out of 10 (23 tests each, one worker).

Gate on this change: lint pass, typecheck pass, affected tests 713 passed and 0 failed in 33 files.

Live check, real app on a scratch copy of `refs/pokeemerald`: with the plan request held for 3 seconds, switching to Map view during the review closed the panel, and it stayed closed after the answer arrived.
