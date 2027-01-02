# GBA block GET: canonical paths for the staged-grid lookup

**Tier: High.** The lookup decides which block the editor opens, and a wrong block is then edited and saved.

## What changed

- `packages/server/src/blockEditRoutes.ts`: the GBA lookup compares `canonicalTilesetPath` of both block file paths. The sorted-name choice, the disk read and the error text are unchanged.
- `packages/server/test/blockEditRoutes.test.ts`: four tests on the made-up project from `makeGbaFixture`. They need no private subject, so they run in CI. The project loader accepts the backslash spelling, so both spellings are covered.

## Red run and mutation check

The new tests were run with the exact text comparison still in place. This is the same code as the mutant the card names.

- `./` segment: failed, `expected 1 to be 2`.
- Backslashes: failed, `expected 1 to be 2`.
- Different block files stay separate: passed, as it should on both versions.

With the fix, all four pass.

Review asked for the reverse case (the painted layout spelled differently). A second mutant, with the canonical call removed from the candidate side of the filter only, fails that test and no other.

## GBC lookup (checked, not changed)

One file **can** reach the GBC lookup under two spellings. `loadGbcMaps` (`packages/core/src/gbc/load/map.ts`) sets `blkPath` to the raw `INCBIN` string from `data/maps/blocks.asm`, with no normalising. Two `INCBIN` lines such as `"maps/A.blk"` and `"maps/./A.blk"` would therefore give two different `blkPath` values for one file. The same exact comparison appears in:

- `blockEditRoutes.ts`, the GBC `sharing` filter;
- `blockEdit/gbcOps.ts`, the staged-grid winner and `sharingMaps`;
- `blockEdit/usage.ts`, where maps are grouped by grid file.

No real case was found: none of the 305 `INCBIN` lines in PokeCrystal PerfPlus or the 302 in the pokecrystal reference has a `./`, `../`, `//` or backslash spelling. Maps that share a file there use stacked labels on one `INCBIN`, which gives one string.

## Gate

- ESLint on the two changed files: pass.
- `npm run typecheck`: pass.
- `npx vitest related --run --maxWorkers=3` on the two changed files: 38 files, 1093 tests passed, none skipped. The log ends with a vitest-pool "Timeout terminating forks worker" notice for `jsonContentType.test.ts`; the exit code was 0.
- Both subject repositories had a clean `git status` before the run.

## Review

Claude Opus through Antigravity, spec and quality as separate sections of one pass. Spec: approve. Quality: changes (reverse spelling case untested; temp folder left behind if setup failed). Both are fixed. Its question about the helper is closed: `canonicalTilesetPath` replaces backslashes itself, resolves `..`, and does not change letter case. The Linux run of the backslash case is CI.
