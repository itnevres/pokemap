# Plan 15a task 15-1a: region map sections loader (ledger)

Tier: High (parsing boundary: decomp JSON, Inja templates and makefiles read from subject repos). Core only: no UI, no writes to any subject.

Routing: tests by a Sonnet subagent from hand-derived oracles; implementation by an Opus subagent; one free-model hop failed once; Codex banned this run. Conductor wrote fixtures, the oracle spot-check and the gate jobs.

## What landed

`packages/core/src/regionMap/`: sections JSON parser (`parseSectionsJson`), template key reader (`applyTemplateKey`), liveness reader (`makefile` tokens), and `loadGbaRegionMapSources`. Fixtures are real file copies; `Makefile` and `json_data_rules.mk` added to the GBA test-root copy list.

## Evidence

| Check | Result |
|---|---|
| Affected tests (`packages/core/test/regionMap`, 5 files) | 108 / 108 pass |
| Mutation check | 30 / 30 mutants KILLED, none survived, none non-unique (table in the mutation log of the job: M1 to M30) |
| Typecheck, both tsconfigs | clean |
| Full suite (before the merge with master) | 7,822 pass, 1 fail = known env fail `core/test/config/engine.test.ts`, 5 skipped |
| eslint on 15-1a src and tests | clean |
| CI pin | `EXPECTED_SKIPPED`: one `itWithCorpus` test added = +1. Branch had 816 -> 817; master moved to 825 (#142, #143), so after the merge it is 826. Confirm with the CI skipped count on this PR. |

Mutants cover: id-key normalisation (list and entry), template-key mismatch (built, unknown, unreferenced), mixed keys, liveness token boundaries and comment stripping, template pairing width (too wide, too narrow, dot after stem), loop attribution (outermost loop, key/value `endfor` in both tag and `##` forms), Inja comments, dotted chains, BOM, `ENTRY_NO_ID`, wrong-typed fields kept in `extra`, directory order and reverse order, unreadable files (alone and with others), symlinks.

## Reviews

Opus quality and spec, round 1: CHANGES NEEDED, all fixed in `e9225f4f`. Opus recheck: one vacuous test, fixed in `cd9d0e27`; all other fixes verified. Reports: `task-15-1a-review-spec.md`, `-quality.md`, `-recheck.md` in this folder.

## Decisions (also in the overnight decisions file)

- A matching region map file that cannot be read reuses `JSON_UNREADABLE` (defect, listed first in `findings`); symlinks are followed. No new `FindingCode`.
- `readdirSync` names are sorted by code unit before pairing templates, so `at` in a `KEY_TEMPLATE_MISMATCH` fix is the same on NTFS and Linux.
- Exactly one `itWithCorpus` test (table-driven over all roots) so the CI pin rises by 1 only.
- A template/JSON key mismatch is a defect when the JSON is built or liveness unknown, only a finding when the JSON is unreferenced.

## Left unfixed on purpose (nits for later)

- `JSON.parse`: integer-like keys reorder and duplicate keys collapse.
- The makefile `#` comment strip is crude.
- `{% for x in range(0, 3) %}` with a space in the list is not matched.
- Multi-line `{# ... #}` comments are not stripped.
- The brief should say a dotted chain `a.s.id` is not a read of `s` (the code and test M26 already do this).
