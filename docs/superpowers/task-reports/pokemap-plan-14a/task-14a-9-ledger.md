# Task 14A-9: fix 14A-8 review findings 1, 2, 4

- Tier: HIGH. Reason: event-ordering (window capture vs React bubble), async ordering (first list GET vs create), and a parsing/error boundary (library file guard). Findings 3, 5, 6, 7, 8 of [14a-8-final-review.md](14a-8-final-review.md) stay recorded as known.
- Implementation: inline by the conductor (each fix is under 20 lines in 1-2 files; writing a delegate brief would cost more than the edit). Reviews: separate spec and quality passes per the delegate skill (Codex astra, Claude Opus fallback).
- Decisions: `OVERNIGHT\decisions-14a-9.md`.

## Spec (short)

1. **Escape in the delete confirmation (S2).** In in-context world editing, Escape with a row's delete confirmation open closes only the confirmation. The world overlay's exit listener is a window CAPTURE listener, so `stopPropagation` in React cannot reach it. A row whose confirmation is open carries `data-escape-local="true"`; `useWorldContext`'s Escape guard skips a key whose target is inside an element with it (like it already skips text fields). After the confirmation closes, Escape exits in-context editing again. Tests: a window capture listener sees the key before React and the marker is present exactly while the confirmation is open (PatternPanel.test.tsx); the real hook ignores the key from inside the marker, and an integration test with the real PatternPanel and the real hook shows the confirmation closing without `onExitRequest`, and the next Escape exiting (useWorldContext.test.tsx).
2. **First list GET (S3).** Save as pattern is disabled, with a reason, while the first list GET is pending; commit re-checks it. A failed GET counts as settled (Save works, nothing late can overwrite). Tests: Save disabled until a slow first GET resolves; a pattern created after that sits in the list with the loaded ones; a failed list leaves Save enabled.
3. **Library guard (S3).** `isPatternLibraryFile` rejects a pattern whose name is not equal to its trim or is not 1-64 characters, and a library with duplicate ids or duplicate names (case-sensitive: the create/rename rule in `patternRoutes.ts` `checkedName` and the create duplicate check). Corrupt-file behaviour is unchanged: every route answers 409 and never rewrites the file. Tests: guard unit cases (core) and the route 409 matrix, GET/POST/PATCH/DELETE with bytes untouched (server).

