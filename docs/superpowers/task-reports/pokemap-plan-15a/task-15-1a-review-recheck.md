# Task 15-1a re-review of fix round 1 (e9225f4f)

Range: `f73f76f7..e9225f4f`. I read it only through git. Probes ran with tsx on copies taken by `git show e9225f4f:` (in `scratchpad/rc15a1a`). I did not run vitest or edit the worktree.

## Verdict: CHANGES NEEDED (0 Critical, 0 Important, 3 Minor, 5 Nit)

Every fix the brief asked for has landed. Each one is guarded by a new test that fails when the fix is reverted (mutation table below). One exception is a new test that does not guard what its name says (Minor 1). The other two Minors are gaps in the same parser that the fix's own comment claims to close. Neither is a regression: both behaved the same before the fix. Minor 1 is a one-line change and should be fixed. Minors 2 and 3 could be deferred by a ruling.

## Requested fixes: status

| Finding | Status | Evidence |
|---|---|---|
| Q1 sorted listing | Fixed | `regionMap.ts:52-55` sorts `names` with the default `.sort()`, which compares UTF-16 code units, the same as `<` (probe: `. Z _ b j`). On NTFS the raw readdir order here was `.json.txt, .Zed.json.txt, sectionsz, sections_x`; after the sort it is `.Zed, .json.txt, _x, z`. With the names sort removed, the Zed test fails. `loaded.sort` (line 106) can no longer change anything; removing it fails no test, which is fine. |
| Q2 key/value loops | Fixed | Probes A/B from my report now give `[extra, id]` and `[name, id]`. Placeholder loops are pushed to `open` but never listed (`templateKey.ts:21-25`). |
| Q3 comments, dotted chains | Fixed for single-line comments | Comments are blanked to the same length, so event positions keep their order (`:35`). `{# a #}{{ s.id }}{# s.map_section #}` gives `[id]`, and `{# {% endfor %} #}` no longer pops a loop. For multi-line comments see Minor 3. |
| Q4 message assertions | Fixed | KEY_MIXED now pins `'1 entries use "map_section", 1 use "id"'`. The mismatch message pins both quoted keys, so swapping `idKey` and `tk.key` fails the test. |
| Q5 links | Fixed | `isSymbolicLink()` is accepted for the region map directory and for `*.mk` (`:29,53`). A link to a directory, or a dangling link, ends up as JSON_UNREADABLE. The `.mk` side has no test (Nit 2). |
| Q8 / Spec 1 unreadable file | Fixed as you decided | Each unreadable file gets a JSON_UNREADABLE defect, listed first and in name order (probe: two unreadable files `_a` and `_z`, then the readable `_b` finding). An unreadable file on its own still returns the defect (`:75`). |
| Spec 2 `a.s.id` | Resolved the other way. I withdraw that finding. | The new lookbehind `(?<![A-Za-z0-9_.])` means `a.s.id` is not a read of `s`. That is right for Inja: it is attribute access on `a`, not on the loop variable. My spec finding read "word boundary" too literally, and it contradicted quality finding 3. The brief's wording should be corrected (Nit 5). |

## Findings

### Minor 1: the "no dot" pairing test is vacuous. The mutation it is named after survives.
`packages/core/test/regionMap/sources.test.ts`, the new test "a template whose name only starts with the JSON's stem (no dot) is not paired with it". It uses `region_map_sectionsX.json.txt`. Mutating `regionMap.ts:44` from `startsWith(`${stem}.`)` to `startsWith(stem)` still rejects that name, because of the length guard on `:45`. The name is 29 characters and the guard needs more than 19+1+9 = 29.

I ran the mutant on a copy, and every new test passed. A direct probe gives:
- `region_map_sectionsXY.json.txt`: original false, mutant true.
- `region_map_sections_johto.json.txt`: original false, mutant true.

Failure scenario: someone loosens the pairing. `region_map_sections.json` then pairs with `region_map_sections_johto.json.txt`, the key or the mismatch defect comes from the wrong template, and no test notices. That is spec finding 4, and it is still open.

Fix: name the template `region_map_sections_johto.json.txt`, or any name with two or more characters before `.json.txt`.

### Minor 2: a `{% for %}` tag whose list expression has a space is still missed, and its endfor pops the enclosing loop
`templateKey.ts:6`. The list group is `(\S+?)\s*-?%\}`. Probe F: `{% for i in range(0, 3) %}{% endfor %}` inside `## for s in map_sections`, followed by `{{ s.id }}`. Probe G: the same with `{% for e in at(s, "x") %}`. Both give `reads: []`. The tag does not match, the `{% endfor %}` pops `s`, and the later `s.id` has no owner. The result is a TEMPLATE_KEY_UNKNOWN (neither) where there should be a key, or a hidden KEY_TEMPLATE_MISMATCH.

