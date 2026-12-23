# Plan 15a: steps 15-L1 to 15-L4, 15-0, 15-1a, 15-1b and 15-4a (merged)

Merged: 15-0 (#137), 15-L1 (#138), 15-L2 (#140), 15-L3 (#141), 15-L4 (#145), 15-1a (#144), 15-1b (#148), 15-4a (#152). Reports: [task-reports/pokemap-plan-15a](../../task-reports/pokemap-plan-15a/). Text as it stood at `b2d9b69b`.

## Requirements

**Layout and stylesheet first (steps 15-L1 to 15-L4).** The new view is built on finished layout rules (D24a). The layout work and the stylesheet work run together; both rewrite layout rules.

- **Minimum width (U1).** `styles.css` has no `@media` rule. The sidebar (280 px, line 230), the rail (272 px, line 2831) and the canvas minimum (`min-width: 480px`, line 239) overflow below 1,032 px. `packages/ui/DESIGN.md:236-238,250` specifies a 260 px tree that resizes between 240 and 420 px; neither exists. The smallest supported width is 1,024 px and the tree collapses to a toggle first, under 1,032 px (280 + 480 + 272, tied to the declared widths by a test); the CSS (280 px, fixed) is right, so the resize claim leaves `DESIGN.md`. The GBC toolbar overflows at 720 px (page `scrollWidth` 803), below that minimum; re-check the toolbar at 1,024 px in both families.
- **Light theme (U4).** `[data-theme="light"]` (`styles.css:132-169`) cannot be reached; no code sets `data-theme`. Delete the block (`styles.css:151-188`), its "light mode" comments, and the claim and token copy in `packages/ui/DESIGN.md` (:33 and :129-155 on).
- **Stylesheet tokens and split (U5).** `styles.css` is one global sheet of 3,474 lines. It has 21 raw `z-index` declarations (values 1-12 and 1000) and no scale. The shadow `0 4px 16px rgba(0, 0, 0, 0.4)` is written out at lines 944, 973, 1047, 1085, 1287, 1460 and 1548.

  ```css
  /* before */
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  /* after */
  box-shadow: var(--shadow-popover);
  ```

  Add `--shadow-popover` and a named z-index scale (`--z-overlay`, `--z-popover`, `--z-dialog`, `--z-toast`). Then split the sheet by area (shell, canvas, palette, dialogs, world) and import the parts in the current order. Tier Low for the tokens (mechanical; `styles.test.ts` and a live check), Medium for the split.

## Traps

4. **A fourth view compiles without being handled.** `Mode` is `"map" | "world" | "dungeon"` (`ui/src/shell/adapter.ts:10`) and the shell switches on it with ternaries (`shell/FamilyApp.tsx:257-273`), so a new mode falls into the dungeon branch silently. The adapters gate their hooks on it (`gba/adapter.tsx:30-31`, `gbc/adapter.tsx:30-32`) and `FamilyRuntime` has one render slot per mode (`adapter.ts:76-78`). The first UI task adds an exhaustive check.
5. **Count `z-index` declarations, not grep lines.** `styles.css` has 21 `z-index` declarations; a plain grep finds 25 `z-index:` matches and 34 lines that mention `z-index`, because comments count too. Recount on the day. The split changes what `packages/ui/test/styles.test.ts` parses, so that test changes with it.

## Rulings

- The smallest supported window width is 1,024 px; the tree collapses to a toggle first.
- The sidebar CSS (280 px, fixed) is right; delete the resize claim from `DESIGN.md`.
- The light theme is deleted: the block and the `DESIGN.md:33` claim.

## Subtasks

- 15-L1 minimum width 1,024 px, the tree collapsing to a toggle first, the `DESIGN.md` resize claim removed, the toolbar re-checked at 1,024 px in both families (`packages/ui/src/styles.css`, `DESIGN.md`, `packages/ui/test/styles.test.ts`; High, layout; verify `packages/ui/test/styles.test.ts` and live).
- 15-L2 delete the light theme block and the `DESIGN.md:33` claim (Low; verify `packages/ui/test/styles.test.ts`).
- 15-L3 shadow token and z-index scale (`packages/ui/src/styles.css`, `packages/ui/test/styles.test.ts`; Low; verify `packages/ui/test/styles.test.ts` and live).
- 15-L4 split the sheet by area (`packages/ui/src/styles/*.css`, the import site, `packages/ui/test/styles.test.ts`; Medium; verify `packages/ui/test/styles.test.ts`, the UI build and live). After 15-L3.
- 15-0 the three residual checks the spec lists (regenerate the entries header in a scratch clone and build; the GBC tile-id sources; the town map palette colours). The spec holds the measurement of both formats, including that the GBA game reads `src/data/heal_locations.h`, not the JSON (Plan 5 trap 9).
- 15-1a GBA sections: types, discovery, liveness, template key, JSON lists, key-preserving (High, parsing).
- 15-1b GBA grids, entry tables, art pairing, findings (High, parsing). Done.
- 15-4a the fourth mode and its exhaustive check (Medium, shell).

## Acceptance

- The shell works at 1,024 px in both families: the tree collapses to a toggle first and the toolbar fits (15-L1).
- The light theme block and its `DESIGN.md:33` claim are gone, and the resize claim has left `DESIGN.md` (15-L1, 15-L2).
- `packages/ui/test/styles.test.ts` passes on the token scale and on the split sheet, the UI builds, and a live check looks unchanged (15-L3, 15-L4).
- The spec records the measurement of both formats in both subjects and the reference engines, and the ledger answers its three residual checks (15-0).
