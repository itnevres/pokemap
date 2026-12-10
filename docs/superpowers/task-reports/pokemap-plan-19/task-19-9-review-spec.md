**Review verdict: NOT MET.** Read-only review of `195b9ec..HEAD`. No files changed; no tests, builds, or Git writes run. Findings below are based on the opened source and tests.

1. **F01 — S1 — N11/N13: cross-map references can be saved without their trainer definition.**  
   Evidence: `packages/server/src/addEventRoutes.ts:159`, `packages/core/src/addEvent/gbaBuild.ts:268`, `packages/core/src/addEvent/gbcBuild.ts:225`.  
   **Failing input:** Stage trainer T in map A; select T as an existing trainer in map B; save B before A, then discard A. B’s saved script references a nonexistent trainer. The overlay includes every session, but B inherits neither A’s trainer edits nor a save dependency. Tests explicitly allow staging this reference but stop before saving B (`packages/server/test/addEventRoutes.test.ts:894`, `packages/server/test/gbcAddEventRoutes.test.ts:759`).  
   **Fix:** Refuse dependent saves until T exists on disk, or include its owning candidate in the same atomic save.

2. **F02 — S1 — N7: trainer names bypass collisions with earlier additions in the same map.**  
   Evidence: `packages/core/src/addEvent/gbaBuild.ts:266`, `packages/core/src/addEvent/gbcBuild.ts:223`, `packages/server/src/addEventRoutes.ts:68`.  
   **Failing input:** Stage an NPC script named `TRAINER_DUP` on GBA, or `DUP` on GBC; then create a trainer with that constant in the same map. The new branches check only this invocation’s `newNames`, bypassing the existing `taken()` checks against effective map text. The server deliberately excludes the current session from its cross-session check. Duplicate definitions can reach save.  
   **Fix:** Check trainer names against existing local definitions and all staged names before adding them.

3. **F03 — S1 — N7: GBA party-symbol collision detection misses ordinary declarations.**  
   Evidence: `packages/core/src/trainers/addGbaTrainer.ts:125`, `packages/core/src/trainers/gbaTrainers.ts:426`, `packages/core/src/defects/symbols.ts:20`.  
   **Failing input:** `trainer_parties.h` already contains `static const u8 sParty_New[] = {0};`; create `TRAINER_NEW`. Only `const struct …[]` declarations enter `partyNames`, so another `sParty_New` is emitted. The save-time symbol index does not scan this C file. This is an explicit declaration, not the permitted macro-generated-symbol blind spot.  
   **Fix:** Reserve every declared identifier in `trainer_parties.h` when deriving or validating party names.

4. **F04 — S2 — N11/N12: deleting the pending object retains its trainer edits and ownership.**  
   Evidence: `packages/server/src/addEventRoutes.ts:330`, `packages/server/src/addEventRoutes.ts:408`, `packages/core/src/addEvent/gbcBuild.ts:259`, `packages/core/src/edit/events.ts:77`, `packages/core/src/gbc/edit/events.ts:268`.  
   **Failing input:** Create a new trainer object, delete that pending object, then preview/save or try creating a trainer on another map. Trainer replacements remain staged; the trainer can be saved without its object, and another map remains blocked. Snapshot Undo works, but deletion ownership records contain no trainer edits.  
   **Fix:** Track trainer edits in the pending add’s ownership and remove them safely on deletion, preserving any remaining dependencies.

5. **F05 — S2 — R1/N4: GBA kind is selected from the array struct, not the trainer macro.**  
   Evidence: `packages/core/src/addEvent/gbaOptions.ts:165`, `packages/core/src/trainers/addGbaTrainer.ts:153`.  
   **Failing input:** A row uses `NO_ITEM_DEFAULT_MOVES(sParty_X)` while `sParty_X` is declared as `TrainerMonItemCustomMoves`. Options advertise item/move fields, and the patcher accepts that shape while retaining the incompatible row macro. Neither layer checks agreement.  
   **Fix:** Derive kind from `row.fields.partyMacro`; refuse a mismatched array with `SOURCE_UNSUPPORTED` in both options and creation.

6. **F06 — S2 — N4: supported zero-initialized GBA fields make sources uncopyable.**  
   Evidence: `packages/core/src/trainers/gbaTrainers.ts:392`, `packages/core/src/addEvent/gbaOptions.ts:132`, `packages/core/src/addEvent/gbaOptions.ts:163`.  
   **Failing input:** An `ITEM_*` party member omits `.heldItem`, which the reader explicitly supports as zero-initialized. The source loader drops the field and then rejects the trainer because the item is absent. Likewise, a valid C moves initializer containing fewer than four explicit entries is rejected rather than padded with zero moves.  
   **Fix:** Normalize implicit zero fields to the project’s corresponding item/move constants before exposing the editable party.

