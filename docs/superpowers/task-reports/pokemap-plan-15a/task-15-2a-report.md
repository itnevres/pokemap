# Task 15-2a: Crystal landmarks and fly points

Tier: High, because it parses game source and an off-by-8 coordinate looks almost right.

## What was built

`packages/core/src/gbc/load/regionMap.ts` (`loadGbcRegionMap`), new finding codes and `FileSource` kinds, and unit and corpus tests.

## Choices not spelled out by the card

- `constants/landmark_constants.asm` ends with `const_def $7f, -1`, which `constCounter` cannot read. The loader counts the first `const_def` block only, so `EVENT` and `GIFT` are left out without naming them.
- `KANTO_LANDMARK` uses the same fallback to comments as the fly point constants. `REGION_SPLIT_COMMENTS` records that the comments were used.
- If there is no comment either (`REGION_SPLIT_UNRESOLVED`), a landmark goes on Johto and a fly point goes on its landmark's page.
- A row that cannot be read is an `UNSUPPORTED_SHAPE` defect and keeps its position, so later rows do not shift.
- Liveness comes from `INCLUDE` lines in the root and `engine/` `.asm` files. The scratch corpus copies have no root `.asm` files, so the corpus test checks liveness for `landmarks.asm` and `flypoints.asm` only.
- A constant's position is its counter value, so `const_skip` leaves a gap instead of shifting rows.
- The loader is not exported from the package index, the same as the GBA loader.

## Evidence

- Corpus (GBC subject and pokecrystal reference): 95 landmarks on the pages plus the special row make 96, 24 fly points (12 and 12), no findings.
- A read-only run on the two real project folders gave liveness `included` for all four files and no findings.

## Mutation checks

Each mutant ran against `gbcRegionMap.test.ts`.

| Mutant | Failing test |
|---|---|
| x + 8 applied twice | keeps the source point of the New Bark Town row and derives the sprite position |
| x + 8 left out | keeps the source point of the New Bark Town row and derives the sprite position |
| Johto and Kanto fly point split swapped | splits fly points at the flypoint constants, at their landmark's point, and stops at db -1 |
| Constants shifted by one row | 14 tests, including keeps the source point of the New Bark Town row and derives the sprite position |
| Reading past `db -1` | splits fly points at the flypoint constants, at their landmark's point, and stops at db -1 |

The mutants were run again after the last source change (a return type in `landmarkConstants`). Typecheck passed and both test files passed (21 tests, corpus test not skipped).
