# Plan 3 Tasks 2-3: row 3i (WildTablesDialog: GBC fishing, headbutt/rock smash, roamers, bug contest)

Tier: Medium (UI over finished routes; a wrong answer here fails a test or the live check). Spec: the GBC wild-table rulings in `docs/superpowers/specs/2026-12-09-pokemap-plan-3-tasks-2-3-data-editors-design.md`; decisions in `OVERNIGHT\decisions-h-p3.md`.

## Changes (UI only)
- `shared/WildTablesDialog.tsx` + `shared/wild/{FishingTab,TreemonTab,RoamTab,ContestTab}.tsx` + `shared/wildTablesModel.ts`: a second dialog opened from the EncounterEditor ("More wild tables..."), four tabs. Request handling copies EncounterEditor: one request in flight locks the controls and the dialog, a refusal shows the server text verbatim, `closest` matches are buttons that retry, a failed request remounts from the last payload and re-GETs.
- `gbc/wildTablesFields.ts`: payload to model and the POST bodies (`fishRod`, `fishChance`, `fishTime`, treemon, roam, contest ops). Percents are copied from the payload, never recomputed.
- EncounterEditor remounts after the wild dialog closes (S2 review fix); `useEditSession` / `useGbcEditSession` pass the session link.

## Process
- Implementer: Claude Sonnet subagent from a path brief (~6 min, 50 calls). Free hops had failed earlier (glm-5.3-flash partial, rewritten); no Codex (user directive 2026-12-14, until lifted).
- Review: Claude Sonnet `quality-reviewer`, no S1, three S2 (all fixed: headbutt set is a text input + datalist, initial focus on the first enabled control, EncounterEditor remount key). S3s left, listed below.
- Gate fix (conductor): `WildTablesDialog.test.tsx` "posts species, level, bite chance..." committed `STARYU` into Super Rod row 2, whose fixture value is already `STARYU`, so nothing was committed (a draft equal to the shown value is not sent). The test now commits `KRABBY` (a different value). Test bug only; the component is right.

## Evidence
- Merged `origin/master` (d57a5e8c) in, no conflicts.
- Gate (lock): eslint clean, typecheck pass, UI build pass, UI build pass, affected tests 59/59 pass, full suite 7604 pass / 1 fail / 5 skipped (383 files). The 1 fail is the known `core/test/config/engine.test.ts` (subject cfg 96 vs 98). 3i adds no corpus-gated tests, so CI `EXPECTED_SKIPPED` ("816") stays.
- Live check (headless Playwright, worktree's own servers on 5173/5174, GBC subject = TEMP COPY of `pokecrystal-PerfPlus`, nothing saved): Route29 -> "Edit encounters" -> "More wild tables..." opens "Wild tables: Route29" with Fishing / Headbutt / Roamers / Contest tabs; FISHGROUP_SHORE shows bite chance 50, three rods, the time-group rows ("time group 0 (day / nite below)") and time groups 0 and 1 editors. Old Rod row 1 level 10 -> 11 + Enter staged it (toolbar Save/Undo enabled, "unsaved encounter edits" shown); Undo restored 10 and disabled Save. Only the Fishing tab was exercised live; the others are covered by DOM tests.
- Served code proven: `curl localhost:5173/src/shared/WildTablesDialog.tsx` from this worktree.

## Follow-ups (S3 from the review, not done)
- dead `refuse` prop and unused min/max fields on the model; `role="status"` on static text; pluralisation "used by 1 maps"; a draft error is not cleared on tab switch.
- missing tests: reply after unmount, realistic `unavailable` payload, adapter wiring, non-numeric draft, treemonMap 400/`closest`.
- the payload lists only the map's own two treemon sets (no list of all sets).
- the "used by N maps" line prints all 315 map names for a shared fishing group (long; consider truncating).
