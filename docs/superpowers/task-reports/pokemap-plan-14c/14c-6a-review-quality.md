- **Severe — `mapListPatch.ts:138–143`** — With `MapGroupPointers::\n\tdw MapGroup_A, MapGroup_B\n\tdw MapGroup_C`, followed by normal group definitions, adding to group 1 patches C. The scanner silently skips the two-pointer directive and renumbers subsequent groups.
- **Severe — `mapListPatch.ts:153`** — Insert `ExtraLabel:` between `OneTown` and `OneHouse` in the `MAPS` fixture. Adding to group 1 inserts before `OneHouse`, shifting its existing positional ID. Refuse unexpected labels within a group.
- **Severe — `mapListPatch.ts:204–207`** — Given `A_Blocks:\n\tINCBIN "maps/A1.blk"\n\tINCBIN "maps/A2.blk"`, adding after A splits its contiguous block data. Refuse multipart entries.
- **Should-fix — `mapListPatch.ts:181,215,223`** — `addMapScript('INCLUDE  "maps/NewMap.asm"', null, "NewMap")` inserts a duplicate. Two spaces defeat duplicate and named-anchor detection, although fallback detection accepts them.
- **Should-fix — `mapListPatch.ts:105–111,155`** — `newgroup ONE\n\tmap_const BAD, 1\n\tmap_const OK, 2, 2\n\tendgroup` is patched despite the malformed first entry. Likewise, `map Foo, A,, C, D, E, F, G` passes the comma-count check. Validate every sibling’s arguments before insertion.

No existing-byte changes identified by static inspection. No tests or builds run.

VERDICT: changes