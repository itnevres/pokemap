**Earlier findings**
- Fixed — unsupported and multi-pointer `dw` directives, stray labels, script whitespace, malformed earlier constants, and blank header arguments.
- Partially fixed — multipart block entries.
- Resolved by design — null anchors insert after the last entry. Expression arguments remain valid.

**Remaining findings**
- **Severe** — `mapListPatch.ts:210,223–224` still splits multipart data when the second directive has an offset. `addMapBlocks('A_Blocks:\n\tINCBIN "a.blk"\n\tINCBIN "b.blk", 0, 4', "A", "NewMap")` inserts between the two directives.
- **Severe** — `mapListPatch.ts:150–159` accepts duplicate group pointers. Replace `dw MapGroup_Two` with `dw MapGroup_One` in `MAPS`, then add to group 1. The existing reader assigns the inserted header to group 2.
- **Should-fix** — `mapListPatch.ts:92–94` accepts a nameless group. `addMapConstant("newgroup\nmap_const A, 1, 1\nendgroup", 1, CONST)` succeeds despite `parseMapGroupNames` rejecting that shape.

Static review only. No tests or builds run.

VERDICT: changes