7. **F07 — S2 — N3: unsupported layouts do not disable New trainer with their reason.**  
   Evidence: `packages/core/src/addEvent/gbaOptions.ts:144`, `packages/core/src/addEvent/gbaOptions.ts:175`, `packages/ui/src/shared/AddEventDialog.tsx:294`.  
   **Failing input:** Remove `TRAINERS_COUNT` or `MAX_TRAINERS_COUNT`, use a FireRed-style header, or add `trainers.party` while headroom remains positive. The mode disables only when headroom equals zero. Missing counts produce no headroom value; the source loader never checks them. `trainers.party` disables individual sources but leaves the mode enabled.  
   **Fix:** Publish a named layout capability/refusal and use it to disable the mode.

8. **F08 — S2 — N8: server-side party validation accepts values outside project lists.**  
   Evidence: `packages/core/src/trainers/addGbaTrainer.ts:158`, `packages/core/src/trainers/addGbcTrainer.ts:47`, `packages/core/src/addEvent/gbaBuild.ts:259`, `packages/core/src/addEvent/gbcBuild.ts:217`.  
   **Failing input:** Submit a structurally valid creation request whose species is `SPECIES_DOES_NOT_EXIST`/`DOES_NOT_EXIST`, or whose held item/moves are unrelated uppercase constants. Validation checks identifier syntax, not membership. UI validation does not protect the request boundary.  
   **Fix:** Validate every species, item, and move against the project lists before staging.

9. **F09 — S2 — N7/UI: name validation does not implement the specified contract.**  
   Evidence: `packages/core/src/trainers/addGbaTrainer.ts:112`, `packages/core/src/trainers/addGbcTrainer.ts:37`, `packages/ui/src/shared/TrainerPartyEditor.tsx:21`.  
   **Failing inputs:** GBA API name `alice` is accepted; a name containing a character absent from the project charmap is not checked against that charmap; an encodable uppercase name such as `ÉVA` is rejected by the UI’s fixed ASCII whitelist. GBC constant `_NEW` is rejected although N7 permits underscores. A GBC constant such as existing species `RATTATA` does not disable Add because the UI checks only trainer IDs (`TrainerPartyEditor.tsx:23`).  
   **Fix:** Share project-aware name and namespace validation between the form and server.

10. **F10 — S2 — D25/N10: broken party-list inputs disable unrelated Add Event operations.**  
    Evidence: `packages/core/src/addEvent/gbaOptions.ts:107`, `packages/core/src/addEvent/gbaOptions.ts:213`, `packages/core/src/addEvent/gbcOptions.ts:24`, `packages/core/src/addEvent/gbcOptions.ts:101`.  
    **Failing input:** A missing species/moves file or unsupported count marker. Unlike trainer-source failures, party-list failures escape the options loader, failing the entire payload used by NPCs, warps, and other event types.  
    **Fix:** Isolate this failure to new-trainer capability, retaining unrelated event options and exposing the named reason.

11. **F11 — S2 — N7: collision refusals change to `LABEL_TAKEN` at integration/save boundaries.**  
    Evidence: `packages/server/src/addEventRoutes.ts:233`, `packages/core/src/write/save.ts:29`, `packages/core/src/gbc/write/save.ts:35`.  
    **Failing input:** Stage a trainer, then define its constant in an unrelated file before preview/commit. The check runs, but returns `LABEL_TAKEN`, contrary to the specified `NAME_TAKEN`. Both new integration tests explicitly pin the wrong code (`packages/server/test/addEventRoutes.test.ts:951`, `packages/server/test/gbcAddEventRoutes.test.ts:813`).  
    **Fix:** Preserve trainer-name metadata through save validation and return `NAME_TAKEN` for those collisions.

12. **F12 — S2 — N6: exhaustion message differs from the specified message.**  
    Evidence: `packages/core/src/trainers/addGbaTrainer.ts:109`.  
    **Failing input:** `TRAINERS_COUNT == MAX_TRAINERS_COUNT`. Refusal code and comparison are correct, but the message does not use the required “all N spare trainer ids are used…” wording. The test checks only two substrings (`packages/core/test/trainers/addGbaTrainer.test.ts:733`).  
    **Fix:** Implement and assert the specified message.

13. **F13 — S2 — N7/scope: callers can override the prescribed party-array name.**  
    Evidence: `packages/core/src/trainers/addGbaTrainer.ts:21`, `packages/core/src/trainers/addGbaTrainer.ts:126`, `packages/server/src/addEventRoutes.ts:122`.  
    **Failing input:** Submit `constant: "TRAINER_NEW", partyName: "ArbitraryName"`. This bypasses the prescribed `sParty_` derivation entirely. The extra API behavior is expressly tested (`packages/core/test/trainers/addGbaTrainer.test.ts:463`) but has no ruling authorizing it.  
    **Fix:** Remove the external override or constrain naming to the ruled derivation and collision suffixes.

14. **F14 — S3 — N1/N2, Design: required patcher postconditions are not asserted.**  
    Evidence: `packages/core/src/trainers/addGbaTrainer.ts:187`, `packages/core/src/trainers/addGbaTrainer.ts:215`.  
    **Affected input:** Any successful GBA add, for example count 5/max 8. The current splices calculate the right values, but the patcher returns success without asserting that the emitted define equals the old count and the resulting count equals old+1. Round-trip tests cover normal output (`packages/core/test/trainers/addGbaTrainer.test.ts:629`).  
    **Fix:** Assert both postconditions against the produced header before returning success.

