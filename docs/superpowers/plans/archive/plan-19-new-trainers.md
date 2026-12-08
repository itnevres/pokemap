# Plan 19: Create new trainers

Create a trainer and its party from the Add Object popup, in both families (user, 2026-11-02). A trainer is created by copying an existing one and editing the copy. Add Event places existing trainers only today (`specs/2026-11-02-pokemap-plan-14-1-add-event-design.md`, ruling A8).

## Status

TODO(19-9 close): Complete once Tasks 19-7 to 19-9 are merged. Spec: [2026-12-06-pokemap-plan-19-new-trainers-design.md](../../specs/2026-12-06-pokemap-plan-19-new-trainers-design.md) (measurements, rulings N1-N14, verification).

Merged PRs: #100, #101, #102, #103, #104, #105, #106 (Tasks 19-1 to 19-6); TODO 19-7 PR; TODO 19-8 PR (build check and live acceptance report); TODO 19-9 PR (final review and fixes). Task reports and ledgers: `docs/superpowers/task-reports/pokemap-plan-19/`.

## Depends on

- Plan 14A (merged) and Plan 18's table (D24d, D24f).
- Risk: high (C and asm parsing, shared files, subject writes).

## Binding decisions

- D23, D24d, D24f, D29 (text in [decisions.md](../decisions.md)).

## Traps and pitfalls

1. **The GBA subject keeps trainers in three C files.** `src/data/trainers.h` (one struct per `[TRAINER_X]`), `src/data/trainer_parties.h` and `include/constants/opponents.h`; there is no `trainers.party`. PokeMap's only C writer splices `#define` lines (`core/src/addEvent/gbaBuild.ts:38,112-129`), so struct and array insertion is new, and a new id also moves the trainer count and the trainer flags that follow from it. The spec measures how ids are allocated before any writer is planned.
2. **PerfPlus parties are not pret's format.** A party starts `db "FALKNER@", TRAINERTYPE_VARIABLE` and holds one sub-party per badge count, ended by `db $fe` (`data/trainers/parties.asm:23-31`). The reference corpus is pret (`3bc8daa`), so a parser proven on one is unproven on the other.
3. **A GBC trainer's id is its position.** The name in `constants/trainer_constants.asm` and the party in `parties.asm` must sit at the same place inside the class group. A new class also needs a row in ten more tables under `data/trainers/` (attributes, class names, DVs, music, genders, palettes, pointers, pics, sprites).
4. **The dialog already has the seam.** The trainer field is a plain select (`ui/src/gba/addEventFields.ts:27`, `gbc/addEventFields.ts:22`); flags, scripts and texts use the "Use existing / Copy from / New" modes (`shared/AddEventDialog.tsx:266-273`). "New trainer" adds modes to that field and a party editor under it; it is not a second dialog.
5. **A party editor needs lists the options payload lacks.** Moves and items are parsed nowhere yet; trainers come from `opponents.h` (`core/src/addEvent/gbaOptions.ts:129-130`) and `trainer_constants.asm` (`gbcOptions.ts:16-24`). The payload grows, and it is cached per entry point (the event-options index behind `GET /api/event-options/:map`), which the new lists must respect.
6. **These are shared files with one owner at a time** (one owning session per constants header; one per tileset file, `server/src/blockEditOwnership.ts`). A staged new name must not rebuild the merged options on every load: `ui/src/shared/useEventOptions.ts` once froze the page that way.
7. **The tests do not assemble generated C and asm,** so a struct with a syntax error passes every test. The build check in WSL (D29) is what catches it.

## Questions

**Rulings (user, 2026-11-16).** A trainer is created by copying an existing one and editing the copy; editing existing trainers is a later phase. No new trainer class. On PerfPlus, one fixed party in the first version, with the variable form shown as unsupported (trap 2). The build check runs here (D29; trap 7).

**Answers (recommended, awaiting user confirmation):**

1. Party features the form offers: what the copied trainer's own struct or `TRAINERTYPE_*` uses, and the kind cannot be changed (spec N4).
2. Rematch sets (`JOEY1` to `JOEY5`): out of scope (spec N5).

## Global Constraints

