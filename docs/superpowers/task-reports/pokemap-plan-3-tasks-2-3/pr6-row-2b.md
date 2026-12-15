# Plan 3 Tasks 2-3: row 2b (GBA map header edit op and route)

Tier: High (save/session ownership, a wrong write would not be caught automatically). Spec: H1, H2, H6, row 2b.

## Changes
- `core/load/maps.ts`: `MapData.header` (`MapHeader`, keyed by the JSON names; the ten scalars; a key absent from the file or of the wrong type reads `undefined`), `HEADER_KEYS`.
- `core/edit/header.ts`: `setHeaderField(session, key, value, options)`. Validates first (`UNKNOWN_KEY`, `KEY_ABSENT` never adds a key, `BAD_VALUE`, `UNKNOWN_CONSTANT` with closest matches; the file's own out-of-list value stays selectable), then stages one `jsonEdits` entry `{ path: [key], value }`, replacing an earlier edit on the same path; setting the original value removes the edit. `session.map` is replaced, never mutated, and the four legacy camel fields stay in sync. `isDirty` is left to the command stack (one dirty rule).
- `server/headerRoutes.ts` + `gbaHeaderOps.ts`: `GET|POST /api/edit/:name/header`, family-injected like the encounter routes (D23a/b), mounted in the GBA hub beside the encounters route. One POST = one undo step; a no-op or refused POST leaves no dirty flag, undo step or open session. No ownership check: `map.json` belongs to one map (the spec's `requireSharedFileOwnership` is for shared files). Header option lists are cached per handler. Save uses the existing `commitSave` (`jsonEdits`); `forgetMap` in the commit `finally` already refreshes `GET /api/map/:name` (tested).
- Existing tests changed only to add `header: {}` to `MapData` literals (2 core, 11 UI files).

## Process note
Sonnet implementer (free chain skipped: 3d lessons). Opus review (`rev-2b-opus.md` in the p3-2b notes folder): no S1/S2, six S3. Fixed: weak malformed-body route test, vacuous inherited-name `KEY_ABSENT` test (now pollutes `Object.prototype`, so `in` fails it), second dirty rule removed, wrong cache-alias comment, new files committed LF (repo is CRLF; committed CRLF now).

**Reverted in review fix round:** the implementer added `staleMapJsonRefusals` (refuse a plan when `map.json` changed on disk since the session opened) and wired it into the hub's plan route. It broke the pinned test `saveFingerprint.test.ts` "rejects an outside map.json edit with 409" (an outside edit is meant to give `PLAN_CHANGED` and a fresh fingerprint), so it was removed. **Open gap, pre-existing and not 2b's scope:** staged `jsonEdits` splice into the session's `originalMapJson`, so an outside `map.json` edit made after the session opened is overwritten once the user re-confirms the new plan. Needs a design decision (refuse vs re-base); worth a follow-up row.

## Evidence
- Mutations 10/10 caught (`mutation-2b.md` in the p3-2b notes folder): edit not de-duplicated by path, key added when absent, undo snapshot misses `jsonEdits`, value written to the wrong key, set-back-to-original keeps the edit, legacy field not synced, cached map mutated in place, `KEY_ABSENT` via `in`, file's own value refused, `UNKNOWN_CONSTANT` skipped.
- Targeted run (eslint clean, typecheck pass): `header.test.ts`, `headerRoutes.test.ts`, `saveFingerprint.test.ts`, `encounterRoutesGba.test.ts` pass; `gbcAddEventRoutes.test.ts` had 5 `TestTimeoutError: 8000ms` failures under a loaded machine (GBC add-event flows, untouched by this change).
- Full gate: see the PR description for the final count.
- Not covered: UI (row 2d), GBC header (row 2c, after Plan 14C), a staged `region_map_section` feeding linked-sign refresh at save time (untested interaction noted by the reviewer).
