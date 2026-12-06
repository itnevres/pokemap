# Task 14A-7: live acceptance of Plan 14A (stamps and patterns)

- Conductor cond-14a-7, branch cut from master `e292cc6` (all of 14A-1..14A-6, 14A-4b, 14A-4c merged).
- **Tier: Medium, evidence-only.** Reason: this task drives the real app and reports; defects are reported, not fixed; a wrong answer shows up in the app. Decisions: `OVERNIGHT\decisions-14a-7.md`.
- **Result: no defect found.** Every check passed in the family it applies to. Two accepted gaps verified (one is closed, see below). Four observations at the end, none a defect.

## Setup

- Scratch copies (D29: the real subject repos were never opened for writing): robocopy of `Pokemon Game\game` (GBA, pokeemerald family, 47,101 files) and `pokecrystal-PerfPlus` (GBC, 4,649 files) into this session's scratchpad, without `.git`, `build`, ROMs and logs.
- One hub from this worktree (`npx tsx packages/server/src/serve.ts <gba scratch>`), switched to the GBC copy with `POST /api/hub/open`; Vite dev server from this worktree on 5173. Headless Playwright (MCP tools), 1600x1000.
- A fetch spy recorded every non-GET request body to read the paint payloads.
- Subject repos before and after: `git status --porcelain` empty on both (see Gate section).
- Map geometry used: GBA NewBarkTown 30x39 with a 2-cell border, VioletCity and Route29 as other maps; GBC OlivineCity 20x18 with a 1-cell border, Route39, SproutTower1F and TinTower1F as other maps.

## Results, ten checks per family

| # | Check | GBA (NewBarkTown) | GBC (OlivineCity) |
|---|---|---|---|
| 1 | Capture with Dropper (mouse drag) | pass: brush "3x2 from 0x2B2" | pass: brush "3x2 from 0x18" |
| 2 | Save as pattern | pass: `pokemap/patterns.json` (not `.pokemap/`); cells carry `metatileId`, `collision`, `elevation`, two tileset files, `split` `{version:"hns",tiles:640,metatiles:640,pals:7}` | pass: cells carry `metatileId` only, one tileset file `data/tilesets/johto_metatiles.bin`, no `split` |
| 3 | Reload, see it listed | pass | pass (listed after a page reload, on OlivineCity and Route39) |
| 4 | Incompatible map: disabled with reason | pass: VioletCity row `aria-disabled`, "The secondary tileset differs: ... new_bark_town ... violet_city" | pass: SproutTower1F and TinTower1F, "The primary tileset differs: ... johto_metatiles.bin ... tower_metatiles.bin" |
| 5 | Place near each edge, clipped | pass: corner (29,38) sends one target; right edge (29,10) two; bottom (10,38) three; top, left and top-left unclipped six | pass: corner (19,17) one target; right edge (19,8) two; bottom (8,17) three; top-left six; mid six |
| 6 | Undo in one step | pass: one Undo leaves Undo and Save disabled; Redo restores, Undo again clean | pass: one Undo after each of the five placements left the map clean |
| 7 | Rename | pass: inline field, row renamed, focus back on the row; duplicate name refused inline ("already exists"), 65 characters refused ("between 1 and 64 characters") | pass: renamed, focus on the row |
| 8 | Delete | pass: confirmation "Delete pattern ...?", Cancel keeps both rows, Confirm removes one; file on disk matches (one pattern left) | pass: confirmation shown, Confirm empties the list; file is `{"version":1,"patterns":[]}`; focus goes to "Save as pattern" |
| 9 | GBC only: multi-block palette selection paints the stamp | n/a | pass: palette drag 0x22 to 0x27 gave "2x2 from 0x22" (pressed cells 34, 35, 38, 39); Pencil sent `stamp 2x2 ids=34,35,38,39` at (5,14), one Undo clean |
| 10 | Keyboard pass | pass (below) | pass (below) |

### Check 10 detail (both families unless noted)