Every task includes these. Builders read [the spec](../../specs/2026-12-06-pokemap-plan-19-new-trainers-design.md) (N1-N14, Measured facts) as well.

- Supported layout: GBA `trainers.h` + `trainer_parties.h` + `opponents.h` with both `TRAINERS_COUNT` and `MAX_TRAINERS_COUNT`; GBC the pret and PerfPlus group layout. Anything else is a named refusal, never a guess (N3).
- Appending only: a new trainer never changes an existing id, position or byte except the one `TRAINERS_COUNT` value (N2). `MAX_TRAINERS_COUNT` is never edited; no headroom refuses (N6).
- Readers and patchers are pure functions of file text. Every write goes through `writeFilesAtomically` in one save set with the object event (N11, D23c). PokeMap never runs git (D33).
- One route module for both families, guarded path and body decoding (D23a, D23b). New trainer files are owned by one map session at a time (N12).
- Generated text is canonical and existing text is never reformatted (N9). Names follow N7; party limits follow N8.
- Corpus gate (D22): each reader task extends the corpus test over the GBA subject, PerfPlus and pret, read-only. Tests write only to temp project roots, never a subject repo (D29).
- Implementer briefs say "Do not run vitest, npm test, typecheck or builds; the orchestrator verifies." Every `vitest`, typecheck and UI build runs through `python -I C:/Users/Serve/.claude/locks/lockrun.py "<cmd>"`, and every vitest carries `--no-file-parallelism`.
- Commit messages end with `Co-Authored-By: <model name> <noreply@anthropic.com>`.

## Task tiers

State each task's tier in the ledger (`docs/superpowers/task-reports/pokemap-plan-19/`). After 19-4 the session hands off (`prepare-next-session`) at a clean boundary. The order is 19-1, 19-2, 19-3, 19-4, 19-5, 19-6, 19-7, 19-8, 19-9; 19-3 and 19-4 touch different files from 19-1 and 19-2 and may run beside them.

| Task | What | Tier | Process |
|---|---|---|---|
| 19-1 | GBA readers: `opponents.h`, `trainers.h`, `trainer_parties.h`, lossless | High (parsing) | Full Superpowers workflow, separate spec and quality reviews, Opus-tier, mutation checks |
| 19-2 | GBA id allocation and patchers | High (subject writes) | As 19-1 |
| 19-3 | GBC readers: class blocks, party groups, position check | High (parsing) | As 19-1 |
| 19-4 | GBC patchers | High (subject writes) | As 19-1 |
| 19-5 | Option lists (species, moves) and the copy-source party route | Medium | Short acceptance criteria, one combined review |
| 19-6 | Builders, save set, ownership and staging | High (save ownership) | As 19-1 |
| 19-7 | Trainer field modes and party editor | Medium | One combined review |
| 19-8 | Build check in WSL and live acceptance, both families | - | Report |
| 19-9 | Final review | - | Per the `delegate` skill |

### Task 19-1: GBA readers

**Files:**
- Create: `packages/core/src/trainers/gbaTrainers.ts`, `packages/core/test/trainers/gbaTrainers.test.ts`, `packages/core/test/trainers/gbaTrainers.corpus.test.ts`
- Modify: none outside `trainers/` (the existing `addEvent/gbaOptions.ts` keeps its own trainer-id list).

**Interfaces:**
- Consumes: file text only. Builder reads `core/src/addEvent/gbaOptions.ts:129-130` and `core/src/addEvent/cDefines` for the define scanner, and confirms the real names.
- Produces: `readGbaOpponents`, `readGbaTrainerRows`, `readGbaParties` as in the spec's "Core: readers"; spans for every item; opaque rows listed by name with a reason.

