- **MUST-FIX — `packages/core/src/trainers/addGbcTrainer.ts:76`: Pointer parsing still silently ignores directives that change entry positions.** In the fixture, wrap `dba FalknerGroup` in `REPT 2` / `ENDR`, and `dba SchoolboyGroup` in `REPT 0` / `ENDR`. The assembled table still has four entries: Falkner, Falkner, Youngster, Mysticalman. The parser instead reports the original four labels, so line 130 accepts `SCHOOLBOY,CAL1` and appends to Schoolboy even though that class now selects Youngster. Refuse unsupported table directives rather than silently skipping them; add this regression.

The three specific round-2 reproductions are now refused, with regression assertions at `packages/core/test/trainers/addGbcTrainer.test.ts:492`, `:501`, and `:510`. Their effectiveness was assessed statically, not by executing mutations.

Both real pointer tables have 67 entries matching all 67 group labels in order: PerfPlus uses `dba`, pret uses `dw`. No compatibility mismatch found in those files.

Tests and builds were not run, as instructed.

VERDICT: CHANGES NEEDED