15. **F15 — S3 — Readers/Verification: GBC corpus tests do not perform the required whole-file reconstruction.**  
    Evidence: `packages/core/test/trainers/gbcTrainers.corpus.test.ts:67`.  
    **Failing test scenario:** A span-end regression that omits trailing comment bytes while retaining the matched header and `db -1` can satisfy the current fragment checks. No complete reconstruction of constants/parties is compared with the original text.  
    **Fix:** Add exact span-boundary expectations and full reconstruction checks, including comments, gaps, and line endings.

The missing regression coverage is principally the failing inputs above: cross-map save/discard ordering, deletion of new trainers, collisions with earlier same-map additions and non-struct C declarations, macro/struct mismatch, implicit zero fields, unsupported-layout mode disabling, forged list values, project-charmap validation, and isolation of broken party lists. Existing undo/rollback tests do not substitute for deletion/dependency tests. The collision-code and party-name-override tests currently enforce behavior contrary to the rulings.

The explicit `partyName` override is scope creep. The broad options failure contradicts D25. No new Git dependency or rematch-set handling was found. D24d/D24f concern execution order; this diff alone cannot establish that historical ordering. Task 19-8 build/live acceptance remains outside the evidence established by this read-only review.

| Checklist | Verdict | Evidence and failing input |
|---|---|---|
| R1 / N4 | **PARTLY** | GBC unsupported flags handled at `packages/core/src/trainers/gbcTrainers.ts:83`; GBA macro/struct mismatch and implicit-zero sources fail F05–F06. |
| R2 / N5 | **MET** | Single-ID additions at `packages/core/src/trainers/addGbaTrainer.ts:222` and `packages/core/src/trainers/addGbcTrainer.ts:188`; no rematch handling found. |
| N3 | **PARTLY** | Core layout refusals at `packages/core/src/trainers/addGbaTrainer.ts:73`; missing counts/`trainers.party` leave mode enabled, F07. |
| N1 / N2 | **PARTLY** | Verbatim row substitutions and insertion points at `packages/core/src/trainers/addGbaTrainer.ts:195`; GBC insertion at `packages/core/src/trainers/addGbcTrainer.ts:190`. Successful GBA adds lack required postcondition assertions, F14. |
| N6 | **PARTLY** | Comparison at `packages/core/src/trainers/addGbaTrainer.ts:109`; zero-headroom UI at `packages/ui/src/shared/AddEventDialog.tsx:294`. Exhausted-count message fails F12. |
| N7 / N8 | **PARTLY** | Bounds enforced at `packages/core/src/trainers/addGbaTrainer.ts:155` and `packages/core/src/trainers/addGbcTrainer.ts:158`; collision, naming, and non-list inputs fail F02–F03, F08–F09, F11, F13. |
| N9 | **MET** | Canonical new party output at `packages/core/src/trainers/addGbaTrainer.ts:204` and `packages/core/src/trainers/addGbcTrainer.ts:174`; existing text spliced unchanged. GBA row copying follows N1’s specific verbatim rule. |
| N10 | **MET** | Lists at `packages/core/src/addEvent/gbaOptions.ts:104`, `packages/core/src/addEvent/gbcOptions.ts:12`; separate guarded shared GET route at `packages/server/src/trainerPartyRoutes.ts:25`; creation-body validation at `packages/server/src/addEventRoutes.ts:106`. D25 failure isolation is F10. |
| N11 | **PARTLY** | Single atomic calls at `packages/core/src/write/save.ts:341`, `packages/core/src/gbc/write/save.ts:270`; snapshot undo covered at `packages/server/test/addEventRoutes.test.ts:874`. Cross-map saves and pending-object deletion fail F01/F04. |
| N12 | **PARTLY** | Five-file ownership checks at `packages/server/src/addEventRoutes.ts:226`; deleting the owning pending object fails to release them, F04. |
| N13 | **MET** | Stable trainer overlay at `packages/server/src/addEventRoutes.ts:163`; reference/cache assertions at `packages/server/test/addEventRoutes.test.ts:912`. Cross-map persistence safety remains F01. |
| N14 / D33 | **MET** | Reviewed new production paths contain no Git reads/execution; patchers operate on supplied text (`packages/core/src/trainers/addGbaTrainer.ts:72`, `packages/core/src/trainers/addGbcTrainer.ts:110`). |
| Readers 19-1 / 19-3 | **PARTLY** | Opaque handling at `packages/core/src/trainers/gbaTrainers.ts:340`; inconsistent-class checks at `packages/core/src/trainers/gbcTrainers.ts:194`; read-only/skip corpus setup at `packages/core/test/trainers/gbaTrainers.corpus.test.ts:53` and `packages/core/test/trainers/gbcTrainers.corpus.test.ts:17`. GBC span-regression coverage fails F15. |
| UI 19-7 | **PARTLY** | Single-dialog modes at `packages/ui/src/shared/AddEventDialog.tsx:293`; kind fields/add-remove at `packages/ui/src/shared/TrainerPartyEditor.tsx:59`. Unsupported layouts, implicit-zero sources, and non-trainer constant collisions fail F06–F07/F09. |