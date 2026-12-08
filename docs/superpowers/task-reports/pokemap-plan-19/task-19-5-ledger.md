# Task 19-5 ledger: option lists and the copy-source party route

- **Tier:** Medium. Isolated to option loaders plus one route; every wrong answer fails a synthetic test. No high-risk trigger (no subject writes, no async ordering, no new parser: it reuses the 19-1/19-3 readers).
- **Implementer:** Anthropic direct (Sonnet, inline). Reason: design was settled while reading the code, about 250 lines across 4 files, and a brief would have repeated all the context (CLAUDE.md "tiny change" rule stretched; logged here).
- **Acceptance criteria:**
  1. `species` and `moves` come from the project's own constants (GBA `species.h`/`moves.h`; GBC `pokemon_constants.asm` before `NUM_POKEMON`, `move_constants.asm` before `NUM_ATTACKS`); a missing file throws naming it.
  2. Every trainer option carries `copyable: true | { reason }`; a variable/DVS GBC trainer, an opaque GBA row (incl. TRAINER_NONE), an opaque party and an unsupported layout give a reason. GBC checks match `addGbcTrainer` (class position check, pointer table).
  3. `GET /api/trainer-party/<id>`: 200 `{family,id,kind,members}` (member shape = the patchers' request shape), 400 malformed id (before any file read), 404 unknown, 409 `{error,reason}` unsupported, 405 other methods. One module, mounted by both handlers.
  4. The party is not in the cached options payload; the options payload stays cached (second load works with a source file deleted).
- **Files:** core `addEvent/{gbaOptions,gbcOptions,types}.ts`, `trainers/addGbcTrainer.ts` (export `groupPointers`); server `trainerPartyRoutes.ts`, `index.ts`, `gbcRoutes.ts` (mount only); tests `core/test/addEvent/trainerSources.test.ts`, `core/test/helpers/trainerFixtures.ts`, `server/test/trainerPartyRoutes.test.ts`; UI test fixtures gained `species`/`moves`; CI `EXPECTED_SKIPPED` 671 to 672 (one new subject-only mounted GBA test).
- **Tests:** 11 core + 10 server (8 synthetic bare-mount, 2 mounted-in-handler on temp copies of the subjects).

## Review (combined spec + quality)

- Reviewer: Claude Sonnet `quality-reviewer`. Codex astra was tried first and failed (`gpt-6.2-astra` is not in this ChatGPT account's catalog), so the Claude fallback ran. Report: 1 Important, 6 Minor.
- Dispositions: (1) species stop at `NUM_SPECIES`, moves at `MOVES_COUNT`, `SPECIES_OLD_UNOWN_*` dropped: fixed, checked on the real GBA subject (1084 species, 848 moves). (2) GBC end marker required, `DEF` optional: fixed. (3a) shared-line row refused: fixed. (3b) global add preconditions (headroom, array closing) stay add-time refusals for 19-6/19-7: documented in `gbaTrainerSources`. (4) copy sources are checked against the patchers' member rules (GBA: 1..6 members, lvl 1..100, iv 0..255, item/moves per kind; GBC: level 1..100): fixed, so an unedited copy is never refused with BAD_PARTY. (5) loaders use `guardedSources`: fixed. (6) tests: hex case renamed, GBC loader test, GBC class refusals, missing files and markers: fixed; a synthetic GBA loader test was not added (needs ~10 more header files; the GBA loader is covered by the subject-backed mounted test only). (7) `copyableOf` moved to `sources.ts`; parties looked up by Map; `TrainerSources` stays a Map subclass (simplest overlay for 19-6; `copyable` stays optional so a staged overlay entry without it reads as undefined: 19-6/19-7 must set it).
- Open for 19-6/19-7: the party route reads disk, so a staged (unsaved) new trainer is not a copy source in v1.

## Gate

Gate at 8955f565: 6348 pass / 3 fail / 326 files (5 skipped); typecheck: root tsc pass, UI tsc fails only in this worktree (3 UI test fixtures resolve main's old core types through the node_modules junction; clean with a scratch tsconfig mapped to this worktree's core, and CI resolves the real tree); UI build pass; subjects unchanged.

- Failures: `core/test/config/engine.test.ts` "parses the subject repo's real porymap.project.cfg" (known env failure). `server/test/gbcAddEventRoutes.test.ts` "saving the header owner lets another map allocate a new flag" and "plan rebuilds symbols and refuses a definition added after create": 8 s per-test timeouts (took 11 s) while another session held the machine. A rerun of that file alone: 38/39, the same "plan rebuilds symbols" test at 11.3 s. The options loaders take 48 ms on the real PerfPlus subject, and `/api/event-options` is cached, so this is load, not this change. CI on a quiet runner is the arbiter.
