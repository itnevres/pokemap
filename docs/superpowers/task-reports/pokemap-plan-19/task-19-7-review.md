- **Medium — `packages/ui/src/shared/TrainerPartyEditor.tsx:59`:** Removing the focused last member removes its DOM node without restoring focus. With two members, keyboard-activate “Remove member 2”: focus falls to the document body, outside the dialog’s key handler, so its Tab trap no longer applies.

- **Minor — `packages/ui/src/shared/AddEventDialog.tsx:240`:** New-trainer validation checks only `party.length > 0`, not `<= 6`; `draftProblem()` also omits the limit. A response containing seven otherwise-valid members enables Add. Current server readers reject such sources, so this is a defensive contract gap rather than a normal-path failure. An empty response instead leaves Add and Add member disabled without an explanation.

- **Medium — `packages/server/src/addEventRoutes.ts:171`:** The staged headroom calculation has no server regression coverage. Removing the subtraction would still pass the new core and UI tests, displaying five available IDs after staging one of five. Missing cases include duplicate staged references, exhausted headroom, and absent headroom.

- **Minor — `packages/ui/test/shared/AddEventDialog.test.tsx:528`:** Submission coverage uses only plain parties. GBC `ITEM_MOVES` conversion has separate helper tests, but no fetch → edit item/moves → submit round trip. Broken item/move change handlers could pass all current assertions.

- **Minor — `packages/ui/test/shared/AddEventDialog.test.tsx:501`:** The pending-fetch assertion also has an empty name and no loaded party, independently disabling Add. It does not isolate loading protection. Party-specific late failures, mode/type changes during loading, and unmount completion are also untested.

- **Minor — `packages/ui/test/shared/TrainerPartyEditor.test.tsx:233`:** Member-limit tests start with valid-sized drafts; neither zero-member nor seven-member copy responses are exercised. Name/constant coverage also lacks leading punctuation/space, punctuation-only derivation, and clearing a manually edited constant in the complete dialog.

No other DOM-contract discrepancy found: mode scope, headroom wording, disabled New, source reasons, uppercasing, derivation, per-kind controls, validation text/order, and submission shapes match.

No implementation defect found in ticket retirement, unmount guards, busy disabling, or loading-based Add gating.

No regression found for npc/itemball/other kinds; GBC existing-trainer validation preserves the prior membership/comma-identifier rule.

Headroom implementation correctly subtracts unique staged IDs, clamps at zero, and preserves absence; trainer-list memoization remains intact.

The core headroom test is meaningful, with independent expected values—not a tautology. It lacks an over-capacity clamp case.

Static review only; cited line numbers verified. No files edited or tests/npm commands run.