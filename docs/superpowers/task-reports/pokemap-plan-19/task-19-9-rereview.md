# Task 19-9 fix round: adversarial re-review

Scope: `git diff f9c60ce9..HEAD -- packages` (commits b79378fb, da9faeb1, 73cc1470), the fixlog, the triage, spec N3/N4/N6/N7/N8.
Read-only. Affected test files were run serially: all passed except two GBC tests on the slow list (`gbcAddEventRoutes.test.ts:30-31`), which timed out on the 8 s limit. A rerun showed one pass and one `TestTimeoutError`. Those are itemball/npc paths and do not touch the trainer code. No source mutations were run, because the brief says not to edit source.

## Per finding

- F02: PROBLEM (S3). The fix is in. One new false positive: `packages/core/src/addEvent/gbcBuild.ts:47-49`. `taken()` word-tests every staged `constEdits[].after`. After an earlier staged new trainer in the same map, that includes the whole of `data/trainers/parties.asm`, display-name strings too (`db "JOEY@", ...`). So a second new trainer with constant `JOEY` (free: pokecrystal only defines JOEY1..JOEY5) gets NAME_TAKEN, while the same constant is accepted as the first add. The refusal is conservative and writes nothing. `ctx.eventFlagsDisk` comments behave the same way. GBA (`gbaBuild.ts:263`) is fine: its `taken()` only uses definitions, newNames and the symbol index.
- F03: OK. The reserved set is every identifier token in the parties text (`addGbaTrainer.ts:335-343`). That set is finite, so the `_N` loop always ends. Over-reserving only adds a suffix. The party array is not in the GBA symbol index, so the builder's `taken(partyName)` cannot refuse a name the patcher already suffixed.
- F04: OK (report only). Not re-derived beyond the fixlog's citation of the 19-6 ledger.
- F05: OK. `partyMacro` and `kind` share one type (`gbaTrainers.ts:187,353`). The options check is at `gbaOptions.ts:193` and the patcher check at `addGbaTrainer.ts:175`. Both refuse SOURCE_UNSUPPORTED.
- F06: OK. ITEM_NONE and MOVE_NONE are plain `#define`s before ITEMS_COUNT and MOVES_COUNT in the subject (`game/include/constants/items.h:4`, `moves.h:4`). That puts them in `options.items` and `options.moves`, so F08 and the UI validator (`TrainerPartyEditor.tsx:32-33`) both accept the normalised copy. I checked every `.species`, `.heldItem` and `.moves` value in the subject's `trainer_parties.h`: all are in the option lists.
- F07: OK. Both loaders set `newTrainerBlocked`. The options handler spreads `...cached`, so the field reaches the UI (`addEventRoutes.ts:193`). The UI disables "New trainer" and shows the reason (`AddEventDialog.tsx:294-295`). The GBC blocked files match what `addGbcTrainer` requires (`addGbcTrainer.ts:114-117`).
- F08: OK for the lists. GBA species leave out SPECIES_NONE and SPECIES_EGG. GBA items include ITEM_NONE and moves include MOVE_NONE. GBC moves include NO_MOVE (`pokecrystal-PerfPlus/constants/move_constants.asm:8`) and GBC items include NO_ITEM. The GBC member key is `item`, which matches the UI payload (`TrainerPartyEditor.tsx:41`). The throw is inside `create`, so it maps to a 400 BAD_PARTY.
- F09: PROBLEM (S3), two parts.
  (a) `packages/core/src/trainers/addGbcTrainer.ts:387`: `/^[A-Z0-9_]+$/` now accepts a leading digit (`1JOEY`, `123`). That emits `const 1JOEY`, which rgbds cannot assemble. N7 allows this literally, but the old code refused it; leading `_` was the only case that needed opening up.
  (b) `packages/ui/src/shared/TrainerPartyEditor.tsx:22` still requires `^[A-Z]`, so the UI still blocks the `_NEW` case that F09 set out to allow. The server and the UI now disagree.
  GBA lower case and `$` are refused, and the species-name clash is caught through the symbol index (`const` is indexed, `symbols.ts:47`): OK.
- F10: OK. Both list loaders catch the error and return empty lists plus a reason. `gbaNewTrainerBlocked` is wrapped in a try. The rest of the payload loads.
- F10/F07 server side (worry 3): PROBLEM (S3) at `packages/server/src/addEventRoutes.ts:153`. The server never checks `newTrainerBlocked`. When the species list is unreadable, a hand-made create is refused BAD_PARTY "unknown species SPECIES_X" instead of naming the blocked reason (D25). It is still refused: an empty `party` passes `checkPartyValues` but the patcher refuses it (length < 1). A layout block is refused by the patcher (UNSUPPORTED_LAYOUT / SOURCE_UNSUPPORTED). So nothing is written.
- F11: OK. `nameRefusalCode` returns NAME_TAKEN only when a trainer-file edit added the word: present in `after`, absent in `before`. GBA paths are absolute and match through `endsWith('/'+f)`; GBC paths are relative and match exactly. Script and text labels and flag renames (flags.h and event_flags.asm are not trainer files) stay LABEL_TAKEN. The route twin (`addEventRoutes.ts:257-261`) and both save twins use it. No UI code keys on LABEL_TAKEN.
- F12: OK. Small wording gap only: the message gives TRAINERS_COUNT and MAX_TRAINERS_COUNT instead of spec N6's "all N spare trainer ids", so the reader has to do the arithmetic.
- F13: OK. `formOf` strips `partyName` (`addEventRoutes.ts:139-142`), and the request type and patcher no longer read it.
- F14: OK. Postconditions are re-read from the candidate text, and a failure is a refusal, not a throw (`addGbaTrainer.ts:240-245`).
- F15: OK (test only).
- Q9: OK. One shared constant set (`trainerIds.ts`), used by both patchers and the party route regexes. The UI does not check length, so an over-long constant gets the server's BAD_NAME.
- F01, Q1, Q2: not fixed, as reported. Not re-reviewed.

## Severity summary
No S1 or S2. S3: F02-gbc false NAME_TAKEN on the second add; F09 leading digit accepted and the UI/server `_NEW` mismatch; server create gives no named reason when `newTrainerBlocked` is set.
