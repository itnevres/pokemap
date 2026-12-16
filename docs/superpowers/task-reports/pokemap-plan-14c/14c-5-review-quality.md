# 14C-5 quality review: GBA new-map planner (`planNewMap`)

Range: `d57a5e8c..HEAD` (7c16cc05, 36dfecfb). Files: `packages/core/src/edit/newMap.ts`, `packages/core/test/edit/newMap.test.ts`, `packages/core/test/edit/newMap.corpus.test.ts`.
Reviewer: read-only. I ran no tests, vitest or builds. I confirmed the two text findings by running a verbatim copy of `insertIncludeLine` and `upperSnake` in a standalone node script in the scratchpad.

## Verdict: PASS WITH FINDINGS

The JSON splices (`appendPretty`, `replacePretty`, `insertArrayElement`, `insertObjectKey`) are safe on the shapes this repo has: CRLF, tab indents, a missing trailing newline, one-element arrays, and odd spacing before `]` all give valid JSON that keeps the original bytes. The dry parse covers the JSON outputs. Name validation blocks path traversal: `NAME_RE` rejects `.`, `/` and `\`, and `group` must be a member of `group_order`. Two important findings remain. One is a silent byte corruption in `event_scripts.s`, which has no dry parse. The other is form input that throws instead of refusing.

## Findings

### 1. IMPORTANT: `insertIncludeLine` splices at the wrong offset when `event_scripts.s` mixes line endings
- Where: `newMap.ts:172-179` (offsets assume every line ends with the first line's EOL) and `newMap.ts:197-200`.
- Failing input (confirmed with a verbatim copy of the function):
  `'@ hdr\r\n@x\n@y\n@z\n\t.include "data/maps/A/scripts.inc"\n\t.include "data/maps/B/scripts.inc"\n'`, neighbour `A`, name `New`. Output:
  `...scripts.inc"\n\t.in\t.include "data/maps/New/scripts.inc"\r\nclude "data/maps/B/scripts.inc"\n`
  This splits B's include in the middle of the token. A file whose first line is LF but whose later lines are CRLF puts the new include on the same line as the neighbour's, with a stray `\n\r\n`. C12 has no reader for `event_scripts.s`, so nothing catches this before the write. It is plausible on Windows with autocrlf and partial edits.
