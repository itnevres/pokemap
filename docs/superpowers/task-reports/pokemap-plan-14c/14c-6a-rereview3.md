Both previous inputs are fixed.

**Severe — `packages/core/src/gbc/write/mapListPatch.ts:228`** accepts any label as an entry boundary, silently splitting contiguous block data.

```ts
addMapBlocks('Route1_Blocks:\n\tINCBIN "maps/Route1.blk"\nRoute1Extension:\n\tdb $01, $02', "Route1", "NewMap")
```

The new map is inserted before `Route1Extension`, corrupting Route1’s block layout.

VERDICT: changes