# Task 19-4: GBC patchers (`addGbcTrainer`)

- Conductor: h-19-4, branch `claude/plan-19-4` from master `195b9ec` (PR #101, task 19-3, is merged). Plan: [plan-19-new-trainers.md](../../plans/plan-19-new-trainers.md) Task 19-4; spec: [2026-12-06-pokemap-plan-19-new-trainers-design.md](../../specs/2026-12-06-pokemap-plan-19-new-trainers-design.md) (N2, N4, N7, N8, N9). Decisions: `OVERNIGHT\decisions-19-gbc.md`.
- **Tier: High.** Reason: it writes subject source text (`constants/trainer_constants.asm`, `data/trainers/parties.asm`) and a wrong id position silently re-points every later trainer; the tests do not assemble the output (plan trap 7), so the oracles are hand-derived and mutation-checked.

## Short spec

Pure function of file text in `packages/core/src/trainers/addGbcTrainer.ts`; it never reads or writes the disk (the caller passes the text and writes through `writeFilesAtomically`).

`addGbcTrainer(files, request)`:

- `files`: project-relative posix path to text. Needs `constants/trainer_constants.asm` and `data/trainers/parties.asm` (else `SOURCE_UNSUPPORTED`). Every `constants/*.asm` present feeds the name-collision scan.
- `request`: `from` (`"CLASS,NAME"`, the id form `gbcOptions.ts` builds), `constant` (new const), `name` (display name), `party` (`{level, species, item?, moves?}[]`).
- Success: `{ ok: true, edits: [constants edit, parties edit], newId: "CLASS,<constant>" }`; each edit `{ path, before, after }` with `before` the exact input text.
- Failure: `{ ok: false, code, message }`, `code` in `SOURCE_UNSUPPORTED | INCONSISTENT_CLASS | BAD_NAME | BAD_PARTY | NAME_TAKEN`. Check order: source, class consistency, source kind supported, names, party, collisions.
- Source: `from` must name a const of a class after TRAINER_NONE; its position `i` picks the trainer `i` of the class's group (pairing as `checkPositions`). `INCONSISTENT_CLASS` when `checkPositions` says the class is not ok, or the class name occurs twice. `SOURCE_UNSUPPORTED` when the source is unknown or its trainer is `unsupported` (reason in the message).
- The kind is the source's and cannot change (N4): member fields must be exactly those of that kind (ITEM needs `item`, MOVES needs 4 `moves`, ITEM_MOVES both, NORMAL neither), else `BAD_PARTY`. Party size 1-6, level an integer 1-100, species/item/move `^[A-Z][A-Z0-9_]*$` (`NO_MOVE`, `NO_ITEM` allowed).
- Names (N7): constant `^[A-Z][A-Z0-9_]*$`, display name `^[A-Z0-9][A-Z0-9 .'-]{0,9}$` (1-10 chars, no `"` or `@`), else `BAD_NAME`. `NAME_TAKEN` when the constant equals any `const X` / `DEF X` name in any `constants/*.asm` of `files` (same extraction as `gbcOptions.ts`) or any `trainerclass` name. A GBC party has no label of its own, so there is no label to collide with.
- Edit 1 inserts `<eol>\tconst <constant>` at the class block's `lastEnd`. Edit 2 inserts at the group's `lastEnd`: `<eol><eol>\t; <CLASS> (<n+1>)<eol>\tdb "<NAME>@", <source typeText verbatim><eol>` + one `\tdb <level>, <SPECIES>[, <ITEM>][, <MOVE>...]` line per member (each preceded by `<eol>`) + `<eol>\tdb -1 ; end`, `n` = trainers already in the group. `<eol>` is `\r\n` when that file's text contains `\r\n`, else `\n`. Everything else is byte-identical (N9: canonical text, existing text never reformatted).

## Test plan (hand-derived)

Fixture: 4 classes after TRAINER_NONE (FALKNER 1 NORMAL; YOUNGSTER 2: NORMAL + MOVES; SCHOOLBOY ITEM, group followed by a `SECTION`; MYSTICALMAN ITEM_MOVES, the last class, its group last in the file) plus a second constants file. Expected texts are built by inserting hand-chosen lines into the fixture's line arrays, never by calling the code under test. Property: the input lines are a subsequence of the output lines and the line counts differ by the inserted count; after patching `checkPositions` is ok for every class, the new const is last in its class, the new trainer is last in its group with the given name and members; a second patch from `newId` works. Corpus (read-only): for every class with a supported trainer in PerfPlus and pret, patch from that trainer and assert the same.
