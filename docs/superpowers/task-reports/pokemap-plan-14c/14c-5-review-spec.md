# 14C-5 spec review (GBA new-map planner)

Range: `d57a5e8c..HEAD` (7c16cc05, 36dfecfb). Judged against plan Task 14C-5, spec rulings C1-C9, C11, C12, and the conductor contract `brief-14c5-contract.md`. This was a read-only review. No tests were run.

## Verdict: PASS WITH FINDINGS

The code meets every plan requirement and every contract clause. No finding blocks the work. The findings below cover one place where the contract departs from the spec wording (it should be recorded) and some test gaps.

## Requirement-by-requirement

| Requirement | Result | Where |
|---|---|---|
| C7 file set and order (map.bin, border.bin, map.json, scripts.inc, layouts.json, map_groups.json, event_scripts.s, then the neighbour) | Met | newMap.ts:480-495. Test pins the exact list: newMap.test.ts:350-362. Case D gives 7 files: :565-571 |
| No build-output files | Met. Only the 7 or 8 entries above. | Same tests. The corpus test also checks that the set of changed files equals the plan's paths: corpus:167-170 |
| map.json key set from the destination group, never a shared_* set | Met. Sets with shared_* keys are skipped and ties go to the first set seen. | newMap.ts:151-164, 390-391. Case C (the Indoor group has 2 shared vs 1 standard) pins it: test:536-542 |
| layouts.json entry carries only the sibling keys | Met (filtered by the sibling key order) | newMap.ts:296-297, 378. Test :589-602 |
| layout_version required iff siblings carry it, never defaulted | Met for blank sources. A copy source falls back to the source layout's version (see F1). | newMap.ts:299-307 |
| C9 fill: neighbour border first metatile, collision 0, elevation 3, else {0,0,3} | Met | newMap.ts:344-348. Tests :422-428, :573-577 |
| C9 border: neighbour's bytes when both tilesets match, else the fill block repeated | Met | newMap.ts:357-362. Tests :370-374, :430-436 |
| Copy source: source bytes, size and tilesets | Met | newMap.ts:262-263, 340-353. Tests :514-534 |
| Reciprocal via `reciprocal()` (negated, -0 normalised) | Met | newMap.ts:331-336 |
| C11 size limit (each side >= 1, w*h <= 10240) | Met | newMap.ts:256. Tests :648-650, :676-688 |
| C12 dry parse of groups, layouts, new map and neighbour, plus bin lengths | Met | newMap.ts:428-477. Tests use reader injection: :690-716 |
| Neighbour map.json: bare 0 / null replaced, list appended, absent key inserted | Met | newMap.ts:419-423. Tests :413-420, :480-490, corpus :221-270 |
| Include line placed after the neighbour's include, else after the last map include, else at the end, with the line's whitespace copied | Met | newMap.ts:171-201. Tests :406-411, :492-498, :579-583 |
| Purity (the planner never writes) | Met. Only `readFileSync`/`existsSync` are called. | Test :722-729, plus the tree comparison on every refusal case: :665-674 |
| Refusals are {code,message} with files [] | Met | newMap.ts:213-214 |
| Golden scripts.inc vs Route48 | Met | corpus:193-203 |
| Corpus: each direction applied on a scratch copy, reopened, placed at the ghost position, untouched bytes identical | Met, except the 19 conflicts are compared by count only (F4) | corpus:128-189 |

## Hand-derived expected texts (checked line by line)

- Case A map.bin: fill {1,0,3} = 1 | 0<<10 | 3<<12 = 0x3001, which is LE `01 30`, x6 for 3x2. Correct.
- Case A border.bin: General/Town equals Alpha's tilesets, so Alpha's border `10 00 11 00 12 00 13 00`. Correct.
- DELTA_MAP_JSON: the TownsAndRoutes group gives the standard set with Alpha as exemplar. music is overridden to MUS_DELTA; MAPSEC_ALPHA, false, SUNNY, TOWN, true/false/true/true and NORMAL come from Alpha. The reciprocal of right +1 is left -1 with map MAP_ALPHA. The JSON.stringify nesting indent is right. Correct.
- DELTA_LAYOUT_ELEMENT: 11 sibling keys in sibling order, 4- and 6-space indents (the file unit is 2, read from `"layouts_table_label"`), frlg. The splice before LAYOUTS_TAIL matches `appendPretty` (indent taken from the `    }` line). Correct.
- map_groups: `insertArrayElement` reuses the `\n    ` gap, giving `"Beta",\n    "Delta"`. Correct.
- event_scripts: Delta goes at index 3 (after Alpha, at 2), Epsilon at 4 (after Beta), Zeta2 at 7 (after Hall2, at 6). Correct.
- ALPHA_FORWARD_LINK: `replacePretty` takes the line indent "  " from `  "connections": `, and the rendered list matches. Correct.
- Default fill: Alpha border[0] = 0x10, giving 0x3010 = `10 30`. Correct. Other secondary tileset: `01 30` x4. Correct.
- Case B: fill {2,1,3} = 2 | 0x400 | 0x3000 = 0x3402, which is `02 34`. Correct. Beta's border is `40..43`. Correct. Left -1 against Beta's height 4 leaves 1 shared row, and the reciprocal is right +1. Correct. Beta's link to Gamma has no reciprocal (Gamma's connections are null), so ONE_WAY. Correct. The appended text is correct.
- Case C: Alpha (width 4) down 0 against Copy1 (width 5) overlaps, and the reciprocal is up 0. Correct.
- Case D: no neighbour gives {0,0,3} = `00 30`, and the border is 2x2 of it. Correct.
- EDGE_OVERLAP: Beta's up link to Gamma covers x 0..5, and the new 3-wide map at offset 2 covers x 2..4, so they overlap. Correct. NO_EDGE_OVERLAP: Alpha's right edge covers y 0..2, and the new map at offset 3 covers y 3..4, so there is no shared block. Correct.
- 209x49 = 10241, which is over the limit. Correct. 128x80 = 10240, which is accepted. Correct.