- [ ] **Step 1:** Failing tests on hand-copied excerpts of the subject: defines with comment blocks and `TRAINERS_COUNT`/`MAX_TRAINERS_COUNT`; a two-line row, a one-line row, `TRAINER_NONE`; all four party kinds; a row with an unknown macro or a field expression is opaque; strings and comments containing braces and `};` do not end a row early; re-slicing the spans reproduces the text.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/trainers"`. Expect fail.
- [ ] **Step 3:** Implement the readers.
- [ ] **Step 4:** Add the corpus test (read-only, skipped with a named reason when a corpus root is absent): the subject's 1,366 rows and every party array parse or are listed opaque; the opaque count is asserted; spans re-slice each file byte for byte.
- [ ] **Step 5:** Re-run the step 2 command. Expect pass.
- [ ] **Step 6:** Mutation checks (record in the ledger): end a row at the first `}` (brace test fails); ignore string literals (string-brace test fails); drop `heldItem` from the member parse (kind test fails).
- [ ] **Step 7:** Run `gate`, then commit.

### Task 19-2: GBA id allocation and patchers

**Files:**
- Create: `packages/core/src/trainers/addGbaTrainer.ts`, `packages/core/test/trainers/addGbaTrainer.test.ts`
- Modify: `packages/core/src/index.ts` (export only)

**Interfaces:**
- Consumes: 19-1's readers. The party macro text and member field order of the source row (N1).
- Produces: `addGbaTrainer(files, request)` returning `{ edits, newId, define }` or a typed refusal (`NO_TRAINER_SLOT`, `NAME_TAKEN`, `SOURCE_UNSUPPORTED`, `BAD_PARTY`, `UNSUPPORTED_LAYOUT`); request fields `from`, `constant`, `name`, `party`; the four edits of N2.

- [ ] **Step 1:** Failing tests against hand-written expected `after` texts: the define lands before `TRAINERS_COUNT` with the old count value; `TRAINERS_COUNT` goes 1396 to 1397; the row copies the source verbatim except designator, `.trainerName` and the party argument, in the source's one-line or two-line layout; the party array is canonical (N9) in each of the four kinds; every other byte unchanged; refusals for no headroom, missing `TRAINERS_COUNT`, `trainers.party` layout, constant and array and name-length collisions, party size 0 and 7, level 0 and 101.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/trainers"`. Expect fail.
- [ ] **Step 3:** Implement `addGbaTrainer`.
- [ ] **Step 4:** Re-run step 2. Expect pass. Add the property test: patch then read back equals the old data plus one trainer.
- [ ] **Step 5:** Mutation checks: leave `TRAINERS_COUNT` unchanged; skip the headroom comparison; reformat the row to one line; append the define after `TRAINERS_COUNT`. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 19-3: GBC readers

**Files:**
- Create: `packages/core/src/trainers/gbcTrainers.ts`, `packages/core/test/trainers/gbcTrainers.test.ts`, `packages/core/test/trainers/gbcTrainers.corpus.test.ts`

**Interfaces:**
- Consumes: file text; builder reads `core/src/addEvent/gbcOptions.ts:16-26` and `core/src/gbc/load/asm.ts` helpers (`codeLines`, `stripComment`) and confirms the names.
- Produces: `readGbcClassBlocks`, `readGbcGroups`, `checkPositions` as in the spec; each group's trainer headers with `TRAINERTYPE_*` text and members (`db level, SPECIES[, MOVE x4][, ITEM]`); variable and random headers marked unsupported with their reason.

- [ ] **Step 1:** Failing tests on hand-copied excerpts of PerfPlus and pret: a class block and its group agree; a class with a `VARIABLE` header (sub-parties and `db $fe` do not count as trainers); the `RANDOM` header; `NICKNAME`, `DVS` and `HAPPINESS` forms; a class with one fewer party than constants is reported inconsistent; comments and blank lines do not change counts; the last group at end of file and a group before a `SECTION`.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/trainers"`. Expect fail.
- [ ] **Step 3:** Implement the readers.
- [ ] **Step 4:** Corpus test (read-only): PerfPlus 537 and pret 541 headers all counted; every class consistent, or the inconsistent classes asserted by name; spans re-slice byte for byte.
- [ ] **Step 5:** Re-run step 2. Expect pass.
- [ ] **Step 6:** Mutation checks: count `$fe` lines as trainers (variable test fails); stop a group at the first blank line (member test fails).
- [ ] **Step 7:** Run `gate`, then commit.

### Task 19-4: GBC patchers

