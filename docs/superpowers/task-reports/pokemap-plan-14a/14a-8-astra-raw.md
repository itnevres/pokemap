The feature largely follows Plan 14A, but I would not approve it unchanged: the persisted-library guard accepts ambiguous identities, several UI boundary cases fail, and compatibility/size handling misses explicit requirements. The canonical-path rewrite appears behavior-preserving, and placement retains the existing paint guards and undo pipeline. This was a read-only review: no files changed and no tests, typechecks, builds, or live checks ran.

## Findings

1. **[S1] `packages/core/src/world/patterns.ts:117` — Invalid library identities and names survive validation.**  
   **Refs:** S6, S15, B7; saved-pattern identity contract.  
   The guard checks ID/name types at line 90 but never enforces unique IDs, unique names, or trimmed 1–64-character names.  
   **Repro:** hand-edit two otherwise valid patterns with `id: "same"` and different contents. GET accepts both. DELETE `/api/patterns/same` deletes the first entry (`packages/server/src/patternRoutes.ts:200`); PATCH similarly renames the first (`:215`). The library is rewritten instead of refused, and the second entry cannot be addressed independently. Empty, overlong, and duplicate names also pass read validation.

2. **[S2] `packages/core/src/world/patterns.ts:69` — GBA validation assumes default block masks.**  
   **Refs:** B4, S10; Acceptance 2–3.  
   The guard hardcodes metatile/collision/elevation maxima of 1023/3/15, although supported engine profiles configure those masks (`packages/core/src/config/engine.ts:87`) and the decoder uses them (`packages/core/src/load/blocks.ts:10`).  
   **Repro:** configure collision mask `0x1c00` and elevation mask `0xe000`; capture a valid cell with collision 4. Saving returns 400 at `packages/server/src/patternRoutes.ts:176`, despite the cell being valid in that project.

3. **[S2] `packages/core/src/world/patterns.ts:163` — Case-only path differences fail compatibility.**  
   **Refs:** S9; plan Review Focus 2.  
   Normalization preserves case, followed by strict string equality.  
   **Repro:** saved GBC path `gfx/tilesets/Johto/metatiles.bin`, open path `gfx/tilesets/johto/metatiles.bin` → incompatible primary tileset, including on Windows where both can identify the same file. The plan explicitly requires case-of-path spelling equivalence. This is a pattern-compatibility issue; changing the shared canonicalizer’s established behavior indiscriminately would introduce a separate risk.

4. **[S2] `packages/ui/src/gbc/GbcMetatilePalette.tsx:162` — Releasing outside leaves a stale drag anchor.**  
   **Refs:** S16; Acceptance 6; brief item 10.  
   Only a metatile button’s mouseup commits or clears `dragStart` (`:163–166`). There is no outside-release/cancellation handler.  
   **Repro:** press tile 1, drag across tile 6, release in padding → no selection and anchor 1 remains. Subsequently press outside the palette and release over tile 6 → the stale rectangle can be selected unexpectedly.

5. **[S2] `packages/ui/src/shared/PatternPanel.tsx:200` — Delete-confirmation Escape also requests leaving world editing.**  
   **Refs:** S18, B8; Escape coordination constraint.  
   The panel stops propagation in React’s bubble phase. `packages/ui/src/shared/useWorldContext.ts:118` already handles Escape on window capture. Its blocking predicate covers context menus, not this confirmation (`packages/ui/src/canvas/WorldSurface.tsx:144`).  
   **Repro:** enter in-context world editing, focus a pattern row, press Delete then Escape → the world exit request fires before the confirmation cancellation. The regression test installs only a document bubble listener (`packages/ui/test/shared/PatternPanel.test.tsx:375`), so it misses the real ordering.

6. **[S2] `packages/server/src/patternRoutes.ts:146` — Saving imposes an implicit pattern-size ceiling.**  
   **Refs:** S17; Acceptance 2–3.  
   `jsonBody` uses the shared 16 MiB request limit (`packages/server/src/http.ts:4`, `:87`).  
   **Repro:** POST a valid 1024×1024 GBA pattern containing zero-valued three-field cells → its JSON exceeds 16 MiB and receives 413. The shape guard accepts those dimensions, and the layout loader imposes no corresponding cap (`packages/core/src/load/layouts.ts:30`). Thus sufficiently large map-sized captures cannot be saved. Actual capture/rendering at that size remains unverified.

