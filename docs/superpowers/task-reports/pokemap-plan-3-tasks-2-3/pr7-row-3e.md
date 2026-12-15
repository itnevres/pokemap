# Plan 3 Tasks 2-3: row 3e (EncounterEditor dialog, both families)

Tier: Medium (ordinary UI over finished routes; every wrong answer here is caught by a test or by the live check). Spec: E2, E3, E5-E9, E11 (UI part), Q2, Q4, Q5.

## Changes (UI only, no server or core change)
- `shared/encounterModel.ts`: the family-neutral `EncounterEditModel` (variants, tables, rows, rate, add-method, session link). Percents are copied from the payload (E8), never recomputed.
- `gba/encounterFields.ts`, `gbc/encounterFields.ts`: payload to model, and the POST bodies (GBA `slot`/`rate`/`addMethod` by `baseLabel`; GBC `slot`/`rate` with `file`, `mapId`, `kind`, `time`). GBC here covers grass, water and swarm grass in three time tabs; fishing, headbutt, roam, contest are row 3i.
- `shared/EncounterEditor.tsx` + `EncounterTableView.tsx`: dialog opened from the toolbar ("Edit encounters", gated by the new `encounters` capability, on in both families) and from the Pokemon Indicator dialog. Variant picker with nothing selected until picked when there is more than one (E6); fishing rods with boundaries and "70% of Old Rod" wording; unreachable slots; rate field; GBA add-method form; 400 text with clickable closest matches; 409 text verbatim; pending mark; own Undo/Redo (re-GET) and Ctrl/Cmd+Z; Escape/focus trap.
- `useEditSession` / `useGbcEditSession`: optional `applyFlags()` mirrors the POST reply's `session` flags so the toolbar Undo/Redo/Save/Discard follow.
- `SaveDialog.tsx`: lists `offTableSigns` from the plan body (E11/Q5(a)), never offers a rewrite.

## Process
- Implementer: Claude Sonnet subagent (the free chain had no reliable record on UI rows of this size; logged below). Review: Codex `gpt-6.1-terra` (read-only), 1 S1 + 5 S2 + 4 test findings. Fix round 1: `chain.py --tier sonnet` (free hop `nvidia/z-ai/glm-5.3-flash` done, verified by the chain's own typecheck + test run). Stray `eol-probe.txt` from a free model removed.
- Review fixes: S1 dialog holds open while a request is pending and applies late session flags; S2 empty rate/level never sent (message instead); S3 add-method closest matches; S4 failed request resets drafts and re-GETs; S5 Ctrl/Cmd+Z in the dialog; S6 one rule for in-flight picks (controls `aria-disabled`, variant/tab pick queued until the request settles). Four vacuous tests rewritten so the mocked reply differs from the request.

## Evidence
- Gate (lock): eslint clean, typecheck pass, UI build pass, vitest 7309 pass / 4 fail / 34 skipped. The 4 fails: `engine.test.ts` (subject cfg, known, unrelated) and three load timeouts (`entryPointIndex`, `gbaTrainerBuild` hook 10 s, `gbcAddEventRoutes` 3 tests 8 s); a rerun of those three files under the lock (the machine was loaded by other sessions' runs) still timed out on `entryPointIndex` (hook 10 s) and 3 `gbcAddEventRoutes` tests (8 s), TestTimeoutError/HookTimeoutError only, no assertion; `gbaTrainerBuild` passed. The diff touches `packages/ui` only (and docs), none of these files import UI code, so they are load, not this change. Last commit is a line-endings-only commit (new source files CRLF like their neighbours); content is identical to the gated tree.
- Live check (headless Playwright on this worktree's servers, GBA subject read-only, nothing saved): Route101 opens the dialog from the "Edit encounters" button; variants list with none preselected; set slot 1 species to `SPECIES_ZIGZAGON` shows "Unknown species" with closest buttons; clicking `SPECIES_ZIGZAGOON` stages it: the toolbar Undo/Save/Discard enable, "unsaved encounter edits" shows; dialog Undo restores `SPECIES_ESPEON` and the toolbar flags go back to clean.
- Not covered: the "flag in the sign list" for off-table signs. `offTableSigns` exists only in the save-plan body (no client-side source without a new route), so only the save preview lists them. Follow-up (needs a decision on a route or on computing it client-side).
- Not covered: GBC live check (the GBA subject only); GBC tabs are covered by unit/DOM tests.
- Open gap (master decision, a later conductor, not this row): an outside `map.json` edit after the session opened is overwritten after the user re-confirms the new plan.
