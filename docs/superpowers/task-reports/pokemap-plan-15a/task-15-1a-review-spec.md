# Task 15-1a spec review (spec pass)

Verdict: **CHANGES NEEDED** (1 Important, 4 Minor)

Scope: `f5281607..f73f76f7` (tests from f5281607, implementation f73f76f7). I read all code through `git show f73f76f7:<path>`, not from the working copy. Contract: brief "What is being built" (lines 7-58), spec R1-R4, Verification 1, 2 and 4.

## Method

- Went through the brief clause by clause against `types.ts`, `templateKey.ts`, `sectionsJson.ts` and `load/regionMap.ts`.
- Copied the four sources to a scratch folder (`scratchpad/rv15a1a`). Ran them with tsx, read-only, against the real checkouts: subject `game`, plus refs pokeemerald, pokefirered, pokeemerald-expansion, modern-emerald, pokeclassic, hns-v2, heart-and-soul and Hyper-Emerald. Also ran edge probes. I did not run vitest and did not touch the worktree.
- Real-corpus output matches every expected value in the brief's corpus section:
  - subject: 115 `map_section`/`map_section`, and the johto file is `unreferenced` with a template key of null and one `TEMPLATE_KEY_UNKNOWN` finding.
  - pokeemerald: 213 id/id. pokefirered: 197 id/id, with the 4 sources in string order. pokeemerald-expansion: 209 id/id. modern-emerald: 215 map_section/map_section. pokeclassic: empty.
  - Every source is `built` except the johto file.
  - Beyond the brief: hns-v2 gives `map_sections` 219 and `hns_map_sections` 124, both id/id, no findings. heart-and-soul gives the same result as the subject.

## Clause check (all conform unless listed under Findings)

- types.ts: matches the brief's types exactly. The only extra is the exported `TemplateKey` interface, which has the same shape as `ReturnType<typeof templateKeyFor>`.
- parseTemplateLoops:
  - Recognises `## for` with optional leading whitespace, and `{% for %}` / `{%- -%}` anywhere on a line.
  - The `## endfor` / `{% endfor %}` forms share one stack, so loops can nest.
  - Lines split on `\r?\n`. A loop's line is the line of its `for`.
  - A read goes to the innermost open loop whose variable matches. `existsIn(VAR, ...)` has no dot, so it is never a read.
  - Loops are returned in `for` order.
- templateKeyFor: no-loop, neither, both and ok behave as specified. `at` is the first read of the key (ok) or of either key (both).
- applyTemplateKey:
  - `templateKey` is set to `tk.key`.
  - UNKNOWN is a `finding` with fix null, and its message names the jsonKey and the reason.
  - MISMATCH is a `defect` for built or unknown and a `finding` for unreferenced. Its message names the jsonKey and both keys; its fix names the template path, the line and what to change.
  - A list with idKey null, or equal keys, gets no finding.
- parseSectionsJson:
  - A leading BOM is stripped.
  - A parse error gives a `JSON_UNREADABLE` defect that carries the parser message, and a fix that names the file.
  - A root that is not an object gives a `JSON_SHAPE` finding.
  - A list is detected when any element is an object with a string `map_section` or `id`. Other properties go to meta. Zero lists gives `JSON_SHAPE`.
  - Non-object elements are skipped and their index still counts.
  - Fields are lifted only when the type is right; everything else goes to extra.
  - `KEY_MIXED` is raised once per list, with counts and a fix. `ENTRY_NO_ID` is raised per entry that carries neither key, and not for entries that carry both.
- sourceLiveness:
  - No texts gives `unknown`.
  - `#`-to-end-of-line is stripped before matching.
  - The match is a whole token bounded by `(?<![A-Za-z0-9_.-])` / `(?![A-Za-z0-9_.-])`, with the file name regex-escaped.
  - `included` is never returned.
- loadGbaRegionMapSources:
  - Matches `region_map_sections*.json` and `region_map_sections*.json.txt` in `src/data/region_map`. A missing directory gives an empty result.
  - Makefile texts are `Makefile` plus the `*.mk` files directly in the root.
  - Pairing: `<stem>.json.txt`, or `<stem>.<non-empty>.json.txt`.
  - sha256 is computed over the raw bytes. Sources are sorted with plain `<`. Findings come out in source order.
  - `path` is built from a constant `/`-joined directory, so a root with backslashes is fine. Nothing is written.

Test pinning (reasoned per mutation; no vitest run):