7. **[S3] `packages/ui/src/shared/PatternPanel.tsx:113` — A late initial list response can hide a successful save.**  
   **Refs:** Task 14A-6; Acceptance 4; stale-list review requirement.  
   Save is enabled while the initial list is pending (`:298`). Create appends the returned pattern (`:158`), but the pending list subsequently replaces the entire array.  
   **Repro:** delay the initial GET containing `[]`; create “House” and receive success first; then deliver the GET → House disappears until remount/reload, although it exists on disk. Client-side duplicate checking also lacks the complete library during this interval.

8. **[S3] `packages/core/src/world/patterns.ts:55` — The split guard does not enforce plain JSON objects.**  
   **Ref:** B4.  
   Object validation checks enumerable values without checking the prototype/type.  
   **Repro:** an otherwise valid GBA library with `split: new Date()` or `new Map()` passes the exported guard. These values cannot originate directly from JSON parsing, so this is a core API contract gap, not a demonstrated HTTP/file exploit.

## Checked and fine

- **Canonical-path rewrite:** `packages/core/src/blockEdit/canonicalTilesetPath.ts:8` preserves the old `posix.normalize` algorithm’s separator, case, parent-segment, absolute-path, trailing-slash and empty-string behavior. No regression found across its block-editor, project, loader, server and pattern callers.
- **Canonical-path tests:** `packages/core/test/blockEdit/canonicalTilesetPath.test.ts:5` uses the actual old expression as its independent oracle, including fixed cases and 4,000 generated strings.
- **S1/S10 — capture contents:** `packages/ui/src/gba/mapSurface.tsx:138` captures exactly three GBA fields; `packages/ui/src/gbc/mapSurface.tsx:236` captures only metatile IDs. Events are excluded.
- **S3 — clipping and generic painting:** `packages/core/src/edit/paint.ts:90` clones inputs, clips all four edges and handles negative origins; NaN origins select no stamp cell. GBC’s explicit key list prevents added collision/elevation fields (`packages/core/src/gbc/edit/paint.ts:11`).
- **Unification:** `packages/core/src/edit/paint.ts:132` preserves four-connected flood-fill behavior and original-grid connectivity. No valid-family behavior regression found.
- **S4/S5/S18/B8 — ordinary library UI:** `packages/ui/src/shared/PatternPanel.tsx:125` implements create, rename and confirmed delete; inline naming, arrow navigation and Enter loading are present. Exceptions are findings 5 and 7.
- **S6/B9/D23 — storage/routes:** `packages/server/src/patternRoutes.ts:90` rejects malformed UTF-8/JSON, truncation, wrong versions and invalid cell shapes. Writes use `writeFilesAtomically` at `:109`, with the fixed `pokemap/patterns.json` path.
- **Request boundaries:** `packages/server/src/patternRoutes.ts:148` performs synchronous read/check/write after body collection, preventing same-process create races. Names compare case-sensitively; own-name rename is allowed; client IDs are ignored in favor of UUIDs. IDs/names never determine filesystem destinations.
- **Shape safety:** `packages/core/src/world/patterns.ts:68` rejects extra cell keys, GBC collision/elevation, invalid numeric fields and dimension mismatches. Declared huge dimensions do not cause dimension-based allocation. No prototype-pollution assignment path found.
- **S7 — no fingerprints:** `packages/core/src/world/patterns.ts:15` stores cells and tileset metadata without block fingerprints.
- **S9 — resolved identity and split:** `packages/server/src/gbaReadRoutes.ts:105` and `packages/server/src/gbcRoutes.ts:187` supply resolved metatile paths, including aliases. GBA split comparison is structural; GBC ignores split (`packages/core/src/world/patterns.ts:124`). Case handling is finding 3.
- **S2 — incompatible visibility:** `packages/ui/src/shared/PatternPanel.tsx:42` disables incompatible patterns with reasons, including explicit family mismatch.
- **S11/B10 — placement safety:** pattern routes contain only library CRUD. Standard paint still calls `refuseUnsavedBlockRefs` in `packages/server/src/gbaEditRoutes.ts:136` and `packages/server/src/gbcEditRoutes.ts:219`; completed strokes push one undo command at `:206` and `:395`, respectively.
- **S12/B11 — Dropper quirk:** `docs/superpowers/task-reports/pokemap-plan-14a/task-14a-4-ledger.md:21` records pre-implementation live investigation and no reproduction. Capture-to-brush-to-Pencil integration is now covered in `packages/ui/test/canvas/mapKeyboardFamilies.test.tsx:95`.
- **S13/B5 — local capture ownership:** `packages/ui/src/canvas/MapSurface.tsx:71` keeps capture/cursor state local; release normalizes bounds, preserves single-cell picking and clears capture before publishing (`:367`). Outside-release and non-primary-release handling are present.
- **S14 — footprint preview:** `packages/ui/src/canvas/MapSurface.tsx:169` clips a translucent footprint and follows pointer/view changes or the keyboard cursor. It displays no tile artwork; existing tests explicitly accept the footprint interpretation.
- **S8/B1/B2/B3/B6 — canvas keyboard:** `packages/ui/src/canvas/MapSurface.tsx:433` implements clamped/revealed cursor movement, Ctrl+Arrow panning, tool activation, modifier/repeat guards and Dropper-only Shift selection. The exact label is at `:489`; world panning is at `packages/ui/src/canvas/WorldSurface.tsx:674`.
- **Canvas Escape/focus:** `packages/ui/src/canvas/mapKeyboard.ts:51` coordinates capture-phase Escape ownership; `:111` transfers pending focus restoration to a remounted canvas. Context-menu and dialog return paths are present.
- **B7/S15 — request/UI naming:** `packages/server/src/patternRoutes.ts:60` and `packages/ui/src/shared/PatternPanel.tsx:80` enforce trimmed 1–64-character names and duplicate refusals for normal operations. Persisted-library validation remains finding 1.
- **S16 — ordinary palette selection:** `packages/ui/src/gbc/GbcMetatilePalette.tsx:103` handles row-major/reverse selection; labelled native buttons preserve keyboard single-cell picking. Outside release is finding 4.
- **CI/D33:** `.github/workflows/ci.yml:63` retains the full serial suite and explicit skip-count enforcement. No product git invocation introduced; the process runner at `packages/mcp/src/runCli.ts:24` launches the CLI through Node.