- Fix: build `starts` from `/\r?\n/g` matches (each line's real terminator length) and use the target line's own terminator, not `eolOf(src)`.

### 2. IMPORTANT: form problems throw instead of refusing (all are outside the dry-parse `try`)
- `newMap.ts:356` / `newMap.ts:362`: an out-of-mask `fill` reaches `encodeBlocks`, which throws. Input: pokeemerald profile (metatile mask 0x3FF), `source: {kind:"blank", width:2, height:2, fill:{metatileId:1024, collision:0, elevation:3}, ...}` throws `block 0: metatileId 1024 does not fit mask 0x3ff`. `collision: 4`, `elevation: 16` and `metatileId: 1.5` also throw.
- `newMap.ts:322` and `:331`: `connection.direction: "dive"` (from untyped JSON at the route) makes `checkNewConnection` and `reciprocal` throw `NonPlanarDirectionError`.
- Fix: before any IO, check the fill against `proj.profile` masks and check that the direction is one of up/down/left/right. Refuse with a code, either new (`INVALID_FILL` / `INVALID_DIRECTION`) or an existing one with a clear message.

### 3. MINOR: the group insert index comes from the in-memory `proj.groups`, not from the file being spliced
- Where: `newMap.ts:390` and `:411`. `insertArrayElement(groupsBefore, [group], groupMaps.length, ...)` uses the length loaded by `openProject`.
- Failing input: an earlier creation (or an external edit) appended `X` to the group on disk, and `proj` was not rebuilt. The disk array is `["Alpha","Beta","X"]` and the in-memory one is `["Alpha","Beta"]`. The new map is inserted before `X`, which renumbers `X`'s map constant (group/index). The dry parse only checks `includes`, so it passes. If the disk array is shorter, the code throws instead of refusing. C15's handler rebuild makes this unlikely, hence minor.
- Fix: append at the array length read from `groupsBefore` itself. Either parse it or add an "append" helper.

### 4. MINOR: the dry parse checks border bytes against the planned border size, not the size that reads back
- Where: `newMap.ts:468`, with `:378` (key-set voting can drop `border_width/height`).
- Failing input: most siblings lack `border_width/height`, so the chosen order omits them, and the copy source (or same-tileset neighbour) has `border_width: 4, border_height: 4`. The 32-byte `border.bin` is copied, the new layout entry has no border keys, and `parseLayouts` reads 2x2 back. The check compares 32 with 4*4*2 and passes.
- Fix: compare `newLayout.borderWidth/borderHeight` (re-parsed) with `borderWidth/borderHeight` and with the `borderBin` length.

### 5. MINOR: `appendPretty`'s empty-array branch keeps the old interior whitespace
- Where: `newMap.ts:131` (`src.slice(array.start + 1)` keeps the bytes between `[` and `]`).
- Failing input: a neighbour `"connections": [\n  ],` becomes `[\n    {...}\n  \n  ],`, which adds a whitespace-only line and an extra newline. The JSON is valid but the diff is not clean.
- Fix: splice up to `array.end - 1`, so the new text replaces the interior: `src.slice(0, array.start + 1) + eol + inner + ... + eol + outer + src.slice(array.end - 1)`.

### 6. MINOR: broken layout paths (D25) are read without a check
- Where: `newMap.ts:346`, `:352-353`, `:361`. These read `${root}/${blockdataFilepath}` / `borderFilepath` even when `layout.brokenPaths` is set.
- Failing input: the copy source has `blockdata_filepath: "../../outside.bin"`. The planner reads a file outside the project and copies its bytes into the new `map.bin`. The size check only catches a wrong length.
- Fix: refuse when `sourceLayout?.brokenPaths` or `neighbourLayout?.brokenPaths` is non-empty.

### 7. MINOR: `upperSnake` splits a digit followed by a capital, so default ids differ from decomp convention
- Where: `newMap.ts:71`, which uses `[a-z0-9]` in the first class.
- Failing input (confirmed): `MtPyre_1F` gives `MT_PYRE_1_F` (pokeemerald: `MAP_MT_PYRE_1F`), `UnionCave_B1F` gives `UNION_CAVE_B1_F`, `B1F` gives `B1_F`. The id is editable and valid, but the default does not match the decomp.
- Fix: use `([a-z])([A-Z])` (Porymap's rule) and keep the acronym rule. Add tests for `SSAnne`, `MtPyre_1F` and `A__B`.

### 8. MINOR: UTF-8 decode and re-encode can silently rewrite bytes away from the edit
- Where: `newMap.ts:283`, `:409-412`, `:417` (`before.toString("utf8")` and later `Buffer.from(after, "utf8")`).
- Failing input: `event_scripts.s` holds a Latin-1 `0xE9` in a comment. It decodes to U+FFFD and is written back as `EF BF BD`. The atomic `before` check passes because `before` is the raw buffer. This is a repo-wide pattern, not new here.
- Fix: refuse (or splice bytes) when `!Buffer.from(text, "utf8").equals(before)`.

### 9. MINOR: the `<Name>_MapScripts` collision check looks in the wrong file
- Where: `newMap.ts:284-287`. The check only scans `data/event_scripts.s` for lines that start with the label. In the decomp those labels are defined in `data/maps/*/scripts.inc`, so a real collision (a label defined in another map's or a shared scripts.inc) is never detected. Only the build catches it. The test at `newMap.test.ts:631-635` passes only because it plants the label in `event_scripts.s`.
- Fix: scan the included `scripts.inc` files (or the loaded scripts, per C6) for `^<Name>_MapScripts:`.

### 10. MINOR: dead code, silently dropped input, and fallthrough
- `newMap.ts:454` and `:489`: `neighbourEdit !== undefined` is always true when `connectionEdit` is set, so the guard is redundant.
- `newMap.ts:63-66`: `LAYOUT_FALLBACK_KEYS` contains `layout_version`, so an empty layouts.json always requires a version, even on trees without one.
- `newMap.ts:397-404`: a `form.header` key outside the chosen key set is dropped without a warning. Because of `??`, a neighbour's explicit `null` falls through to the exemplar's value.
- `newMap.ts:378`: a sibling key with no planner value (a fork's custom layout key) is silently omitted by `renderPretty`'s undefined filter.

### 11. MINOR: test gaps and likely surviving mutations (reasoned, not run; there is no 14C-5 mutation report on file despite the High tier)
- No fixture covers CRLF, tab indent, mixed EOL, no trailing newline, empty `[]` or `[\n  ]` connections, `null` connections on a neighbour, or absent `connections`. The `insertObjectKey` branch (`newMap.ts:423`) is never exercised: the subject has no maps without the key, and the fixture has none. Replacing `eolOf` with `"\n"` or `indentUnit` with `"  "` would survive every test.
- No test makes the neighbour re-parse differ, so deleting the neighbour-connections dry-parse check (`newMap.ts:458-462`) survives. The same goes for the bin-length checks (`:465-470`).
- `upperSnake`: removing the acronym regex or the `__+` collapse survives, because no test name has an acronym or a double underscore.
- `chooseKeySet`: changing `>` to `>=` survives, because the fixture has no tie between distinct key sets.
- The include fallback that appends at end of file (`newMap.ts:191-193`) and the no-trailing-newline `lead` branch (`:199`) are untested.

## Checked and fine
- `appendPretty` and `replacePretty` with CRLF: `/\s/` trimming eats `\r`, and `lineIndentAt` keys on `\n`. With tabs, `indentUnit` returns `\t`. With one element, the indent is copied from the closing line of that element. With `"connections": 0`, `null` or `{}`, `replacePretty` uses the key line's indent.
- Traversal: `NAME_RE` blocks `..`, `/` and `\`. `mapId`/`layoutId` never reach paths. `group` is gated by `group_order` and only used as a lookup key.
- NaN or fractional width/height/offset are refused before any maths (`:256`, `:319`).
- Paths: `projectPaths` normalises `root` to forward slashes, and every entry is built from it.
- Performance: `proj.map` caches. Each `getMap` call rescans `allMapNames()` with `includes`, which is O(N²) once per open project for about 1,200 maps. That is acceptable.
