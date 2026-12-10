# 14C-1 mutation checks: packages/core/src/write/atomic.ts

Baseline: `npx vitest run --no-file-parallelism packages/core/test/write/atomic.test.ts` = 36 passed (36).
Each mutant was applied alone, run under lockrun, then reverted with `git checkout -- packages/core/src`.

| Mutant | Description | Result | Killing tests |
|--------|-------------|--------|---------------|
| M1 | Skip folder cleanup: the rollback loop over created folders does nothing (catch block). | KILLED (4 of 36 fail) | removes every folder it created when a later rename fails; keeps a pre-existing folder and its files when rollback runs; keeps a created folder that gained a foreign file, names it in the error, and rolls back the rest; rolls back folders already created when a later mkdir fails |
| M2 | Folder rollback moved to run before the loop that restores swapped files. | KILLED (3 of 36 fail) | removes every folder it created when a later rename fails; keeps a pre-existing folder and its files when rollback runs; keeps a created folder that gained a foreign file, names it in the error, and rolls back the rest |
| M3 | mkdir of the entry's parent runs before the outside-root guard (errors ignored). | KILLED (3 of 36 fail) | keeps a pre-existing folder and its files when rollback runs; creates no folder and does no IO when any entry is outside the root; does not re-create existing parent folders and still writes into them |
| M4 | Pre-existing folders are recorded as created (existence check removed from folder collection; EEXIST branch pushes to `created`). | KILLED (1 of 36 fails) | does not re-create existing parent folders and still writes into them |
| M5 | Rollback sorts shallowest first instead of deepest first. | KILLED (1 of 36 fails) | removes every folder it created when a later rename fails |
| M6 | Walk bound changed so the root itself can be included (`cursor !== dirname(resolvedRoot)`). | KILLED (1 of 36 fails) | cleans staged temps and locates a check-step existsSync failure |
| M7 | EEXIST tolerance dropped: mkdir errors always rethrow. | SURVIVED (36 of 36 pass) | none. No test forces an EEXIST from mkdir; the folder walk only mkdirs paths it has just seen missing, so the branch is reachable only through a race that the suite does not simulate. |

Gate: `git status --short` after the last revert shows only this new file.

## Follow-up
M7 survived the first run. Pin test added: "tolerates a folder another process created first and never removes it on rollback". Re-run of M7 with that test: KILLED (1 of 37 fails). Suite now 37 tests.