## Could not verify

Acceptance status below distinguishes static evidence from execution:

| Acceptance | Status | Evidence / limitation |
|---|---|---|
| 1. Generic paint/fill | **Met by static inspection** | Shared implementations and family-key handling; tests not executed. |
| 2. Capture and save | **Not fully met** | Normal capture paths present; configured GBA ranges and large saves fail, findings 2/6. |
| 3. Safe pattern storage | **Not fully met** | Atomic writes and syntactic corruption refusal present; semantic library corruption accepted, finding 1. |
| 4. Compatibility filtering | **Not fully met** | Disabled reasons/family checks present; path-case mismatch and list race, findings 3/7. |
| 5. Placement and one-step undo/redo | **Met by static inspection** | Existing paint guards and stroke history retained; live report records successful placement/undo. |
| 6. GBC palette parity | **Not fully met** | Normal selection works structurally; outside release fails, finding 4. |
| 7. Canvas keyboard/focus | **Met by static inspection** | Required canvas paths present; native event timing and assistive-technology behavior not independently exercised. |
| 8. Live acceptance/all checks pass | **Not met literally; not independently rerun** | Branch-only report records **5,977 passed / 1 failed / 317 files**, passing typecheck/UI build and both scratch subject builds. The failure is identified there as the known engine-profile environment failure. |

The supplied live report supports ordinary capture/save/reload/place/rename/delete workflows on both families, but does not establish the race and boundary cases above. Rapid double-submit behavior, cross-process writers, actual maximum-size capture, screen-reader announcements and native focus timing remain unverified. No separate artwork-preview requirement was found, so the footprint-only ghost is not classified as a confirmed defect.