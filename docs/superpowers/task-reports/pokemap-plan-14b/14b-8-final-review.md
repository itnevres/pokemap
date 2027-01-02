# 14B-8: final review of terrain painting

Tier: High. The reviewed code writes map files, and a repair that is wrong by one cell still looks plausible.

Scope: Plan 14B as merged at `996c074d`, both families, from the brush file to the saved map. The review read the code as
a whole and looked hardest at the places where tasks meet. Points settled in the earlier reviews are not reported again.

**Result: no S1. One S2, reproduced and fixed in this pull request. Four S3 and two S4 are listed, not fixed.**

## Findings

### S2-1. A brush whose block no longer exists stays usable (fixed)

- Where: `packages/ui/src/shared/TerrainPanel.tsx` (`usable` and the row state), which called `validateBrush` without
  the block count, and `packages/server/src/gbaEditRoutes.ts` (terrain branch), which passed only the upper bound.
- Ruling broken: T18, "a block id beyond the tileset's saved count ... is listed, disabled, with the reason".
- Scenario, GBC: `johto` has 128 blocks. Use "Save as new" in the block editor to append block 128, give it to a brush as
  the centre, save the brush, then Discard the map. The panel still offers the brush and the canvas previews its cells,
  but every click is refused with a 409.
- Scenario, GBA: the same steps on a primary tileset that holds fewer blocks than the split. Here the hub accepted the
  stroke and wrote an id that no tileset holds. The save guard (`guardLayoutSave`) then refuses the whole map until the
  stroke is undone, so no file is damaged. That is why this is S2 and not S1.
- Relation to 14B-4: its ledger accepted the primary gap as a design choice. It did not consider that an appended and
  discarded block gives a user an ordinary way into it.
- Fix: `validateBrush` also takes the primary tileset's count and the split. The panel gets the map's live counts, from the
  same source as the palette, and the GBA hub passes the primary's count. One rule now decides on both sides.

| Test | Failed before the fix with |
| --- | --- |
| `core/test/terrain/library.test.ts` "a block id in the gap between a short primary tileset and the split" | no reasons returned |
| `server/test/terrainPaint.test.ts` "5g. GBA: a block id between a short primary's count and the split -> invalid" | 200 instead of 409 |
| `ui/test/canvas/terrainTool.test.tsx` "the rail: a brush with a block the tileset no longer has is disabled, and follows the session's live count" (GBA and GBC) | the row had no reason |

### S3, listed

- **S3-1. One malformed brush can still block the whole library.** `packages/core/src/terrain/library.ts`,
  `isTerrainBrush`. Input: a hand-edited or badly merged file in which one brush has no `255` role, or has a role key
  such as `"3"`. Every library route answers 409 and no brush can be used. T18 names both cases as "listed, disabled",
  while the 14B-3 task text and its tests require the file guard to reject them, so the two documents disagree. The app
  never writes such a file. Reproduced by the existing test "a brush with a non-canonical role key". Needs a ruling.
- **S3-2. Editing a brush of another tileset shows the wrong pictures.** `packages/ui/src/shared/TerrainPanel.tsx`, the
  Edit button. Input: open a map on tileset B, choose Edit on a greyed-out brush of tileset A, assign a palette block. The
  thumbnails and the palette come from B, but the stored number is used on A. Found by reading; not reproduced in the app.
- **S3-3. A map switch drops an unsaved brush without asking.** The panel is keyed by map name in
  `MapEditingWorkspace.tsx` and `GbcMapEditing.tsx`. Input: fill in part of the role table, then click another map. Found
  by reading; not reproduced in the app.
- **S3-4. A brush changed elsewhere previews with its old roles.** `TerrainPanel.tsx` lists the library once per mount,
  while the hub reads the file on every request. Input: edit the brush in a second tab, then hover in the first. The
  hover shows the old shape and the click paints the new one. Found by reading; not reproduced in the app.

### S4, listed

- **S4-1. The event notice can name an event whose cell ended unchanged.** `packages/ui/src/canvas/useTerrainNotice.ts`
  adds up `changed` per request. A cell that one request changes and a later one in the same stroke changes back is still
  counted. Not reproduced.
- **S4-2. A refused stroke names the brush by its id.** The hubs answer `brush <uuid>: ...`, which the error banner shows
  as it is. The fix above makes this message rarer.

## Checks the card asked for