- Tab from the last toolbar button lands on the canvas on the first press; accessible name `Map canvas, cell 0,0`, which follows the cursor (`cell 2,1` after Right, Right, Down).
- Arrows clamp at 0,0 (five Left and five Up from 2,1 stay at 0,0).
- `Ctrl+Arrow` pans the view (canvas pixel hash changes, label unchanged), and the reverse pans exactly back (hash equal to the start).
- `Enter` with Pencil paints at the cursor (GBA 3x2 brush: six targets at 3,2; GBC 2x2 brush: four targets); `Ctrl+Z` undoes it (clean) and focus stays on the canvas.
- Dropper: bare `Enter` picks one cell ("0x2C3" GBA, "0x2" GBC); `Shift+Right`, `Shift+Right`, `Shift+Down` then `Enter` captures "3x2 from 0x2C3" (GBA) and "3x2 from 0x2" (GBC); `Escape` clears a selection (next `Enter` picks a single cell).
- Rect (GBC): first `Enter` anchors, arrows move, second `Enter` commits one `rect` request (10,6)-(12,7); `Escape` cancels an anchor (no request); Bucket `Enter` sends one `bucket` request.
- Edit block (`K`, `Enter`): dialog opens on the cursor cell (GBA "Edit metatile $2CE", GBC the metatile dialog with OK, Save as new, Cancel). Closing by `Escape` (both), OK (GBC, no change, map stays clean) and Cancel (GBC) puts focus back on the canvas, same cell.
- Right-click context menu ("Edit block"), `Escape`: menu gone, focus on the canvas (both).
- GBA Add Event (14A-4c): Add Object bar, canvas focus, `Enter` opened "Add Object at (13, 9)"; `Escape` closed it and focus returned to `Map canvas, cell 13,9`. GBC has no Add Event bar in its toolbar (events come from the CLI), so this part is not applicable there.

## The two accepted gaps

1. **Capture-then-Pencil places the whole footprint: confirmed on both families.** GBA: Dropper capture, Enter on the pattern row, Pencil click at (18,28) sent `targets` 18..20 x 28..29 plus the 3x2 stamp and `origin`; GBC the same with a palette 2x2 and a captured 3x2. The S12 quirk ("Dropper then Pencil gave no stamp") does not reproduce.
2. **"Pencil with a multi-cell stamp sends `targets:[cell]` only" (14A-5 note): no longer true, the gap is closed.** The 14A-5 ledger line was written before 14A-4 landed. On current master every Pencil click sends the whole clipped footprint as `targets` (rows above), anchored at the clicked cell (stamp top-left), and it is clipped at the map edge. Nothing to fix; the 14A-5 note is stale.

## Defects

None found.

## Observations (not defects)

1. After a map switch the pattern list appeared up to about 2.9 s later while the test gate was loading the CPU (the list is fetched per map; first look at 700 ms showed it empty). Compatibility was right whenever the list was there. Not seen as wrong, may be worth a spinner or a "Loading" hint.
2. A Pencil click in the border ring of a GBA map (outside the 30x39 cells) paints nothing and sends nothing; expected.
3. The Add Event dialog shows "Loading event options..." for over a second on a loaded machine before the form appears; focus handling is unaffected.
4. After the last pattern is deleted `pokemap/patterns.json` stays as `{"version":1,"patterns":[]}` (valid, not removed). Fine for a committed file.

Screenshots in `task-14a-7-shots/`: `00` GBA loaded (no map), `01` NewBarkTown, `02` VioletCity with the pattern disabled and its reason (check 4), `03` first Pencil try (a click in the border ring, nothing painted), `04` GBA ghost clipped at the bottom-right corner (check 5), `06` GBA Dropper drag capturing 3x2 (check 1), `07` Edit block dialog opened with Enter on the cursor cell, `08` Add Object dialog opened with Enter (14A-4c), `09` rename then delete confirmation (checks 7 and 8), `10` GBC OlivineCity, `11` GBC palette 2x2 selection and the ghost clipped at the bottom-right corner (checks 5 and 9), `13` GBC keyboard `Shift+Arrow` marquee. Other results above were read from payloads, `aria-label`s and the files on disk, not from pictures.

## Gate and build check

Gate at e292cc6: 5977 pass / 1 fail / 317 files (316 passed); typecheck pass, UI build pass; subjects unchanged (`git status --porcelain` empty on both before and after). The one failure is the known `core/test/config/engine.test.ts > engineProfile > parses the subject repo's real porymap.project.cfg` (env, listed in the task brief). Run through `lockrun.py` with `--no-file-parallelism`.

Build check gbc at the scratch copy (after the live check wrote `pokemap/patterns.json`): pass, pokecrystal.gbc 2097152 bytes, 0 s (incremental work copy).

Build check gba at the scratch copy: pass, pokemonHnS.gba 33554432 bytes, 14 s (incremental work copy; the rsync of 47,101 files over /mnt/c took about 10 minutes).
