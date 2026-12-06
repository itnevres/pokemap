# Task 14A-8: final review of Plan 14A (stamps and patterns)

- Scope: all merged 14A work on master `e292cc6` (PRs #86 #87 #88 #89 #91 #92 #94 #95) plus the 14A-7 live report (PR #96, docs only), against spec S1-S18, B1-B11 and the Acceptance lists.
- Reviewer: GPT Astra (`gpt-6-astra`, Codex, read-only, static: no tests run), chosen by the user; Claude Opus not needed (Astra succeeded). Raw reply: [14a-8-astra-raw.md](14a-8-astra-raw.md). The conductor (standby-a / h-14a-8) verified every finding against the code and re-graded severity; both gradings are shown below.
- Review only. No source edited. Decisions: `OVERNIGHT\decisions-14a-8.md`.

## Verdict

**No blocking defect. One real functional bug (Escape in the pattern delete confirmation leaves world in-context editing), four edge-case bugs, three nits. 0 S1, 1 S2, 4 S3, 3 S4 open.** Ship-worthy as merged; fix the S2 before calling the plan closed. All eight Acceptance items are met for the normal paths (static evidence plus the PR #96 live report; the 5977/1 gate failure is the known `engine.test` env failure).

## The #94 `canonicalTilesetPath` rewrite: equivalent

- Old: `posix.normalize(path.replace(/\\/g, "/"))`. New: pure-string loop (`packages/core/src/blockEdit/canonicalTilesetPath.ts:8`).
- Astra read it as behaviour-preserving; its own test uses the old expression as oracle (4,000 generated strings, `canonicalTilesetPath.test.ts:5`).
- Conductor differential fuzz (not in the repo): every string of 0-6 tokens from `a b .. . "" / \ ... a.b` (597,871 inputs, including rooted, trailing-slash, `..` past root, empty) compared against `posix.normalize`: **0 mismatches**. Callers (`blockEdit/*`, `project.ts`, `gbc/project.ts`, `gbc/load/tileset.ts`, server edit routes) get identical output, so the block editor is unaffected.

## Findings (verified, most severe first)

Format: `[severity] file:line`, spec ref, what and repro. "Astra" = severity Astra gave.

1. **[S2, Astra S2] `packages/ui/src/shared/PatternPanel.tsx:200`** (S18, B8, Escape constraint; plan Global Constraints "Escape must coexist with the capture-phase listeners"). Escape on an open delete confirmation calls `event.stopPropagation()` in React's bubble phase. `useWorldContext.ts:118` listens on `window` in the CAPTURE phase, which runs first, and skips only for `defaultPrevented`, an open context menu, an `[aria-modal="true"]` node or a text field. The confirmation is a plain `<span>` (PatternPanel.tsx:279), so none of those hold. Repro: in-context world editing, focus a pattern row, press Delete (confirmation shows), press Escape: `onExitRequest` fires (leaves in-context editing) and the confirmation also closes. The code comment at :198 shows the author believed `stopPropagation` was enough. The unit test (`PatternPanel.test.tsx:375`) installs only a bubble listener, so it cannot see the order. Static finding, not reproduced live. Fix sketch (not applied): mark the confirmation as modal-like for the guard (or call `preventDefault` in a capture handler on the panel), and make the test use a window capture listener.
2. **[S3, Astra S3] `packages/ui/src/shared/PatternPanel.tsx:113`** (Task 14A-6, Acceptance 4). Save is enabled while the first list GET is pending; `create` appends (`:158`) but the late GET then does `setPatterns(items)` and replaces the array. Repro: slow first GET returning `[]`, create "House", deliver the GET: "House" vanishes from the list until remount, though it is on disk. The duplicate-name check also runs on an incomplete list in that window (the server still refuses duplicates with 409). The live report saw the same slow list on a loaded CPU (Observation 1).
3. **[S3, Astra S2] `packages/ui/src/gbc/GbcMetatilePalette.tsx:162`** (S16, Acceptance 6). Only a metatile button's `mouseup` clears `dragStart`. Release in the padding outside the cells leaves the anchor set; a later press outside any cell plus release over another cell selects a rectangle from the stale anchor. Any press on a cell resets it, so the window is narrow. The GBA palette uses the same handler shape (`components/MetatilePalette.tsx:214`), so this is parity with the model, not a GBC regression. Graded S3.
4. **[S3, Astra S1] `packages/core/src/world/patterns.ts:112`** (S6, S15, B7). The guard checks types but not unique ids, unique names, or trimmed 1-64 names. Repro: hand-edit a library with two patterns `id:"same"`; GET accepts both; DELETE/PATCH `/api/patterns/same` hits the first and rewrites the file (`patternRoutes.ts:200,215`). The routes never create such a file (UUID ids, name rule on create/rename), so it needs a hand edit of the committed file. Graded S3, not S1: no data loss beyond what the user's own hand edit set up.
5. **[S3, Astra S2] `packages/core/src/world/patterns.ts:69`** (B4, S10). GBA cell ranges are hard-coded 1023/3/15; `engineProfile` makes the masks configurable (`config/engine.ts:87`). Repro: a project whose cfg sets a wider collision mask and a cell with collision 4: Save returns 400. B4 says "the existing GBA block types' ranges" and those are the default 10/2/4-bit fields; the subject and every supported base use them. Latent only for forks with custom masks.
6. **[S4, Astra S2] `packages/server/src/patternRoutes.ts:146`** (S17). `jsonBody` caps a request at 16 MiB (`http.ts:4,87`). A GBA cell is about 44 bytes of JSON, so a capture of roughly 600x600 cells or more answers 413. S17 says "no cap", but real GBA/GBC maps are far smaller (the live report's largest was 30x39). Note it in the spec or raise the limit for this route if ever needed.
7. **[S4, Astra S2] `packages/core/src/world/patterns.ts:163`** (S9). Path comparison keeps case, so `gfx/tilesets/Johto/m.bin` vs `.../johto/m.bin` is incompatible. The plan's Review Focus 2 text names `\` vs `/`; the "case-of-path" words are ambiguous. Both sides come from one project's own resolver, so the spelling cannot differ in practice. No change recommended; folding case in the shared canonicalizer would be the riskier move (Astra says the same).
8. **[S4, Astra S3] `packages/core/src/world/patterns.ts:55`** (B4). `split` check accepts a `Date` or `Map` passed straight to the exported guard (`isJsonValue` does not check prototypes). Cannot come from `JSON.parse`, so only an API-contract gap.

## Checked and fine (Astra, spot-checked by the conductor where noted)

- S1/S10 capture contents: `gba/mapSurface.tsx:138` three fields, `gbc/mapSurface.tsx:236` id only; events never captured.
- S3 clipping, negative origins, no input mutation, GBC never gains `collision`/`elevation` (`core/src/edit/paint.ts:90`, `gbc/edit/paint.ts:11`); flood fill unchanged (`paint.ts:132`).
- S6/B9: `pokemap/patterns.json`, `writeFilesAtomically` (`patternRoutes.ts:109`), strict UTF-8, corrupt/truncated/wrong-version refused on every route, bytes unchanged (read first on every route incl. GET). Conductor read the whole module: create/rename run read-check-write synchronously after body collection, so no same-process race; client `id`/`createdAt` ignored; own-name rename allowed; case-sensitive uniqueness.
- S7: no fingerprints. S2: incompatible rows disabled with a reason, family mismatch included.
- S11/B10/trap 7: pattern routes are CRUD only; placement uses the paint routes, `refuseUnsavedBlockRefs` intact (`gbaEditRoutes.ts:136`, `gbcEditRoutes.ts:219`), one undo command per stroke (live report check 6 agrees).
- S12/B11: the Dropper-then-Pencil quirk did not reproduce (14A-4 ledger, 14A-7 gap 1); capture-to-brush-to-Pencil covered by `mapKeyboardFamilies.test.tsx:95`.
- S13/B5: capture state local to `MapSurface` (`:71`), outside release commits once; S14 ghost clipped (a footprint outline, no tile art; tests accept it).
- S8/B1/B2/B3/B6: exact label `Map canvas, cell X,Y` (`MapSurface.tsx:489`), clamped cursor, Ctrl+Arrow pans without moving the cursor (map and `WorldSurface.tsx:674`), modifier and key-repeat guards, Escape coordination (`mapKeyboard.ts:51`), focus transfer to a remounted canvas (`:111`). The live report confirms the same on both families.
- CI change keeps the serial suite and skip-count check (`ci.yml:63`); no git use by the product (D33).

## Acceptance

| # | Item | Status |
|---|---|---|
| Plan 1 / spec 1 | Capture, save, reselect, place, reject incompatible, undo | Met (static + live report) |
| Plan 2 / spec 7 | Canvas focus, accessible name, keyboard painting, focus restore | Met (static + live report); finding 1 is a PatternPanel Escape edge, not the canvas |
| Plan 3 / spec 8 | Live acceptance on scratch clones, both families | Met per PR #96 (gate 5977 pass / 1 known env fail; typecheck and UI build pass; both scratch builds pass) |
| Spec 2, 3, 4 | Capture gesture; storage and corruption; compatibility filtering | Met for normal paths; edge notes in findings 2, 4, 5, 7 |
| Spec 5 | Placement clipped, one-step undo/redo | Met |
| Spec 6 | GBC palette parity | Met; finding 3 is an edge |

## Not verified

No tests, typecheck, build or live run in this review (Astra read-only; conductor ran only the fuzz). Finding 1 needs a live check in in-context world editing to be called reproduced. Astra's note stands: rapid double-submit, cross-process writers, screen-reader announcements and native focus timing were not exercised.