**Files:**
- Create: `packages/core/src/trainers/addGbcTrainer.ts`, `packages/core/test/trainers/addGbcTrainer.test.ts`
- Modify: `packages/core/src/index.ts` (export only)

**Interfaces:**
- Consumes: 19-3's readers.
- Produces: `addGbcTrainer(files, request)` returning `{ edits, newId }` (`CLASS,NAME`) or a typed refusal (`NAME_TAKEN`, `SOURCE_UNSUPPORTED`, `INCONSISTENT_CLASS`, `BAD_PARTY`); request fields `from`, `constant`, `name`, `party`; two edits (N2).

- [ ] **Step 1:** Failing tests against hand-written expected texts: the `const` goes after the last `const` of the class block and the party after the last party of its group, with a `; CLASS (n+1)` comment and `db -1 ; end`; a middle class, the last class, and a class whose group is followed by a `SECTION`; the member form per `TRAINERTYPE_*`; refusals for a name colliding with any `const`/`DEF` name in `constants/`, 11-character name, variable source, inconsistent class, party size 0 and 7.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/trainers"`. Expect fail.
- [ ] **Step 3:** Implement `addGbcTrainer`.
- [ ] **Step 4:** Re-run step 2. Expect pass. Property test: patch then `checkPositions` still passes for every class and the new trainer is last in its class.
- [ ] **Step 5:** Mutation checks: insert the const at the block start; write the party to the next class's group; skip the name collision scan. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 19-5: Option lists and the copy-source party route

**Files:**
- Create: `packages/server/src/trainerPartyRoutes.ts`, `packages/server/test/trainerPartyRoutes.test.ts`
- Modify: `packages/core/src/addEvent/gbaOptions.ts`, `packages/core/src/addEvent/gbcOptions.ts`, `packages/core/src/addEvent/types.ts` (add `species`, `moves`, and per-trainer `copyable` with a reason), `packages/server/src/index.ts`, `packages/server/src/gbcRoutes.ts` (mount only)

**Interfaces:**
- Consumes: 19-1 and 19-3 readers; the cached options index behind `GET /api/event-options/:map` (`server/src/addEventRoutes.ts:216`).
- Produces: `species` and `moves` lists in the options payload (N10); each trainer option carries `copyable: true` or `{ reason }` (N4); one route module mounted by both handlers returning a copy source's party and kind by guarded id; refusal for an opaque or unsupported source.

- [ ] **Step 1:** Failing tests: the lists come from the project's own constants; a variable GBC trainer and an opaque GBA row are not copyable with a reason; the party route returns members and kind for a GBA and a GBC source, refuses an unknown or malformed id with a guarded error, and the options payload stays cached (a second load does not re-read the files).
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/addEvent packages/server/test/trainerPartyRoutes.test.ts"`. Expect fail.
- [ ] **Step 3:** Implement and mount the module.
- [ ] **Step 4:** Re-run step 2 and `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/server packages/core/test/addEvent"`. Expect pass.
- [ ] **Step 5:** Run `gate`, then commit.

### Task 19-6: Builders, save set, ownership and staging

**Files:**
- Modify: `packages/core/src/addEvent/gbaBuild.ts`, `packages/core/src/addEvent/gbcBuild.ts`, `packages/core/src/addEvent/types.ts` (`newTrainer` in the form), `packages/server/src/addEventRoutes.ts`
- Test: `packages/core/test/addEvent/`, `packages/server/test/addEventRoutes.test.ts` (add cases)

**Interfaces:**
- Consumes: 19-2 and 19-4 patchers; `requireHeaderOwnership` and `requireStagedHeaderOwnership` (`addEventRoutes.ts:78-80,195-201`); the candidate's file-edit channel used for flag headers (`scriptReplaces`).
- Produces: a form with `newTrainer` builds the trainer edits and sets the object's trainer; the preview shows the trainer files' diffs; commit writes the object and the trainer files in one `writeFilesAtomically` call; staged trainers are owned per file (N12) and appear in later options through a stable overlay (N13); undo and discard remove the object and the trainer edits together; name checks rerun at plan and at commit.