## Mutation coverage (plan step 5)

| Mutation | Test that fails |
|---|---|
| Default layout_version | refusals: "no layoutVersion when the siblings carry layout_version" (test:651) |
| border_width when siblings lack it | "layout key-set variants" exact `Object.keys` (test:589-602) |
| Write a build-output .inc | "plans exactly the eight files, in order" (test:350); Case D `files.length 7` (test:568); corpus changed-set check (corpus:170) |
| Skip group registration | "map_groups.json lists Delta after Beta" (test:398). The real dry parse would also refuse, which fails "refuses nothing" (test:344) |
| Forget the .include line | "event_scripts.s includes Delta's scripts right after Alpha's include" (test:406) |
| Reciprocal not negated | DELTA_MAP_JSON `"offset": -1` (test:376); Case B `offset: 1` (test:476); apply test (test:767). Case C uses offset 0 and would not catch it. |
| Drop the dry parse | both GENERATED_UNREADABLE reader-injection tests (test:690-716) |

Every mutation on the list is covered. The implementer's own mutation run was not in the range, and there is no 14C-5 report in the task-reports folder yet. The ledger must record the runs.

## Findings

### F1 (minor): a copy source infers layout_version, against C8's "never inferred"
newMap.ts:303 (`form.layoutVersion ?? (blankSource === undefined ? sourceLayout!.layoutVersion : undefined)`), pinned by test:507-528 (Case C has no layoutVersion). The contract allows this, but spec C8 says layout_version is "never defaulted and never inferred". The choice is defensible: the tilesets and blocks are copied from the same source, so the source's version fits them. Still, the spec and the code disagree, and the departure is not on the conductor's list of known choices.
Fix: record a C8 amendment in the spec ("copy source: the source layout's version unless the form overrides"), or require `layoutVersion` for copy as well.

### F2 (minor): allowed layout_version values are hard-coded, not read from the project
newMap.ts:60, 300. C8 says the choice is "among the values the project's layouts use". The code accepts only `emerald|frlg|hns`. A project whose layouts use a fourth value, or only one value, is checked against the wrong set. The values match the subject today, so nothing breaks now.
Fix: build the allowed set from the `layout_version` values in `layoutsRaw.layouts`, or record the hard-coded set as a ruling.

### F3 (minor): a non-planar direction throws instead of refusing
newMap.ts:322. `checkNewConnection` calls `assertPlanar` (connections.ts:135) and throws `NonPlanarDirectionError` for `dive`/`emerge`. The contract says "never throws for a form problem". The type blocks this at compile time, but 14C-7 passes a decoded HTTP body, and a `direction: "dive"` there would become a 500 rather than a refusal. C3 forbids creating dive/emerge connections. Throwing is safe because nothing gets written, but the result is not the refusal shape.
Fix: check `isPlanar(connection.direction)` first and refuse with an existing code (for example `NO_EDGE_OVERLAP` with a message that names dive/emerge). Otherwise 14C-7 must validate the direction before calling the planner.

### F4 (minor): the corpus compares the 19 existing conflicts by count, not by identity
corpus:161 (`w.conflicts.length).toBe(baseline)`). The plan says "no new conflict and the existing 19 unchanged". If one conflict were resolved and another created, the count would match and the test would pass.
Fix: compare the sorted conflict lists (map name plus kind) before and after.

### F5 (minor): untested branches the contract specifies
None of these branches has a test:
- NAME_TAKEN for a layout *name* `<name>_Layout` alone (newMap.ts:273)
- NAME_TAKEN for an existing `.include "data/maps/<name>/scripts.inc"` (newMap.ts:288)
- the project-wide key-set fallback when the group has only shared_* maps (newMap.ts:391)
- a neighbour with no `connections` key, which goes through `insertObjectKey` (newMap.ts:423)
- the include fallback "append at end" when the file has no map include (newMap.ts:191-193)
- an explicit bad layoutVersion on a copy source

Any of these could regress silently.
Fix: add one fixture case for each.

### F6 (minor): C9 elevation-3 confirmation not evidenced
newMap.ts:345-347. C9 asks the builder to confirm the passable default against the subject's most common elevation value. Nothing in the range or the task-reports folder records that check.
Fix: record the measured most common elevation in the 14C-5 ledger entry.

## Notes (not findings)
- C7 says the layouts entry goes in through `insertArrayElement`. The code uses its own `appendPretty` (newMap.ts:121-135). This is justified: `insertArrayElement` writes compact `JSON.stringify` (jsonEdit.ts:129), which would break the "matching the file's indentation" requirement. The contract wording already allows it. Map groups do use `insertArrayElement` (newMap.ts:411).
- Known deliberate choices were accepted as given: {code,message}, GROUP_NOT_FOUND/SOURCE_NOT_FOUND, the layout_version iff rule, `connections: 0`, the label-check scope, and no .gitattributes change.
