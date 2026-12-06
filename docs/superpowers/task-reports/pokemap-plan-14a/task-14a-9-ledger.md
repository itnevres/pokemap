# Task 14A-9: fix 14A-8 review findings 1, 2, 4

- Tier: HIGH. Reason: event-ordering (window capture vs React bubble), async ordering (first list GET vs create), and a parsing/error boundary (library file guard). Findings 3, 5, 6, 7, 8 of [14a-8-final-review.md](14a-8-final-review.md) stay recorded as known.
- Implementation: inline by the conductor (each fix is under 20 lines in 1-2 files; writing a delegate brief would cost more than the edit). Reviews: separate spec and quality passes per the delegate skill (Codex astra, Claude Opus fallback).
- Decisions: `OVERNIGHT\decisions-14a-9.md`.

## Spec (short)

1. **Escape in the delete confirmation (S2).** In in-context world editing, Escape with a row's delete confirmation open closes only the confirmation. The world overlay's exit listener is a window CAPTURE listener, so `stopPropagation` in React cannot reach it. A row whose confirmation is open carries `data-escape-local="true"`; `useWorldContext`'s Escape guard skips a key whose target is inside an element with it (like it already skips text fields). After the confirmation closes, Escape exits in-context editing again. Tests: a window capture listener sees the key before React and the marker is present exactly while the confirmation is open (PatternPanel.test.tsx); the real hook ignores the key from inside the marker, and an integration test with the real PatternPanel and the real hook shows the confirmation closing without `onExitRequest`, and the next Escape exiting (useWorldContext.test.tsx).
2. **First list GET (S3).** Save as pattern is disabled, with a reason, while the first list GET is pending; commit re-checks it. A failed GET counts as settled (Save works, nothing late can overwrite). Tests: Save disabled until a slow first GET resolves; a pattern created after that sits in the list with the loaded ones; a failed list leaves Save enabled.
3. **Library guard (S3).** `isPatternLibraryFile` rejects a pattern whose name is not equal to its trim or is not 1-64 characters, and a library with duplicate ids or duplicate names (case-sensitive: the create/rename rule in `patternRoutes.ts` `checkedName` and the create duplicate check). Corrupt-file behaviour is unchanged: every route answers 409 and never rewrites the file. Tests: guard unit cases (core) and the route 409 matrix, GET/POST/PATCH/DELETE with bytes untouched (server).


## Reviews

- Spec and quality: GPT Astra (`gpt-6-astra`, Codex, read-only, static), separate passes: [task-14a-9-review-spec.md](task-14a-9-review-spec.md), [task-14a-9-review-quality.md](task-14a-9-review-quality.md). (`gpt-6.2-astra` is refused on this ChatGPT account; the first quality pass could not run git and was repeated with the diff in a file.) Conductor verified each finding against the code.
- Findings and outcome:
  1. Both: a create finishing after the `library` prop changed fills `patterns` and clears `listLoading` while the new GET is pending (should-fix, residual of finding 2). **Fixed** (`libraryRef` guard on create, rename and remove) with two new tests.
  2. Spec nit: the commit re-check had no test of its own. **Fixed** (test: an open Save form, library replaced, Enter shows "still loading", no create).
  3. Quality nit: duplicate-name comment said DELETE/PATCH hit the wrong entry (they select by id). **Fixed** (comment).
  4. Quality nit: no Unicode boundary tests. **Fixed** (32 emoji accepted, 33 rejected, NBSP / em-space padding rejected).
  5. Both: Escape fix, initial GET fix, guard and scope: compliant; findings 3, 5, 6, 7, 8 untouched.
- Mutation checks: [task-14a-9-mutations.txt](task-14a-9-mutations.txt) (eight, every new test fails when its fix is reverted).

## Live check (real app, in-context world editing, GBC)

- Scratch copy of `pokecrystal-PerfPlus` (4,649 files, no `.git`, no build, no ROM) in the session scratchpad; subject repo never opened (D29). `pokemap/patterns.json` with one pattern written into the copy only. Hub and Vite dev server started from this worktree on 5174 and 5173, served code verified to contain the change (`data-escape-local` in both source files), stopped afterwards. Own headless Chromium via playwright-core, 1600x1000.
- Flow: World view, double-click a map (IcePath1F) enters in-context editing ("Done" bar, Patterns panel visible), focus the pattern row, Delete.
  1. Delete: confirmation opens, row carries `data-escape-local="true"`. [03-confirm-open.png](task-14a-9-shots/03-confirm-open.png)
  2. Escape: confirmation closes, **still in context**, focus on the row, marker gone. [04-after-escape1.png](task-14a-9-shots/04-after-escape1.png)
  3. Delete, focus the Confirm delete button, Escape: confirmation closes, still in context. [05-after-escape-button.png](task-14a-9-shots/05-after-escape-button.png)
  4. Escape with no confirmation open: leaves in-context editing. [06-after-escape2.png](task-14a-9-shots/06-after-escape2.png)
  5. Before-state, same script with the guard clause temporarily removed: Escape #1 left in-context editing (panel gone). Restored from HEAD.
- Not live-checked: the slow first GET (unit-tested with deferred promises; the live API answers in milliseconds) and the corrupt-library route answers (route tests).

## Gate

Gate at `08a279f` (merged with origin/master `3d76861`): 5997 pass / 4 fail / 317 files; typecheck pass, UI build pass; subjects unchanged (both repos' `git status --porcelain` empty before and after).
- The 4 fails are not from this change: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (the known env failure, RESUME.md) and 3 timeouts at the 8 s limit in `server/test/gbcAddEventRoutes.test.ts` (the known load-dependent flake class in RESUME.md line 30). Re-run of that file alone: 2 of 39 fail on this branch and the same 2 fail on plain master `3d76861`; this change touches none of that file's code paths.
- No skips added (CI `EXPECTED_SKIPPED` stays 660; this branch only adds tests).
- Targeted run of the four files this task changes (core patterns, server patternRoutes, ui PatternPanel, ui useWorldContext): 4 files pass.