This was already the case before the fix, and the regex I proposed in Q2 has the same hole. But the comment on `:3` now says "so every endfor pops the loop it closes", and for tags that is not true. The `##` form is unaffected because `LINE_FOR` is not anchored at the end. It does give the list key `range(0,` (Nit 3).

Fix: match the tag head as `for\s+([^%]+?)\s+in\s+([^%]+?)\s*-?%\}`, and treat a list expression that is not a simple name as a placeholder. Add probe F as a test.

### Minor 3: multi-line `{# ... #}` comments still count as template code
`templateKey.ts:8,35`. `COMMENT` is applied to one line at a time, and `LINE_FOR`/`LINE_ENDFOR` test the raw line. Probe J, a commented-out old block:
```
{#
## for s in map_sections
{{ s.map_section }}
## endfor
#}
## for s in map_sections
{{ s.id }}
## endfor
```
This gives two `map_sections` loops, one reading `map_section` and one reading `id`. `templateKeyFor` then returns `both`, and the result is TEMPLATE_KEY_UNKNOWN. The real key is hidden. This is Q3's scenario in a multi-line form, and it is the more likely shape for keeping an old template version around.

Fix: blank comments over the whole text before splitting into lines, keeping newlines: `text.replace(/\{#[\s\S]*?#\}/g, m => m.replace(/[^\n]/g, " "))`. Then run `LINE_FOR`/`LINE_ENDFOR` on the blanked line.

### Nits
1. Key/value shadowing, probe L: `## for v in map_sections` / `{% for k, v in v.extra %}{{ v.map_section }}{% endfor %}`. The inner `v.map_section` is credited to the outer `v` (the placeholder's variable is `"k, v"`). Result: `both`. Fix: store the placeholder's names split on `,` and let it own reads of those names.
2. Nothing tests the symlinked `.mk` path (`regionMap.ts:29`). The mutant `e.isFile() && ...` passes every test. Locally, the symlinked-JSON test also returns early without the symlink privilege, so on this machine only the junction tests guard the names filter.
3. `## for i in range(0, 3)` is listed with the list key `range(0,`. It is harmless, because no JSON key can equal it, but it is noise in `loops`.
4. Two messages are thin:
   - The JSON_UNREADABLE message for an I/O failure names no reason. Adding `err.code` (EISDIR, EACCES, EBUSY) would tell a lock apart from a link to a directory.
   - When the unreadable file is the template, the paired JSON also gets TEMPLATE_KEY_UNKNOWN `(no-loop)`, which is misleading. The defect comes first, so this is acceptable under your decision.

   Separately, spec finding 5b is still open: F10 checks only `message.length > 0`. It was outside this round's list.
5. Record the `a.s.id` ruling in the 15a spec: a read is `VAR.PROP` with no identifier character and no `.` before `VAR`.

## Mutation evidence (run with tsx on copies, using the new tests' exact inputs and expected values)

| Mutant | Result |
|---|---|
| names `.sort()` removed | Zed test fails |
| names sort and `loaded.sort` both removed | order test and Zed test fail |
| `loaded.sort` removed only | survives (a no-op now) |
| names filter back to `isFile()` | both junction tests fail |
| unreadable push removed | both junction tests fail |
| unreadable listed last | unreadable+readable test fails |
| empty-files branch returns `[]` | only-unreadable test fails |
| `.mk` filter back to `isFile()` | survives (Nit 2) |
| pairing `startsWith(stem)` | survives (Minor 1) |
| old `LINE_FOR` | kv-stmt test fails |
| old `TAG` | kv-tag test fails |
| placeholder listed | kv-tag and kv-stmt tests fail |
| placeholder not pushed to `open` | kv-tag and kv-stmt tests fail |
| comment blanking removed | comment test fails |
| old READ lookbehind | chain test fails |

The symlinked-JSON test returned early here, because there is no symlink privilege. On Linux CI it runs.

## Other checks (clean)
- The loose `LINE_FOR` head handles `for in_x in`, `for x in in_list` and `for index in`. Each gives the right variable and list.
- The `TAG` group `[^%]+?` cannot cross `%}`.
- `{%for ...%}` and the `{%- -%}` trim forms still parse.
- Blanking keeps character offsets, so the order of events on a line is unchanged.
- `afterEach` runs `rmSync` with `recursive` on trees that contain junctions. Node unlinks a link without following it, and the targets are inside the same temp root in any case.
- No skip-count change: the link test uses `return`, not `skip`.