- [ ] **Step 1:** Failing tests, both families: preview shows the extra file diffs; commit writes all files or none (inject a failure on the second entry; the first is not left written); a second map is refused `NOT_OWNER` for each of the five files; a file changed between preview and commit refuses with a stale-plan error; undo removes object and trainer edits; the overlay is the same reference until the staged trainers change and the later map's Trainer select lists the staged id once.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/core/test/addEvent packages/server/test/addEventRoutes.test.ts"`. Expect fail.
- [ ] **Step 3:** Implement the builder branches, ownership, staging and overlay.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Mutation checks: drop one file from the ownership check; write the trainer files before the map file in separate calls; rebuild the options index on every options request. Each must fail a named test.
- [ ] **Step 6:** Run `gate`, then commit.

### Task 19-7: Trainer field modes and party editor

**Files:**
- Modify: `packages/ui/src/gba/addEventFields.ts`, `packages/ui/src/gbc/addEventFields.ts`, `packages/ui/src/shared/AddEventDialog.tsx`, `packages/ui/src/shared/useEventOptions.ts` (only if the overlay needs it)
- Create: `packages/ui/src/shared/TrainerPartyEditor.tsx`
- Test: `packages/ui/test/shared/` (new `TrainerPartyEditor.test.tsx`; add cases to the dialog test)

**Interfaces:**
- Consumes: 19-5's option lists, `copyable` flags and the party route; 19-6's form shape.
- Produces: the Trainer field gains modes Use existing and New trainer; New trainer shows Copy from, Name, Constant (derived, editable), the party editor (up to six members; fields per the copied kind; add and remove; GBA headroom line) and inline errors; Add stays disabled until valid; no new global shortcut.

- [ ] **Step 1:** Failing tests: the mode select appears for trainer objects only; unsupported sources are disabled with their reason; picking a source loads its party and fields for its kind; add and remove stop at 1 and 6; invalid name, constant collision and level out of range disable Add with an inline message; a valid form sends `newTrainer` with the edited party; the headroom line shows on GBA and the mode is disabled at 0 left.
- [ ] **Step 2:** Run `python -I C:/Users/Serve/.claude/locks/lockrun.py "npx vitest run --no-file-parallelism packages/ui/test/shared"`. Expect fail.
- [ ] **Step 3:** Implement the field modes and the editor.
- [ ] **Step 4:** Re-run step 2. Expect pass.
- [ ] **Step 5:** Live check in the real app on both families (headless Playwright, scratch clone): create from a copy, edit, preview, save. Run `gate`, then commit.

### Task 19-8: Build check and live acceptance

Scratch copies of both subjects, never the subject repos (D29); use the `build-check` skill.

- [ ] **Step 1:** Run `gate` on the merged result.
- [ ] **Step 2:** On a scratch clone of each family, with headless Playwright: create a trainer from a copy with an edited name and party, place it, preview, save, reload, find it in the Trainer select, then undo and discard in a second run. Check the refusals that are reachable from the UI (name collision, no headroom on a clone edited to `TRAINERS_COUNT == MAX`).
- [ ] **Step 3:** Run `build-check` on both scratch clones (GBA `make modern`, GBC `make`) in WSL. Assert the new party symbol is in the GBA map file and the class group's trainer count in the GBC `.sym` matches. Record a baseline build failure as pre-existing.
- [ ] **Step 4:** Write the report to `docs/superpowers/task-reports/pokemap-plan-19/`.

### Task 19-9: Final review

- [ ] **Step 1:** Ask the user which reviewer (`delegate` skill section 5: GPT Astra with Claude Opus as fallback, or Claude Opus); non-interactive: GPT Astra, then Claude Opus.
- [ ] **Step 2:** Review the whole branch against the spec (N1-N14, Verification) and the Acceptance list below; fix findings; re-gate; merge.

## Acceptance

- A trainer copied and edited in each family saves, and the game still builds on a scratch copy (D29; trap 7). The new trainer and party are in the build output.
- Every pre-existing byte of the trainer files is unchanged except the insertions and, on GBA, the one `TRAINERS_COUNT` value.
- Each refusal in the spec's Verification step 4 shows its reason and writes nothing.
- Live acceptance on scratch clones in both families (Task 19-8).