| Mutation | Caught by |
|---|---|
| Template key swapped (`id` and `map_section` exchanged) | templateKey truth table and the real-template `it.each` |
| Template ignored (key always null) | sources "matching keys give no finding", and pokefirered/hns-v2 "no findings" |
| Liveness by substring (`includes`) | liveness "not found inside a longer .json.txt token" and the head/tail tests |
| Too-wide pairing (every template in the folder) | sources subject case: johto would get `map_section` and lose its `TEMPLATE_KEY_UNKNOWN` |
| Too-narrow pairing (exact `<stem>.json.txt` only) | pokefirered case: no-loop would add findings |
| Sort with `localeCompare` | subject order: CLDR sorts `_` before `.`, so johto would come first |
| Key normalised to `id` | F2 |

## Findings

### 1. Important: a file that cannot be read is dropped silently (Verification 1)

`packages/core/src/load/regionMap.ts:57-60`:

```ts
const bytes = tryRead(join(root, DIR, name));
return bytes === null ? [] : [{ name, path: `${DIR}/${name}`, bytes }];
```

Verification 1 says "every file the loader cannot read is listed with a named reason, never thrown". Here a matched file whose read fails disappears from `sources` and produces no finding.

Failure scenarios:
1. `region_map_sections.json` is open with an exclusive lock on Windows (EBUSY), or has a permissions error (EACCES). The project then shows no sections list, with no defect explaining why.
2. If the template is the unreadable file, the paired JSON is reported as `TEMPLATE_KEY_UNKNOWN (no-loop)`. That reason is misleading.

Related, same line range: `regionMap.ts:51` filters with `e.isFile()`. A symlinked `region_map_sections.json` (a Dirent of a symlink is not `isFile()`) is also skipped silently.

Fix: keep the source, with `lists: []`, `rawSha256: ""` or an equivalent marker, and emit a `JSON_UNREADABLE` defect for a JSON. Templates need the brief owner to decide on a code; reuse `JSON_UNREADABLE` or add a new code. The brief names no code for I/O failure, so this may need a ruling. No test covers it.

### 2. Minor: a `VAR.PROP` read right after another dotted name is missed

`packages/core/src/regionMap/templateKey.ts:6,34`. `READ` is matched with `matchAll`, which does not overlap matches. In `a.s.id`, the match `a.s` consumes the `s`, so `s.id` is never seen. The brief defines a read as "word boundary before VAR", and a `.` is a word boundary, so `s.id` should count.

Probe: `parseTemplateLoops("## for s in L\n{{ a.s.id }}\n## endfor")` gives `reads: []`. The contract expects `[{property:"id",line:2}]`.

No real template has this shape. Fix: change the lookbehind so the regex can start at any boundary, or rescan from `m.index + m[1].length + 1`.

### 3. Minor: integer-like keys break "file order"; duplicate keys collapse

`packages/core/src/regionMap/sectionsJson.ts:14,86` iterate `Object.entries` of a `JSON.parse` result. JavaScript puts integer-like keys first, and a duplicate key keeps only its last value, in the first key's position.

Probes:
- `{"z":1,"map_sections":[{"map_section":"M","q":1,"2":true}],"1":0}` gives `meta [["1",0],["z",1]]` and `extra [["2",true],["q",1]]`. The brief requires file order.
- `{"map_section":"M","r":1,"name":"a","r":2}` gives `extra [["r",2]]`.

No real region map file has numeric or duplicate keys. This matters to a future key-preserving writer (R2: never normalise). Record it as a known limit, or use an order-preserving parse.

### 4. Minor (test gap): pairing that drops the dot passes every test

`packages/core/src/load/regionMap.ts:43`. If `startsWith(`${stem}.`)` is mutated to `startsWith(stem)`, then `region_map_sections.json` would pair with `region_map_sections_johto.json.txt`. No test tree has a template of that form, so every test still passes.

Add one sources case: a `region_map_sections_johto.json.txt` that reads `id`, next to a `region_map_sections.json` whose entries use `map_section` and whose real template reads `map_section`. Expect no findings.

### 5. Minor (test gap): weak message assertions

- `sectionsJson.test.ts:99-101`. `KEY_MIXED`'s message is checked only with `toContain("map_section")` and `toContain("id")`; "id" is a substring of many words. The counts the brief requires are not pinned, and the fix is only `any(String)`.
- `sectionsJson.test.ts:165` checks `JSON_UNREADABLE`'s message only with `length > 0`. Nothing pins that it includes the parser's message.

The implementation does satisfy both clauses (`sectionsJson.ts:44,71`). The tests just would not catch a regression.

## Not findings (checked)

- R4 says "no template, no JSON list", while the brief gives a johto file with no template a `TEMPLATE_KEY_UNKNOWN` finding. The brief is the binding contract here and the implementation follows it.
- R2 calls any template mismatch a defect; the brief downgrades it to a finding for unreferenced files. The implementation follows the brief.
- On a `## for` line, reads and inline tags are ignored. The brief leaves this unspecified, and no real template is affected.
- `for k, v in obj` Inja loops are not recognised. That is outside the brief's `for VAR in LIST` grammar.
