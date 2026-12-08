# Task 19-6 ledger (builders, save set, ownership and staging)

Tier: HIGH (save/discard ownership, subject-repo writes, atomic multi-file commit).

| Step | Route | Result |
|---|---|---|
| Brief + digest | Claude (conductor) | brief-19-6*.md, digest-19-6.md |
| Failing tests | free chain wedged 40 min (hop .out files outside --allow); Claude Sonnet subagent | 6c2f7662 |
| Implementation | chain.py --no-free, Codex terra | d37fb470 |
| Fix round | Claude inline (<=20 lines): legacy ownership message kept for flag/var codes; S2 oracle allows TRAINERS_COUNT bump | fix commit |
| Mutations | Claude | task-19-6-mutations.txt, all 3 caught |
| Merge | origin/master (19-5 landed); fixtures name collision resolved: 19-5 keeps trainerFixtures.ts, mine renamed trainerBuildFixtures.ts | f68c44ce |
| CI pin | EXPECTED_SKIPPED 672 -> 723 (51 new GBA-subject-gated tests: 20 core + 31 server; estimated from collection counts) | f68c44ce |

Known accepted risk (plan): map B may reference a trainer map A only staged; if A discards, B's script references a missing trainer.
Env flakes seen under load: gbaCopy/gbaBuild/gbaTrainerBuild beforeAll hook 10s, GBC "rebuilds symbols" tests 8s; all pass alone.

## Reviews (Codex gpt-6-astra, spec and quality run as separate passes; task-19-6-review-spec.md / -quality.md)
Fixed:
- Spec High: trainer constant equal to the add's own script label bypassed collision checks -> builders now refuse NAME_TAKEN (tests added in gbaTrainerBuild / gbcTrainerBuild).
- Spec Medium: GBA S9 asserted refs without `copyable` (staged refs now carry `copyable: {reason}` per the 19-5 field) -> test updated.
- Quality High (delete): trainer names were in the object's owned `newNames`, so deleting a pending object dropped them while the staged trainer edits stayed -> builders return `trainerNames`; routes exclude them from the owned record.
- Quality Medium: `moves: null` (default-move party member) was rejected 400 by formOf -> accepted.
Accepted (plan-sanctioned, logged earlier): map B can reference a trainer only map A staged; discarding A leaves B referencing a missing constant. No new test for the delete-ownership and moves:null fixes beyond existing suites (not mutation-checked).

## Gate
Gate at d6711db9: 6469 pass / 1 fail / 329 files (5 skipped); typecheck pass, UI build pass; subjects unchanged. Only failure: core/test/config/engine.test.ts (known env fail, parses the subject's real porymap.project.cfg).
