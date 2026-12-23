- **Severe** — `packages/core/src/gbc/write/mapListPatch.ts:141–145` silently skips unsupported pointers. Given `dw MapGroup_One + 0` followed by `dw MapGroup_Two`, requesting group 1 inserts into group 2. The existing reader counts both pointers.
- **Severe** — `packages/core/src/gbc/write/mapListPatch.ts:181,215` misses whitespace variants. `addMapScript('INCLUDE  "maps/NewMap.asm"', null, "NewMap")` inserts a duplicate instead of throwing `MAP_EXISTS`.
- **Should-fix** — `packages/core/src/gbc/write/mapListPatch.ts:105–112` validates only the last constant. Group 1 containing `newgroup ONE\nmap_const BROKEN\nmap_const A, 1, 1 ; 2\nendgroup` accepts another constant despite the malformed first entry.
- **Should-fix** — `packages/core/src/gbc/write/mapListPatch.ts:197,219` implements fallback after the last directive instead of EOF. With `INCLUDE "maps/A.asm"\n; footer\n` and a null anchor, the new script precedes the footer.

Static review only. No tests or builds run.

VERDICT: changes