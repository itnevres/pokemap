Reviewed `195b9ec..644858388` read-only. No tests, builds, or writes performed.

1. **Q1 — S1 — `packages/core/src/trainers/addGbaTrainer.ts:139` — Conditional definitions can silently copy the wrong trainer.**  
   Put one valid `[TRAINER_X]` row inside `#if 0`, followed by its active alternative and an unconditional final row. `maskCode` blanks directives but retains both branches (`gbaTrainers.ts:73`); `.find()` selects the inactive row. The new trainer receives its class, pic and AI settings, and the resulting C can compile successfully. Party lookup has the same first-match behavior at line 149.  
   **Fix:** Refuse ambiguous or conditional source definitions unless their active branch can be determined safely.

2. **Q2 — S1 — `packages/core/src/addEvent/gbaBuild.ts:257` — Trainer writes can escape through a directory junction/symlink.**  
   If `<root>/src/data` points outside the project, the new trainer paths still look lexically contained. `writeFilesAtomically` checks only `relative(resolve(...))` (`packages/core/src/write/atomic.ts:33`), then creates and renames files through that directory. External `trainers.h` and `trainer_parties.h` are overwritten. This exposes an existing shared-writer weakness through the new write paths.  
   **Fix:** Check resolved filesystem containment, including parent directories, before staging any write.

3. **Q3 — S1 — `packages/server/src/addEventRoutes.ts:159` — Cross-map references can be saved without their trainer definitions.**  
   Map A stages trainer T; the global overlay exposes T to map B. B adds an existing-trainer object and saves before A. B owns no trainer-file replacements, and save checks only newly defined names—not the referenced T. Its script is written while T remains undefined on disk. Discarding or undoing A leaves the broken reference permanently. The tests explicitly allow placement but undo B without testing this save order (`packages/server/test/addEventRoutes.test.ts:904`).  
   **Fix:** Restrict staged references to their owning map, or track dependencies and refuse saves until the defining trainer is committed.

4. **Q4 — S2 — `packages/core/src/addEvent/gbcBuild.ts:223`; `packages/core/src/addEvent/gbaBuild.ts:266` — Collision checks miss earlier additions in the same map.**  
   First stage an NPC script named `BOB` (GBC) or `TRAINER_BOB` (GBA). Then create a trainer with that constant. These checks inspect only this builder invocation’s `newNames`; they bypass the existing `taken()` check. The server’s name checker deliberately excludes the current map (`addEventRoutes.ts:69`), so the collision survives staging and save. GBC writes conflicting global definitions.  
   **Fix:** Check trainer names against the complete current-map staged namespace, including earlier script definitions and constants.

5. **Q5 — S2 — `packages/core/src/trainers/addGbaTrainer.ts:161`; `packages/core/src/trainers/addGbcTrainer.ts:53` — Party identifiers are not validated against project options.**  
   A valid request with `species: "SPECIES_DOES_NOT_EXIST"` or GBC `"DOES_NOT_EXIST"` passes the server and patcher, then saves uncompilable source. `SPECIES_NONE` also passes despite being excluded from the species picker. Items and moves have the same identifier-only validation. UI validation does not protect the HTTP boundary.  
   **Fix:** Validate every species, item and move against the project’s allowed lists before constructing edits.

6. **Q6 — S2 — `packages/core/src/trainers/addGbaTrainer.ts:113` — Display names bypass charmap validation.**  
   A request with `name: "A$B"` passes and is inserted verbatim into `_()`; `$` is explicitly excluded as a control token by the existing GBA charmap implementation. An unencodable name such as `"😀"` also passes the UTF-16 length check. Neither builder validates the trainer name using its available project charmap.  
   **Fix:** Validate names and encoded length against the project charmap, rejecting control tokens before staging.

7. **Q7 — S2 — `packages/core/src/trainers/addGbaTrainer.ts:125` — Party-name collision detection ignores ordinary non-party declarations.**  
   With `static const u8 sParty_New[] = {1};` already in `trainer_parties.h`, creating `TRAINER_NEW` still chooses `sParty_New`. `readGbaParties` only recognizes `const struct …` arrays, and the project symbol index does not scan C declarations in `src/data`. Save therefore writes a conflicting declaration.  
   **Fix:** Reserve all declared names in the party file, independently of whether their initializer is a readable trainer party.

8. **Q8 — S2 — `packages/core/src/addEvent/gbaOptions.ts:132` — Valid zero-initialized held items disable copy sources.**  
   An `ITEM_DEFAULT_MOVES` or `ITEM_CUSTOM_MOVES` member that omits `.heldItem` is valid C. The reader explicitly supports this and returns `null` (`gbaTrainers.ts:392,416`), but source conversion omits the property and `gbaPartyProblem` rejects it. Such trainers become unavailable in the copy picker.  
   **Fix:** Normalize omitted held items to the project’s no-item constant before validating and returning the party.

9. **Q9 — S2 — `packages/server/src/trainerPartyRoutes.ts:23` — Creation accepts constants that the copy endpoint rejects.**  
   Enter a 61-character GBC trainer constant, or a GBA constant with a 121-character suffix. UI and patcher validation accept it; saving succeeds. The saved trainer is then advertised as copyable, but selecting it returns HTTP 400 because this endpoint imposes smaller limits.  
   **Fix:** Use one identifier-length contract across creation, options and party retrieval.

Other checks:

- **Patch arithmetic:** checked, nothing additional found in CRLF insertion, trailing-newline handling, GBC middle/last-class placement, or level/IV/member-count bounds.
- **Reader performance:** checked, nothing obvious in the normal scanning paths suggesting catastrophic backtracking; no runtime performance measurement performed.
- **Atomicity:** checked, nothing additional found in fingerprint comparison, replacement baselines, single-writer batching or handled rollback. Filesystem containment is Q2.
- **Ownership:** snapshot undo/redo includes trainer replacements; redo rechecks ownership. Cross-map dependency safety is Q3.
- **UI:** checked, nothing additional found in late-response suppression, mode resets, controlled party fields, focus restoration or effect dependencies.
- **Tests:** hand-written patcher outputs provide independent assertions; integration byte expectations sometimes call the patcher itself. Inspected filesystem mutations target temporary roots. Corpus-dependent skips exist; I could not locate an `EXPECTED_SKIPPED` pin in the searched repository configuration, so its accuracy is unverified.
- **Cleanliness:** checked, nothing significant found in new dependencies, product git usage or added console output.