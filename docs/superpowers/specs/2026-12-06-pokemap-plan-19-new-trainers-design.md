# Plan 19 design: create new trainers

Design spec for [Plan 19](../plans/archive/plan-19-new-trainers.md). Requirements come from the plan's rulings (user, 2026-11-16), `plans/decisions.md` (D23, D24d, D24f, D25, D29, D33) and Plan 14.1's ruling A8 ([2026-11-02-pokemap-plan-14-1-add-event-design.md](2026-11-02-pokemap-plan-14-1-add-event-design.md): trainers use an existing trainer; creating one is this plan). Nobody was available to interview. The plan's two open questions are answered with the plan's own recommendations; they are marked **recommended, awaiting user confirmation** (R1, R2) and listed again under "Questions that need the user".

Measurements below are read-only: the GBA subject `Pokemon Game\game`, the PerfPlus checkout `pokecrystal-PerfPlus`, and the reference corpus under `Pokemon Game\refs`. Nothing was written to any of them (D29).

## Scope

In:

1. In the Add Object popup with object type Trainer, the Trainer field gains a mode: **Use existing** (today) or **New trainer (copy of …)**. The new trainer is created by copying an existing trainer and editing the copy (ruling, 2026-11-16).
2. Editable on the copy: display name, constant name, and the party (species, level, and, where the copied trainer's party kind has them, held item and moves).
3. Both families, one dialog, one preview and one commit. The new trainer's files are staged with the object event and saved with it.

Out (each stays out unless a later plan adds it):

- A new trainer class or class table rows (ruling). Editing an existing trainer (ruling: later phase).
- Rematch sets (`JOEY1` to `JOEY5`; R2).
- Changing the copy's class, pic, music, AI flags, bag items or battle type. They are copied unchanged.
- A GBA project that keeps trainers in `src/data/trainers.party` (the pokeemerald-expansion layout; also `hns-v2` and `soulgold` in the reference corpus). v1 supports the `trainers.h` + `trainer_parties.h` layout the subject uses (N3).
- On PerfPlus, the variable-by-badge party form and the random-party form (ruling).

## Measured facts

### GBA subject: ids

- `include/constants/opponents.h` defines ids as `#define TRAINER_X <decimal>`: 1,396 numeric defines, `TRAINER_NONE` = 0 (`opponents.h:4`) to `TRAINER_SIDNEY_3` = 1395 (`opponents.h:1832`). Defines sit in groups in the order they were added, each with a comment block; numbers are strictly sequential and `TRAINERS_COUNT` follows the last (`opponents.h:1833` = 1396, `:1834` `MAX_TRAINERS_COUNT` = 1408).
- A new id is `TRAINERS_COUNT`'s value, and `TRAINERS_COUNT` must grow with it: `asm/macros/event.inc:1696,1704` documents "If the trainer id is >= TRAINERS_COUNT it will be treated as TRAINER_NONE". So a new trainer is **two** header edits: insert one `#define` before the `TRAINERS_COUNT` line and add 1 to `TRAINERS_COUNT`.
- Headroom is 12 ids (1396 to 1407). `TRAINER_FLAGS_END` is anchored on `MAX_TRAINERS_COUNT` (`include/constants/flags.h:1359-1360`: `TRAINER_FLAGS_START` 0x500, `TRAINER_FLAGS_END` = START + MAX - 1), and the subject says raising `MAX_TRAINERS_COUNT` "shifts every system and region flag id because SYSTEM_FLAGS is anchored on TRAINER_FLAGS_END" (`include/data.h:111-113`; `opponents.h:1576-1578`: "will take up additional saveblock space"). A trainer's defeated flag is derived from its id, so a trainer inside the headroom costs no flag choice and no save space (`opponents.h:872-875`).
- Reference bases differ: pokeemerald `TRAINERS_COUNT` 855 / `MAX` 864 (`pokeemerald/include/constants/opponents.h:864`); modern-emerald 864 / 864 (no headroom); pokeclassic 863 / 864; pokefirered defines only `MAX_TRAINERS_COUNT` 768 (`opponents.h:755`) and no `TRAINERS_COUNT`. The allocator treats "no headroom" and "no `TRAINERS_COUNT`" as refusals (N3, N6).

### GBA subject: rows and parties

- `src/data.c:324-326` includes `data/trainer_parties.h` then `data/trainers.h` (parties first, so a party array must exist above the struct that names it).
- `src/data/trainers.h` is one `const struct Trainer gTrainers[] = { … };` (`trainers.h:1`, closes at `:16689`) of designated rows `[TRAINER_X] = { … },`. It has 1,366 rows for 1,396 defines, so row count does not equal the id count and the array is zero-filled where a designator is absent; ids come from `opponents.h`, never from counting rows. Two layouts of the same row appear: `[TRAINER_X] =` then `{` on the next line (`trainers.h:2-3`, `:16`) and `[TRAINER_X] = {` on one line (`:16649`).
- A row has fixed fields in a fixed order: `.trainerClass`, `.encounterMusic_gender`, `.trainerPic`, `.trainerName = _("…")` (`TRAINER_NAME_LENGTH` 10, `include/constants/global.h:125`), `.items = {}`, `.doubleBattle`, `.aiFlags`, `.party = <MACRO>(sParty_Name)` (`trainers.h:16-26`, `:16649-16658`). `TRAINER_NONE` has a different shape (`:2-14`).
- All 1,365 other rows use one of four party macros (`include/data.h:77-80`): `NO_ITEM_DEFAULT_MOVES`, `NO_ITEM_CUSTOM_MOVES`, `ITEM_DEFAULT_MOVES`, `ITEM_CUSTOM_MOVES`, which set `.partySize = ARRAY_COUNT(party)` and `.partyFlags`. The macro (the party "kind") decides the member struct (`data.h:45-75`): `iv`, `lvl`, `species`, plus `heldItem` and/or `moves[4]` (`MAX_MON_MOVES`). `PARTY_SIZE` is 6 (`global.h:33`).
- `src/data/trainer_parties.h` is `static const struct TrainerMon… sParty_X[] = { { .iv = …, .lvl = …, .species = …, [.heldItem = …,] [.moves = {…},] }, … };` (`trainer_parties.h:1-7`; custom-moves example `:32065-32072`). Two indentation styles are in the file (`:2-6` four-space members, `:32066-32071` eight-space members). Members are symbolic (`SPECIES_*`, `ITEM_*`, `MOVE_*`).
- So a new GBA trainer is **four** edits in three files: a `#define` and the count bump in `opponents.h`, one struct in `trainers.h`, one party array in `trainer_parties.h`. No other table is indexed by trainer id.

### PerfPlus (GBC, fork of pret/pokecrystal) against pret

- A trainer's id is its position inside its class group. `constants/trainer_constants.asm:3-7` (the `trainerclass` macro resets `const_def 1`), `:113-127` (class YOUNGSTER: `const JOEY1`, `MIKEY`, … in order) and `data/trainers/parties.asm:2721-2800` (`YoungsterGroup:` with `; YOUNGSTER (1)` … `(14)` comments, each `db "JOEY@", TRAINERTYPE_NORMAL` … `db -1 ; end`, `:2721-2731`). Position `n` in the constants block is party `n` in the group; nothing else links them.
- Every class table is indexed by class, not by trainer (`trainer_constants.asm:10-19`: class names, attributes, DVs, groups, music, pics, palettes, sprites, genders). `trainer_constants.asm:20` says the per-trainer constants are only indexes "for the sub-tables of TrainerGroups". `data/trainers/party_pointers.asm:6,27` points each class at its `…Group:` label. So a new trainer in an existing class (the ruling) is **two** edits in two files: one `const` line at the end of the class block, one party at the end of the class group. The ten per-class tables (plan trap 3) are touched only by a new class, which is out of scope.
- Groups follow class order across `SECTION`s (`parties.asm:21`, `:6221`); the next group begins at the next class's label (`SchoolboyGroup:` at `:2802`). The end of a group is the line before the next `…Group:` label or `SECTION`, or the end of the file.
- Trainer header lines are line-anchored: `\tdb "NAME@", TRAINERTYPE_…` (537 in PerfPlus; 541 in pret `refs/pokecrystal/data/trainers/parties.asm`, same shape, pret `:338-342`). Counting header lines per group gives the group's trainer count in both.
- PerfPlus-only forms (`constants/trainer_data_constants.asm:54-63`; pret has only `NORMAL`, `MOVES`, `ITEM`, `ITEM_MOVES`, `trainer_data_constants.asm:37-40`): flag types `NICKNAME`, `DVS`, `STAT_EXP`, `HAPPINESS`, plus `TRAINERTYPE_VARIABLE` (about 21 headers in `parties.asm`; one sub-party per badge count, each started by a `db TRAINERTYPE_…` line and ended by `db $fe`, `parties.asm:23-31`) and `TRAINERTYPE_RANDOM` (a header with a count and a list constant, documented `parties.asm:13-19`).
- Member lines: `db level, SPECIES`, plus `, MOVE, MOVE, MOVE, MOVE` (`MOVES`), `, ITEM` (`ITEM`) or both (`ITEM_MOVES`) (`parties.asm:1-12`, `:2793-2794`).
- Names: every trainer `const` is a global RGBDS `DEF … EQU`, so it must not collide with any other constant, species, item or move in `constants/`. PokeMap's GBC option loader already gathers all `const`/`DEF` names (`core/src/addEvent/gbcOptions.ts:9-15`) and builds trainer ids as `CLASS,NAME` (`:16-26`), which is what the map script needs (`trainer CLASS, NAME, …`, `core/src/addEvent/gbcBuild.ts:206-212`).

### PokeMap today

- Trainer options: GBA from the `TRAINER_` defines in `opponents.h` (`core/src/addEvent/gbaOptions.ts:129-130`); GBC from `trainer_constants.asm` (`gbcOptions.ts:16-26`). The field is a plain select (`ui/src/gba/addEventFields.ts:27`, `ui/src/gbc/addEventFields.ts:22`).
- The dialog already has the three-mode pattern (Use existing / Copy from / New) for flags, scripts and texts (`ui/src/shared/AddEventDialog.tsx:266-273`).
- The GBA builder emits `trainerbattle_single TRAINER, seen, beaten` plus an after text (`gbaBuild.ts:257`); the GBC builder emits `trainer CLASS, NAME, …` (`gbcBuild.ts:212`). Both take the trainer id as a string, so a new trainer needs no change to event generation: only the trainer must exist and be in the option list.
- The only C writer is a line-level `#define` rename inside header text (`gbaBuild.ts:115-134`, the flag and var slot rename). Struct and array insertion is new (plan trap 1).
- Whole-file edits to a constants header have one owning map session (`server/src/addEventRoutes.ts:78-80` `requireHeaderOwnership`, `:195-201`, called for flags and vars at `:288-290`, `:364`). The event-options index is `GET /api/event-options/:map` (`addEventRoutes.ts:216`).
- Writes go through `writeFilesAtomically(entries, root)` (`core/src/write/atomic.ts:28`), which refuses a path outside the project root (D23c).

## Rulings

Settled by the user (2026-11-16): a trainer is created by copying one and editing the copy; no new class; PerfPlus gets one fixed party in v1 and shows the variable form as unsupported; the build check runs (D29).

Claude's calls for this spec (none touches a binding decision; undo by editing this spec):

- **N1. Copy semantics.** A GBA new trainer copies the source row's text verbatim and changes only the designator, `.trainerName` and the `.party` argument. It copies the source's party array under a new name and edits the members. Class, pic, music, AI flags, `.items`, `.doubleBattle` and party macro (kind) are unchanged. A GBC new trainer joins the source's class.
- **N2. Placement.** GBA: the `#define` goes immediately before `TRAINERS_COUNT`; the row goes immediately before the closing `};` of `gTrainers`; the party array goes at the end of `trainer_parties.h`. GBC: the `const` goes after the last `const` of the source's class block; the party goes after the last party of that class group. Appending (never inserting in the middle) leaves every existing id and position unchanged.
- **N3. Supported layouts.** GBA with `src/data/trainers.h`, `src/data/trainer_parties.h` and `include/constants/opponents.h` (`TRAINERS_COUNT` and `MAX_TRAINERS_COUNT` both present). If `src/data/trainers.party` exists, or a required define is absent, "New trainer" is shown disabled with the reason (D25: name what blocks it; the rest of the project is untouched). GBC: the pret and PerfPlus group layout.
- **N4. Party kind and fields (R1, recommended, awaiting user confirmation).** The form offers exactly the fields the copied trainer's own party uses. A `NO_ITEM_DEFAULT_MOVES` source shows species, level and IV; `ITEM_*` adds held item; `*_CUSTOM_MOVES` adds four moves. The kind cannot be changed in v1. GBC follows the source's `TRAINERTYPE_*` the same way (`NORMAL`, `MOVES`, `ITEM`, `ITEM_MOVES`). A GBC source whose type includes `NICKNAME`, `DVS`, `STAT_EXP`, `HAPPINESS`, `VARIABLE` or `RANDOM` cannot be copied in v1 and is shown disabled with that reason (the variable form is the ruling; the other flags extend the same rule because no form field exists for them).
- **N5. Rematch sets (R2, recommended, awaiting user confirmation).** Out of scope. A new trainer is a single id.
- **N6. No headroom is a refusal, not a raise.** If `TRAINERS_COUNT + 1 > MAX_TRAINERS_COUNT`, the save is refused with `NO_TRAINER_SLOT` and the message "all N spare trainer ids are used; raising MAX_TRAINERS_COUNT shifts every system and region flag, so do it by hand". PokeMap never edits `MAX_TRAINERS_COUNT`. The dialog shows the remaining headroom ("11 trainer ids left") next to the mode.
- **N7. Names.** The display name is 1 to 10 characters (`TRAINER_NAME_LENGTH`), encodable through the project charmap, upper case as the game uses. The GBA constant is `TRAINER_` plus `[A-Z0-9_]+`, derived from the display name and editable; the GBC constant is `[A-Z0-9_]+` and must not collide with any `const`/`DEF` name in `constants/`. The GBA party array is `sParty_` plus the PascalCase constant (suffix `_2`, … if taken); it must not collide with any name in `trainer_parties.h`. A collision refuses with `NAME_TAKEN`. A name the reader cannot see (macro-generated) is caught by the build check, as in Plan 14.1 (`gbaBuild.ts:55-58`).
- **N8. Party limits.** 1 to 6 members. Level 1 to 100. GBA `iv` 0 to 255 (new members copy the last member's `iv`). Species, item and move values are picked from lists read from the project (N10), never typed free; GBC moves may be `NO_MOVE`.
- **N9. Generated text is canonical.** New rows and arrays use one fixed format (the eight-space-member style of `trainer_parties.h:32065-32072`), whatever the neighbours use. Existing text is never reformatted.
- **N10. New option lists.** The options payload gains `species` and `moves` for party members and reuses the existing `items` list: GBA `SPECIES_*` from `include/constants/species.h` and `MOVE_*` from `include/constants/moves.h`; GBC `constants/pokemon_constants.asm` and `move_constants.asm`. The party of a copy source is fetched on demand by a separate route, not in the cached options payload: one route module mounted by both handlers (D23a), guarded decoding (D23b).
- **N11. One commit, all or nothing.** The new trainer's file edits join the same candidate as the object event and are previewed and saved together through the existing fingerprinted save funnel (Plan 10a3), written by one `writeFilesAtomically` call (D23c). Undo of the Add Object command removes the object and the trainer edits together, as 14.1 does for flag slot renames.
- **N12. Ownership.** `opponents.h`, `trainers.h` and `trainer_parties.h` (GBA) and `trainer_constants.asm` and `parties.asm` (GBC) are each owned by one map session at a time, using the `requireHeaderOwnership` mechanism (`addEventRoutes.ts:78-80`, `:195-201`). A second map that tries to stage a new trainer while another map holds them is refused with `NOT_OWNER` naming the owner. Reading is never blocked.
- **N13. Staged names without rebuilds.** A staged new trainer appears in the Trainer select of later Add Object dialogs in the same session through a small overlay appended to the cached options (a list of `{id,label}` per staged candidate), not by rebuilding the index on each load (plan trap 6: `useEventOptions.ts` once froze the page on an unstable rebuild). The overlay is a stable reference until the session's staged trainers change.
- **N14. Never git (D33).** No step reads git state; safety is the preview, byte comparison and fingerprint.

## Design

### Core: readers (lossless)

New module `packages/core/src/trainers/` (names indicative; the builder confirms against the real tree):

- `gbaTrainers.ts`: `readGbaOpponents(text)` returns the defines with spans plus `TRAINERS_COUNT` and `MAX_TRAINERS_COUNT` values and spans; `readGbaTrainerRows(text)` finds each `[TRAINER_X] = {…}` by designator and balanced braces (string and comment aware), returning each row's span and parsed fields (`class`, `pic`, `music`, `name`, `aiFlags` text, party macro, party array name); `readGbaParties(text)` finds each `sParty_*[]` array with span, member struct kind and members (`iv`, `lvl`, `species`, `heldItem?`, `moves?`). Anything that does not match the expected shape (a field expression, an unknown macro) makes that row "opaque": listed by name, copy refused with `SOURCE_UNSUPPORTED`, never rewritten.
- `gbcTrainers.ts`: `readGbcClassBlocks(trainerConstants)` returns each class's `const` names in order with the line span of the block; `readGbcGroups(parties)` returns each `…Group:` with its header lines (name, `TRAINERTYPE_*` text, members, span). `checkPositions(blocks, groups)` verifies per class that the group's header count equals the const count; a mismatch makes that class "inconsistent" (named; copy into it and append refused; the project still opens, D25).
- Both are pure functions of file text. They never write.

### Core: patchers

- `addGbaTrainer(files, request)` returns `{ edits: { path, before, after }[], newId, define }`. It reads `TRAINERS_COUNT`, refuses `NO_TRAINER_SLOT` (N6), checks names (N7), then produces the four text edits. It asserts the new define's number equals the old `TRAINERS_COUNT` value and the new count equals old + 1.
- `addGbcTrainer(files, request)` returns the two edits plus the new `CLASS,NAME` id.
- Both return edits against file text; they never touch disk. `before` is the exact text read, so the save funnel's fingerprint and byte comparison apply unchanged.

### Server and save

- One route module for both families (D23a): the copy-source party route. The new-trainer part of preview and commit rides on the existing Add Event preview and commit routes through a new optional `newTrainer` object in the form payload, so a trainer is never saved without its object and the preview shows the trainer's file diffs next to the map edits.
- The builders (`buildGbaAddEvent`, `buildGbcAddEvent`) call the patchers when the form carries `newTrainer`, set the object's trainer to the new id, and return the extra file edits in the candidate (the same channel as the flag header edits, `scriptReplaces` on GBA and its GBC counterpart).
- Ownership (N12) is checked at stage time; name checks run again at plan and at commit (14.1 rule), because the files can change between preview and save.
- All writes: `writeFilesAtomically`. The save set includes the trainer files only when `newTrainer` is present.

### UI

- Trainer field: add a mode select (Use existing / New trainer) through `modes` in both `addEventFields.ts`, reusing the three-mode rendering in `shared/AddEventDialog.tsx:266-273`. "New trainer" shows: Copy from (trainer select; unsupported rows disabled with their reason, N4), Name, Constant (derived, editable), and the party editor beneath: up to six members (species select, level number, IV on GBA, item select and four move selects where the kind has them), add and remove member, and the headroom line (GBA).
- One dialog, not a second (plan trap 4). Validation errors appear inline and Add stays disabled.
- Keyboard: native selects and inputs only; no new global shortcuts.

## Risk tier and process

**High** (CLAUDE.md triggers: parsing and error boundaries on decomp source; writes to subject source repos; save ownership; a wrong answer is not caught by tests, because the tests do not assemble generated C and asm, plan trap 7). Full Superpowers workflow with separate spec and quality reviews, Opus-tier: per `delegate`, GPT Astra first, Claude Opus as the fallback.

## Verification

1. **Corpus gate (D22).** Readers over the GBA subject (1,366 rows), PerfPlus (537 headers) and pret (541): no trainer silently dropped (opaque rows counted and listed), and re-slicing every span reproduces each file byte for byte.
2. **Hand-derived oracles.** Per family, a small fixture excerpt copied from the real files and an expected `after` text written by hand from the file format, not produced by the code under test: GBA with the `#define`, the count bump 1396 to 1397, a row and a party in each of the four kinds; GBC with a middle class and the last class.
3. **Property checks.** After any patch: every pre-existing byte is untouched except the intended insertions and the one count line; re-reading the patched text yields the old data plus exactly one trainer; GBC const count equals group header count for every class.
4. **Refusal tests.** No headroom (`TRAINERS_COUNT == MAX`); `TRAINERS_COUNT` missing; `trainers.party` present; name collision (constant, party array, display name of 11 characters); a variable-party GBC source; an inconsistent class; a second map owning a file; a file changed between preview and commit; a corrupt or opaque source row.
5. **Mutation checks (High), recorded in the ledger.** Leave `TRAINERS_COUNT` unchanged (round-trip test fails); insert the GBC const at the start of the block (position test fails); write the party into the wrong class group (position test fails); drop one owned file from the ownership check (ownership test fails); skip the headroom comparison (refusal test fails); write the row on one line when the source is two (copy-verbatim test fails); make the second entry of the save set fail after the first (atomic test fails).
6. **Build check in WSL (D29, trap 7).** On a scratch clone of each subject (never the subject itself), create a trainer through the app's save, then run the `build-check` skill: GBA `make modern`, GBC `make`. Also assert the trainer reached the build: GBA, the symbol of the new party array is in the map file; GBC, the class group's trainer count in the built `.sym` matches. A build that already fails on the clean baseline is recorded as pre-existing, not a defect of this plan.
7. **Live check.** Headless Playwright on both families (scratch clones): create a trainer from a copy, edit the party, place it, preview, save, reload, find the trainer in the Trainer select, undo, discard.
8. **Gate.** The full gate (vitest serial through the lock, typecheck, UI build) before any "done" claim.

## Task breakdown

The plan's provisional phases T-0 to T-9 become Tasks 19-1 to 19-9; T-0 (measurement) is this spec. Tiers and steps are in the plan file. Order: 19-1, 19-2 (GBA readers, patchers); 19-3, 19-4 (GBC readers, patchers; different files, may run beside 19-1 and 19-2); 19-5 (option lists and party route); 19-6 (builders, save set, ownership); 19-7 (UI); 19-8 (build check and live acceptance); 19-9 (final review).

## Acceptance

- In both families, a trainer created from a copy, with an edited name and party, previews, saves and reloads; the new trainer is in the Trainer select, in the map script and in the game data files; every pre-existing byte of those files is unchanged except the insertions (and, on GBA, the one `TRAINERS_COUNT` value).
- The game still builds on a scratch clone of each subject (D29), and the new party and trainer are present in the build output.
- Each refusal in verification step 4 shows its reason and writes nothing.
- No new code uses git (D33).

## Questions that need the user

None blocks starting. These were decided by recommendation and are **awaiting user confirmation**; reversing one changes only the task it names:

1. **R1 (plan open question 1).** Party fields are what the copied trainer's own struct uses (N4). Changing the kind (adding items or moves to a plain party) would be a later extension of Tasks 19-2 and 19-7.
2. **R2 (plan open question 2).** Rematch sets are out of scope (N5).
3. **N6.** When the 12 spare GBA ids are used up, PokeMap refuses and tells the operator to raise `MAX_TRAINERS_COUNT` by hand, instead of offering to do it (it moves every saved flag id and grows the save).
4. **N3.** `trainers.party` projects (the pokeemerald-expansion layout) are not supported in v1. Say so if a planned subject uses that layout.
5. **N4.** PerfPlus sources with nickname, DV, stat-exp or happiness parties are treated like the variable form: shown unsupported. The ruling names only the variable form; this extends it to forms with no field.
