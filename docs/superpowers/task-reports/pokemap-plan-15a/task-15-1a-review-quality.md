# Task 15-1a quality review (GBA region map sections loader, core)

Range: f5281607 (tests and fixtures) .. f73f76f7 (implementation). I read the code only through `git show` and `git diff`. I did not run vitest. I ran the probes below with tsx on copies of the sources in the scratchpad.

## Verdict: CHANGES NEEDED

There are 2 important findings and 7 nits. No blockers.

What I checked and found clean:
- No prototype pollution. The code never assigns a dynamic key to an object. `entry[key]` is limited to x/y/width/height. `"__proto__"` from JSON.parse is an own property and lands in `extra` or as a list `jsonKey`. Probe D confirms this.
- BOM. The JSON BOM is stripped. A template BOM is matched by `\s` in LINE_FOR. Makefiles are unaffected.
- CRLF. The template splits on `\r?\n`, so line numbers stay correct. The makefile comment strip stops at `\r`.
- Every new source file is CRLF.
- No ReDoS. All four regexes are linear. A 200k-character unterminated `{% for` took 1 ms, and 20k repeated `{% for s in ` took 2 ms.
- Error boundaries. readdir and readFile failures never throw: the loader gives an empty result or skips the file. Bad JSON becomes a JSON_UNREADABLE defect, and a wrong shape becomes a JSON_SHAPE finding.
- Windows paths. `path` is always built as `${DIR}/${name}` with forward slashes, whatever separator the root uses.
- No new dependencies. Imports use the `.js` suffix. I found no unused locals.

## Findings

### 1. Important: template order follows readdir order, so `at` in a KEY_TEMPLATE_MISMATCH fix differs by platform. The loader's final sort is never exercised on Windows.
`packages/core/src/load/regionMap.ts:51-66`. `names`, then `files`, then `templates` keep raw `readdirSync` order. `templateKeyFor` (`templateKey.ts:59-75`) picks `firstEither`, and the per-key first read, from whichever template it reaches first. NTFS returns names in case-folded B-tree order. ext4 returns them in hash order.

Concrete input: the hns-v2-shaped tree from sources.test with JSON entries using `"map_section"`. Both `region_map_sections.constants.json.txt` and `region_map_sections.json.txt` read `map_section.id`.
- On Windows the fix reads "In src/data/region_map/region_map_sections.constants.json.txt line 12, ...".
- On Linux CI it can name `region_map_sections.json.txt` and a different line instead.

The same result object then depends on the filesystem. That breaks the "repeatable" property the plan relies on, across machines.

Separately, `loaded.sort` (line ~92) is effectively unguarded locally. I checked on this machine that NTFS readdir gives `region_map_sections.b`, `region_map_sectionsz`, `region_map_sections_x`, while `<` gives `.b`, `_x`, `z`. Every fixture name set in the tests sorts the same under NTFS and `<`. So deleting `loaded.sort(...)` survives the whole suite on Windows, and fails on Linux only by chance of hash order.

Fix:
- Sort `names` with the same `<` comparator right after readdir. That makes `templates`, `files` and `findings` deterministic, and `loaded.sort` becomes a no-op you can keep or drop.
- Add a loader test whose file names order differently under NTFS and `<`. For example, `region_map_sections_x.json` and `region_map_sectionsz.json` both exist, and the expected order is `_x` then `z`.
- Add a loader-level mismatch test with two paired templates that both read the wrong key, asserting the exact template path and line in `fix`.

### 2. Important: a key/value Inja `for` corrupts the loop stack and silently loses reads
`packages/core/src/regionMap/templateKey.ts:3,5` (LINE_FOR and TAG accept only `for IDENT in`) and `:26,43` (every endfor pops).

Inja supports `{% for key, value in obj %}` and `## for key, value in obj`. Neither form matches, so nothing is pushed, but its `endfor` still pops the enclosing loop.

Probe A:
```
## for s in map_sections
{% for k, v in s.extra %}{% endfor %}
{{ s.id }}
## endfor
```
This gives reads `[extra]` only. The `s.id` on line 3 has no owner and is dropped. `templateKeyFor` returns `neither`, so a real `id` key, or a real KEY_TEMPLATE_MISMATCH defect, is reported only as TEMPLATE_KEY_UNKNOWN. That is a wrong answer no test would catch.

