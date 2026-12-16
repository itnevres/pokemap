# Plan 15a task 15-L1: minimum width 1,024 px, tree toggle (ledger)

**Tier: High.** Reason: shared shell layout; a wrong answer is visible only live (plan row, spec table).

## Routing
- Implementer: `chain.py --tier sonnet --no-codex` (user ban on Codex). Free hop deepseek-v4.1-flash-free wrote the change; its verify hit the chain's timeout waiting on the test lock, then two more free hops failed verify. Conductor killed the chain, applied the deepseek stash (reviewed the diff first), ran the tests itself through the lock. Hop trail: deepseek try 1 verify exit 124 (lock wait), try 2 cap; nemotron-3.5-super try 1-2 verify exit 1.
- Fix round 1 (after reviews): conductor, inline (guards, tests, CRLF): about 60 lines in 4 files; reason: writing a brief cost more than the edit.
- Reviews (Codex banned, so the Claude Opus fallback): spec review and quality review as separate Opus passes, then one combined re-review of the fix commit. Reports beside this file: `review-spec-15l1.out.md` (APPROVE, no S1, 3 S2), `review-quality-15l1.out.md` (CHANGES, no S1, 3 S2), `review-recheck-15l1.out.md` (APPROVE, 4 S3).

## What changed
`FamilyApp.tsx` (header toggle, `treeOpen`, Escape and map choice close it), `styles.css` (one `@media (max-width: 1031px)` block: toggle shown, sidebar becomes a 280 px drawer over the canvas), `DESIGN.md` (260 px/resize claim replaced by "280px fixed" and the collapse rule), `test/styles.test.ts` (breakpoint = 280 + 480 + 272 - 1, all three read from the sheet), `test/shell/treeToggle.test.tsx` (new).

## Evidence
- Affected tests (styles, stylesContext, test/shell): 11 files, 149 tests pass.
- Typecheck: pass.
- Mutation checks (`task-15-l1-mutations.md`): 11 of 11 killed (breakpoint literal, a declared width, toggle never shown, Escape key, `defaultPrevented` guard, `aria-expanded`, map choice not closing, modal guard, text-field guard, focus return, Escape never closing).
- Full gate (through the lock, `--no-file-parallelism`): 382 files, 7,571 pass / 2 fail / 5 skipped. The 2 fails are known: `core/test/config/engine.test.ts` (subject `porymap.project.cfg` env fail) and `ui/test/shared/BlockEditorDialog.test.tsx > keeps invalid numeric text visible without sending it` (load flake, recorded in `task-reports/pokemap-plan-14a/task-14a-4c-ledger.md`). Typecheck pass. UI build pass (`index-C-v4fokc.css` 54.62 kB).
- Live (headless Playwright against the worktree's servers, GBA subject read-only, PerfPlus read-only; screenshots beside this file):
  - GBA 1,024 px: toggle visible, tree hidden, drawer opens over the canvas (`l1-gba-1024-drawer.png`), choosing a map closes it, page `scrollWidth` 1,024, rail 272 px, map canvas 752 px.
  - GBA 1,031 px: toggle shown, sidebar `position: absolute`. 1,032 px: toggle `display: none`, tree in the row (280 px), canvas 752 px, no page scroll.
  - GBC 1,024 px: no page scroll, toolbar fits (wraps to two rows), rail 272 px, map canvas 752 px (`l1-gbc-1024.png`). The plan's toolbar overflow was at 720 px; no `.toolbar` change was needed at 1,024 px.
  - Not done: 1,023 px, the GBC drawer open, and the Add Event dialog, palette rail and encounter lens opened once each at 1,024 px. The drawer logic is the same at every width under the breakpoint; those are left for the 15-4b live acceptance (it opens the view at 1,024 px in both families).

## Findings not fixed (deferred)
- The tree's own content is wider than its box (`scrollWidth` 348 against 264, pre-existing at 1,032 px in the row too): a horizontal scrollbar in the tree.
- `treeOpen` stays true across a resize past the breakpoint; the drawer closes before the dirty-switch prompt; the drawer and the world context menu share z-index 12 (the menu paints over it); the drawer's hide/show CSS is pinned only by the live check; Escape can also exit in-context editing or close the world context menu in the same press (all reviewer S3s).
