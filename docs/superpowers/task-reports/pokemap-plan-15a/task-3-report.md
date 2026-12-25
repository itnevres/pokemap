# Plan 15a, row 15-3: town map read routes

Tier: Medium. These are two read-only routes over existing loaders, and a wrong answer fails a test.

## What was built

- `packages/server/src/regionMapRoutes.ts` serves `GET /api/region-map` and `GET /api/region-map/page/<id>.png`. It imports neither family. Each family mounts it with its own loader, renderer and input list.
- The model and the drawn PNGs are kept in memory. They are reused while the path, size and modification time of every input file are unchanged.
- The input lists cover more than the model's `sources`: the C files, the makefiles and `data/maps/*/map.json` for GBA, and every `.asm` file the include scan reads for GBC.
- Crystal's loader names its Johto and Kanto pages even with no town map files. The route answers no pages when no page has art or items.

## Live requests (read-only)

`git status --porcelain` of both subjects was the same before and after.

| Family | Page id | Size | Items | Picture |
|--------|---------|------|-------|---------|
| GBA | `sRegionMap_MapSectionLayout` | 512 x 512 | 92 | 200, the region drawn in the top left, sea elsewhere |
| GBA | `sRegionMap_MapSectionLayout_Hoenn` | 512 x 512 | 54 | 200, Hoenn drawn in the top left |
| GBA | `sRegionMap_MapSectionLayout_Johto` | 232 x 136 | 56 | 404, the page has no art |
| GBC | `Johto` | 160 x 144 | 58 | 200, the Johto town map in colour |
| GBC | `Kanto` | 160 x 144 | 61 | 200, the Kanto town map in colour |

The GBA model took 962 ms on the first call and 222 ms on the second, which is the cost of reading the file times. GBC took 65 ms and 15 ms.

## Gate

Gate at 36faa04f: lint pass, typecheck pass, affected 1099 pass/0 fail/39 files, corpus run with 257 pass across the new test and the region map tests (subjects unchanged). No new test skips in CI, so `EXPECTED_SKIPPED` is unchanged. Combined review (Gemini): approve.