Fix: match any `for ... in` (for example `for\s+([^%]*?)\s+in\s+(\S+?)`). For a form that is not a single identifier, push a placeholder loop that balances the stack but is not added to `loops`. Add a test using the probe above.

### 3. Nit: Inja comments and dotted chains count as reads
`templateKeyFor` and READ at `templateKey.ts:6`.
- Probe B: `{# old: s.map_section #}{{ s.id }}` inside a loop over `s` returns `both` (TEMPLATE_KEY_UNKNOWN). A commented-out old line hides the template key. Strip `{#...#}` from the line before scanning.
- Probe C: `{{ foo.bar.s.id }}` counts as a read of `s.id`, because the lookbehind allows a preceding `.`. Add `.` to the lookbehind class, as `sourceLiveness` already does.

### 4. Nit: tautological message assertions
- templateKey.test, `applyTemplateKey`, "different keys and built". `toContain("map_section")` is always satisfied by the jsonKey `"map_sections"`, and `toContain("id")` by the literal text "the id key". Neither checks which key the message names.
- sectionsJson.test F5 has the same problem: the KEY_MIXED template always contains both literals.

Assert the quoted forms instead, such as `use the id key "map_section"` and `reads "id"`. Otherwise swapping `list.idKey` and `tk.key` in the message survives.

liveness.test "never returns included" is also tautological, since no code path can return it. It is harmless.

### 5. Nit: symlinked files are silently skipped
`regionMap.ts:29,51`. `Dirent.isFile()` is false for a symbolic link. A symlinked `region_map_sections.json` (or `rules.mk`) yields no source and no finding. `Makefile` itself is read by name and is unaffected. Either follow links with `statSync` on `isSymbolicLink()` entries, or record the gap.

### 6. Nit: JSON.parse quirks break the "file order, untouched" contract in types.ts
`sectionsJson.ts:14,85`.
- Integer-like keys come first in `Object.entries`. `{"id":"A","10":1,"2":2}` gives `extra` as `[["2",2],["10",1]]`.
- A duplicate key keeps only the last value. In probe D, `{"map_sections":[A], "map_sections":[B]}` yields one list containing only B, with no finding. jsonproc (nlohmann) likely behaves the same, so this matches the build.

Both are unrealistic for these files. Document them on `SectionEntry.extra` and `RegionMapSource.meta`, or add a DUPLICATE_KEY finding later if a writer depends on byte-exact order.

### 7. Nit: the makefile comment strip is cruder than Make
`regionMap.ts:18`.
- `#` on a recipe line goes to the shell and is not a Make comment. `\t@echo "#"; $(JSONPROC) .../region_map_sections.json $@` reads as unreferenced.
- An escaped `\#` is treated as a comment.
- A comment line ending in `\` continues the comment in Make, but here it does not.

This is low impact. A comment would note it.

### 8. Nit: an unreadable matching file disappears without a finding
`regionMap.ts:57-59`. If `region_map_sections.json` exists but fails to read (permissions, or a lock on Windows), `tryRead` returns null and the file drops out of `sources` with no finding. The user cannot tell this apart from "no file". Consider a JSON_UNREADABLE defect with the errno.

### 9. Nit: small redundancies
- `regionMap.ts:71`: `templates.find(t => t.path === f.path)` is a linear lookup just to learn whether `f` is a template. `TEMPLATE_NAME.test(f.name)`, or a Map, says that directly.
- `templateKey.ts` `applyTemplateKey`: the `"the template"` fallback for `tk.at === null` cannot be reached, because `key !== null` implies `at !== null`. The `TemplateKey` type could encode that as a discriminated union.

## Mutation notes (by reasoning; vitest not run, per the brief)
- Removing `loaded.sort` survives on Windows (finding 1).
- Removing the `#`-comment strip fails liveness.test's comment cases. Dropping `.` from the sourceLiveness lookbehind fails `old.region_map_sections.json`. Removing BOM stripping fails F11. Changing `hasMs === hasId` fails F6. Swapping the unreferenced/defect severity fails sources.test and templateKey.test. All of these are guarded.
- Swapping `idKey` and `tk.key` in the mismatch message survives (finding 4). The fix-text swap is partly guarded by `toContain(TEMPLATE_PATH)` and the line number only.
