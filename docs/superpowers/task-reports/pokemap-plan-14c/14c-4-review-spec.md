# 14C-4 spec review (GBC connection maths and attributes patcher)

Range: `e0d60362..HEAD` (c32721ff, 761a87b7, 7e3287c5, f0f5d1a8). Read-only review; no tests run (per brief).

## Verdict: PASS WITH FINDINGS

Counts: Critical 0, Important 2, Minor 3.

## What was checked and holds

- Every listed function exists with the planned signature: `addGbcConnection(text, neighbourName, {direction, targetName, targetConst, offset})` (attributesPatch.ts:184), `addMapAttributes(text, afterMapName | null, entry)` (:226), plus `sliceAttributes` (:71) and the maths wrappers `gbcPlaceFromConnection` / `gbcOffsetBetween` / `gbcReciprocal` / `gbcEdgeSpan` / `checkNewGbcConnection` (connections.ts:40-141).
- Placement equals `buildGbcWorld` (gbc/world/connections.ts:164-168): north/south `x + offset`, west/east `y + offset`, via the GBA `placeFromConnection` (edit/connections.ts:50-53) behind north->up, south->down, west->left, east->right. The hand fixtures in connections.test.ts:28-41 check out by hand (for example north 2 gives (12,15) and east -2 gives (16,18)).
- C2: `NO_EDGE_OVERLAP` uses half-open span overlap (connections.ts:103). `EDGE_TAKEN` is raised in the checker (:104) and in the patcher (attributesPatch.ts:194, after the shape check, so the lines equal the set).
- C10 neighbour edit: the set becomes the union in canonical order (:211-214). A `0` set becomes the single direction because `parseFlagWords("0")` gives an empty set. The line is inserted before the first later-direction line, or after the last line, or after the `map_attributes` line (:202-207). The legacy six-argument `connection` (:116), a non-`|` set (`+`, parentheses, unknown or duplicate word: :93-97) and a set/line mismatch (:124) all refuse `NEIGHBOUR_UNSUPPORTED`, and the message names the map.
- I checked every hand-derived `after` text in attributesPatch.test.ts:181-292 and :353-406 line by line against the implementation: all correct, including slice indices, CRLF, the unterminated final line, the preserved `; busy` comment, and hex `$FF`/`$0A`/`$10`.
- C12 (re-readability at patcher level): the corpus test re-reads every PerfPlus patch with `parseMapAttributes` and compares against old data plus one connection (corpus.test.ts:97-130). Lossless reslice (:74-85), EDGE_TAKEN for every taken direction (:139-158) and entry insertion after every block and at null (:160-193) are present.
- Plan Step 5 mutations: out-of-order lines (A1), set not updated (A2), `0 | WEST` (A3) and existing direction overwritten (A4) are all recorded KILLED by named tests. Survivors C5-C9 were pinned in f0f5d1a8 and re-run KILLED.

## Findings

### I1. Important: pret's 3-argument `map_attributes` is refused wholesale, which contradicts plan Step 1
- Where: packages/core/src/gbc/write/attributesPatch.ts:110 and packages/core/test/gbc/write/attributesPatch.corpus.test.ts:26-34, :92-95.
- Plan 14C-4 Step 1 says the corpus test "over PerfPlus and pret ... adding then re-reading ... yields the old data plus one connection". C10 names only two unsupported shapes: the legacy six-argument `connection` and a non-`|` set. Vanilla pret writes `map_attributes NewBarkTown, NEW_BARK_TOWN, $05` and its `connection` macro builds `MAP_CONNECTIONS_\2` itself (refs/pokecrystal attributes.asm:1-20), so the edit there is "insert the line, no set to splice". That is simpler than the 4-argument case. As built, every one of pret's ~390 maps refuses `NEIGHBOUR_UNSUPPORTED`. So on a vanilla pokecrystal-family project, "Add adjacent map" can never succeed.
- Fix: accept the 3-argument shape (insert the connection line in canonical order, skip the flags splice) and run the full corpus assertions on pret. Alternatively, record a binding ruling in the 14C spec (C10) and plan that pret-shape projects are refused, so the deviation is no longer silent.

### I2. Important: `addMapAttributes` never refuses an unrecognised shape, and writes a 4-argument line into a 3-argument file
- Where: packages/core/src/gbc/write/attributesPatch.ts:226-264 (docstring :222-224 "Block shapes elsewhere in the file are never validated"). Pinned by attributesPatch.test.ts:408-413 and by corpus.test.ts:160-193, which asserts the pret insert succeeds.
- The plan interface says "both refuse an unrecognised shape ... with `NEIGHBOUR_UNSUPPORTED`". In pret, `addMapAttributes(text, anchor, {..., connections:[north]})` emits `map_attributes ZzEntry, ZZ_ENTRY, $07, NORTH`. pret's macro ignores the fourth argument, so the file now holds a mixed shape, and the set written is dead text that can disagree with the real `MAP_CONNECTIONS_*` built by the `connection` lines. A later 14C-6 or phase-two (C20, no connection) plan writes this into a pret project without any refusal.
- Fix: derive the arity from the anchor block (emit 3 arguments when the anchor has 3), or refuse `NEIGHBOUR_UNSUPPORTED` when the anchor's `map_attributes` arity is not 4. Change the pret corpus assertion to match, and record which behaviour is binding.

### M1. Minor: the hand-derived grid "0, one and three connections x each of the four directions" is partial
- Where: packages/core/test/gbc/write/attributesPatch.test.ts:231-273.
- The 0-connection neighbour covers all four directions (Alpha). The one-connection neighbour (Delta, west) covers north, south and east, but never adding west to a one-connection block. The three-connection neighbour (Gamma) covers only north, inserted first. No hand text covers a three-line block taking a middle insert (missing south or west) or an end append (missing east). The corpus test covers these only in the parsed view and the line-count view, not as exact text.
- Fix: add a one-connection block with an east line (to add west) and three-connection blocks missing south, west and east, each with a spelled-out `after` text.

### M2. Minor: "the 2 known conflicts are unchanged" (plan Step 1) is not asserted
- Where: packages/core/test/gbc/write/attributesPatch.corpus.test.ts (absent).
- No 14C-4 test reloads a patched text into `buildGbcWorld` and compares conflicts. The synthetic target `ZZ_NEW` is not a map, so `buildGbcWorld` would throw on it anyway.
- Fix: record the deferral to 14C-6 (whose Step 1 restates the check) in the plan or ledger, or add a test that patches in a real target pair and asserts the 2 conflicts are unchanged.

### M3. Minor: the mutation evidence file is uncommitted and its table is malformed
- Where: docs/superpowers/task-reports/pokemap-plan-14c/14c-4-mutations.md:7 and :34.
- The file is untracked (`??` in git status). In row A3, `0 | WEST` is not escaped, which splits the row into extra cells. A second header appears mid-table at :34.
- Fix: write `0 \| WEST`, split the re-run into its own titled table, and commit the file with the task.
