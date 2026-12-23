All three reported inputs are now rejected. Two new severe cases remain in `packages/core/src/gbc/write/mapListPatch.ts`.

- **Line 216** — Null anchoring splits multipart block data when the final directive has an offset. `addMapBlocks('A_Blocks:\n\tINCBIN "a.blk"\n\tINCBIN "b.blk", 0, 4', null, "NewMap")`
- **Line 226** — Named anchoring splits block data continued with inline bytes. `addMapBlocks('A_Blocks:\n\tINCBIN "a.blk"\n\tdb $01, $02', "A", "NewMap")`

Both insert the new map before the existing map’s remaining bytes.

VERDICT: changes