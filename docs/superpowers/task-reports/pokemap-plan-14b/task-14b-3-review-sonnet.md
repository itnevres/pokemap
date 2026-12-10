REVIEW: APPROVED

Task 14B-3, diff `0abf871b..HEAD`. Read-only review; nothing was run. No blockers, no should-fix, 6 nits.

## Brief compliance (all met)

- `TERRAIN_LIBRARY_PATH`: packages/core/src/config/paths.ts:6, placed next to `PATTERN_LIBRARY_PATH`.
- Helpers exported unchanged: patterns.ts `isObject`, `isIntegerIn`, `isJsonValue`, `hasExactlyKeys`.
- `isTilesetTieCompatible` (patterns.ts:155-189) keeps the exact logic. Only the noun differs in the three sentences. `isPatternCompatible` is a one-line call passing "pattern", so the pattern sentences are identical.
- Guard (library.ts:22-103):
  - Brush fields: id non-empty; name equal to its trim, length 1-64; family; tilesetFiles; `createdAt` finite.
  - Split: GBA needs a present, non-null, JSON-clean split. GBC needs `split === undefined`.
  - Roles: a non-array object whose every key is exactly `String(m)` for a canonical `m` (library.ts:28-33), with "255" required. Cells use `hasExactlyKeys`, with ranges 0-1023 / 0-3 / 0-15 for GBA and 0-255 for GBC. `extraMembers` entries and the erase cell are range-checked per family.
  - Library: ids and names are distinct across brushes. The whole check sits in try/catch.
  - Edge cases: `__proto__`, "constructor" and "07" keys are rejected by the canonical-key test, and `JSON.parse` makes `__proto__` an own key that `Object.keys` sees, so it is caught. NaN and Infinity fail `isIntegerIn` and `isFinite`. `-0` passes as 0 and serialises to `0`, which is harmless.
- `validateBrush` (library.ts:90-120): strings and order match the brief (centre, unknown keys, erase-is-member, then block-count reasons only when `blockCount` is a number, distinct and ascending).
- `isBrushCompatible` delegates with noun "brush".
- `terrainRoutes.ts`:
  - GET, POST, PUT, PATCH and DELETE use the specified status codes.
  - Anything else returns false and sends nothing. The checked cases are `GET /<id>`, a trailing slash, and other methods.
  - The library is read on every request with a strict UTF-8 decode. `CorruptLibrary` is thrown before any write, so a corrupt file is never rewritten.
  - POST builds the brush from named fields only, assigns the id and `createdAt` on the server, and trims the name. PUT replaces only roles, extraMembers and erase through the spread, so id, name, family, tie and `createdAt` are kept.
  - Validation, the library guard and `validateBrush` all run before `writeLibrary`. Read and write are synchronous with no await between them, so there is no TOCTOU window. `writeFilesAtomically` also re-checks `before`, and it cleans its temp files.
  - A malformed percent-escape in the id returns 400 for PUT, PATCH and DELETE.
- `loadBrushForMap` order is corrupt, missing, family, compat, invalid, ok. It never writes.
- Mounts: index.ts:117-119 and :397-398, gbcRoutes.ts:389-391 and :555-556. They sit beside `patternRoute`, with the call right after the pattern line, and nothing else in those files changed. http.ts:141 already allows PUT.

## Findings (all nits)

1. nit. packages/core/src/world/patterns.ts:149-165. The doc comment "Whether a saved pattern can be stamped onto the currently open map" now sits on the generic `isTilesetTieCompatible`. The new `isPatternCompatible` at :190 has no doc. Move or reword the comment. The `noun = "pattern"` default is also redundant, because the only pattern caller passes "pattern" and the brush caller passes "brush".
2. nit. packages/core/src/terrain/library.ts:10-12 against :15-19. `metatileIdMax()` exists, but `isRoleCell` hard-codes 1023 and 255 again. `isTerrainBrush` at :57 then uses `metatileIdMax` for `extraMembers`. Use one source.
3. nit. packages/server/src/terrainRoutes.ts:157, :161, :163, :235, :237 and :239. The cast `Record<string, { metatileId: number; collision?: number; elevation?: number }>` and the erase cell cast are written out three times. Use `TerrainBrush["roles"]` and `TerrainBrush["erase"]`. `isObjectBody` and `checkedName` are copy-pasted from patternRoutes.ts. `isObject` is now exported from patterns.ts, so `isObjectBody` can be dropped. A shared `checkedName(noun)` would be better still.
4. nit. packages/server/src/terrainRoutes.ts:278-290 (PATCH). It re-runs the library guard and `validateBrush` on a rename that changes only the name, which `checkedName` already validates. A hand-edited brush that passes the guard but fails `validateBrush` (for example, erase equal to a member) is listed disabled by T18, and a rename of it returns 400 with the validation reasons, which is confusing. Rename is a name-only operation, so skip `validateBrush` there. A PUT can still repair such a brush.
5. nit. packages/server/src/terrainRoutes.ts:137. `compatible.reason!` is unnecessary, since `!compatible.compatible` already narrows to the branch that has `reason`.
6. nit. packages/server/src/terrainRoutes.ts:115-135. `loadBrushForMap` lets a non-corrupt I/O error throw, and `TerrainLoad` has no "io" kind. The brief does not ask for one, so this is fine, but the 14B-4 apply routes must catch the throw. Add a one-line doc comment saying so.

Note: library.ts:2 mixes inline `type` and value imports in an unusual order, and the guard's `as TerrainBrush[]` cast on line 70 is unneeded. Neither is worth a change.