| Check | Answer | Evidence |
| --- | --- | --- |
| Preview and hub paint the same cells, at map edges and with missing roles | Yes | Both call `applyTerrain`. New server test "11. map edges, a centre-only and a partial brush, over events ..." compares the whole grid after every request, both families. The edge shapes have their own hand-made oracle in `core/test/terrain/apply.test.ts` |
| The unsaved-block guard covers every cell the repair writes | Yes | Both hubs pass the ids of `result.changed`. Server test 3; the mutant "targets only" fails it in both families |
| One undo step, and redo gives the same grid, also over events | Yes | Server tests 1, 2 and 11. Test 11 covers cells that hold events and compares the event data as well |
| GBA writes collision and elevation from the role, GBC writes block ids only | Yes | Server test 8, both families |
| A broken brush blocks that brush only | Yes for an erase block that is a member, a wrong tileset and a missing block (after S2-1). No for a missing centre or an unknown role key: see S3-1 | Server tests 5a to 5g; `TerrainPanel.test.tsx` |
| A broken or newer brush file is never overwritten | Yes | `terrainRoutes.test.ts` "GET, POST, PUT, PATCH and DELETE answer 409 and the bytes never change", which includes version 2 |
| `core/src/terrain/` imports nothing from `node:*` | Yes | `core/test/terrain/browserSafe.test.ts` walks the module graph |

Map resize was checked as a possible seam. The preview takes its width from the map payload and the hub from the session.
They agree today because resize exists only in core and no route or screen uses it. The card that connects resize has to
keep the two equal, otherwise the preview will be drawn on the wrong rows.

## Acceptance of the plan

| Item | Met | Shown by |
| --- | --- | --- |
| The phase-one shapes and erase repairs work in both families with brushes built in the editor, and missing shapes use the nearest role | Yes | `live-acceptance-gbc.md` (pond, erased middle, inner corners fall back, path), `live-acceptance-gba.md`, `resolve.test.ts` |
| A stroke and its repairs are one undo step, with a notice over events, and the preview shows the changed cells first | Yes | Server tests 1, 2 and 11; `terrainTool.test.tsx` "hover draws exactly the changed cells ..." and "an event under a repaired neighbour raises one notice ..." |
| GBA writes collision and elevation per role; GBC writes block ids only and shows collision read-only | Yes | Server test 8; `TerrainBrushEditor.test.tsx` |
| The scratch clones still build, no event is edited, and the notice has Undo | Yes | Build and byte-diff sections of both live-acceptance reports; server tests 4 and 11; the notice steps in `live-acceptance-gbc.md` |
| Live acceptance (14B-7) | Yes | Both live-acceptance reports |

## Mutation checks

The unchanged code passed 153 of 153 tests in the three files. Each mutant was then run alone.

| Mutant | Failing test |
| --- | --- |
| `id >= primary.count` to `>` | the library gap test |
| `id < primary.split` to `<=` | the library gap test |
| GBC ignores the session's live count | the rail test (GBC) |
| GBA ignores the session's live count | the rail test (GBA) |
| The tool ignores the counts | the rail test (both) |
| The GBA hub does not pass the primary's count | server 5g |
| The guard sees the targets only, GBC | server 3 (GBC) |
| The guard sees the targets only, GBA | server 3 (GBA) |
| Cells outside the map count as land | two edge tests in `apply.test.ts` |

## Live check

Real app, headless Playwright, on a scratch copy of the GBC subject with a hand-written library, map `Route39` (`johto`).
The brush with block 128 was greyed out with "block 128 is past the tileset's 128 saved blocks", and a click on the map
with it sent no request. The good brush sent begin, apply and end, and Undo became available. The GBA screen was not
checked live; the rail test covers it through the real workspace.

## Gate

Gate at `ae25d0bb`: lint pass, typecheck pass, affected tests in three shards: 871 + 643 + 612 pass, 4 fail in shard 1, 78 files.
The private GBA corpus tests ran and did not skip. Both subject repositories are unchanged. The CI result is on the pull request.

The four failures in shard 1:

- `GbcMapEditing.test.tsx` "choosing a brush marks it selected ...": caused by this change. The fixture's erase block was 6 in a
  tileset of 6 blocks, which the new rule refuses. The fixture now uses block 4, and the file passes.
- `BlockEditorDialog.test.tsx` "keeps invalid numeric text visible without sending it": passed in a later run of three files.
  It is not in the list of known flakes, and this change does not touch the block editor.
- Two cases in `gbcAddEventRoutes.test.ts`: 8 second timeouts. RESUME.md lists this file as a known flake that also fails on
  bare `master`. Two cases still timed out in each of two later runs on this machine, and not always the same two.

The card's own test list: 812 pass, 0 fail, 33 files.

## Count and follow-ups

S1: 0. S2: 1 (fixed). S3: 4. S4: 2.

1. S3-1: rule whether a brush without a centre, or with an unknown role key, blocks the file or only itself.
2. S3-2: hide Edit, or the block assignment, for a brush of another tileset.
3. S3-3: ask before a map switch drops an unsaved brush.
4. S3-4: reload the brush list when the window gets focus, or when a stroke is refused.
5. S4-1 and S4-2: count only cells that differ at the end of the stroke, and use the brush name in refusals.
6. For the card that connects map resize: keep the preview's width and the session's width equal.
